import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  DEFAULT_EMAIL_CHANGES_PAGE_SIZE,
  buildRosterImportFormData,
  computeEmailApprovalSummary,
  createInitialEmailApprovalState,
  executeRosterImportSubmission,
  executeRosterPreviewAnalysis,
  filterAndPaginateDeactivationCandidates,
  filterAndPaginateEmailChanges,
  getDeactivationDisplayState,
  hasUsablePreviewToken,
  isRosterImportBlocked,
  isStalePreviewResponse,
  toggleAllEligibleEmailsState,
  toggleApplyEmailChangesState,
  toggleEmailSelectionState,
  validateDeactivationCandidates,
} from './rosterEmailApprovalState.js';

const buildDeactivationCandidates = (count) =>
  Array.from({ length: count }, (_, idx) => {
    const num = idx + 1;
    const padded = String(num).padStart(5, '0');
    return {
      user_id: num,
      student_id: `2023-${padded}`,
      name: `Unlisted Student ${padded}`,
      email: `unlisted.${padded}@university.edu.ph`,
    };
  });

const buildPreviewPayload = (emailChanges, overrides = {}) => ({
  filename: 'roster.csv',
  preview_token: 'tok-v1',
  can_approve_email_changes: true,
  import_blocked: false,
  stats: {
    total_rows: emailChanges.length + 1,
    valid_count: emailChanges.length + 1,
    to_create_count: 1,
    to_update_count: 0,
    to_deactivate_count: 2,
    email_change_count: emailChanges.length,
    error_count: 0,
  },
  preview: {
    to_create: [],
    to_update: [],
    to_deactivate: buildDeactivationCandidates(2),
    email_changes: emailChanges,
  },
  ...overrides,
});

const buildEmailChanges = (count, options = {}) => {
  const { ineligibleIndices = [], profileChangeIndices = [] } = options;
  const ineligibleSet = new Set(ineligibleIndices);
  const profileSet = new Set(profileChangeIndices);

  return Array.from({ length: count }, (_, idx) => {
    const num = idx + 1;
    const padded = String(num).padStart(5, '0');
    return {
      row_number: num + 1,
      student_id: `2024-${padded}`,
      name: `Student ${padded}`,
      current_email: `old.${padded}@university.edu.ph`,
      new_email: `new.${padded}@university.edu.ph`,
      eligible: !ineligibleSet.has(idx),
      has_profile_changes: profileSet.has(idx),
    };
  });
};

test('E.44: disabling email changes clears every selected ID', () => {
  const emailChanges = buildEmailChanges(5);
  let state = createInitialEmailApprovalState();
  state = toggleEmailSelectionState(state, '2024-00001', emailChanges);
  state = toggleEmailSelectionState(state, '2024-00003', emailChanges);
  state = toggleEmailSelectionState(state, '2024-00005', emailChanges);

  assert.deepEqual(state.selectedEmailIds, ['2024-00001', '2024-00003', '2024-00005']);
  assert.equal(state.applyEmailChanges, true);

  const disabled = toggleApplyEmailChangesState(state, false);

  assert.deepEqual(disabled.selectedEmailIds, []);
  assert.equal(disabled.applyEmailChanges, false);

  const summary = computeEmailApprovalSummary({
    emailChanges,
    selectedEmailIds: disabled.selectedEmailIds,
    applyEmailChanges: disabled.applyEmailChanges,
    canApproveEmailChanges: true,
    stats: { email_change_count: 5, error_count: 0, to_create_count: 1 },
  });
  assert.equal(summary.approvedCount, 0);
  assert.equal(summary.selectedEmailChanges.length, 0);
  assert.equal(summary.unapprovedEmailCount, 5);
});

test('E.45: disabling email changes resets previous confirmation and administrative reason', () => {
  const emailChanges = buildEmailChanges(3);
  let state = toggleAllEligibleEmailsState(createInitialEmailApprovalState(), true, emailChanges);
  state = {
    ...state,
    emailChangeReason: 'Registrar-verified university domain migration',
    isConfirmStep: true,
    emailChangesConfirmed: true,
  };

  const disabled = toggleApplyEmailChangesState(state, false);

  assert.deepEqual(disabled, {
    selectedEmailIds: [],
    applyEmailChanges: false,
    emailChangeReason: '',
    isConfirmStep: false,
    emailChangesConfirmed: false,
  });
});

test('E.46: selecting one student after disabling approves only that student with fresh confirmation', () => {
  const emailChanges = buildEmailChanges(5);
  let state = toggleAllEligibleEmailsState(createInitialEmailApprovalState(), true, emailChanges);
  state = {
    ...state,
    emailChangeReason: 'Old reason',
    isConfirmStep: true,
    emailChangesConfirmed: true,
  };

  state = toggleApplyEmailChangesState(state, false);
  state = toggleEmailSelectionState(state, '2024-00004', emailChanges);

  assert.deepEqual(state.selectedEmailIds, ['2024-00004']);
  assert.equal(state.applyEmailChanges, true);
  assert.equal(state.emailChangeReason, '');
  assert.equal(state.isConfirmStep, false);
  assert.equal(state.emailChangesConfirmed, false);

  const summary = computeEmailApprovalSummary({
    emailChanges,
    selectedEmailIds: state.selectedEmailIds,
    applyEmailChanges: state.applyEmailChanges,
    canApproveEmailChanges: true,
    stats: { email_change_count: 5, error_count: 0 },
  });
  assert.equal(summary.approvedCount, 1);
  assert.deepEqual(
    summary.selectedEmailChanges.map((item) => item.student_id),
    ['2024-00004']
  );
  assert.equal(summary.unapprovedEmailCount, 4);
});

test('E.47: hidden selections from other pages or search filters do not return after disabling and re-enabling', () => {
  const emailChanges = buildEmailChanges(120);
  let state = createInitialEmailApprovalState();

  // Select student on page 1, page 2, and page 3
  const page1 = filterAndPaginateEmailChanges(emailChanges, '', 1, DEFAULT_EMAIL_CHANGES_PAGE_SIZE);
  const page2 = filterAndPaginateEmailChanges(emailChanges, '', 2, DEFAULT_EMAIL_CHANGES_PAGE_SIZE);
  const page3 = filterAndPaginateEmailChanges(emailChanges, '', 3, DEFAULT_EMAIL_CHANGES_PAGE_SIZE);

  state = toggleEmailSelectionState(state, page1.paginatedItems[0].student_id, emailChanges);
  state = toggleEmailSelectionState(state, page2.paginatedItems[10].student_id, emailChanges);
  state = toggleEmailSelectionState(state, page3.paginatedItems[5].student_id, emailChanges);
  assert.equal(state.selectedEmailIds.length, 3);

  // Filter down to a single student, then disable email changes
  const filtered = filterAndPaginateEmailChanges(emailChanges, '00001', 1);
  assert.equal(filtered.paginatedItems.length, 1);

  state = toggleApplyEmailChangesState(state, false);
  assert.deepEqual(state.selectedEmailIds, []);

  // Re-enabling switch must NOT restore hidden page 2 / page 3 selections
  state = toggleApplyEmailChangesState(state, true);
  assert.equal(state.applyEmailChanges, true);
  assert.deepEqual(state.selectedEmailIds, []);

  // Selecting only the visible filtered row approves solely that row
  state = toggleEmailSelectionState(state, filtered.paginatedItems[0].student_id, emailChanges);
  assert.deepEqual(state.selectedEmailIds, ['2024-00001']);
  assert.equal(state.selectedEmailIds.includes(page2.paginatedItems[10].student_id), false);
  assert.equal(state.selectedEmailIds.includes(page3.paginatedItems[5].student_id), false);
});

test('E.48: pagination preserves deliberate selections while email changes remain enabled', () => {
  const emailChanges = buildEmailChanges(120);
  let state = createInitialEmailApprovalState();

  const page1 = filterAndPaginateEmailChanges(emailChanges, '', 1, 50);
  assert.equal(page1.totalPages, 3);
  assert.equal(page1.showingStart, 1);
  assert.equal(page1.showingEnd, 50);

  state = toggleEmailSelectionState(state, page1.paginatedItems[2].student_id, emailChanges);

  const page2 = filterAndPaginateEmailChanges(emailChanges, '', 2, 50);
  assert.equal(page2.showingStart, 51);
  assert.equal(page2.showingEnd, 100);
  state = toggleEmailSelectionState(state, page2.paginatedItems[4].student_id, emailChanges);

  const page3 = filterAndPaginateEmailChanges(emailChanges, '', 3, 50);
  assert.equal(page3.showingStart, 101);
  assert.equal(page3.showingEnd, 120);
  state = toggleEmailSelectionState(state, page3.paginatedItems[19].student_id, emailChanges);

  // Navigating back to page 1 preserves all selections across pages
  const backToPage1 = filterAndPaginateEmailChanges(emailChanges, '', 1, 50);
  assert.equal(backToPage1.safePage, 1);
  assert.equal(state.applyEmailChanges, true);
  assert.deepEqual(state.selectedEmailIds, ['2024-00003', '2024-00055', '2024-00120']);
});

test('E.49: search filtering preserves deliberate selections while email changes remain enabled', () => {
  const emailChanges = buildEmailChanges(80);
  let state = createInitialEmailApprovalState();

  state = toggleEmailSelectionState(state, '2024-00002', emailChanges);
  state = toggleEmailSelectionState(state, '2024-00075', emailChanges);

  // Filter by proposed email matching a different student
  const searchResult = filterAndPaginateEmailChanges(emailChanges, 'new.00040@university', 1, 50);
  assert.equal(searchResult.filteredItems.length, 1);
  assert.equal(searchResult.paginatedItems[0].student_id, '2024-00040');

  // Toggle the searched student while enabled
  state = toggleEmailSelectionState(state, searchResult.paginatedItems[0].student_id, emailChanges);

  // Clear filter and verify all 3 selections remain active
  const cleared = filterAndPaginateEmailChanges(emailChanges, '', 1, 50);
  assert.equal(cleared.filteredItems.length, 80);
  assert.equal(state.applyEmailChanges, true);
  assert.deepEqual(state.selectedEmailIds, ['2024-00002', '2024-00075', '2024-00040']);
});

