/**
 * Pure state-transition and summary helpers for controlled bulk email-change
 * approval during Student Roster Synchronization.
 *
 * Shared by RosterSyncModal, RosterEmailChangesPanel, and node:test unit tests
 * as the single source of truth for F-05 state resets and stale-preview detection.
 */

export const DEFAULT_EMAIL_CHANGES_PAGE_SIZE = 50;

export const hasUsablePreviewToken = (previewData) =>
  typeof previewData?.preview_token === 'string' &&
  previewData.preview_token.trim().length > 0;

export const buildRosterImportFormData = (
  file,
  deactivateUnlisted = false,
  emailOptions = null,
  previewToken = null
) => {
  const formData = new FormData();
  formData.append('file', file);
  formData.append('deactivate_unlisted', String(Boolean(deactivateUnlisted)));
  const token =
    typeof previewToken === 'string' && previewToken.trim()
      ? previewToken.trim()
      : typeof emailOptions?.previewToken === 'string' && emailOptions.previewToken.trim()
        ? emailOptions.previewToken.trim()
        : '';
  if (token) {
    formData.append('preview_token', token);
  }
  if (emailOptions?.applyEmailChanges) {
    formData.append('apply_email_changes', 'true');
    formData.append(
      'email_change_reason',
      typeof emailOptions.reason === 'string' ? emailOptions.reason.trim() : ''
    );
    formData.append(
      'approved_email_changes',
      JSON.stringify(
        Array.isArray(emailOptions.approvedEmailChanges)
          ? emailOptions.approvedEmailChanges
          : []
      )
    );
    formData.append(
      'email_changes_confirmed',
      emailOptions.confirmed ? 'true' : 'false'
    );
  }
  return formData;
};

export const validateDeactivationCandidates = (previewData) => {
  const rawCount = previewData?.stats?.to_deactivate_count;
  if (rawCount === undefined || rawCount === null) {
    return {
      valid: false,
      code: 'missing',
      reportedCount: 0,
      uniqueCount: 0,
      candidates: [],
      reason:
        'The deactivation count is missing from this preview. Preview the roster again before deactivating students.',
    };
  }

  if (typeof rawCount !== 'number' || !Number.isInteger(rawCount) || rawCount < 0) {
    return {
      valid: false,
      code: 'malformed',
      reportedCount: 0,
      uniqueCount: 0,
      candidates: [],
      reason:
        'The deactivation count in this preview is malformed. Preview the roster again before deactivating students.',
    };
  }

  const reportedCount = rawCount;
  const rawList = previewData?.preview?.to_deactivate;

  if (rawList === undefined || rawList === null) {
    return {
      valid: false,
      code: 'missing',
      reportedCount,
      uniqueCount: 0,
      candidates: [],
      reason:
        'The deactivation candidate list is missing from this preview. Preview the roster again before deactivating students.',
    };
  }

  if (!Array.isArray(rawList)) {
    return {
      valid: false,
      code: 'malformed',
      reportedCount,
      uniqueCount: 0,
      candidates: [],
      reason:
        'The deactivation candidate list is malformed. Preview the roster again before deactivating students.',
    };
  }

  const seenIds = new Set();
  const candidates = [];

  for (const entry of rawList) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      return {
        valid: false,
        code: 'malformed',
        reportedCount,
        uniqueCount: seenIds.size,
        candidates,
        reason:
          'The deactivation candidate list contains a malformed entry. Preview the roster again before deactivating students.',
      };
    }

    const userId = entry.user_id;
    if (typeof userId !== 'number' || !Number.isSafeInteger(userId) || userId <= 0) {
      return {
        valid: false,
        code: 'malformed',
        reportedCount,
        uniqueCount: seenIds.size,
        candidates,
        reason:
          'The deactivation candidate list contains an entry without a valid identity. Preview the roster again before deactivating students.',
      };
    }

    if (seenIds.has(userId)) {
      return {
        valid: false,
        code: 'duplicate',
        reportedCount,
        uniqueCount: seenIds.size,
        candidates,
        reason:
          'The deactivation preview contains duplicate deactivation candidates. Preview the roster again before deactivating students.',
      };
    }

    seenIds.add(userId);
    candidates.push(entry);
  }

  if (seenIds.size !== reportedCount) {
    return {
      valid: false,
      code: 'incomplete',
      reportedCount,
      uniqueCount: seenIds.size,
      candidates,
      reason: `Deactivation preview is incomplete (${seenIds.size} of ${reportedCount} candidate identities shown). Preview the roster again before deactivating students.`,
    };
  }

  return {
    valid: true,
    code: null,
    reportedCount,
    uniqueCount: seenIds.size,
    candidates: rawList,
    reason: '',
  };
};

