/**
 * RosterSyncModal.jsx
 * Enterprise Student Roster Synchronization Modal with Drag-and-Drop,
 * In-Memory Pre-Import Validation, Field Diff Inspection, Controlled Bulk Email Approval,
 * and Atomic Execution.
 */

import React, { useMemo, useRef, useState } from 'react';
import { Modal, Button, Icon, LoadingSpinner } from '../../../components/common';
import { authService } from '../../../services';
import { useAuth } from '../../../hooks/useAuth';
import { RosterEmailChangesPanel } from './RosterEmailChangesPanel';
import {
  DEFAULT_EMAIL_CHANGES_PAGE_SIZE,
  computeEmailApprovalSummary,
  createInitialEmailApprovalState,
  executeRosterImportSubmission,
  executeRosterPreviewAnalysis,
  filterAndPaginateDeactivationCandidates,
  getDeactivationDisplayState,
  hasUsablePreviewToken,
  isRosterImportBlocked,
  toggleAllEligibleEmailsState,
  toggleApplyEmailChangesState,
  toggleEmailSelectionState,
  validateDeactivationCandidates,
} from '../utils/rosterEmailApprovalState';
import '../styles/admin-users.css';

const SAMPLE_CSV_CONTENT = `Student ID,Email,First Name,Last Name,Course,Year Level,Section
2024-10001,john.doe@university.edu.ph,John,Doe,BSCS,1st Year,A
2024-10002,jane.smith@university.edu.ph,Jane,Smith,BSCS,2nd Year,B
2024-10003,robert.tan@university.edu.ph,Robert,Tan,BSIT,3rd Year,A
2024-10004,maria.santos@university.edu.ph,Maria,Santos,BSIT,4th Year,C
`;

const MAX_REASON_LENGTH = 250;