test('E.50: Select All Eligible supports more than 100 students and excludes ineligible rows', () => {
  const emailChanges = buildEmailChanges(125, { ineligibleIndices: [0, 50, 124] });
  const state = toggleAllEligibleEmailsState(createInitialEmailApprovalState(), true, emailChanges);

  assert.equal(state.applyEmailChanges, true);
  assert.equal(state.selectedEmailIds.length, 122);
  assert.equal(state.selectedEmailIds.includes('2024-00001'), false);
  assert.equal(state.selectedEmailIds.includes('2024-00051'), false);
  assert.equal(state.selectedEmailIds.includes('2024-00125'), false);
  assert.equal(state.selectedEmailIds.includes('2024-00002'), true);
  assert.equal(state.selectedEmailIds.includes('2024-00124'), true);

  // Attempting to individually select an ineligible row leaves state unchanged
  const unchanged = toggleEmailSelectionState(state, '2024-00001', emailChanges);
  assert.equal(unchanged, state);
});

test('E.51: Deselect All resets selection count, reason, confirmation, and approval state', () => {
  const emailChanges = buildEmailChanges(125);
  let state = toggleAllEligibleEmailsState(createInitialEmailApprovalState(), true, emailChanges);
  state = {
    ...state,
    emailChangeReason: 'Bulk domain cleanup',
    isConfirmStep: true,
    emailChangesConfirmed: true,
  };

  const deselected = toggleAllEligibleEmailsState(state, false, emailChanges);

  assert.deepEqual(deselected, createInitialEmailApprovalState());

  const summary = computeEmailApprovalSummary({
    emailChanges,
    selectedEmailIds: deselected.selectedEmailIds,
    applyEmailChanges: deselected.applyEmailChanges,
    canApproveEmailChanges: true,
    stats: { email_change_count: 125, error_count: 0 },
  });
  assert.equal(summary.approvedCount, 0);
  assert.equal(summary.unapprovedEmailCount, 125);
  assert.equal(summary.emailApprovalActive, false);
});

test('E.52 (Q-01): 409 stale-preview submission clears preview & approvals, preserves file, never retries, and blocks resubmission until re-previewed', async () => {
  assert.equal(isStalePreviewResponse(409, { error: 'Roster changed.' }), true);
  assert.equal(isStalePreviewResponse(409, null), true);
  assert.equal(
    isStalePreviewResponse(400, { code: 'roster_preview_stale', error: 'Preview expired.' }),
    true
  );
  assert.equal(
    isStalePreviewResponse(403, { code: 'roster_preview_stale', error: 'Preview stale.' }),
    true
  );
  assert.equal(isStalePreviewResponse(400, { error: 'Invalid CSV header.' }), false);
  assert.equal(isStalePreviewResponse(500, { error: 'Server error.' }), false);

  const uploadedFile = { name: 'fall-2026-roster.csv', size: 2048 };
  const emailChanges = buildEmailChanges(3);
  const previewV1 = buildPreviewPayload(emailChanges, { preview_token: 'tok-v1' });
  const staleServerMsg =
    'The student roster has changed since your last preview. Please review the updated roster before continuing.';

  // Step 1: Analyze & Preview via real lifecycle executor
  const previewOutcome = await executeRosterPreviewAnalysis({
    file: uploadedFile,
    isAdmin: true,
    previewRoster: async (fileArg) => {
      assert.equal(fileArg, uploadedFile);
      return { data: previewV1 };
    },
  });
  assert.equal(previewOutcome.status, 'success');
  assert.equal(previewOutcome.previewData.preview_token, 'tok-v1');
  assert.equal(previewOutcome.activeTab, 'email_changes');
  assert.deepEqual(previewOutcome.emailApprovalState, createInitialEmailApprovalState());

  // Step 2: Select all eligible, add reason, confirm, and enable deactivation
  let approvalState = toggleAllEligibleEmailsState(
    previewOutcome.emailApprovalState,
    true,
    emailChanges
  );
  approvalState = {
    ...approvalState,
    emailChangeReason: 'Verified with registrar',
    isConfirmStep: true,
    emailChangesConfirmed: true,
  };
  const summaryV1 = computeEmailApprovalSummary({
    emailChanges,
    selectedEmailIds: approvalState.selectedEmailIds,
    applyEmailChanges: approvalState.applyEmailChanges,
    canApproveEmailChanges: true,
    stats: previewOutcome.previewData.stats,
    importBlocked: isRosterImportBlocked(previewOutcome.previewData),
    deactivateUnlisted: true,
  });

  // Step 3: Submit import and receive HTTP 409 roster_preview_stale
  const importCalls = [];
  const staleOutcome = await executeRosterImportSubmission({
    file: uploadedFile,
    previewData: previewOutcome.previewData,
    emailApprovalState: approvalState,
    summary: summaryV1,
    deactivateUnlisted: true,
    isImportBlockedFlag: isRosterImportBlocked(previewOutcome.previewData),
    reasonMissing: false,
    reasonTooLong: false,
    trimmedReason: approvalState.emailChangeReason.trim(),
    importRoster: async (fileArg, deactivateArg, emailOptionsArg, tokenArg) => {
      importCalls.push({ fileArg, deactivateArg, emailOptionsArg, tokenArg });
      const err = new Error('Conflict');
      err.response = {
        status: 409,
        data: { code: 'roster_preview_stale', error: staleServerMsg },
      };
      throw err;
    },
  });

  // Must invoke importRoster exactly once (never auto-retry) with exact arguments
  assert.equal(importCalls.length, 1);
  assert.equal(importCalls[0].fileArg, uploadedFile);
  assert.equal(importCalls[0].deactivateArg, true);
  assert.equal(importCalls[0].tokenArg, 'tok-v1');
  assert.equal(importCalls[0].emailOptionsArg.applyEmailChanges, true);
  assert.equal(importCalls[0].emailOptionsArg.reason, 'Verified with registrar');
  assert.equal(importCalls[0].emailOptionsArg.confirmed, true);
  assert.equal(importCalls[0].emailOptionsArg.approvedEmailChanges.length, 3);

  // Stale outcome resets preview & approvals, preserves file reference, surfaces exact server message
  assert.equal(staleOutcome.status, 'stale');
  assert.equal(staleOutcome.previewData, null);
  assert.equal(staleOutcome.deactivateUnlisted, false);
  assert.deepEqual(staleOutcome.emailApprovalState, {
    selectedEmailIds: [],
    applyEmailChanges: false,
    emailChangeReason: '',
    isConfirmStep: false,
    emailChangesConfirmed: false,
  });
  assert.equal(staleOutcome.file, uploadedFile);
  assert.equal(staleOutcome.errorMsg, staleServerMsg);

  // Step 4: Attempting to submit again before re-previewing is blocked without invoking importRoster
  let retryAttemptCalled = false;
  const blockedSummary = computeEmailApprovalSummary({
    emailChanges: [],
    selectedEmailIds: staleOutcome.emailApprovalState.selectedEmailIds,
    applyEmailChanges: staleOutcome.emailApprovalState.applyEmailChanges,
    canApproveEmailChanges: false,
    stats: null,
    importBlocked: isRosterImportBlocked(staleOutcome.previewData),
    deactivateUnlisted: staleOutcome.deactivateUnlisted,
  });
  const blockedResubmit = await executeRosterImportSubmission({
    file: staleOutcome.file,
    previewData: staleOutcome.previewData,
    emailApprovalState: staleOutcome.emailApprovalState,
    summary: blockedSummary,
    deactivateUnlisted: staleOutcome.deactivateUnlisted,
    isImportBlockedFlag: isRosterImportBlocked(staleOutcome.previewData),
    reasonMissing: false,
    reasonTooLong: false,
    trimmedReason: '',
    importRoster: async () => {
      retryAttemptCalled = true;
      return { data: {} };
    },
  });
  assert.equal(blockedResubmit.status, 'blocked');
  assert.equal(retryAttemptCalled, false);
});