export const getDeactivationDisplayState = (deactivationValidation) => {
  const isValid = Boolean(deactivationValidation?.valid);
  const reportedCount = isValid ? deactivationValidation.reportedCount : null;
  const countLabel = isValid ? String(deactivationValidation.reportedCount) : 'Unavailable';
  const showEmptyAllPresent = Boolean(
    isValid &&
      deactivationValidation.reportedCount === 0 &&
      Array.isArray(deactivationValidation.candidates) &&
      deactivationValidation.candidates.length === 0
  );
  const showWarning = !isValid;
  const warningMessage = isValid
    ? ''
    : deactivationValidation?.reason ||
      'Deactivation preview is unavailable. Preview the roster again before deactivating students.';

  return {
    isValid,
    reportedCount,
    countLabel,
    showEmptyAllPresent,
    showWarning,
    warningMessage,
  };
};

const paginateList = (filteredItems, currentPage = 1, pageSize = DEFAULT_EMAIL_CHANGES_PAGE_SIZE) => {
  const normalizedPageSize = Number.isFinite(pageSize) ? Math.floor(pageSize) : 0;
  const safePageSize =
    normalizedPageSize >= 1 ? normalizedPageSize : DEFAULT_EMAIL_CHANGES_PAGE_SIZE;
  const totalPages = Math.max(1, Math.ceil(filteredItems.length / safePageSize));
  const requestedPage = Number.isFinite(currentPage) ? Math.floor(currentPage) : 1;
  const safePage = Math.min(Math.max(1, requestedPage), totalPages);
  const startIndex = (safePage - 1) * safePageSize;
  const paginatedItems = filteredItems.slice(startIndex, startIndex + safePageSize);
  const showingStart = filteredItems.length === 0 ? 0 : startIndex + 1;
  const showingEnd = Math.min(startIndex + safePageSize, filteredItems.length);

  return {
    filteredItems,
    paginatedItems,
    totalPages,
    safePage,
    startIndex,
    showingStart,
    showingEnd,
  };
};

export const createInitialEmailApprovalState = () => ({
  selectedEmailIds: [],
  applyEmailChanges: false,
  emailChangeReason: '',
  isConfirmStep: false,
  emailChangesConfirmed: false,
});

export const toggleApplyEmailChangesState = (state, checked) => {
  if (!checked) {
    return createInitialEmailApprovalState();
  }
  const base = state || createInitialEmailApprovalState();
  return {
    ...base,
    applyEmailChanges: true,
    isConfirmStep: false,
    emailChangesConfirmed: false,
  };
};

export const toggleEmailSelectionState = (state, studentId, emailChanges) => {
  const base = state || createInitialEmailApprovalState();
  const list = Array.isArray(emailChanges) ? emailChanges : [];
  const target = list.find((item) => item?.student_id === studentId);
  if (!target || !target.eligible) {
    return state;
  }

  const exists = base.selectedEmailIds.includes(studentId);
  const next = exists
    ? base.selectedEmailIds.filter((id) => id !== studentId)
    : [...base.selectedEmailIds, studentId];

  if (next.length === 0) {
    return createInitialEmailApprovalState();
  }

  if (!exists) {
    return {
      ...base,
      selectedEmailIds: next,
      applyEmailChanges: true,
      isConfirmStep: false,
      emailChangesConfirmed: false,
    };
  }

  return {
    ...base,
    selectedEmailIds: next,
    isConfirmStep: false,
    emailChangesConfirmed: false,
  };
};