export const RosterSyncModal = ({ isOpen, onClose, onSuccess }) => {
  const { isAdmin } = useAuth();

  const [file, setFile] = useState(null);
  const [isDragging, setIsDragging] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [previewData, setPreviewData] = useState(null);
  const [previewNonce, setPreviewNonce] = useState(0);
  const [activeTab, setActiveTab] = useState('create'); // 'create' | 'update' | 'email_changes' | 'deactivate' | 'errors'
  const [deactivateUnlisted, setDeactivateUnlisted] = useState(false);
  const [deactivateFilterQuery, setDeactivateFilterQuery] = useState('');
  const [deactivatePage, setDeactivatePage] = useState(1);
  const [syncResult, setSyncResult] = useState(null);

  // Controlled bulk email-change approval state
  const [emailApprovalState, setEmailApprovalState] = useState(createInitialEmailApprovalState);
  const {
    selectedEmailIds,
    applyEmailChanges,
    emailChangeReason,
    isConfirmStep,
    emailChangesConfirmed,
  } = emailApprovalState;

  const fileInputRef = useRef(null);
  const submittingRef = useRef(false);

  const canApproveEmailChanges = Boolean(isAdmin && previewData?.can_approve_email_changes);
  const emailChanges = useMemo(
    () => (Array.isArray(previewData?.preview?.email_changes) ? previewData.preview.email_changes : []),
    [previewData]
  );
  const importBlocked = isRosterImportBlocked(previewData);
  const previewTokenUsable = !previewData || hasUsablePreviewToken(previewData);
  const deactivationValidation = useMemo(
    () => validateDeactivationCandidates(previewData),
    [previewData]
  );
  const deactivationDisplay = useMemo(
    () => getDeactivationDisplayState(deactivationValidation),
    [deactivationValidation]
  );

  const summary = useMemo(
    () =>
      computeEmailApprovalSummary({
        emailChanges,
        selectedEmailIds,
        applyEmailChanges,
        canApproveEmailChanges,
        stats: previewData?.stats,
        importBlocked,
        deactivateUnlisted,
        deactivationValidation,
      }),
    [
      emailChanges,
      selectedEmailIds,
      applyEmailChanges,
      canApproveEmailChanges,
      previewData?.stats,
      importBlocked,
      deactivateUnlisted,
      deactivationValidation,
    ]
  );

  const {
    emailChangeCount,
    selectedEmailChanges,
    approvedCount,
    unapprovedEmailCount,
    canDeactivate,
    deactivationInvalid,
    hasIncompleteDeactivationSelection,
    skippedProfileUpdateCount,
    effectiveProfileUpdates,
    noPermittedOperations,
    emailApprovalActive,
    emailSelectionPending,
    deactivateCountOnConfirm,
  } = summary;

  const deactivationPagination = useMemo(
    () =>
      filterAndPaginateDeactivationCandidates(
        deactivationValidation.candidates,
        deactivateFilterQuery,
        deactivatePage,
        DEFAULT_EMAIL_CHANGES_PAGE_SIZE
      ),
    [deactivationValidation.candidates, deactivateFilterQuery, deactivatePage]
  );
  const totalDeactivateCount = deactivationValidation.reportedCount;

  const showEmailTab = Boolean(previewData && (canApproveEmailChanges || emailChangeCount > 0));

  const trimmedReason = emailChangeReason.trim();
  const reasonMissing = emailApprovalActive && trimmedReason.length === 0;
  const reasonTooLong = trimmedReason.length > MAX_REASON_LENGTH;

  const deactivateDescription = deactivationInvalid
    ? deactivationValidation.reason
    : canDeactivate
      ? 'Set registered students not present in this active roster to inactive (preventing voting).'
      : unapprovedEmailCount > 0
        ? 'Deactivation is disabled while unapproved email changes remain so skipped students stay active.'
        : 'Deactivation requires a valid roster with no errors so students with rejected rows stay active.';

  const resetEmailApprovalState = () => {
    setEmailApprovalState(createInitialEmailApprovalState());
  };

  const resetDeactivationViewState = () => {
    setDeactivateFilterQuery('');
    setDeactivatePage(1);
  };

  const handleReset = () => {
    setFile(null);
    setPreviewData(null);
    setErrorMsg('');
    setSyncResult(null);
    setActiveTab('create');
    setDeactivateUnlisted(false);
    resetDeactivationViewState();
    resetEmailApprovalState();
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleClose = () => {
    if (syncing) return;
    handleReset();
    onClose();
  };

  const handleDownloadTemplate = (e) => {
    e.preventDefault();
    const blob = new Blob([SAMPLE_CSV_CONTENT], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', 'student_roster_template.csv');
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const validateAndSetFile = (selectedFile) => {
    if (!selectedFile || analyzing) return;
    handleReset();
    const name = selectedFile.name.toLowerCase();
    if (!name.endsWith('.csv') && !name.endsWith('.xlsx') && !name.endsWith('.xls')) {
      setErrorMsg('Please select a valid Excel (.xlsx) or CSV (.csv) file.');
      return;
    }
    setFile(selectedFile);
  };

  const handleFileChange = (e) => {
    const selected = e.target.files?.[0];
    validateAndSetFile(selected);
  };

  const handleDragOver = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(true);
  };

  const handleDragLeave = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  };

  const handleDrop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    const droppedFile = e.dataTransfer.files?.[0];
    validateAndSetFile(droppedFile);
  };

  const handleToggleEmailItem = (studentId) => {
    if (!canApproveEmailChanges || syncing) return;
    const target = emailChanges.find((item) => item.student_id === studentId);
    if (!target || !target.eligible) return;

    const wasSelected = selectedEmailIds.includes(studentId);
    setEmailApprovalState((prev) => toggleEmailSelectionState(prev, studentId, emailChanges));
    if (wasSelected) {
      setDeactivateUnlisted(false);
    }
    setErrorMsg('');
  };

  const handleToggleAllEligible = (selectAll) => {
    if (!canApproveEmailChanges || syncing) return;
    setEmailApprovalState((prev) => toggleAllEligibleEmailsState(prev, selectAll, emailChanges));
    if (!selectAll) {
      setDeactivateUnlisted(false);
    }
    setErrorMsg('');
  };

  const handleToggleApplyEmailChanges = (checked) => {
    if (!canApproveEmailChanges || syncing) return;
    setEmailApprovalState((prev) => toggleApplyEmailChangesState(prev, checked));
    if (!checked) {
      setDeactivateUnlisted(false);
    } else if (selectedEmailChanges.length === 0) {
      setActiveTab('email_changes');
    }
    setErrorMsg('');
  };

  const handleAnalyze = async () => {
    if (!file) {
      const validation = await executeRosterPreviewAnalysis({
        file,
        isAdmin,
        previewRoster: authService.previewStudentRoster,
      });
      setErrorMsg(validation.errorMsg);
      return;
    }

    try {
      setAnalyzing(true);
      setErrorMsg('');
      const outcome = await executeRosterPreviewAnalysis({
        file,
        isAdmin,
        previewRoster: authService.previewStudentRoster,
      });
      if (outcome.status === 'success') {
        setDeactivateUnlisted(outcome.deactivateUnlisted);
        resetDeactivationViewState();
        setEmailApprovalState(outcome.emailApprovalState);
        setPreviewData(outcome.previewData);
        setPreviewNonce((n) => n + 1);
        setActiveTab(outcome.activeTab);
      } else if (outcome.status === 'error') {
        setPreviewData(outcome.previewData);
        setDeactivateUnlisted(outcome.deactivateUnlisted);
        resetDeactivationViewState();
        setEmailApprovalState(outcome.emailApprovalState);
        setErrorMsg(outcome.errorMsg);
      } else if (outcome.status === 'validation_error') {
        setErrorMsg(outcome.errorMsg);
      }
    } finally {
      setAnalyzing(false);
    }
  };

  const handleProceedToConfirm = () => {
    if (
      !file ||
      syncing ||
      importBlocked ||
      !previewTokenUsable ||
      hasIncompleteDeactivationSelection ||
      noPermittedOperations ||
      !emailApprovalActive ||
      reasonMissing ||
      reasonTooLong
    ) {
      return;
    }
    setErrorMsg('');
    setEmailApprovalState((prev) => ({
      ...prev,
      isConfirmStep: true,
      emailChangesConfirmed: false,
    }));
  };

  const handleBackToReview = () => {
    if (syncing) return;
    setEmailApprovalState((prev) => ({
      ...prev,
      isConfirmStep: false,
      emailChangesConfirmed: false,
    }));
    setErrorMsg('');
  };

  const handleExecuteSync = async () => {
    if (
      !file ||
      syncing ||
      submittingRef.current ||
      importBlocked ||
      !previewTokenUsable ||
      hasIncompleteDeactivationSelection ||
      noPermittedOperations ||
      emailSelectionPending
    ) {
      return;
    }

    if (emailApprovalActive && (!isConfirmStep || !emailChangesConfirmed || reasonMissing || reasonTooLong)) {
      return;
    }

    submittingRef.current = true;
    try {
      setSyncing(true);
      setErrorMsg('');
      const outcome = await executeRosterImportSubmission({
        file,
        previewData,
        emailApprovalState,
        summary,
        deactivateUnlisted,
        isImportBlockedFlag: importBlocked,
        reasonMissing,
        reasonTooLong,
        trimmedReason,
        importRoster: authService.importStudentRoster,
      });

      if (outcome.status === 'blocked') {
        if (outcome.errorMsg) {
          setErrorMsg(outcome.errorMsg);
        }
        return;
      }

      if (outcome.status === 'success') {
        setPreviewData(outcome.previewData);
        setDeactivateUnlisted(outcome.deactivateUnlisted);
        resetDeactivationViewState();
        setEmailApprovalState(outcome.emailApprovalState);
        setSyncResult(outcome.syncResult);
        if (onSuccess) {
          onSuccess(outcome.syncResult);
        }
      } else if (outcome.status === 'stale' || outcome.status === 'bad_request') {
        setPreviewData(outcome.previewData);
        setDeactivateUnlisted(outcome.deactivateUnlisted);
        resetDeactivationViewState();
        setEmailApprovalState(outcome.emailApprovalState);
        setErrorMsg(outcome.errorMsg);
      } else if (outcome.status === 'error') {
        setEmailApprovalState(outcome.emailApprovalState);
        setErrorMsg(outcome.errorMsg);
      }
    } finally {
      submittingRef.current = false;
      setSyncing(false);
    }
  };

  const modalContainer = typeof document !== 'undefined' ? document.body : undefined;

  return (
    <Modal
      show={isOpen}
      isOpen={isOpen}
      onHide={handleClose}
      onClose={handleClose}
      title="Synchronize Student Roster"
      size="xl"
      className="admin-users-modal admin-roster-modal"
      container={modalContainer}
      footer={
        <div className="admin-roster-footer">
          <div>
            {!syncResult && previewData && !isConfirmStep && (
              <button
                type="button"
                className="btn btn-sm btn-secondary"
                onClick={handleReset}
                disabled={syncing}
              >
                Choose Different File
              </button>
            )}
            {!syncResult && previewData && isConfirmStep && (
              <Button
                variant="secondary"
                size="sm"
                onClick={handleBackToReview}
                disabled={syncing}
              >
                <Icon name="chevronLeft" size={15} />
                <span>Back to Review</span>
              </Button>
            )}
          </div>
          <div className="admin-roster-footer-right">
            <Button
              variant="secondary"
              size="sm"
              onClick={handleClose}
              disabled={syncing}
            >
              {syncResult ? 'Close' : 'Cancel'}
            </Button>
            {!syncResult && !previewData && (
              <Button
                variant="primary"
                size="sm"
                onClick={handleAnalyze}
                disabled={!file || analyzing}
              >
                {analyzing ? (
                  <>
                    <LoadingSpinner size="sm" />
                    <span>Analyzing File...</span>
                  </>
                ) : (
                  <>
                    <Icon name="search" size={15} />
                    <span>Analyze &amp; Preview</span>
                  </>
                )}
              </Button>
            )}
            {!syncResult && previewData && !isConfirmStep && emailApprovalActive && (
              <Button
                variant="primary"
                size="sm"
                onClick={handleProceedToConfirm}
                disabled={
                  syncing ||
                  importBlocked ||
                  !previewTokenUsable ||
                  hasIncompleteDeactivationSelection ||
                  noPermittedOperations ||
                  reasonMissing ||
                  reasonTooLong
                }
              >
                <Icon name="shield" size={15} />
                <span>Review &amp; Confirm ({approvedCount} Email {approvedCount === 1 ? 'Change' : 'Changes'})</span>
              </Button>
            )}
            {!syncResult && previewData && !isConfirmStep && !emailApprovalActive && (
              <Button
                variant="success"
                size="sm"
                onClick={handleExecuteSync}
                disabled={
                  syncing ||
                  importBlocked ||
                  !previewTokenUsable ||
                  hasIncompleteDeactivationSelection ||
                  noPermittedOperations ||
                  emailSelectionPending
                }
              >
                {syncing ? (
                  <>
                    <LoadingSpinner size="sm" />
                    <span>Applying Changes...</span>
                  </>
                ) : (
                  <>
                    <Icon name="check" size={15} />
                    <span>
                      {unapprovedEmailCount > 0
                        ? `Confirm & Sync (Skip ${unapprovedEmailCount} Email ${unapprovedEmailCount === 1 ? 'Change' : 'Changes'})`
                        : `Confirm & Sync (${previewData.stats?.valid_count || 0} Students)`}
                    </span>
                  </>
                )}
              </Button>
            )}
            {!syncResult && previewData && isConfirmStep && (
              <Button
                variant="success"
                size="sm"
                onClick={handleExecuteSync}
                disabled={
                  !emailChangesConfirmed ||
                  syncing ||
                  !previewTokenUsable ||
                  hasIncompleteDeactivationSelection
                }
              >
                {syncing ? (
                  <>
                    <LoadingSpinner size="sm" />
                    <span>Applying Changes...</span>
                  </>
                ) : (
                  <>
                    <Icon name="check" size={15} />
                    <span>Confirm &amp; Sync</span>
                  </>
                )}
              </Button>
            )}
          </div>
        </div>
      }
    >
      <div className="admin-roster-container">
        {/* Error Alert */}
        {(errorMsg || (previewData && (importBlocked || !previewTokenUsable))) && (
          <div className="admin-roster-alert" role="alert">
            <Icon name="alertTriangle" size={18} className="flex-shrink-0 mt-1" />
            <div>
              <div className="admin-roster-alert-title">Roster Notice</div>
              <div className="admin-roster-alert-text">
                {errorMsg ||
                  (!previewTokenUsable
                    ? 'A current roster preview token is missing or unusable. Please preview this file again before syncing.'
                    : 'Import blocked. Correct the roster, choose the updated file and preview it again.')}
              </div>
            </div>
          </div>
        )}

        {/* Success State */}
        {syncResult && (
          <div className="admin-roster-success">
            <div className="admin-roster-success-icon" aria-hidden="true">
              <Icon name="checkCircle" size={32} />
            </div>
            <h4 className="admin-roster-success-title">Roster Synchronized Successfully!</h4>
            <p className="admin-roster-success-text">
              All validated student records and approved updates have been atomically committed to the database.
            </p>
            <div className="admin-roster-stats-grid admin-roster-stats-grid--four w-100">
              <div className="admin-roster-stat-box admin-roster-stat-box--static admin-roster-stat-box--create">
                <div className="admin-roster-stat-num font-mono-tabular">
                  {syncResult.created_count ?? 0}
                </div>
                <div className="admin-roster-stat-lbl">New Accounts Created</div>
              </div>
              <div className="admin-roster-stat-box admin-roster-stat-box--static admin-roster-stat-box--update">
                <div className="admin-roster-stat-num font-mono-tabular">
                  {syncResult.updated_count ?? 0}
                </div>
                <div className="admin-roster-stat-lbl">Profiles Updated</div>
              </div>
              <div className="admin-roster-stat-box admin-roster-stat-box--static admin-roster-stat-box--email">
                <div className="admin-roster-stat-num font-mono-tabular">
                  {syncResult.email_updated_count ?? 0}
                </div>
                <div className="admin-roster-stat-lbl">Emails Updated</div>
              </div>
              <div className="admin-roster-stat-box admin-roster-stat-box--static admin-roster-stat-box--deactivate">
                <div className="admin-roster-stat-num font-mono-tabular">
                  {syncResult.deactivated_count ?? 0}
                </div>
                <div className="admin-roster-stat-lbl">Accounts Deactivated</div>
              </div>
            </div>
            {(syncResult.email_skipped_count || 0) > 0 && (
              <div className="admin-roster-notice admin-roster-notice--info w-100 text-start" role="status">
                <Icon name="info" size={16} className="flex-shrink-0 mt-1" />
                <span>
                  {syncResult.email_skipped_count} unapproved email change(s) were skipped; those
                  student accounts remain active.
                </span>
              </div>
            )}
          </div>
        )}

        {/* Step 1: File Dropzone (when not analyzed yet) */}
        {!syncResult && !previewData && (
          <div className="admin-roster-container">
            <div
              className={`admin-roster-dropzone ${isDragging ? 'is-dragging' : ''} ${file ? 'has-file' : ''}`}
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
              role="button"
              tabIndex={0}
              aria-label="Upload registrar roster spreadsheet"
            >
              <input
                ref={fileInputRef}
                type="file"
                disabled={analyzing}
                accept=".csv, .xlsx, .xls"
                className="d-none"
                onChange={handleFileChange}
              />
              <div className="admin-roster-dropzone-icon" aria-hidden="true">
                <Icon name="upload" size={26} />
              </div>
              {file ? (
                <div>
                  <div className="admin-roster-file-name">{file.name}</div>
                  <div className="admin-roster-dropzone-sub font-mono-tabular">
                    {(file.size / 1024).toFixed(1)} KB — Click or drop to replace
                  </div>
                </div>
              ) : (
                <div>
                  <div className="admin-roster-dropzone-title">
                    Drag &amp; drop registrar roster spreadsheet here
                  </div>
                  <div className="admin-roster-dropzone-sub mb-2">
                    Supports Microsoft Excel (.xlsx) and CSV (.csv)
                  </div>
                  <span className="btn btn-sm btn-outline-primary">Browse Files</span>
                </div>
              )}
            </div>

            {/* Template Information Card */}
            <div className="admin-roster-template-card">
              <div className="admin-roster-template-header">
                <div className="admin-roster-template-heading">
                  Supported Column Headers
                </div>
                <button
                  type="button"
                  className="btn btn-outline-primary btn-sm"
                  onClick={handleDownloadTemplate}
                >
                  <Icon name="download" size={14} />
                  <span>Download Sample CSV</span>
                </button>
              </div>
              <div className="admin-roster-col-chips">
                <span className="admin-roster-col-chip">Student ID / ID Number</span>
                <span className="admin-roster-col-chip">Email / Student Email</span>
                <span className="admin-roster-col-chip">First Name</span>
                <span className="admin-roster-col-chip">Last Name</span>
                <span className="admin-roster-col-chip">Middle Name (optional)</span>
                <span className="admin-roster-col-chip">Course / Program</span>
                <span className="admin-roster-col-chip">Department / College (optional)</span>
                <span className="admin-roster-col-chip">Year Level</span>
                <span className="admin-roster-col-chip">Section</span>
              </div>
              <div className="admin-roster-tip">
                <strong>Tip:</strong> If department is omitted, it will automatically inherit from the course. Student IDs (e.g. <code>2024-12345</code> or <code>202412345</code>) and Year Levels (<code>1st</code>, <code>2nd</code>, <code>1</code>, <code>2</code>) are normalized automatically.
              </div>
            </div>
          </div>
        )}

        {/* Step 2: Pre-Import Diff Preview */}
        {!syncResult && previewData && !isConfirmStep && (
          <div className="admin-roster-container">
            {/* File info banner */}
            <div className="admin-roster-file-banner">
              <div className="admin-roster-file-meta">
                <Icon name="fileText" size={18} />
                <span>{previewData.filename}</span>
              </div>
              <span className="admin-users-badge admin-users-badge--neutral font-mono-tabular">
                {previewData.stats?.total_rows} Total Rows
              </span>
            </div>

            {/* Stats Cards */}
            <div
              className={`admin-roster-stats-grid ${showEmailTab ? 'admin-roster-stats-grid--five' : ''}`}
              role="group"
              aria-label="Roster diff summary"
            >
              <button
                type="button"
                className={`admin-roster-stat-box admin-roster-stat-box--create ${activeTab === 'create' ? 'is-active' : ''}`}
                aria-pressed={activeTab === 'create'}
                onClick={() => setActiveTab('create')}
              >
                <div className="admin-roster-stat-num font-mono-tabular">
                  {previewData.stats?.to_create_count || 0}
                </div>
                <div className="admin-roster-stat-lbl">New Students</div>
              </button>

              <button
                type="button"
                className={`admin-roster-stat-box admin-roster-stat-box--update ${activeTab === 'update' ? 'is-active' : ''}`}
                aria-pressed={activeTab === 'update'}
                onClick={() => setActiveTab('update')}
              >
                <div className="admin-roster-stat-num font-mono-tabular">
                  {previewData.stats?.to_update_count || 0}
                </div>
                <div className="admin-roster-stat-lbl">Profile Updates</div>
              </button>

              {showEmailTab && (
                <button
                  type="button"
                  className={`admin-roster-stat-box admin-roster-stat-box--email ${activeTab === 'email_changes' ? 'is-active' : ''}`}
                  aria-pressed={activeTab === 'email_changes'}
                  onClick={() => setActiveTab('email_changes')}
                >
                  <div className="admin-roster-stat-num font-mono-tabular">
                    {emailChangeCount}
                  </div>
                  <div className="admin-roster-stat-lbl">Email Changes</div>
                </button>
              )}

              <button
                type="button"
                className={`admin-roster-stat-box admin-roster-stat-box--deactivate ${activeTab === 'deactivate' ? 'is-active' : ''}`}
                aria-pressed={activeTab === 'deactivate'}
                onClick={() => setActiveTab('deactivate')}
              >
                <div className="admin-roster-stat-num font-mono-tabular">
                  {deactivationDisplay.countLabel}
                </div>
                <div className="admin-roster-stat-lbl">Unlisted In DB</div>
              </button>

              <button
                type="button"
                className={`admin-roster-stat-box admin-roster-stat-box--error ${activeTab === 'errors' ? 'is-active' : ''}`}
                aria-pressed={activeTab === 'errors'}
                onClick={() => setActiveTab('errors')}
              >
                <div className="admin-roster-stat-num font-mono-tabular">
                  {previewData.stats?.error_count || 0}
                </div>
                <div className="admin-roster-stat-lbl">Validation Errors</div>
              </button>
            </div>

            {/* Superuser Controlled Bulk Email Approval Controls */}
            {canApproveEmailChanges && emailChangeCount > 0 && (
              <div
                className={`admin-roster-email-approval-card ${emailApprovalActive ? 'is-enabled' : ''}`}
              >
                <div className="admin-roster-email-approval-top">
                  <div>
                    <label
                      className="admin-roster-option-title"
                      htmlFor="applyEmailChangesSwitch"
                    >
                      Apply Reviewed Email Corrections
                    </label>
                    <div
                      className="admin-roster-option-desc"
                      id="applyEmailChangesDescription"
                    >
                      {emailApprovalActive
                        ? `${approvedCount} of ${emailChangeCount} proposed email change(s) approved for update. ${unapprovedEmailCount} will be skipped and remain active.`
                        : emailSelectionPending
                          ? 'Select at least one eligible student in the Email Changes tab below, or turn this switch off to skip all email changes.'
                          : `Off — all ${emailChangeCount} proposed email change(s) will be skipped and those student accounts will remain active.`}
                    </div>
                  </div>
                  <div className="form-check form-switch mb-0">
                    <input
                      className="form-check-input"
                      type="checkbox"
                      role="switch"
                      id="applyEmailChangesSwitch"
                      aria-describedby="applyEmailChangesDescription"
                      disabled={syncing || importBlocked}
                      checked={applyEmailChanges}
                      onChange={(e) => handleToggleApplyEmailChanges(e.target.checked)}
                    />
                  </div>
                </div>

                {emailApprovalActive && (
                  <div className="admin-roster-reason-box">
                    <div className="admin-roster-reason-header">
                      <label
                        className="admin-users-form-label mb-0"
                        htmlFor="rosterEmailChangeReason"
                      >
                        Administrative Reason for Email Changes{' '}
                        <span className="text-danger" aria-hidden="true">*</span>
                      </label>
                      <span
                        className={`admin-roster-reason-counter font-mono-tabular ${
                          reasonTooLong ? 'text-danger' : ''
                        }`}
                      >
                        {trimmedReason.length}/{MAX_REASON_LENGTH}
                      </span>
                    </div>
                    <textarea
                      id="rosterEmailChangeReason"
                      rows={2}
                      maxLength={MAX_REASON_LENGTH}
                      required
                      disabled={syncing}
                      className={`form-control form-control-sm ${reasonMissing ? 'is-invalid' : ''}`}
                      placeholder="Explain why these student sign-in emails are being updated (e.g., registrar-verified domain correction)"
                      value={emailChangeReason}
                      onChange={(e) =>
                        setEmailApprovalState((prev) => ({
                          ...prev,
                          emailChangeReason: e.target.value,
                        }))
                      }
                      aria-describedby="rosterEmailReasonHint"
                    />
                    <div
                      id="rosterEmailReasonHint"
                      className={`admin-roster-reason-hint ${reasonMissing ? 'text-danger' : ''}`}
                    >
                      {reasonMissing
                        ? 'A nonblank administrative reason (1–250 characters) is required to review and confirm email updates.'
                        : 'Saved to the audit log with masked student email addresses.'}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* No-op / pending selection notices */}
            {!importBlocked && noPermittedOperations && (
              <div className="admin-roster-notice admin-roster-notice--warning" role="status">
                <Icon name="alertTriangle" size={16} className="flex-shrink-0 mt-1" />
                <span>
                  No permitted changes remain to sync. Approve at least one proposed email change or
                  upload a roster file with other student updates.
                </span>
              </div>
            )}
            {!importBlocked && !noPermittedOperations && emailSelectionPending && (
              <div className="admin-roster-notice admin-roster-notice--info" role="status">
                <Icon name="info" size={16} className="flex-shrink-0 mt-1" />
                <span>
                  Select at least one eligible student email change below, or turn off
                  &ldquo;Apply Reviewed Email Corrections&rdquo; to sync without updating emails.
                </span>
              </div>
            )}

            {/* Deactivation Toggle */}
            <div className="admin-roster-option-card">
              <div>
                <label className="admin-roster-option-title" htmlFor="deactivateSwitch">
                  Deactivate Unlisted Students
                </label>
                <div className="admin-roster-option-desc" id="deactivateDescription">
                  {deactivateDescription}
                </div>
              </div>
              <div className="form-check form-switch mb-0">
                <input
                  className="form-check-input"
                  type="checkbox"
                  role="switch"
                  id="deactivateSwitch"
                  aria-describedby="deactivateDescription"
                  disabled={
                    deactivationInvalid
                      ? !deactivateUnlisted || syncing
                      : !canDeactivate || syncing
                  }
                  checked={
                    deactivationInvalid
                      ? Boolean(deactivateUnlisted)
                      : canDeactivate && deactivateUnlisted
                  }
                  onChange={(e) => setDeactivateUnlisted(e.target.checked)}
                />
              </div>
            </div>
            {hasIncompleteDeactivationSelection && (
              <div className="admin-roster-notice admin-roster-notice--warning" role="alert">
                <Icon name="alertTriangle" size={16} className="flex-shrink-0 mt-1" />
                <span>
                  {deactivationValidation.reason} Turn off &ldquo;Deactivate Unlisted Students&rdquo;
                  to sync without deactivation, or preview the roster again.
                </span>
              </div>
            )}

            {/* Tab Navigation */}
            <div className="admin-roster-tabs" role="group" aria-label="Roster preview tabs">
              <button
                type="button"
                className={`admin-roster-tab-btn ${activeTab === 'create' ? 'is-active' : ''}`}
                aria-pressed={activeTab === 'create'}
                onClick={() => setActiveTab('create')}
              >
                <span>New Students</span>
                <span className="font-mono-tabular">({previewData.stats?.to_create_count || 0})</span>
              </button>
              <button
                type="button"
                className={`admin-roster-tab-btn ${activeTab === 'update' ? 'is-active' : ''}`}
                aria-pressed={activeTab === 'update'}
                onClick={() => setActiveTab('update')}
              >
                <span>Profile Updates</span>
                <span className="font-mono-tabular">({previewData.stats?.to_update_count || 0})</span>
              </button>
              {showEmailTab && (
                <button
                  type="button"
                  className={`admin-roster-tab-btn admin-roster-tab-btn--email ${activeTab === 'email_changes' ? 'is-active' : ''}`}
                  aria-pressed={activeTab === 'email_changes'}
                  onClick={() => setActiveTab('email_changes')}
                >
                  <span>Email Changes</span>
                  <span className="font-mono-tabular">({emailChangeCount})</span>
                </button>
              )}
              <button
                type="button"
                className={`admin-roster-tab-btn ${activeTab === 'deactivate' ? 'is-active' : ''}`}
                aria-pressed={activeTab === 'deactivate'}
                onClick={() => setActiveTab('deactivate')}
              >
                <span>Unlisted</span>
                <span className="font-mono-tabular">({deactivationDisplay.countLabel})</span>
              </button>
              <button
                type="button"
                className={`admin-roster-tab-btn admin-roster-tab-btn--danger ${activeTab === 'errors' ? 'is-active' : ''}`}
                aria-pressed={activeTab === 'errors'}
                onClick={() => setActiveTab('errors')}
              >
                <span>Errors</span>
                <span className="font-mono-tabular">({previewData.stats?.error_count || 0})</span>
              </button>
            </div>

            {/* Tab Content Panels */}
            <div className="admin-roster-tab-panel">
              {/* TAB 1: New Students */}
              {activeTab === 'create' && (
                <div>
                  {previewData.preview?.to_create?.length === 0 ? (
                    <div className="admin-roster-empty">
                      No new student accounts detected in this file.
                    </div>
                  ) : (
                    <div className="admin-roster-table-scroll">
                      <table className="admin-roster-table">
                        <thead>
                          <tr>
                            <th>Student ID</th>
                            <th>Name</th>
                            <th>Email</th>
                            <th>Course</th>
                            <th>Year</th>
                            <th>Sec</th>
                            <th>Status</th>
                            <th>Verified</th>
                          </tr>
                        </thead>
                        <tbody>
                          {previewData.preview.to_create.map((s, idx) => (
                            <tr key={idx}>
                              <td><code className="font-mono-tabular">{s.student_id || 'Auto-gen'}</code></td>
                              <td className="fw-semibold">{s.first_name} {s.last_name}</td>
                              <td className="text-muted">{s.email}</td>
                              <td>
                                <span className="admin-users-badge admin-users-badge--student admin-users-badge--compact">
                                  {s.course_code || '—'}
                                </span>
                              </td>
                              <td className="font-mono-tabular">{s.year_level || '—'}</td>
                              <td>{s.section || '—'}</td>
                              <td>
                                <span className="admin-users-badge admin-users-badge--success admin-users-badge--compact">
                                  <Icon name="checkCircle" size={11} /> Active
                                </span>
                              </td>
                              <td>
                                <span className="admin-users-badge admin-users-badge--success admin-users-badge--compact">
                                  <Icon name="checkCircle" size={11} /> Verified
                                </span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {/* TAB 2: Profile Updates */}
              {activeTab === 'update' && (
                <div>
                  {skippedProfileUpdateCount > 0 && (
                    <div className="admin-roster-email-info" role="status">
                      <Icon name="info" size={16} className="flex-shrink-0" />
                      <span>
                        {skippedProfileUpdateCount} profile update(s) belong to students with
                        unapproved email changes and will be skipped unless their email change is
                        approved.
                      </span>
                    </div>
                  )}
                  {previewData.preview?.to_update?.length === 0 ? (
                    <div className="admin-roster-empty">
                      No existing student profile changes detected.
                    </div>
                  ) : (
                    <div className="admin-roster-table-scroll">
                      <table className="admin-roster-table">
                        <thead>
                          <tr>
                            <th>Student</th>
                            <th>Email</th>
                            <th>Detected Changes</th>
                          </tr>
                        </thead>
                        <tbody>
                          {previewData.preview.to_update.map((u, idx) => (
                            <tr key={idx}>
                              <td>
                                <div className="fw-semibold">{u.first_name} {u.last_name}</div>
                                <code className="text-muted font-mono-tabular">{u.student_id || u.username}</code>
                              </td>
                              <td className="text-muted">{u.email}</td>
                              <td>
                                <div className="admin-roster-diff-list">
                                  {Object.entries(u.changes || {}).map(([field, delta]) => (
                                    <span key={field} className="admin-roster-diff-chip">
                                      <strong>{field}:</strong> {String(delta.old || 'none')} &rarr; {String(delta.new || 'none')}
                                    </span>
                                  ))}
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {/* TAB 3: Email Changes (Superuser Controlled Approval) */}
              {activeTab === 'email_changes' && showEmailTab && (
                canApproveEmailChanges ? (
                  <RosterEmailChangesPanel
                    key={previewNonce}
                    emailChanges={emailChanges}
                    selectedIds={selectedEmailIds}
                    applyEmailChanges={applyEmailChanges}
                    disabled={syncing || importBlocked}
                    onToggleItem={handleToggleEmailItem}
                    onToggleAllEligible={handleToggleAllEligible}
                  />
                ) : (
                  <div className="admin-roster-empty">
                    Only superuser administrators can review and approve student email address
                    changes.
                  </div>
                )
              )}

              {/* TAB 4: Unlisted Accounts */}
              {activeTab === 'deactivate' && (
                <div>
                  {deactivationDisplay.showWarning && (
                    <div className="admin-roster-notice admin-roster-notice--warning mb-3" role="alert">
                      <Icon name="alertTriangle" size={16} className="flex-shrink-0 mt-1" />
                      <span>{deactivationDisplay.warningMessage}</span>
                    </div>
                  )}

                  {deactivationDisplay.showEmptyAllPresent ? (
                    <div className="admin-roster-empty">
                      All registered students in the database are present in this uploaded roster.
                    </div>
                  ) : (
                    <div>
                      <div className="admin-roster-email-toolbar">
                        <div className="admin-roster-email-toolbar-left">
                          <span className="admin-users-badge admin-users-badge--neutral admin-users-badge--compact font-mono-tabular">
                            {deactivationDisplay.isValid
                              ? `${totalDeactivateCount} Unlisted Total`
                              : 'Unlisted Count Unavailable'}
                          </span>
                        </div>
                        <div className="admin-roster-email-filter">
                          <label htmlFor="rosterDeactivateFilterInput" className="visually-hidden">
                            Filter unlisted students by name or Student ID
                          </label>
                          <Icon name="search" size={14} className="admin-roster-email-filter-icon" />
                          <input
                            id="rosterDeactivateFilterInput"
                            type="search"
                            className="form-control form-control-sm admin-roster-email-filter-input"
                            placeholder="Filter name or Student ID..."
                            value={deactivateFilterQuery}
                            onChange={(e) => {
                              setDeactivateFilterQuery(e.target.value);
                              setDeactivatePage(1);
                            }}
                            disabled={syncing}
                          />
                          {deactivateFilterQuery && (
                            <button
                              type="button"
                              className="admin-roster-email-filter-clear"
                              onClick={() => {
                                setDeactivateFilterQuery('');
                                setDeactivatePage(1);
                              }}
                              aria-label="Clear unlisted student filter"
                              disabled={syncing}
                            >
                              <Icon name="x" size={13} />
                            </button>
                          )}
                        </div>
                      </div>

                      {deactivationPagination.filteredItems.length === 0 ? (
                        <div className="admin-roster-empty">
                          {deactivationValidation.candidates.length === 0 && deactivationInvalid ? (
                            <div>No deactivation candidate rows are available in this preview.</div>
                          ) : (
                            <>
                              <div>
                                No unlisted students match &ldquo;{deactivateFilterQuery.trim()}&rdquo;.
                              </div>
                              <button
                                type="button"
                                className="btn btn-sm btn-outline-primary mt-2"
                                onClick={() => {
                                  setDeactivateFilterQuery('');
                                  setDeactivatePage(1);
                                }}
                              >
                                Clear Filter
                              </button>
                            </>
                          )}
                        </div>
                      ) : (
                        <div className="admin-roster-table-scroll">
                          <table className="admin-roster-table" aria-label="Unlisted students preview">
                            <thead>
                              <tr>
                                <th>Student ID</th>
                                <th>Name</th>
                                <th>Email</th>
                                <th>Current Status</th>
                                <th>Verified</th>
                                <th>If Confirmed</th>
                              </tr>
                            </thead>
                            <tbody>
                              {deactivationPagination.paginatedItems.map((u, idx) => (
                                <tr key={`${u.user_id ?? u.student_id ?? u.email ?? idx}-${idx}`}>
                                  <td><code className="font-mono-tabular">{u.student_id || '—'}</code></td>
                                  <td className="fw-semibold">{u.name || '—'}</td>
                                  <td className="text-muted">{u.email || '—'}</td>
                                  <td>
                                    <span className="admin-users-badge admin-users-badge--success admin-users-badge--compact">
                                      <Icon name="checkCircle" size={11} /> Active
                                    </span>
                                  </td>
                                  <td>
                                    <span className="admin-users-badge admin-users-badge--success admin-users-badge--compact">
                                      <Icon name="checkCircle" size={11} /> Verified
                                    </span>
                                  </td>
                                  <td>
                                    {canDeactivate && deactivateUnlisted ? (
                                      <span className="admin-users-badge admin-users-badge--danger admin-users-badge--compact">
                                        Will Deactivate
                                      </span>
                                    ) : (
                                      <span className="admin-users-badge admin-users-badge--neutral admin-users-badge--compact">
                                        Will Keep Active
                                      </span>
                                    )}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}

                      {deactivationPagination.filteredItems.length > 0 &&
                        (deactivationPagination.totalPages > 1 ||
                          deactivationValidation.candidates.length > DEFAULT_EMAIL_CHANGES_PAGE_SIZE ||
                          deactivationPagination.trimmedQuery) && (
                          <div className="admin-roster-email-pagination">
                            <span className="admin-roster-email-page-info font-mono-tabular">
                              Showing {deactivationPagination.showingStart}&ndash;{deactivationPagination.showingEnd} of{' '}
                              {deactivationPagination.filteredItems.length}
                              {deactivationPagination.trimmedQuery && deactivationDisplay.isValid
                                ? ` matching (${totalDeactivateCount} total)`
                                : ''}
                            </span>
                            {deactivationPagination.totalPages > 1 && (
                              <div className="admin-roster-email-page-controls">
                                <button
                                  type="button"
                                  className="btn btn-sm btn-outline-secondary"
                                  onClick={() => setDeactivatePage((p) => Math.max(1, p - 1))}
                                  disabled={syncing || deactivationPagination.safePage <= 1}
                                >
                                  Previous
                                </button>
                                <span className="admin-roster-email-page-num font-mono-tabular">
                                  Page {deactivationPagination.safePage} / {deactivationPagination.totalPages}
                                </span>
                                <button
                                  type="button"
                                  className="btn btn-sm btn-outline-secondary"
                                  onClick={() =>
                                    setDeactivatePage((p) =>
                                      Math.min(deactivationPagination.totalPages, p + 1)
                                    )
                                  }
                                  disabled={
                                    syncing ||
                                    deactivationPagination.safePage >= deactivationPagination.totalPages
                                  }
                                >
                                  Next
                                </button>
                              </div>
                            )}
                          </div>
                        )}
                    </div>
                  )}
                </div>
              )}

              {/* TAB 5: Validation Errors */}
              {activeTab === 'errors' && (
                <div>
                  {(!previewData.errors || previewData.errors.length === 0) ? (
                    importBlocked ? (
                      <div className="admin-roster-empty">No valid student rows to import.</div>
                    ) : (
                      <div className="admin-roster-empty admin-roster-empty--success">
                        <Icon name="checkCircle" size={18} />
                        <span>Zero formatting or data errors found!</span>
                      </div>
                    )
                  ) : (
                    <div className="admin-roster-table-scroll">
                      <table className="admin-roster-table">
                        <thead>
                          <tr>
                            <th>Row #</th>
                            <th>Record Identifier</th>
                            <th>Error Details</th>
                          </tr>
                        </thead>
                        <tbody>
                          {previewData.errors.map((err, idx) => (
                            <tr key={idx}>
                              <td>
                                <span className="admin-users-badge admin-users-badge--danger admin-users-badge--compact font-mono-tabular">
                                  Row {err.row_number}
                                </span>
                              </td>
                              <td>
                                <div className="fw-semibold">{err.name || 'Unknown'}</div>
                                <code className="text-muted font-mono-tabular">{err.email || err.student_id || '—'}</code>
                              </td>
                              <td>
                                {Array.isArray(err.errors) ? (
                                  <ul className="admin-roster-error-list">
                                    {err.errors.map((msg, i) => <li key={i}>{msg}</li>)}
                                  </ul>
                                ) : (
                                  <span className="admin-roster-error-list">{err.error || 'Format error'}</span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Step 3: Final Explicit Confirmation Step for Approved Email Changes */}
        {!syncResult && previewData && isConfirmStep && (
          <section
            className="admin-roster-confirm-card"
            aria-label="Final confirmation for approved student email changes"
          >
            <div className="admin-roster-confirm-header">
              <div className="admin-roster-confirm-icon" aria-hidden="true">
                <Icon name="shield" size={22} />
              </div>
              <div>
                <h5 className="admin-roster-confirm-title">
                  Final Confirmation: Approve Student Email Corrections
                </h5>
                <p className="admin-roster-confirm-subtitle">
                  Review the summary and every approved sign-in email correction below before
                  committing this roster synchronization.
                </p>
              </div>
            </div>

            {/* Security impact warning */}
            <div className="admin-roster-notice admin-roster-notice--warning" role="alert">
              <Icon name="alertTriangle" size={16} className="flex-shrink-0 mt-1" />
              <span>
                Approved email changes affect student sign-in credentials immediately and are
                permanently recorded in the audit log with masked email addresses.
              </span>
            </div>

            {/* Summary counts */}
            <div
              className="admin-roster-confirm-summary-grid"
              role="group"
              aria-label="Synchronization execution summary"
            >
              <div className="admin-roster-confirm-metric">
                <span className="admin-roster-confirm-metric-lbl">New Students</span>
                <span className="admin-roster-confirm-metric-num font-mono-tabular">
                  {previewData.stats?.to_create_count || 0}
                </span>
              </div>
              <div className="admin-roster-confirm-metric">
                <span className="admin-roster-confirm-metric-lbl">Profile Updates</span>
                <span className="admin-roster-confirm-metric-num font-mono-tabular">
                  {effectiveProfileUpdates}
                </span>
              </div>
              <div className="admin-roster-confirm-metric admin-roster-confirm-metric--email">
                <span className="admin-roster-confirm-metric-lbl">Approved Email Changes</span>
                <span className="admin-roster-confirm-metric-num font-mono-tabular">
                  {approvedCount}
                </span>
              </div>
              <div className="admin-roster-confirm-metric">
                <span className="admin-roster-confirm-metric-lbl">Skipped Email Changes</span>
                <span className="admin-roster-confirm-metric-num font-mono-tabular">
                  {unapprovedEmailCount}
                </span>
              </div>
              <div className="admin-roster-confirm-metric">
                <span className="admin-roster-confirm-metric-lbl">
                  Accounts to Deactivate
                </span>
                <span className="admin-roster-confirm-metric-num font-mono-tabular">
                  {deactivateCountOnConfirm}
                </span>
              </div>
            </div>

            {/* Administrative reason (read-only) */}
            <div className="admin-roster-confirm-reason">
              <div className="admin-users-form-label mb-1">Administrative Reason</div>
              <div className="admin-roster-confirm-reason-text">{trimmedReason}</div>
            </div>

            {/* Scrollable list of every approved email change */}
            <div>
              <div className="admin-users-form-label mb-1">
                Approved Email Changes ({selectedEmailChanges.length})
              </div>
              <div className="admin-roster-confirm-list">
                <table
                  className="admin-roster-table"
                  aria-label="Approved student email changes to apply"
                >
                  <thead>
                    <tr>
                      <th>Student ID</th>
                      <th>Name</th>
                      <th>Email Transition</th>
                    </tr>
                  </thead>
                  <tbody>
                    {selectedEmailChanges.map((item, idx) => (
                      <tr key={`${item.student_id}-${item.row_number ?? idx}`}>
                        <td>
                          <code className="font-mono-tabular">{item.student_id}</code>
                        </td>
                        <td className="fw-semibold">{item.name}</td>
                        <td className="admin-roster-email-cell">
                          <span className="text-muted">{item.current_email}</span>{' '}
                          <span aria-hidden="true">&rarr;</span>{' '}
                          <strong className="text-body">{item.new_email}</strong>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Explicit final confirmation checkbox */}
            <div className="admin-roster-confirm-checkbox-box">
              <div className="form-check mb-0">
                <input
                  id="confirmEmailChangesCheckbox"
                  type="checkbox"
                  className="form-check-input"
                  checked={emailChangesConfirmed}
                  disabled={syncing}
                  onChange={(e) =>
                    setEmailApprovalState((prev) => ({
                      ...prev,
                      emailChangesConfirmed: e.target.checked,
                    }))
                  }
                />
                <label
                  htmlFor="confirmEmailChangesCheckbox"
                  className="form-check-label fw-semibold"
                >
                  I confirm these reviewed email address corrections and authorize updating student
                  sign-in credentials.
                </label>
              </div>
            </div>
          </section>
        )}
      </div>
    </Modal>
  );
};

export default RosterSyncModal;