test('Q-01: re-previewing with preserved file yields fresh tok-v2 and single-student approval succeeds', async () => {
  const preservedFile = { name: 'fall-2026-roster.csv', size: 2048 };
  const emailChangesV2 = buildEmailChanges(2);
  const previewV2 = buildPreviewPayload(emailChangesV2, { preview_token: 'tok-v2' });

  const rePreviewOutcome = await executeRosterPreviewAnalysis({
    file: preservedFile,
    isAdmin: true,
    previewRoster: async (fileArg) => {
      assert.equal(fileArg, preservedFile);
      return { data: previewV2 };
    },
  });
  assert.equal(rePreviewOutcome.status, 'success');
  assert.equal(rePreviewOutcome.previewData.preview_token, 'tok-v2');
  assert.deepEqual(rePreviewOutcome.emailApprovalState, createInitialEmailApprovalState());

  // Approve only 1 student and confirm
  let approvalState = toggleEmailSelectionState(
    rePreviewOutcome.emailApprovalState,
    '2024-00002',
    emailChangesV2
  );
  approvalState = {
    ...approvalState,
    emailChangeReason: 'Updated registrar domain',
    isConfirmStep: true,
    emailChangesConfirmed: true,
  };
  const summaryV2 = computeEmailApprovalSummary({
    emailChanges: emailChangesV2,
    selectedEmailIds: approvalState.selectedEmailIds,
    applyEmailChanges: approvalState.applyEmailChanges,
    canApproveEmailChanges: true,
    stats: rePreviewOutcome.previewData.stats,
    importBlocked: isRosterImportBlocked(rePreviewOutcome.previewData),
    deactivateUnlisted: false,
  });

  const sentCalls = [];
  const serverResult = {
    created_count: 1,
    updated_count: 0,
    email_updated_count: 1,
    email_skipped_count: 1,
    deactivated_count: 0,
  };
  const submitOutcome = await executeRosterImportSubmission({
    file: preservedFile,
    previewData: rePreviewOutcome.previewData,
    emailApprovalState: approvalState,
    summary: summaryV2,
    deactivateUnlisted: false,
    isImportBlockedFlag: isRosterImportBlocked(rePreviewOutcome.previewData),
    reasonMissing: false,
    reasonTooLong: false,
    trimmedReason: approvalState.emailChangeReason.trim(),
    importRoster: async (fileArg, deactivateArg, emailOptionsArg, tokenArg) => {
      sentCalls.push({ fileArg, deactivateArg, emailOptionsArg, tokenArg });
      return { data: serverResult };
    },
  });

  assert.equal(sentCalls.length, 1);
  assert.equal(sentCalls[0].fileArg, preservedFile);
  assert.equal(sentCalls[0].deactivateArg, false);
  assert.equal(sentCalls[0].tokenArg, 'tok-v2');
  assert.deepEqual(sentCalls[0].emailOptionsArg.approvedEmailChanges, [
    {
      student_id: '2024-00002',
      current_email: 'old.00002@university.edu.ph',
      new_email: 'new.00002@university.edu.ph',
    },
  ]);

  assert.equal(submitOutcome.status, 'success');
  assert.deepEqual(submitOutcome.syncResult, serverResult);
  assert.equal(submitOutcome.previewData, null);
  assert.equal(submitOutcome.deactivateUnlisted, false);
  assert.deepEqual(submitOutcome.emailApprovalState, createInitialEmailApprovalState());
  assert.equal(submitOutcome.errorMsg, '');
});

test('Q-01: HTTP 403 roster_preview_stale triggers identical stale reset and file preservation', async () => {
  const uploadedFile = { name: 'roster-403.csv', size: 1024 };
  const emailChanges = buildEmailChanges(2);
  const previewData = buildPreviewPayload(emailChanges, { preview_token: 'tok-403' });
  const approvalState = {
    ...toggleAllEligibleEmailsState(createInitialEmailApprovalState(), true, emailChanges),
    emailChangeReason: 'Registrar update',
    isConfirmStep: true,
    emailChangesConfirmed: true,
  };
  const summary = computeEmailApprovalSummary({
    emailChanges,
    selectedEmailIds: approvalState.selectedEmailIds,
    applyEmailChanges: approvalState.applyEmailChanges,
    canApproveEmailChanges: true,
    stats: previewData.stats,
    importBlocked: false,
    deactivateUnlisted: true,
  });

  let callCount = 0;
  const outcome = await executeRosterImportSubmission({
    file: uploadedFile,
    previewData,
    emailApprovalState: approvalState,
    summary,
    deactivateUnlisted: true,
    isImportBlockedFlag: false,
    reasonMissing: false,
    reasonTooLong: false,
    trimmedReason: 'Registrar update',
    importRoster: async () => {
      callCount += 1;
      const err = new Error('Forbidden');
      err.response = {
        status: 403,
        data: { code: 'roster_preview_stale', error: 'Preview belongs to another session.' },
      };
      throw err;
    },
  });

  assert.equal(callCount, 1);
  assert.equal(outcome.status, 'stale');
  assert.equal(outcome.previewData, null);
  assert.equal(outcome.deactivateUnlisted, false);
  assert.deepEqual(outcome.emailApprovalState, createInitialEmailApprovalState());
  assert.equal(outcome.file, uploadedFile);
  assert.equal(outcome.errorMsg, 'Preview belongs to another session.');
});

test('Q-01: HTTP 400 non-stale error resets preview & approvals, preserves file, and appends preview guidance only when omitted', async () => {
  const uploadedFile = { name: 'roster-400.csv', size: 512 };
  const emailChanges = buildEmailChanges(1);
  const previewData = buildPreviewPayload(emailChanges, { preview_token: 'tok-400' });
  const approvalState = {
    ...toggleAllEligibleEmailsState(createInitialEmailApprovalState(), true, emailChanges),
    emailChangeReason: 'Registrar fix',
    isConfirmStep: true,
    emailChangesConfirmed: true,
  };
  const summary = computeEmailApprovalSummary({
    emailChanges,
    selectedEmailIds: approvalState.selectedEmailIds,
    applyEmailChanges: approvalState.applyEmailChanges,
    canApproveEmailChanges: true,
    stats: previewData.stats,
    importBlocked: false,
    deactivateUnlisted: false,
  });

  // Case A: error omits "preview" -> guidance appended
  const outcomeWithoutPreview = await executeRosterImportSubmission({
    file: uploadedFile,
    previewData,
    emailApprovalState: approvalState,
    summary,
    deactivateUnlisted: false,
    isImportBlockedFlag: false,
    reasonMissing: false,
    reasonTooLong: false,
    trimmedReason: 'Registrar fix',
    importRoster: async () => {
      const err = new Error('Bad Request');
      err.response = {
        status: 400,
        data: { error: 'Row 2 has an invalid email format.' },
      };
      throw err;
    },
  });

  assert.equal(outcomeWithoutPreview.status, 'bad_request');
  assert.equal(outcomeWithoutPreview.previewData, null);
  assert.equal(outcomeWithoutPreview.deactivateUnlisted, false);
  assert.deepEqual(outcomeWithoutPreview.emailApprovalState, createInitialEmailApprovalState());
  assert.equal(outcomeWithoutPreview.file, uploadedFile);
  assert.equal(
    outcomeWithoutPreview.errorMsg,
    'Row 2 has an invalid email format. Choose a corrected file or preview this file again before syncing.'
  );

  // Case B: error already mentions "preview" -> exact message preserved without duplicate suffix
  const outcomeWithPreview = await executeRosterImportSubmission({
    file: uploadedFile,
    previewData,
    emailApprovalState: approvalState,
    summary,
    deactivateUnlisted: false,
    isImportBlockedFlag: false,
    reasonMissing: false,
    reasonTooLong: false,
    trimmedReason: 'Registrar fix',
    importRoster: async () => {
      const err = new Error('Bad Request');
      err.response = {
        status: 400,
        data: { error: 'Missing preview token. Please preview this roster first.' },
      };
      throw err;
    },
  });

  assert.equal(outcomeWithPreview.status, 'bad_request');
  assert.equal(outcomeWithPreview.previewData, null);
  assert.deepEqual(outcomeWithPreview.emailApprovalState, createInitialEmailApprovalState());
  assert.equal(outcomeWithPreview.file, uploadedFile);
  assert.equal(
    outcomeWithPreview.errorMsg,
    'Missing preview token. Please preview this roster first.'
  );
});

test('Q-01: HTTP 500 transient error preserves preview & file while clearing only emailChangesConfirmed', async () => {
  const uploadedFile = { name: 'roster-500.csv', size: 1024 };
  const emailChanges = buildEmailChanges(2);
  const previewData = buildPreviewPayload(emailChanges, { preview_token: 'tok-500' });
  const approvalState = {
    ...toggleAllEligibleEmailsState(createInitialEmailApprovalState(), true, emailChanges),
    emailChangeReason: 'Semester email sync',
    isConfirmStep: true,
    emailChangesConfirmed: true,
  };
  const summary = computeEmailApprovalSummary({
    emailChanges,
    selectedEmailIds: approvalState.selectedEmailIds,
    applyEmailChanges: approvalState.applyEmailChanges,
    canApproveEmailChanges: true,
    stats: previewData.stats,
    importBlocked: false,
    deactivateUnlisted: true,
  });

  const outcome = await executeRosterImportSubmission({
    file: uploadedFile,
    previewData,
    emailApprovalState: approvalState,
    summary,
    deactivateUnlisted: true,
    isImportBlockedFlag: false,
    reasonMissing: false,
    reasonTooLong: false,
    trimmedReason: 'Semester email sync',
    importRoster: async () => {
      const err = new Error('Internal Server Error');
      err.response = { status: 500, data: { detail: 'Database timeout.' } };
      throw err;
    },
  });

  assert.equal(outcome.status, 'error');
  assert.equal(outcome.previewData, previewData);
  assert.equal(outcome.file, uploadedFile);
  assert.equal(outcome.deactivateUnlisted, true);
  assert.deepEqual(outcome.emailApprovalState, {
    ...approvalState,
    emailChangesConfirmed: false,
  });
  assert.equal(outcome.errorMsg, 'Database timeout.');
});

test('Q-01: preview analysis error clears prior preview & approvals while preserving file, and missing file validates without calling API', async () => {
  let calledWithNoFile = false;
  const validationOutcome = await executeRosterPreviewAnalysis({
    file: null,
    isAdmin: true,
    previewRoster: async () => {
      calledWithNoFile = true;
      return { data: {} };
    },
  });
  assert.equal(validationOutcome.status, 'validation_error');
  assert.equal(validationOutcome.errorMsg, 'Please choose a file to analyze.');
  assert.equal(calledWithNoFile, false);

  const uploadedFile = { name: 'broken-roster.csv', size: 256 };
  const errorOutcome = await executeRosterPreviewAnalysis({
    file: uploadedFile,
    isAdmin: true,
    previewRoster: async () => {
      const err = new Error('Unsupported format');
      err.response = { status: 400, data: { error: 'Corrupted spreadsheet header.' } };
      throw err;
    },
  });
  assert.equal(errorOutcome.status, 'error');
  assert.equal(errorOutcome.previewData, null);
  assert.equal(errorOutcome.deactivateUnlisted, false);
  assert.deepEqual(errorOutcome.emailApprovalState, createInitialEmailApprovalState());
  assert.equal(errorOutcome.file, uploadedFile);
  assert.equal(errorOutcome.errorMsg, 'Corrupted spreadsheet header.');
});