export const toggleAllEligibleEmailsState = (state, selectAll, emailChanges) => {
  if (!selectAll) {
    return createInitialEmailApprovalState();
  }

  const base = state || createInitialEmailApprovalState();
  const list = Array.isArray(emailChanges) ? emailChanges : [];
  const allEligibleIds = Array.from(
    new Set(
      list
        .filter((item) => Boolean(item?.eligible))
        .map((item) => item.student_id)
    )
  );

  return {
    ...base,
    selectedEmailIds: allEligibleIds,
    applyEmailChanges: allEligibleIds.length > 0,
    isConfirmStep: false,
    emailChangesConfirmed: false,
  };
};

export const computeEmailApprovalSummary = ({
  emailChanges = [],
  selectedEmailIds = [],
  applyEmailChanges = false,
  canApproveEmailChanges = false,
  stats = null,
  importBlocked = false,
  deactivateUnlisted = false,
  deactivationValidation = null,
} = {}) => {
  const items = Array.isArray(emailChanges) ? emailChanges : [];
  const selectedSet =
    selectedEmailIds instanceof Set
      ? selectedEmailIds
      : new Set(Array.isArray(selectedEmailIds) ? selectedEmailIds : []);

  const emailChangeCount = stats?.email_change_count ?? items.length;
  const selectedEmailChanges = items.filter(
    (item) => Boolean(item?.eligible) && selectedSet.has(item.student_id)
  );

  const approvedCount =
    canApproveEmailChanges && applyEmailChanges ? selectedEmailChanges.length : 0;
  const unapprovedEmailCount = Math.max(0, emailChangeCount - approvedCount);

  const deactivationInvalid = Boolean(
    deactivationValidation && !deactivationValidation.valid
  );
  const deactivationBlockedReason = deactivationInvalid
    ? deactivationValidation.reason
    : '';
  const hasIncompleteDeactivationSelection = Boolean(
    deactivateUnlisted && deactivationInvalid
  );

  const canDeactivate = Boolean(
    !importBlocked &&
      stats?.error_count === 0 &&
      unapprovedEmailCount === 0 &&
      !deactivationInvalid
  );

  const skippedProfileUpdateCount = items.filter(
    (item) =>
      (!canApproveEmailChanges ||
        !applyEmailChanges ||
        !selectedSet.has(item?.student_id) ||
        !item?.eligible) &&
      Boolean(item?.has_profile_changes)
  ).length;

  const effectiveProfileUpdates = Math.max(
    0,
    (stats?.to_update_count || 0) - skippedProfileUpdateCount
  );

  const deactivateCountOnConfirm =
    canDeactivate && Boolean(deactivateUnlisted)
      ? deactivationValidation
        ? deactivationValidation.valid
          ? deactivationValidation.reportedCount
          : 0
        : (stats?.to_deactivate_count || 0)
      : 0;

  const hasPermittedOperation =
    (stats?.to_create_count || 0) > 0 ||
    effectiveProfileUpdates > 0 ||
    approvedCount > 0 ||
    deactivateCountOnConfirm > 0;

  const noPermittedOperations = emailChangeCount > 0 && !hasPermittedOperation;
  const emailApprovalActive = Boolean(
    canApproveEmailChanges && applyEmailChanges && approvedCount > 0
  );
  const emailSelectionPending = Boolean(
    canApproveEmailChanges &&
      emailChangeCount > 0 &&
      applyEmailChanges &&
      approvedCount === 0
  );

  return {
    emailChangeCount,
    selectedEmailChanges,
    approvedCount,
    unapprovedEmailCount,
    canDeactivate,
    deactivationInvalid,
    deactivationBlockedReason,
    hasIncompleteDeactivationSelection,
    skippedProfileUpdateCount,
    effectiveProfileUpdates,
    hasPermittedOperation,
    noPermittedOperations,
    emailApprovalActive,
    emailSelectionPending,
    deactivateCountOnConfirm,
  };
};

