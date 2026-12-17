/**
 * RosterSyncModal.jsx
 * Enterprise Student Roster Synchronization Modal with Drag-and-Drop,
 * In-Memory Pre-Import Validation, Field Diff Inspection, and Atomic Execution.
 */

import React, { useState, useRef } from 'react';
import { Modal, Button, Icon, LoadingSpinner } from '../../../components/common';
import { authService } from '../../../services';
import '../styles/admin-users.css';

const SAMPLE_CSV_CONTENT = `Student ID,Email,First Name,Last Name,Course,Year Level,Section
2024-10001,john.doe@university.edu.ph,John,Doe,BSCS,1st Year,A
2024-10002,jane.smith@university.edu.ph,Jane,Smith,BSCS,2nd Year,B
2024-10003,robert.tan@university.edu.ph,Robert,Tan,BSIT,3rd Year,A
2024-10004,maria.santos@university.edu.ph,Maria,Santos,BSIT,4th Year,C
`;

export const RosterSyncModal = ({ isOpen, onClose, onSuccess }) => {
  const [file, setFile] = useState(null);
  const [isDragging, setIsDragging] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [previewData, setPreviewData] = useState(null);
  const [activeTab, setActiveTab] = useState('create'); // 'create' | 'update' | 'deactivate' | 'errors'
  const [deactivateUnlisted, setDeactivateUnlisted] = useState(false);
  const [syncResult, setSyncResult] = useState(null);

  const fileInputRef = useRef(null);

  const handleReset = () => {
    setFile(null);
    setPreviewData(null);
    setErrorMsg('');
    setSyncResult(null);
    setActiveTab('create');
    setDeactivateUnlisted(false);
  };

  const handleClose = () => {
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
    if (!selectedFile) return;
    const name = selectedFile.name.toLowerCase();
    if (!name.endsWith('.csv') && !name.endsWith('.xlsx') && !name.endsWith('.xls')) {
      setErrorMsg('Please select a valid Excel (.xlsx) or CSV (.csv) file.');
      return;
    }
    setErrorMsg('');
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

  const handleAnalyze = async () => {
    if (!file) {
      setErrorMsg('Please choose a file to analyze.');
      return;
    }

    try {
      setAnalyzing(true);
      setErrorMsg('');
      const res = await authService.previewStudentRoster(file);
      setPreviewData(res.data);
      if (res.data.stats?.to_create_count > 0) {
        setActiveTab('create');
      } else if (res.data.stats?.to_update_count > 0) {
        setActiveTab('update');
      } else if (res.data.stats?.error_count > 0) {
        setActiveTab('errors');
      } else {
        setActiveTab('create');
      }
    } catch (err) {
      const respData = err.response?.data;
      const msg = respData?.error || respData?.detail || err.message || 'Failed to analyze roster file.';
      setErrorMsg(msg);
    } finally {
      setAnalyzing(false);
    }
  };

  const handleExecuteSync = async () => {
    if (!file) return;

    try {
      setSyncing(true);
      setErrorMsg('');
      const res = await authService.importStudentRoster(file, deactivateUnlisted);
      setSyncResult(res.data);
      if (onSuccess) {
        onSuccess(res.data);
      }
    } catch (err) {
      const respData = err.response?.data;
      const msg = respData?.error || respData?.detail || err.message || 'Failed to execute roster import.';
      setErrorMsg(msg);
    } finally {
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
            {!syncResult && previewData && (
              <button
                type="button"
                className="btn btn-sm btn-secondary"
                onClick={handleReset}
                disabled={syncing}
              >
                Choose Different File
              </button>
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
            {!syncResult && previewData && (
              <Button
                variant="success"
                size="sm"
                onClick={handleExecuteSync}
                disabled={syncing || previewData.stats?.valid_count === 0}
              >
                {syncing ? (
                  <>
                    <LoadingSpinner size="sm" />
                    <span>Applying Changes...</span>
                  </>
                ) : (
                  <>
                    <Icon name="check" size={15} />
                    <span>Confirm &amp; Sync ({previewData.stats?.valid_count || 0} Students)</span>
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
        {errorMsg && (
          <div className="admin-roster-alert" role="alert">
            <Icon name="alertTriangle" size={18} className="flex-shrink-0 mt-1" />
            <div>
              <div className="admin-roster-alert-title">Roster Notice</div>
              <div className="admin-roster-alert-text">{errorMsg}</div>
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
              All validated student records and profile updates have been atomically committed to the database.
            </p>
            <div className="admin-roster-stats-grid admin-roster-stats-grid--three w-100">
              <div className="admin-roster-stat-box admin-roster-stat-box--static admin-roster-stat-box--create">
                <div className="admin-roster-stat-num font-mono-tabular">{syncResult.created_count}</div>
                <div className="admin-roster-stat-lbl">New Accounts Created</div>
              </div>
              <div className="admin-roster-stat-box admin-roster-stat-box--static admin-roster-stat-box--update">
                <div className="admin-roster-stat-num font-mono-tabular">{syncResult.updated_count}</div>
                <div className="admin-roster-stat-lbl">Profiles Updated</div>
              </div>
              <div className="admin-roster-stat-box admin-roster-stat-box--static admin-roster-stat-box--deactivate">
                <div className="admin-roster-stat-num font-mono-tabular">{syncResult.deactivated_count}</div>
                <div className="admin-roster-stat-lbl">Accounts Deactivated</div>
              </div>
            </div>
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
        {!syncResult && previewData && (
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
            <div className="admin-roster-stats-grid" role="group" aria-label="Roster diff summary">
              <button
                type="button"
                className={`admin-roster-stat-box admin-roster-stat-box--create ${activeTab === 'create' ? 'is-active' : ''}`}
                aria-pressed={activeTab === 'create'}
                onClick={() => setActiveTab('create')}
              >
                <div className="admin-roster-stat-num font-mono-tabular">{previewData.stats?.to_create_count || 0}</div>
                <div className="admin-roster-stat-lbl">New Students</div>
              </button>

              <button
                type="button"
                className={`admin-roster-stat-box admin-roster-stat-box--update ${activeTab === 'update' ? 'is-active' : ''}`}
                aria-pressed={activeTab === 'update'}
                onClick={() => setActiveTab('update')}
              >
                <div className="admin-roster-stat-num font-mono-tabular">{previewData.stats?.to_update_count || 0}</div>
                <div className="admin-roster-stat-lbl">Profile Updates</div>
              </button>

              <button
                type="button"
                className={`admin-roster-stat-box admin-roster-stat-box--deactivate ${activeTab === 'deactivate' ? 'is-active' : ''}`}
                aria-pressed={activeTab === 'deactivate'}
                onClick={() => setActiveTab('deactivate')}
              >
                <div className="admin-roster-stat-num font-mono-tabular">{previewData.stats?.to_deactivate_count || 0}</div>
                <div className="admin-roster-stat-lbl">Unlisted In DB</div>
              </button>

              <button
                type="button"
                className={`admin-roster-stat-box admin-roster-stat-box--error ${activeTab === 'errors' ? 'is-active' : ''}`}
                aria-pressed={activeTab === 'errors'}
                onClick={() => setActiveTab('errors')}
              >
                <div className="admin-roster-stat-num font-mono-tabular">{previewData.stats?.error_count || 0}</div>
                <div className="admin-roster-stat-lbl">Validation Errors</div>
              </button>
            </div>

            {/* Deactivation Toggle */}
            <div className="admin-roster-option-card">
              <div>
                <label className="admin-roster-option-title" htmlFor="deactivateSwitch">
                  Deactivate Unlisted Students
                </label>
                <div className="admin-roster-option-desc">
                  Set registered students not present in this active roster to inactive (preventing voting).
                </div>
              </div>
              <div className="form-check form-switch mb-0">
                <input
                  className="form-check-input"
                  type="checkbox"
                  role="switch"
                  id="deactivateSwitch"
                  checked={deactivateUnlisted}
                  onChange={(e) => setDeactivateUnlisted(e.target.checked)}
                />
              </div>
            </div>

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
              <button
                type="button"
                className={`admin-roster-tab-btn ${activeTab === 'deactivate' ? 'is-active' : ''}`}
                aria-pressed={activeTab === 'deactivate'}
                onClick={() => setActiveTab('deactivate')}
              >
                <span>Unlisted</span>
                <span className="font-mono-tabular">({previewData.stats?.to_deactivate_count || 0})</span>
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

              {/* TAB 3: Unlisted Accounts */}
              {activeTab === 'deactivate' && (
                <div>
                  {previewData.preview?.to_deactivate?.length === 0 ? (
                    <div className="admin-roster-empty">
                      All registered students in the database are present in this uploaded roster.
                    </div>
                  ) : (
                    <div className="admin-roster-table-scroll">
                      <table className="admin-roster-table">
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
                          {previewData.preview.to_deactivate.map((u, idx) => (
                            <tr key={idx}>
                              <td><code className="font-mono-tabular">{u.student_id || '—'}</code></td>
                              <td className="fw-semibold">{u.name}</td>
                              <td className="text-muted">{u.email}</td>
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
                                {deactivateUnlisted ? (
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
                </div>
              )}

              {/* TAB 4: Validation Errors */}
              {activeTab === 'errors' && (
                <div>
                  {(!previewData.errors || previewData.errors.length === 0) ? (
                    <div className="admin-roster-empty admin-roster-empty--success">
                      <Icon name="checkCircle" size={18} />
                      <span>Zero formatting or data errors found!</span>
                    </div>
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
      </div>
    </Modal>
  );
};

export default RosterSyncModal;