test('E.53: refreshing a preview starts with a fresh empty approval state without reusing prior approvals', () => {
  const firstPreviewEmailChanges = buildEmailChanges(3);
  let firstSession = toggleAllEligibleEmailsState(
    createInitialEmailApprovalState(),
    true,
    firstPreviewEmailChanges
  );
  firstSession = {
    ...firstSession,
    emailChangeReason: 'First preview approval',
    isConfirmStep: true,
    emailChangesConfirmed: true,
  };

  // Refreshing preview creates a fresh independent initial state
  const refreshedSession = createInitialEmailApprovalState();
  assert.notEqual(refreshedSession, firstSession);
  assert.notEqual(refreshedSession.selectedEmailIds, firstSession.selectedEmailIds);
  assert.deepEqual(refreshedSession.selectedEmailIds, []);
  assert.equal(refreshedSession.applyEmailChanges, false);
  assert.equal(refreshedSession.emailChangeReason, '');
  assert.equal(refreshedSession.isConfirmStep, false);
  assert.equal(refreshedSession.emailChangesConfirmed, false);

  const summary = computeEmailApprovalSummary({
    emailChanges: firstPreviewEmailChanges,
    selectedEmailIds: refreshedSession.selectedEmailIds,
    applyEmailChanges: refreshedSession.applyEmailChanges,
    canApproveEmailChanges: true,
    stats: { email_change_count: 3, error_count: 0 },
  });
  assert.equal(summary.approvedCount, 0);
  assert.equal(summary.emailApprovalActive, false);
});

test('E.54: replacing the file clears previous approval state completely', () => {
  const fileAEmailChanges = buildEmailChanges(4);
  let state = toggleEmailSelectionState(
    createInitialEmailApprovalState(),
    '2024-00001',
    fileAEmailChanges
  );
  state = toggleEmailSelectionState(state, '2024-00002', fileAEmailChanges);
  state = {
    ...state,
    emailChangeReason: 'File A correction',
    isConfirmStep: true,
    emailChangesConfirmed: true,
  };
  assert.deepEqual(state.selectedEmailIds, ['2024-00001', '2024-00002']);
  assert.equal(state.emailChangesConfirmed, true);

  // Replacing file calls handleReset -> createInitialEmailApprovalState()
  const afterFileReplace = createInitialEmailApprovalState();
  assert.notEqual(afterFileReplace, state);
  const fileBEmailChanges = buildEmailChanges(2);

  const summary = computeEmailApprovalSummary({
    emailChanges: fileBEmailChanges,
    selectedEmailIds: afterFileReplace.selectedEmailIds,
    applyEmailChanges: afterFileReplace.applyEmailChanges,
    canApproveEmailChanges: true,
    stats: { email_change_count: 2, error_count: 0, to_create_count: 1 },
  });

  assert.deepEqual(afterFileReplace.selectedEmailIds, []);
  assert.equal(afterFileReplace.applyEmailChanges, false);
  assert.equal(afterFileReplace.emailChangeReason, '');
  assert.equal(afterFileReplace.isConfirmStep, false);
  assert.equal(afterFileReplace.emailChangesConfirmed, false);
  assert.equal(summary.approvedCount, 0);
  assert.equal(summary.unapprovedEmailCount, 2);
});

test('E.55: confirmation and effective summary counts accurately reflect every approval mode', () => {
  // 3 email changes: rows 0 & 1 also carry profile updates; 4 total profile updates in stats
  const emailChanges = buildEmailChanges(3, { profileChangeIndices: [0, 1] });
  const stats = {
    to_create_count: 2,
    to_update_count: 4,
    to_deactivate_count: 5,
    email_change_count: 3,
    error_count: 0,
  };

  // 1. None approved: both email-linked profile updates skipped, deactivation blocked
  const noneApproved = computeEmailApprovalSummary({
    emailChanges,
    selectedEmailIds: [],
    applyEmailChanges: false,
    canApproveEmailChanges: true,
    stats,
    importBlocked: false,
    deactivateUnlisted: true,
  });
  assert.equal(noneApproved.approvedCount, 0);
  assert.equal(noneApproved.unapprovedEmailCount, 3);
  assert.equal(noneApproved.skippedProfileUpdateCount, 2);
  assert.equal(noneApproved.effectiveProfileUpdates, 2);
  assert.equal(noneApproved.canDeactivate, false);
  assert.equal(noneApproved.deactivateCountOnConfirm, 0);
  assert.equal(noneApproved.emailApprovalActive, false);
  assert.equal(noneApproved.emailSelectionPending, false);
  assert.equal(noneApproved.hasPermittedOperation, true);
  assert.equal(noneApproved.noPermittedOperations, false);

  // 2. Partial approval (only row 0 approved): 1 profile update skipped, deactivation still blocked
  const partialApproved = computeEmailApprovalSummary({
    emailChanges,
    selectedEmailIds: ['2024-00001'],
    applyEmailChanges: true,
    canApproveEmailChanges: true,
    stats,
    importBlocked: false,
    deactivateUnlisted: true,
  });
  assert.equal(partialApproved.approvedCount, 1);
  assert.equal(partialApproved.unapprovedEmailCount, 2);
  assert.equal(partialApproved.skippedProfileUpdateCount, 1);
  assert.equal(partialApproved.effectiveProfileUpdates, 3);
  assert.equal(partialApproved.canDeactivate, false);
  assert.equal(partialApproved.deactivateCountOnConfirm, 0);
  assert.equal(partialApproved.emailApprovalActive, true);

  // 3. All approved with zero errors & deactivateUnlisted enabled
  const allState = toggleAllEligibleEmailsState(createInitialEmailApprovalState(), true, emailChanges);
  const allApproved = computeEmailApprovalSummary({
    emailChanges,
    selectedEmailIds: allState.selectedEmailIds,
    applyEmailChanges: allState.applyEmailChanges,
    canApproveEmailChanges: true,
    stats,
    importBlocked: false,
    deactivateUnlisted: true,
  });
  assert.equal(allApproved.approvedCount, 3);
  assert.equal(allApproved.unapprovedEmailCount, 0);
  assert.equal(allApproved.skippedProfileUpdateCount, 0);
  assert.equal(allApproved.effectiveProfileUpdates, 4);
  assert.equal(allApproved.canDeactivate, true);
  assert.equal(allApproved.deactivateCountOnConfirm, 5);
  assert.equal(allApproved.emailApprovalActive, true);

  // 4. Switch enabled with zero selected -> emailSelectionPending
  const pendingState = toggleApplyEmailChangesState(createInitialEmailApprovalState(), true);
  const pendingSummary = computeEmailApprovalSummary({
    emailChanges,
    selectedEmailIds: pendingState.selectedEmailIds,
    applyEmailChanges: pendingState.applyEmailChanges,
    canApproveEmailChanges: true,
    stats: { ...stats, to_create_count: 0, to_update_count: 2 },
    importBlocked: false,
    deactivateUnlisted: false,
  });
  assert.equal(pendingSummary.approvedCount, 0);
  assert.equal(pendingSummary.effectiveProfileUpdates, 0);
  assert.equal(pendingSummary.emailSelectionPending, true);
  assert.equal(pendingSummary.noPermittedOperations, true);

  // 5. Deselecting the last individual student clears approval state and reason completely
  let singleState = toggleEmailSelectionState(
    createInitialEmailApprovalState(),
    '2024-00001',
    emailChanges
  );
  singleState = {
    ...singleState,
    emailChangeReason: 'Registrar typo fix for student 1',
    isConfirmStep: true,
    emailChangesConfirmed: true,
  };
  assert.equal(singleState.applyEmailChanges, true);

  singleState = toggleEmailSelectionState(singleState, '2024-00001', emailChanges);
  assert.deepEqual(singleState, createInitialEmailApprovalState());

  // Selecting a different student afterward must not carry over the cleared reason
  singleState = toggleEmailSelectionState(singleState, '2024-00002', emailChanges);
  assert.deepEqual(singleState.selectedEmailIds, ['2024-00002']);
  assert.equal(singleState.applyEmailChanges, true);
  assert.equal(singleState.emailChangeReason, '');
  assert.equal(singleState.isConfirmStep, false);
  assert.equal(singleState.emailChangesConfirmed, false);
});

test('Q-02: filterAndPaginateEmailChanges safely handles fractional (<1) and invalid pageSize inputs without returning Infinity or empty pages', () => {
  const emailChanges = buildEmailChanges(5);
  const invalidPageSizes = [0.5, 0.99, 0, -5, Number.NaN, Number.POSITIVE_INFINITY, null, undefined, 'bad'];

  for (const badSize of invalidPageSizes) {
    const result = filterAndPaginateEmailChanges(emailChanges, '', 1, badSize);
    assert.equal(Number.isFinite(result.totalPages), true, `totalPages must be finite for pageSize=${String(badSize)}`);
    assert.equal(result.totalPages, 1, `expected fallback to default page size for pageSize=${String(badSize)}`);
    assert.equal(result.safePage, 1);
    assert.equal(result.paginatedItems.length, 5);
    assert.equal(result.showingStart, 1);
    assert.equal(result.showingEnd, 5);
  }

  // Valid fractional pageSize >= 1 floors cleanly to 2
  const floored = filterAndPaginateEmailChanges(emailChanges, '', 1, 2.9);
  assert.equal(floored.totalPages, 3);
  assert.equal(floored.safePage, 1);
  assert.equal(floored.paginatedItems.length, 2);
  assert.equal(floored.showingStart, 1);
  assert.equal(floored.showingEnd, 2);
});