export const isRosterImportBlocked = (preview) =>
  Boolean(preview?.import_blocked || (preview?.stats?.valid_count ?? 0) <= 0);

export const selectDefaultPreviewTab = (data, isAdmin = false) => {
  const nextCanApprove = Boolean(isAdmin && data?.can_approve_email_changes);
  const nextEmailCount =
    data?.stats?.email_change_count ?? data?.preview?.email_changes?.length ?? 0;

  if (isRosterImportBlocked(data)) {
    return 'errors';
  }
  if (nextEmailCount > 0 && nextCanApprove) {
    return 'email_changes';
  }
  if ((data?.stats?.to_create_count || 0) > 0) {
    return 'create';
  }
  if ((data?.stats?.to_update_count || 0) > 0) {
    return 'update';
  }
  if ((data?.stats?.error_count || 0) > 0) {
    return 'errors';
  }
  return 'create';
};

export const isStalePreviewResponse = (status, responseData) =>
  status === 409 || responseData?.code === 'roster_preview_stale';

export const executeRosterPreviewAnalysis = async ({
  file,
  isAdmin = false,
  previewRoster,
} = {}) => {
  if (!file) {
    return {
      status: 'validation_error',
      errorMsg: 'Please choose a file to analyze.',
    };
  }

  try {
    const res = await previewRoster(file);
    const data = res?.data;
    return {
      status: 'success',
      previewData: data,
      deactivateUnlisted: false,
      emailApprovalState: createInitialEmailApprovalState(),
      activeTab: selectDefaultPreviewTab(data, isAdmin),
      errorMsg: '',
    };
  } catch (err) {
    const respData = err?.response?.data;
    const msg =
      respData?.error ||
      respData?.detail ||
      err?.message ||
      'Failed to analyze roster file.';
    return {
      status: 'error',
      previewData: null,
      deactivateUnlisted: false,
      emailApprovalState: createInitialEmailApprovalState(),
      file,
      errorMsg: msg,
    };
  }
};