test('R-01: hasUsablePreviewToken validates presence and non-whitespace string tokens', () => {
  assert.equal(hasUsablePreviewToken(null), false);
  assert.equal(hasUsablePreviewToken(undefined), false);
  assert.equal(hasUsablePreviewToken({}), false);
  assert.equal(hasUsablePreviewToken({ preview_token: null }), false);
  assert.equal(hasUsablePreviewToken({ preview_token: '' }), false);
  assert.equal(hasUsablePreviewToken({ preview_token: '   \t\n  ' }), false);
  assert.equal(hasUsablePreviewToken({ preview_token: 12345 }), false);
  assert.equal(hasUsablePreviewToken({ preview_token: { token: 'abc' } }), false);
  assert.equal(hasUsablePreviewToken({ preview_token: 'tok-valid' }), true);
  assert.equal(hasUsablePreviewToken({ preview_token: '  tok-trimmed  ' }), true);
});

test('R-01: executeRosterImportSubmission blocks missing, blank, or whitespace preview_token without calling importRoster', async () => {
  const uploadedFile = { name: 'roster-no-token.csv', size: 1024 };
  const badTokens = [undefined, null, '', '   ', 123];

  for (const badToken of badTokens) {
    const previewData = buildPreviewPayload([], {
      preview_token: badToken,
      stats: {
        total_rows: 1,
        valid_count: 1,
        to_create_count: 1,
        to_update_count: 0,
        to_deactivate_count: 0,
        email_change_count: 0,
        error_count: 0,
      },
      preview: { to_create: [], to_update: [], to_deactivate: [], email_changes: [] },
    });
    const summary = computeEmailApprovalSummary({
      emailChanges: [],
      selectedEmailIds: [],
      applyEmailChanges: false,
      canApproveEmailChanges: false,
      stats: previewData.stats,
      importBlocked: false,
      deactivateUnlisted: false,
    });

    let called = false;
    const outcome = await executeRosterImportSubmission({
      file: uploadedFile,
      previewData,
      emailApprovalState: createInitialEmailApprovalState(),
      summary,
      deactivateUnlisted: false,
      isImportBlockedFlag: false,
      importRoster: async () => {
        called = true;
        return { data: {} };
      },
    });

    assert.equal(called, false, `importRoster must not be called for token=${String(badToken)}`);
    assert.equal(outcome.status, 'stale');
    assert.equal(outcome.previewData, null);
    assert.equal(outcome.deactivateUnlisted, false);
    assert.deepEqual(outcome.emailApprovalState, createInitialEmailApprovalState());
    assert.equal(outcome.file, uploadedFile);
    assert.match(outcome.errorMsg, /preview/i);
  }
});

test('R-01: executeRosterImportSubmission trims preview_token before passing it to importRoster', async () => {
  const uploadedFile = { name: 'roster-trim.csv', size: 1024 };
  const previewData = buildPreviewPayload([], {
    preview_token: '  tok-trimmed-123  ',
    stats: {
      total_rows: 1,
      valid_count: 1,
      to_create_count: 1,
      to_update_count: 0,
      to_deactivate_count: 0,
      email_change_count: 0,
      error_count: 0,
    },
    preview: { to_create: [], to_update: [], to_deactivate: [], email_changes: [] },
  });
  const summary = computeEmailApprovalSummary({
    emailChanges: [],
    selectedEmailIds: [],
    applyEmailChanges: false,
    canApproveEmailChanges: false,
    stats: previewData.stats,
    importBlocked: false,
    deactivateUnlisted: false,
  });

  let receivedToken = null;
  const outcome = await executeRosterImportSubmission({
    file: uploadedFile,
    previewData,
    emailApprovalState: createInitialEmailApprovalState(),
    summary,
    deactivateUnlisted: false,
    isImportBlockedFlag: false,
    importRoster: async (_f, _d, _e, tokenArg) => {
      receivedToken = tokenArg;
      return { data: { created_count: 1 } };
    },
  });

  assert.equal(outcome.status, 'success');
  assert.equal(receivedToken, 'tok-trimmed-123');
});

test('R-01: buildRosterImportFormData includes preview_token across all import modes and omits blank tokens', () => {
  const file = new Blob(['Student ID,Email\n'], { type: 'text/csv' });

  // 1. Ordinary creation-only import
  const createForm = buildRosterImportFormData(file, false, null, 'tok-create');
  assert.equal(createForm.get('preview_token'), 'tok-create');
  assert.equal(createForm.get('deactivate_unlisted'), 'false');
  assert.equal(createForm.get('apply_email_changes'), null);
  assert.ok(createForm.get('file'));

  // 2. Ordinary profile-update import (trimmed token)
  const updateForm = buildRosterImportFormData(file, false, null, '  tok-update  ');
  assert.equal(updateForm.get('preview_token'), 'tok-update');
  assert.equal(updateForm.get('deactivate_unlisted'), 'false');

  // 3. Deactivation import
  const deactivateForm = buildRosterImportFormData(file, true, null, 'tok-deactivate');
  assert.equal(deactivateForm.get('preview_token'), 'tok-deactivate');
  assert.equal(deactivateForm.get('deactivate_unlisted'), 'true');

  // 4. Email-approval import
  const emailChanges = [
    {
      student_id: '2024-00001',
      current_email: 'old@university.edu.ph',
      new_email: 'new@university.edu.ph',
    },
  ];
  const emailForm = buildRosterImportFormData(
    file,
    false,
    {
      applyEmailChanges: true,
      reason: '  Registrar domain update  ',
      approvedEmailChanges: emailChanges,
      confirmed: true,
    },
    'tok-email'
  );
  assert.equal(emailForm.get('preview_token'), 'tok-email');
  assert.equal(emailForm.get('apply_email_changes'), 'true');
  assert.equal(emailForm.get('email_change_reason'), 'Registrar domain update');
  assert.deepEqual(JSON.parse(emailForm.get('approved_email_changes')), emailChanges);
  assert.equal(emailForm.get('email_changes_confirmed'), 'true');

  // 5. Fallback emailOptions.previewToken when 4th argument is omitted
  const fallbackForm = buildRosterImportFormData(file, false, {
    previewToken: '  tok-fallback  ',
    applyEmailChanges: false,
  });
  assert.equal(fallbackForm.get('preview_token'), 'tok-fallback');

  // 6. Blank / whitespace token is NOT appended
  const blankForm = buildRosterImportFormData(file, false, { previewToken: '   ' }, '   ');
  assert.equal(blankForm.get('preview_token'), null);
});

test('R-02: validateDeactivationCandidates and pagination handle 101 distinct candidates across 3 pages', () => {
  const candidates = buildDeactivationCandidates(101);
  const previewData = buildPreviewPayload([], {
    preview_token: 'tok-101',
    stats: {
      total_rows: 1,
      valid_count: 1,
      to_create_count: 1,
      to_update_count: 0,
      to_deactivate_count: 101,
      email_change_count: 0,
      error_count: 0,
    },
    preview: {
      to_create: [],
      to_update: [],
      to_deactivate: candidates,
      email_changes: [],
    },
  });

  const validation = validateDeactivationCandidates(previewData);
  assert.equal(validation.valid, true);
  assert.equal(validation.code, null);
  assert.equal(validation.reportedCount, 101);
  assert.equal(validation.uniqueCount, 101);
  assert.equal(validation.candidates.length, 101);

  const page1 = filterAndPaginateDeactivationCandidates(validation.candidates, '', 1, 50);
  const page2 = filterAndPaginateDeactivationCandidates(validation.candidates, '', 2, 50);
  const page3 = filterAndPaginateDeactivationCandidates(validation.candidates, '', 3, 50);

  assert.equal(page1.totalPages, 3);
  assert.equal(page1.paginatedItems.length, 50);
  assert.equal(page1.showingStart, 1);
  assert.equal(page1.showingEnd, 50);

  assert.equal(page2.paginatedItems.length, 50);
  assert.equal(page2.showingStart, 51);
  assert.equal(page2.showingEnd, 100);

  assert.equal(page3.paginatedItems.length, 1);
  assert.equal(page3.showingStart, 101);
  assert.equal(page3.showingEnd, 101);
  assert.equal(page3.paginatedItems[0].student_id, '2023-00101');

  const seenIds = new Set([
    ...page1.paginatedItems.map((c) => c.student_id),
    ...page2.paginatedItems.map((c) => c.student_id),
    ...page3.paginatedItems.map((c) => c.student_id),
  ]);
  assert.equal(seenIds.size, 101);
});

test('R-02: searching deactivation candidates finds student 101 while keeping full confirmation count and state intact', () => {
  const candidates = buildDeactivationCandidates(101);
  const previewData = buildPreviewPayload([], {
    preview_token: 'tok-101-search',
    stats: {
      total_rows: 1,
      valid_count: 1,
      to_create_count: 0,
      to_update_count: 0,
      to_deactivate_count: 101,
      email_change_count: 0,
      error_count: 0,
    },
    preview: {
      to_create: [],
      to_update: [],
      to_deactivate: candidates,
      email_changes: [],
    },
  });
  const approvalState = createInitialEmailApprovalState();
  const validation = validateDeactivationCandidates(previewData);

  const byName = filterAndPaginateDeactivationCandidates(
    validation.candidates,
    'Unlisted Student 00101',
    1,
    50
  );
  assert.equal(byName.filteredItems.length, 1);
  assert.equal(byName.paginatedItems[0].student_id, '2023-00101');

  const byId = filterAndPaginateDeactivationCandidates(
    validation.candidates,
    '2023-00101',
    2,
    50
  );
  assert.equal(byId.safePage, 1);
  assert.equal(byId.filteredItems.length, 1);
  assert.equal(byId.paginatedItems[0].name, 'Unlisted Student 00101');

  const noMatch = filterAndPaginateDeactivationCandidates(
    validation.candidates,
    'NO-SUCH-STUDENT',
    1,
    50
  );
  assert.deepEqual(noMatch.paginatedItems, []);
  assert.equal(noMatch.showingStart, 0);
  assert.equal(noMatch.showingEnd, 0);

  const summary = computeEmailApprovalSummary({
    emailChanges: [],
    selectedEmailIds: approvalState.selectedEmailIds,
    applyEmailChanges: approvalState.applyEmailChanges,
    canApproveEmailChanges: false,
    stats: previewData.stats,
    importBlocked: false,
    deactivateUnlisted: true,
    deactivationValidation: validation,
  });
  assert.equal(summary.canDeactivate, true);
  assert.equal(summary.deactivateCountOnConfirm, 101);
  assert.equal(previewData.preview_token, 'tok-101-search');
  assert.deepEqual(approvalState, createInitialEmailApprovalState());
});

test('R-02: validateDeactivationCandidates rejects incomplete, missing, malformed, and duplicate previews', () => {
  const cases = [
    {
      name: 'incomplete (101 reported, 100 shown)',
      expectedCode: 'incomplete',
      preview: buildPreviewPayload([], {
        stats: { to_deactivate_count: 101, error_count: 0, valid_count: 1 },
        preview: { to_deactivate: buildDeactivationCandidates(100), email_changes: [] },
      }),
    },
    {
      name: 'incomplete (101 reported, 1 shown)',
      expectedCode: 'incomplete',
      preview: buildPreviewPayload([], {
        stats: { to_deactivate_count: 101, error_count: 0, valid_count: 1 },
        preview: { to_deactivate: buildDeactivationCandidates(1), email_changes: [] },
      }),
    },
    {
      name: 'missing list (101 reported, undefined)',
      expectedCode: 'missing',
      preview: buildPreviewPayload([], {
        stats: { to_deactivate_count: 101, error_count: 0, valid_count: 1 },
        preview: { to_deactivate: undefined, email_changes: [] },
      }),
    },
    {
      name: 'malformed list (string)',
      expectedCode: 'malformed',
      preview: buildPreviewPayload([], {
        stats: { to_deactivate_count: 1, error_count: 0, valid_count: 1 },
        preview: { to_deactivate: 'invalid', email_changes: [] },
      }),
    },
    {
      name: 'malformed entry ([null])',
      expectedCode: 'malformed',
      preview: buildPreviewPayload([], {
        stats: { to_deactivate_count: 1, error_count: 0, valid_count: 1 },
        preview: { to_deactivate: [null], email_changes: [] },
      }),
    },
    {
      name: 'malformed entry ([{}])',
      expectedCode: 'malformed',
      preview: buildPreviewPayload([], {
        stats: { to_deactivate_count: 1, error_count: 0, valid_count: 1 },
        preview: { to_deactivate: [{}], email_changes: [] },
      }),
    },
    {
      name: 'malformed count (negative integer)',
      expectedCode: 'malformed',
      preview: buildPreviewPayload([], {
        stats: { to_deactivate_count: -1, error_count: 0, valid_count: 1 },
        preview: { to_deactivate: [], email_changes: [] },
      }),
    },
    {
      name: 'duplicate identities (101 items, 100 unique IDs)',
      expectedCode: 'duplicate',
      preview: buildPreviewPayload([], {
        stats: { to_deactivate_count: 101, error_count: 0, valid_count: 1 },
        preview: {
          to_deactivate: [
            ...buildDeactivationCandidates(100),
            {
              user_id: 1,
              student_id: '2023-00001',
              name: 'Duplicate Student',
              email: 'unlisted.00001@university.edu.ph',
            },
          ],
          email_changes: [],
        },
      }),
    },
  ];

  for (const tc of cases) {
    const validation = validateDeactivationCandidates(tc.preview);
    assert.equal(validation.valid, false, `${tc.name} must be invalid`);
    assert.equal(validation.code, tc.expectedCode, `${tc.name} code mismatch`);
    assert.ok(validation.reason.length > 0, `${tc.name} must include a reason`);

    const summary = computeEmailApprovalSummary({
      emailChanges: [],
      selectedEmailIds: [],
      applyEmailChanges: false,
      canApproveEmailChanges: false,
      stats: tc.preview.stats,
      importBlocked: false,
      deactivateUnlisted: true,
      deactivationValidation: validation,
    });
    assert.equal(summary.canDeactivate, false, `${tc.name} must disable canDeactivate`);
    assert.equal(summary.deactivationInvalid, true);
    assert.equal(summary.hasIncompleteDeactivationSelection, true);
    assert.equal(summary.deactivateCountOnConfirm, 0);
  }
});

test('R-02: executeRosterImportSubmission blocks deactivation submission on invalid preview without calling importRoster', async () => {
  const uploadedFile = { name: 'roster-bad-deactivate.csv', size: 1024 };
  const invalidPreviews = [
    buildPreviewPayload([], {
      preview_token: 'tok-inc',
      stats: { to_create_count: 1, to_deactivate_count: 101, error_count: 0, valid_count: 1 },
      preview: { to_deactivate: buildDeactivationCandidates(100), email_changes: [] },
    }),
    buildPreviewPayload([], {
      preview_token: 'tok-miss',
      stats: { to_create_count: 1, to_deactivate_count: 101, error_count: 0, valid_count: 1 },
      preview: { to_deactivate: undefined, email_changes: [] },
    }),
    buildPreviewPayload([], {
      preview_token: 'tok-mal',
      stats: { to_create_count: 1, to_deactivate_count: 1, error_count: 0, valid_count: 1 },
      preview: { to_deactivate: [{}], email_changes: [] },
    }),
    buildPreviewPayload([], {
      preview_token: 'tok-dup',
      stats: { to_create_count: 1, to_deactivate_count: 2, error_count: 0, valid_count: 1 },
      preview: {
        to_deactivate: [
          { user_id: 10, student_id: '2023-00010', name: 'A', email: 'a@u.edu' },
          { user_id: 10, student_id: '2023-00010', name: 'A', email: 'a@u.edu' },
        ],
        email_changes: [],
      },
    }),
  ];

  for (const previewData of invalidPreviews) {
    const deactivationValidation = validateDeactivationCandidates(previewData);
    const summary = computeEmailApprovalSummary({
      emailChanges: [],
      selectedEmailIds: [],
      applyEmailChanges: false,
      canApproveEmailChanges: false,
      stats: previewData.stats,
      importBlocked: false,
      deactivateUnlisted: true,
      deactivationValidation,
    });

    let called = false;
    const outcome = await executeRosterImportSubmission({
      file: uploadedFile,
      previewData,
      emailApprovalState: createInitialEmailApprovalState(),
      summary,
      deactivateUnlisted: true,
      isImportBlockedFlag: false,
      importRoster: async () => {
        called = true;
        return { data: {} };
      },
    });

    assert.equal(called, false);
    assert.equal(outcome.status, 'blocked');
    assert.equal(outcome.deactivateUnlisted, true);
    assert.equal(outcome.previewData, previewData);
    assert.equal(outcome.errorMsg, deactivationValidation.reason);
  }
});

test('CP-2.4.2 matrix: missing/null count or list is invalid and blocks deactivation, while deactivateUnlisted=false allows valid import', async () => {
  const uploadedFile = { name: 'roster-matrix-missing.csv', size: 1024 };
  const missingCases = [
    {
      name: 'count and list both missing',
      preview: buildPreviewPayload([], {
        preview_token: 'tok-missing-both',
        stats: { to_create_count: 1, error_count: 0, valid_count: 1 },
        preview: { email_changes: [] },
      }),
    },
    {
      name: 'count missing, list is []',
      preview: buildPreviewPayload([], {
        preview_token: 'tok-missing-count',
        stats: { to_create_count: 1, error_count: 0, valid_count: 1 },
        preview: { to_deactivate: [], email_changes: [] },
      }),
    },
    {
      name: 'count null, list is []',
      preview: buildPreviewPayload([], {
        preview_token: 'tok-null-count',
        stats: { to_create_count: 1, to_deactivate_count: null, error_count: 0, valid_count: 1 },
        preview: { to_deactivate: [], email_changes: [] },
      }),
    },
    {
      name: 'count is 0, list is missing',
      preview: buildPreviewPayload([], {
        preview_token: 'tok-zero-missing-list',
        stats: { to_create_count: 1, to_deactivate_count: 0, error_count: 0, valid_count: 1 },
        preview: { email_changes: [] },
      }),
    },
    {
      name: 'count is 0, list is null',
      preview: buildPreviewPayload([], {
        preview_token: 'tok-zero-null-list',
        stats: { to_create_count: 1, to_deactivate_count: 0, error_count: 0, valid_count: 1 },
        preview: { to_deactivate: null, email_changes: [] },
      }),
    },
  ];

  for (const tc of missingCases) {
    const validation = validateDeactivationCandidates(tc.preview);
    assert.equal(validation.valid, false, `${tc.name} must be invalid`);
    assert.equal(validation.code, 'missing', `${tc.name} must report code 'missing'`);

    const summaryOn = computeEmailApprovalSummary({
      emailChanges: [],
      selectedEmailIds: [],
      applyEmailChanges: false,
      canApproveEmailChanges: false,
      stats: tc.preview.stats,
      importBlocked: false,
      deactivateUnlisted: true,
      deactivationValidation: validation,
    });
    assert.equal(summaryOn.canDeactivate, false, `${tc.name} must set canDeactivate=false`);

    let calledOn = false;
    const outcomeOn = await executeRosterImportSubmission({
      file: uploadedFile,
      previewData: tc.preview,
      emailApprovalState: createInitialEmailApprovalState(),
      summary: summaryOn,
      deactivateUnlisted: true,
      isImportBlockedFlag: false,
      importRoster: async () => {
        calledOn = true;
        return { data: {} };
      },
    });
    assert.equal(calledOn, false, `${tc.name} must never call importRoster with deactivation on`);
    assert.equal(outcomeOn.status, 'blocked', `${tc.name} must block with deactivation on`);
    assert.equal(outcomeOn.errorMsg, validation.reason);
  }

  // Explicitly turning deactivateUnlisted off allows an otherwise valid import to proceed
  const bothMissingPreview = missingCases[0].preview;
  const bothMissingValidation = validateDeactivationCandidates(bothMissingPreview);
  const summaryOff = computeEmailApprovalSummary({
    emailChanges: [],
    selectedEmailIds: [],
    applyEmailChanges: false,
    canApproveEmailChanges: false,
    stats: bothMissingPreview.stats,
    importBlocked: false,
    deactivateUnlisted: false,
    deactivationValidation: bothMissingValidation,
  });
  let receivedArgs = null;
  const outcomeOff = await executeRosterImportSubmission({
    file: uploadedFile,
    previewData: bothMissingPreview,
    emailApprovalState: createInitialEmailApprovalState(),
    summary: summaryOff,
    deactivateUnlisted: false,
    isImportBlockedFlag: false,
    importRoster: async (fileArg, deactivateArg, _emailOptionsArg, tokenArg) => {
      receivedArgs = { fileArg, deactivateArg, tokenArg };
      return { data: { created_count: 1 } };
    },
  });
  assert.equal(outcomeOff.status, 'success');
  assert.deepEqual(receivedArgs, {
    fileArg: uploadedFile,
    deactivateArg: false,
    tokenArg: 'tok-missing-both',
  });
});