export const executeRosterImportSubmission = async ({
  file,
  previewData,
  emailApprovalState,
  summary,
  deactivateUnlisted = false,
  isImportBlockedFlag,
  reasonMissing = false,
  reasonTooLong = false,
  trimmedReason,
  importRoster,
} = {}) => {
  const blocked =
    typeof isImportBlockedFlag === 'boolean'
      ? isImportBlockedFlag
      : isRosterImportBlocked(previewData);
  const approvalState = emailApprovalState || createInitialEmailApprovalState();
  const resolvedTrimmedReason =
    typeof trimmedReason === 'string'
      ? trimmedReason
      : String(approvalState.emailChangeReason || '').trim();

  if (
    !file ||
    !previewData ||
    blocked ||
    !summary ||
    summary.noPermittedOperations ||
    summary.emailSelectionPending
  ) {
    return { status: 'blocked' };
  }

  if (
    summary.emailApprovalActive &&
    (
      !approvalState.isConfirmStep ||
      !approvalState.emailChangesConfirmed ||
      reasonMissing ||
      reasonTooLong
    )
  ) {
    return { status: 'blocked' };
  }

  if (!hasUsablePreviewToken(previewData)) {
    return {
      status: 'stale',
      previewData: null,
      deactivateUnlisted: false,
      emailApprovalState: createInitialEmailApprovalState(),
      file,
      errorMsg:
        'A current roster preview is required before syncing. Please preview the roster again before continuing.',
    };
  }

  if (deactivateUnlisted) {
    const deactivationCheck = validateDeactivationCandidates(previewData);
    if (!deactivationCheck.valid) {
      return {
        status: 'blocked',
        errorMsg: deactivationCheck.reason,
        previewData,
        deactivateUnlisted: true,
        emailApprovalState: approvalState,
        file,
      };
    }
    if (summary.deactivationBlockedReason) {
      return {
        status: 'blocked',
        errorMsg: summary.deactivationBlockedReason,
        previewData,
        deactivateUnlisted: true,
        emailApprovalState: approvalState,
        file,
      };
    }
  }

  const emailOptions = summary.emailApprovalActive
    ? {
        applyEmailChanges: true,
        reason: resolvedTrimmedReason,
        approvedEmailChanges: (summary.selectedEmailChanges || []).map((item) => ({
          student_id: item.student_id,
          current_email: item.current_email,
          new_email: item.new_email,
        })),
        confirmed: Boolean(approvalState.emailChangesConfirmed),
      }
    : null;

  try {
    const res = await importRoster(
      file,
      Boolean(summary.canDeactivate && deactivateUnlisted),
      emailOptions,
      previewData.preview_token.trim()
    );
    return {
      status: 'success',
      syncResult: res?.data,
      previewData: null,
      deactivateUnlisted: false,
      emailApprovalState: createInitialEmailApprovalState(),
      file,
      errorMsg: '',
    };
  } catch (err) {
    const status = err?.response?.status;
    const respData = err?.response?.data;
    const msg =
      respData?.error ||
      respData?.detail ||
      err?.message ||
      'Failed to execute roster import.';
    const isStale = isStalePreviewResponse(status, respData);
    if (isStale || status === 400) {
      const mentionsPreview = /preview/i.test(msg);
      const errorMsg =
        isStale || mentionsPreview
          ? msg
          : `${msg} Choose a corrected file or preview this file again before syncing.`;
      return {
        status: isStale ? 'stale' : 'bad_request',
        previewData: null,
        deactivateUnlisted: false,
        emailApprovalState: createInitialEmailApprovalState(),
        file,
        errorMsg,
      };
    }

    return {
      status: 'error',
      previewData,
      deactivateUnlisted: Boolean(deactivateUnlisted),
      emailApprovalState: {
        ...approvalState,
        emailChangesConfirmed: false,
      },
      file,
      errorMsg: msg,
    };
  }
};

export const filterAndPaginateEmailChanges = (
  emailChanges,
  filterQuery = '',
  currentPage = 1,
  pageSize = DEFAULT_EMAIL_CHANGES_PAGE_SIZE
) => {
  const items = Array.isArray(emailChanges) ? emailChanges : [];
  const trimmedQuery =
    typeof filterQuery === 'string' ? filterQuery.trim().toLowerCase() : '';

  const filteredItems = !trimmedQuery
    ? items
    : items.filter((item) => {
        const studentId = String(item?.student_id || '').toLowerCase();
        const name = String(item?.name || '').toLowerCase();
        const currentEmail = String(item?.current_email || '').toLowerCase();
        const newEmail = String(item?.new_email || '').toLowerCase();
        return (
          studentId.includes(trimmedQuery) ||
          name.includes(trimmedQuery) ||
          currentEmail.includes(trimmedQuery) ||
          newEmail.includes(trimmedQuery)
        );
      });

  return {
    trimmedQuery,
    ...paginateList(filteredItems, currentPage, pageSize),
  };
};

export const filterAndPaginateDeactivationCandidates = (
  candidates,
  filterQuery = '',
  currentPage = 1,
  pageSize = DEFAULT_EMAIL_CHANGES_PAGE_SIZE
) => {
  const items = Array.isArray(candidates) ? candidates : [];
  const trimmedQuery =
    typeof filterQuery === 'string' ? filterQuery.trim().toLowerCase() : '';

  const filteredItems = !trimmedQuery
    ? items
    : items.filter((item) => {
        const name = typeof item?.name === 'string' ? item.name.toLowerCase() : '';
        const studentId =
          typeof item?.student_id === 'string'
            ? item.student_id.toLowerCase()
            : item?.student_id !== undefined && item?.student_id !== null
              ? String(item.student_id).toLowerCase()
              : '';
        return name.includes(trimmedQuery) || studentId.includes(trimmedQuery);
      });

  return {
    trimmedQuery,
    ...paginateList(filteredItems, currentPage, pageSize),
  };
};