test('CP-2.4.2 matrix: count 0 with empty array [] is valid and allows deactivation', () => {
  const preview = buildPreviewPayload([], {
    preview_token: 'tok-empty-valid',
    stats: {
      total_rows: 1,
      valid_count: 1,
      to_create_count: 1,
      to_update_count: 0,
      to_deactivate_count: 0,
      email_change_count: 0,
      error_count: 0,
    },
    preview: {
      to_create: [],
      to_update: [],
      to_deactivate: [],
      email_changes: [],
    },
  });

  const validation = validateDeactivationCandidates(preview);
  assert.equal(validation.valid, true);
  assert.equal(validation.code, null);
  assert.equal(validation.reportedCount, 0);
  assert.equal(validation.uniqueCount, 0);
  assert.deepEqual(validation.candidates, []);

  const summary = computeEmailApprovalSummary({
    emailChanges: [],
    selectedEmailIds: [],
    applyEmailChanges: false,
    canApproveEmailChanges: false,
    stats: preview.stats,
    importBlocked: false,
    deactivateUnlisted: true,
    deactivationValidation: validation,
  });
  assert.equal(summary.canDeactivate, true);
  assert.equal(summary.deactivateCountOnConfirm, 0);
});

test('CP-2.4.2 matrix: invalid user_id values are rejected without fallback, user_id {} blocks importRoster, and deactivateUnlisted=false proceeds', async () => {
  const uploadedFile = { name: 'roster-matrix-userid.csv', size: 1024 };
  const badEntries = [
    { name: 'user_id is {}', entry: { user_id: {}, student_id: '2023-00001', email: 'a@u.edu' } },
    { name: 'user_id is numeric string', entry: { user_id: '42', student_id: '2023-00002', email: 'b@u.edu' } },
    { name: 'user_id is 0', entry: { user_id: 0, student_id: '2023-00003', email: 'c@u.edu' } },
    { name: 'user_id is negative', entry: { user_id: -1, student_id: '2023-00004', email: 'd@u.edu' } },
    { name: 'user_id is float', entry: { user_id: 1.5, student_id: '2023-00005', email: 'e@u.edu' } },
    { name: 'user_id is boolean', entry: { user_id: true, student_id: '2023-00006', email: 'f@u.edu' } },
    { name: 'user_id is NaN', entry: { user_id: Number.NaN, student_id: '2023-00007', email: 'g@u.edu' } },
    { name: 'user_id is Infinity', entry: { user_id: Number.POSITIVE_INFINITY, student_id: '2023-00008', email: 'h@u.edu' } },
    { name: 'user_id is unsafe integer', entry: { user_id: Number.MAX_SAFE_INTEGER + 1, student_id: '2023-00009', email: 'i@u.edu' } },
    { name: 'no user_id (student_id/email must not be used as fallback)', entry: { student_id: '2023-00010', email: 'j@u.edu' } },
  ];

  for (const tc of badEntries) {
    const preview = buildPreviewPayload([], {
      preview_token: 'tok-bad-uid',
      stats: { to_create_count: 1, to_deactivate_count: 1, error_count: 0, valid_count: 1 },
      preview: { to_deactivate: [tc.entry], email_changes: [] },
    });
    const validation = validateDeactivationCandidates(preview);
    assert.equal(validation.valid, false, `${tc.name} must be invalid`);
    assert.equal(validation.code, 'malformed', `${tc.name} must report code 'malformed'`);

    const summary = computeEmailApprovalSummary({
      emailChanges: [],
      selectedEmailIds: [],
      applyEmailChanges: false,
      canApproveEmailChanges: false,
      stats: preview.stats,
      importBlocked: false,
      deactivateUnlisted: true,
      deactivationValidation: validation,
    });
    assert.equal(summary.canDeactivate, false, `${tc.name} must set canDeactivate=false`);
  }

  // Explicit end-to-end check for user_id: {}
  const objectUidPreview = buildPreviewPayload([], {
    preview_token: 'tok-uid-obj',
    stats: { to_create_count: 1, to_deactivate_count: 1, error_count: 0, valid_count: 1 },
    preview: { to_deactivate: [{ user_id: {}, student_id: '2023-00001', email: 'a@u.edu' }], email_changes: [] },
  });
  const objectUidValidation = validateDeactivationCandidates(objectUidPreview);
  const summaryOn = computeEmailApprovalSummary({
    emailChanges: [],
    selectedEmailIds: [],
    applyEmailChanges: false,
    canApproveEmailChanges: false,
    stats: objectUidPreview.stats,
    importBlocked: false,
    deactivateUnlisted: true,
    deactivationValidation: objectUidValidation,
  });
  let calledOn = false;
  const outcomeOn = await executeRosterImportSubmission({
    file: uploadedFile,
    previewData: objectUidPreview,
    emailApprovalState: createInitialEmailApprovalState(),
    summary: summaryOn,
    deactivateUnlisted: true,
    isImportBlockedFlag: false,
    importRoster: async () => {
      calledOn = true;
      return { data: {} };
    },
  });
  assert.equal(calledOn, false);
  assert.equal(outcomeOn.status, 'blocked');

  // Explicitly turning deactivateUnlisted off allows an otherwise valid import to proceed
  const summaryOff = computeEmailApprovalSummary({
    emailChanges: [],
    selectedEmailIds: [],
    applyEmailChanges: false,
    canApproveEmailChanges: false,
    stats: objectUidPreview.stats,
    importBlocked: false,
    deactivateUnlisted: false,
    deactivationValidation: objectUidValidation,
  });
  let receivedArgs = null;
  const outcomeOff = await executeRosterImportSubmission({
    file: uploadedFile,
    previewData: objectUidPreview,
    emailApprovalState: createInitialEmailApprovalState(),
    summary: summaryOff,
    deactivateUnlisted: false,
    isImportBlockedFlag: false,
    importRoster: async (fileArg, deactivateArg, _emailOptionsArg, tokenArg) => {
      receivedArgs = { fileArg, deactivateArg, tokenArg };
      return { data: { created_count: 1 } };
    },
  });
  assert.equal(outcomeOff.status, 'success');
  assert.deepEqual(receivedArgs, {
    fileArg: uploadedFile,
    deactivateArg: false,
    tokenArg: 'tok-uid-obj',
  });
});

test('CP-2.4.2 matrix: valid count and distinct positive safe-integer user_ids allow executeRosterImportSubmission with deactivateUnlisted=true', async () => {
  const uploadedFile = { name: 'roster-matrix-valid.csv', size: 1024 };
  const candidates = buildDeactivationCandidates(3);
  const preview = buildPreviewPayload([], {
    preview_token: 'tok-valid-deactivate',
    stats: {
      total_rows: 1,
      valid_count: 1,
      to_create_count: 0,
      to_update_count: 0,
      to_deactivate_count: 3,
      email_change_count: 0,
      error_count: 0,
    },
    preview: {
      to_create: [],
      to_update: [],
      to_deactivate: candidates,
      email_changes: [],
    },
  });

  const validation = validateDeactivationCandidates(preview);
  assert.equal(validation.valid, true);
  assert.equal(validation.code, null);
  assert.equal(validation.reportedCount, 3);
  assert.equal(validation.uniqueCount, 3);

  const summary = computeEmailApprovalSummary({
    emailChanges: [],
    selectedEmailIds: [],
    applyEmailChanges: false,
    canApproveEmailChanges: false,
    stats: preview.stats,
    importBlocked: false,
    deactivateUnlisted: true,
    deactivationValidation: validation,
  });
  assert.equal(summary.canDeactivate, true);
  assert.equal(summary.deactivateCountOnConfirm, 3);

  let receivedArgs = null;
  const outcome = await executeRosterImportSubmission({
    file: uploadedFile,
    previewData: preview,
    emailApprovalState: createInitialEmailApprovalState(),
    summary,
    deactivateUnlisted: true,
    isImportBlockedFlag: false,
    importRoster: async (fileArg, deactivateArg, _emailOptionsArg, tokenArg) => {
      receivedArgs = { fileArg, deactivateArg, tokenArg };
      return { data: { deactivated_count: 3 } };
    },
  });

  assert.equal(outcome.status, 'success');
  assert.deepEqual(receivedArgs, {
    fileArg: uploadedFile,
    deactivateArg: true,
    tokenArg: 'tok-valid-deactivate',
  });
});

test('CP-2.4.2 matrix: malformed to_deactivate_count values are rejected and block deactivation', () => {
  const badCounts = [-1, 1.5, '2', true, Number.NaN, Number.POSITIVE_INFINITY, {}];
  for (const badCount of badCounts) {
    const preview = buildPreviewPayload([], {
      preview_token: 'tok-bad-count',
      stats: { to_create_count: 1, to_deactivate_count: badCount, error_count: 0, valid_count: 1 },
      preview: { to_deactivate: [], email_changes: [] },
    });
    const validation = validateDeactivationCandidates(preview);
    assert.equal(validation.valid, false, `count=${String(badCount)} must be invalid`);
    assert.equal(validation.code, 'malformed', `count=${String(badCount)} must report code 'malformed'`);

    const summary = computeEmailApprovalSummary({
      emailChanges: [],
      selectedEmailIds: [],
      applyEmailChanges: false,
      canApproveEmailChanges: false,
      stats: preview.stats,
      importBlocked: false,
      deactivateUnlisted: true,
      deactivationValidation: validation,
    });
    assert.equal(summary.canDeactivate, false);
  }
});

test('CP-2.4.2 display: getDeactivationDisplayState renders safe labels and gates warnings and empty states', () => {
  // Malformed object count with empty candidate list
  const malformedPreview = buildPreviewPayload([], {
    preview_token: 'tok-malformed-obj-count',
    stats: {
      total_rows: 1,
      valid_count: 1,
      to_create_count: 1,
      to_update_count: 0,
      to_deactivate_count: {},
      email_change_count: 0,
      error_count: 0,
    },
    preview: { to_create: [], to_update: [], to_deactivate: [], email_changes: [] },
  });
  const malformedDisplay = getDeactivationDisplayState(
    validateDeactivationCandidates(malformedPreview)
  );
  assert.equal(malformedDisplay.isValid, false);
  assert.equal(malformedDisplay.reportedCount, null);
  assert.equal(malformedDisplay.countLabel, 'Unavailable');
  assert.equal(typeof malformedDisplay.countLabel, 'string');
  assert.equal(malformedDisplay.showWarning, true);
  assert.ok(malformedDisplay.warningMessage.length > 0);
  assert.equal(malformedDisplay.showEmptyAllPresent, false);

  // Valid zero-unlisted preview
  const zeroPreview = buildPreviewPayload([], {
    preview_token: 'tok-zero-valid',
    stats: {
      total_rows: 1,
      valid_count: 1,
      to_create_count: 1,
      to_update_count: 0,
      to_deactivate_count: 0,
      email_change_count: 0,
      error_count: 0,
    },
    preview: { to_create: [], to_update: [], to_deactivate: [], email_changes: [] },
  });
  const zeroDisplay = getDeactivationDisplayState(validateDeactivationCandidates(zeroPreview));
  assert.equal(zeroDisplay.isValid, true);
  assert.equal(zeroDisplay.reportedCount, 0);
  assert.equal(zeroDisplay.countLabel, '0');
  assert.equal(zeroDisplay.showWarning, false);
  assert.equal(zeroDisplay.warningMessage, '');
  assert.equal(zeroDisplay.showEmptyAllPresent, true);

  // Valid 101-candidate preview
  const full101Preview = buildPreviewPayload([], {
    preview_token: 'tok-101-valid',
    stats: {
      total_rows: 1,
      valid_count: 1,
      to_create_count: 0,
      to_update_count: 0,
      to_deactivate_count: 101,
      email_change_count: 0,
      error_count: 0,
    },
    preview: {
      to_create: [],
      to_update: [],
      to_deactivate: buildDeactivationCandidates(101),
      email_changes: [],
    },
  });
  const full101Display = getDeactivationDisplayState(
    validateDeactivationCandidates(full101Preview)
  );
  assert.equal(full101Display.isValid, true);
  assert.equal(full101Display.reportedCount, 101);
  assert.equal(full101Display.countLabel, '101');
  assert.equal(full101Display.showWarning, false);
  assert.equal(full101Display.warningMessage, '');
  assert.equal(full101Display.showEmptyAllPresent, false);

  // Incomplete 100/101 preview
  const incompletePreview = buildPreviewPayload([], {
    preview_token: 'tok-100-of-101',
    stats: {
      total_rows: 1,
      valid_count: 1,
      to_create_count: 0,
      to_update_count: 0,
      to_deactivate_count: 101,
      email_change_count: 0,
      error_count: 0,
    },
    preview: {
      to_create: [],
      to_update: [],
      to_deactivate: buildDeactivationCandidates(100),
      email_changes: [],
    },
  });
  const incompleteDisplay = getDeactivationDisplayState(
    validateDeactivationCandidates(incompletePreview)
  );
  assert.equal(incompleteDisplay.isValid, false);
  assert.equal(incompleteDisplay.reportedCount, null);
  assert.equal(incompleteDisplay.countLabel, 'Unavailable');
  assert.equal(incompleteDisplay.showWarning, true);
  assert.ok(incompleteDisplay.warningMessage.length > 0);
  assert.equal(incompleteDisplay.showEmptyAllPresent, false);

  // Missing validation input falls back to default unavailable warning message
  const fallbackDisplay = getDeactivationDisplayState(null);
  assert.equal(fallbackDisplay.isValid, false);
  assert.equal(fallbackDisplay.reportedCount, null);
  assert.equal(fallbackDisplay.countLabel, 'Unavailable');
  assert.equal(fallbackDisplay.showWarning, true);
  assert.equal(
    fallbackDisplay.warningMessage,
    'Deactivation preview is unavailable. Preview the roster again before deactivating students.'
  );
  assert.equal(fallbackDisplay.showEmptyAllPresent, false);
});

test('CP-2.4.2 display: RosterSyncModal wires deactivationDisplay and removes raw to_deactivate_count references', () => {
  const modalPath = new URL('../components/RosterSyncModal.jsx', import.meta.url);
  const source = readFileSync(modalPath, 'utf8');

  assert.equal(
    source.includes('previewData.stats?.to_deactivate_count'),
    false,
    'RosterSyncModal.jsx must not read raw previewData.stats?.to_deactivate_count'
  );

  const countLabelMatches = source.match(/\{deactivationDisplay\.countLabel\}/g) || [];
  assert.ok(
    countLabelMatches.length >= 2,
    `Expected {deactivationDisplay.countLabel} in summary card and tab badge, found ${countLabelMatches.length}`
  );

  assert.match(
    source,
    /\{deactivationDisplay\.showEmptyAllPresent \? \(\s*<div className="admin-roster-empty">\s*All registered students in the database are present in this uploaded roster\./,
    'All-present empty state must be gated on deactivationDisplay.showEmptyAllPresent'
  );

  assert.match(
    source,
    /\{deactivationDisplay\.showWarning && \(\s*<div className="admin-roster-notice admin-roster-notice--warning mb-3" role="alert">[\s\S]*?<span>\{deactivationDisplay\.warningMessage\}<\/span>/,
    'Deactivation warning alert must be gated on deactivationDisplay.showWarning and render warningMessage'
  );

  assert.match(
    source,
    /deactivationDisplay\.isValid\s*\?\s*`\$\{totalDeactivateCount\} Unlisted Total`\s*:\s*'Unlisted Count Unavailable'/,
    'Toolbar badge must render Unlisted Count Unavailable when preview is invalid'
  );

  assert.match(
    source,
    /deactivationPagination\.trimmedQuery && deactivationDisplay\.isValid\s*\?\s*` matching \(\$\{totalDeactivateCount\} total\)`/,
    'Pagination footer matching total must be gated on deactivationDisplay.isValid'
  );
});

test('CP-2.4.2 display: malformed object to_deactivate_count blocks import when deactivation is on and proceeds when turned off', async () => {
  const uploadedFile = { name: 'roster-obj-count.csv', size: 1024 };
  const preview = buildPreviewPayload([], {
    preview_token: 'tok-obj-count',
    stats: {
      total_rows: 1,
      valid_count: 1,
      to_create_count: 1,
      to_update_count: 0,
      to_deactivate_count: {},
      email_change_count: 0,
      error_count: 0,
    },
    preview: {
      to_create: [],
      to_update: [],
      to_deactivate: [],
      email_changes: [],
    },
  });

  const validation = validateDeactivationCandidates(preview);
  const summaryOn = computeEmailApprovalSummary({
    emailChanges: [],
    selectedEmailIds: [],
    applyEmailChanges: false,
    canApproveEmailChanges: false,
    stats: preview.stats,
    importBlocked: false,
    deactivateUnlisted: true,
    deactivationValidation: validation,
  });
  assert.equal(summaryOn.canDeactivate, false);
  assert.equal(summaryOn.deactivateCountOnConfirm, 0);

  let calledOn = false;
  const outcomeOn = await executeRosterImportSubmission({
    file: uploadedFile,
    previewData: preview,
    emailApprovalState: createInitialEmailApprovalState(),
    summary: summaryOn,
    deactivateUnlisted: true,
    isImportBlockedFlag: false,
    importRoster: async () => {
      calledOn = true;
      return { data: {} };
    },
  });
  assert.equal(calledOn, false);
  assert.equal(outcomeOn.status, 'blocked');
  assert.equal(outcomeOn.errorMsg, validation.reason);

  const summaryOff = computeEmailApprovalSummary({
    emailChanges: [],
    selectedEmailIds: [],
    applyEmailChanges: false,
    canApproveEmailChanges: false,
    stats: preview.stats,
    importBlocked: false,
    deactivateUnlisted: false,
    deactivationValidation: validation,
  });
  let receivedArgs = null;
  const outcomeOff = await executeRosterImportSubmission({
    file: uploadedFile,
    previewData: preview,
    emailApprovalState: createInitialEmailApprovalState(),
    summary: summaryOff,
    deactivateUnlisted: false,
    isImportBlockedFlag: false,
    importRoster: async (fileArg, deactivateArg, _emailOptionsArg, tokenArg) => {
      receivedArgs = { fileArg, deactivateArg, tokenArg };
      return { data: { created_count: 1 } };
    },
  });
  assert.equal(outcomeOff.status, 'success');
  assert.deepEqual(receivedArgs, {
    fileArg: uploadedFile,
    deactivateArg: false,
    tokenArg: 'tok-obj-count',
  });
});
