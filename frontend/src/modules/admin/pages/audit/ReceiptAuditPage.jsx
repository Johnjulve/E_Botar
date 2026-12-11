import React, { useEffect, useMemo, useState, useRef, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { Container } from '../../../../components/layout';
import { LoadingSpinner, Modal, Icon, PageHeader } from '../../../../components/common';
import { electionService, votingService } from '../../../../services';
import { getInitials } from '../../../../utils/helpers';
import { formatDate } from '../../../../utils/formatters';
import { useTableSort } from '../../../../hooks/useTableSort';
import { useSlidingWindowPagination } from '../../../../hooks/useSlidingWindowPagination';
import { SortableHeader } from '../../../../components/common/SortableHeader';
import '../../styles/admin-audit.css';

const STATUS_LABELS = {
  verified: 'Verified',
  missing_ballot: 'Missing Ballot',
  hash_mismatch: 'Hash Mismatch',
};

const MASKED_VALUE = '••••••••';

const ReceiptAuditPage = () => {
  const [elections, setElections] = useState([]);
  const [filters, setFilters] = useState({
    election_id: '',
    search: '',
    vote_status: '',
  });
  const [submittedSearch, setSubmittedSearch] = useState('');
  const [activeDropdown, setActiveDropdown] = useState(null); // 'election' | 'status' | null
  const [revealModal, setRevealModal] = useState({
    show: false,
    title: '',
    value: '',
  });
  const [revealingReceiptId, setRevealingReceiptId] = useState(null);
  const [exporting, setExporting] = useState(false);
  const dropdownRef = useRef(null);

  // Close dropdown on click outside
  useEffect(() => {
    const handleClickOutside = (event) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target)) {
        setActiveDropdown(null);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    fetchElections();
  }, []);

  const fetchElections = async () => {
    try {
      const res = await electionService.getAll();
      setElections(Array.isArray(res.data) ? res.data : []);
    } catch {
      setElections([]);
    }
  };

  const fetchAuditData = useCallback(
    async (targetPage, currentSize) => {
      const params = {
        page: targetPage,
        page_size: currentSize,
      };
      if (filters.election_id) params.election_id = filters.election_id;
      if (filters.vote_status) params.vote_status = filters.vote_status;
      if (submittedSearch) params.search = submittedSearch;

      const res = await votingService.getReceiptAudit(params);
      return {
        results: Array.isArray(res.data?.results) ? res.data.results : [],
        count: Number(res.data?.count) || 0,
        totalPages: Math.max(1, Number(res.data?.total_pages) || 1),
      };
    },
    [filters.election_id, filters.vote_status, submittedSearch]
  );

  const {
    items: rows,
    page,
    pageSize,
    totalPages,
    isLoading: loading,
    goToPage,
    nextPage,
    prevPage,
    setPageSize,
    refresh: fetchRows,
    pagesList: paginationPages,
  } = useSlidingWindowPagination({
    fetchFn: fetchAuditData,
    dependencies: [filters.election_id, filters.vote_status, submittedSearch],
    initialPageSize: 20,
    windowSize: 4,
  });

  const openRevealModal = (title, value) => {
    setRevealModal({
      show: true,
      title,
      value: value || 'N/A',
    });
  };

  const openReceiptModal = async (row) => {
    try {
      setRevealingReceiptId(row.id);
      const response = await votingService.revealReceiptCode(row.id);
      openRevealModal('Receipt Code', response.data?.receipt_code || 'N/A');
    } catch {
      openRevealModal('Receipt Code', row.full_receipt_code || row.masked_receipt_code || 'N/A');
    } finally {
      setRevealingReceiptId(null);
    }
  };

  const handleExportCsv = async () => {
    try {
      setExporting(true);
      const params = {};
      if (filters.election_id) params.election_id = filters.election_id;
      if (filters.vote_status) params.vote_status = filters.vote_status;
      if (submittedSearch) params.search = submittedSearch;
      await votingService.downloadReceiptAuditCSV(params);
    } catch {
      // Export failure handled safely
    } finally {
      setExporting(false);
    }
  };

  const selectedElectionTitle = useMemo(() => {
    if (!filters.election_id) return 'All Elections';
    const found = elections.find((e) => String(e.id) === String(filters.election_id));
    return found ? found.title : 'All Elections';
  }, [filters.election_id, elections]);

  const selectedStatusLabel = useMemo(() => {
    if (!filters.vote_status) return 'All Statuses';
    return STATUS_LABELS[filters.vote_status] || filters.vote_status;
  }, [filters.vote_status]);




  const getAuditSortValue = (row, key) => {

    switch (key) {
      case 'student':
        return (row.user_full_name || row.user_username || '').toLowerCase();
      case 'election':
        return (row.election_title || '').toLowerCase();
      case 'receipt':
        return (row.masked_receipt_code || row.receipt_code || '').toLowerCase();
      case 'created_at': {
        const t = row.created_at ? new Date(row.created_at).getTime() : 0;
        return Number.isFinite(t) ? t : 0;
      }
      case 'status':
        return (row.verification_status || '').toLowerCase();
      default:
        return '';
    }
  };

  const { sortedRows, sortConfig, handleSort } = useTableSort(
    rows,
    getAuditSortValue
  );

  const closeRevealModal = () => {
    setRevealModal({ show: false, title: '', value: '' });
  };

  return (
    <Container>
      <div className="admin-audit-page admin-receipt-audit-page">
        <PageHeader
          title="Receipt Audit"
          subtitle="Read-only receipt audit trail for staff and administrator verification and dispute handling."
          icon={<Icon name="fileText" size={22} />}
          actions={
            <Link to="/admin" className="btn btn-secondary btn-sm">
              Back to Dashboard
            </Link>
          }
        />

        {/* Filter & Action Toolbar */}
        <div className="admin-audit-toolbar" ref={dropdownRef}>
          <div className="admin-audit-toolbar-left">
            {/* Search Pill */}
            <div className="admin-audit-search">
              <Icon name="search" size={16} className="admin-audit-search-icon" aria-hidden="true" />
              <input
                type="text"
                className="admin-audit-search-input"
                placeholder="Search student, ID, receipt, hash..."
                aria-label="Search receipt audit"
                value={filters.search}
                onChange={(e) => setFilters((prev) => ({ ...prev, search: e.target.value }))}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    setSubmittedSearch(filters.search.trim());
                  }
                }}
              />
              {filters.search && (
                <button
                  type="button"
                  className="admin-audit-search-clear"
                  aria-label="Clear search"
                  onClick={() => {
                    setFilters((prev) => ({ ...prev, search: '' }));
                    setSubmittedSearch('');
                  }}
                >
                  ×
                </button>
              )}
            </div>

            {/* Election Dropdown Pill */}
            <div className="admin-audit-dropdown-wrap">
              <button
                type="button"
                className={`admin-audit-dropdown-btn ${filters.election_id ? 'is-active' : ''}`}
                aria-expanded={activeDropdown === 'election'}
                onClick={() => setActiveDropdown((prev) => (prev === 'election' ? null : 'election'))}
              >
                <span className="admin-audit-dropdown-title">
                  <span>Election</span>
                  <Icon name="chevronDown" size={12} />
                </span>
                <span className="admin-audit-dropdown-sub">{selectedElectionTitle}</span>
              </button>
              {activeDropdown === 'election' && (
                <div className="admin-audit-popover">
                  <button
                    type="button"
                    className={`admin-audit-dropdown-item ${!filters.election_id ? 'is-selected' : ''}`}
                    onClick={() => {
                      setFilters((prev) => ({ ...prev, election_id: '' }));
                      setActiveDropdown(null);
                    }}
                  >
                    All Elections
                  </button>
                  {elections.map((election) => (
                    <button
                      type="button"
                      key={election.id}
                      className={`admin-audit-dropdown-item ${String(filters.election_id) === String(election.id) ? 'is-selected' : ''}`}
                      onClick={() => {
                        setFilters((prev) => ({ ...prev, election_id: election.id }));
                        setActiveDropdown(null);
                      }}
                    >
                      {election.title}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Vote Status Dropdown Pill */}
            <div className="admin-audit-dropdown-wrap">
              <button
                type="button"
                className={`admin-audit-dropdown-btn ${filters.vote_status ? 'is-active' : ''}`}
                aria-expanded={activeDropdown === 'status'}
                onClick={() => setActiveDropdown((prev) => (prev === 'status' ? null : 'status'))}
              >
                <span className="admin-audit-dropdown-title">
                  <span>Vote Status</span>
                  <Icon name="chevronDown" size={12} />
                </span>
                <span className="admin-audit-dropdown-sub">{selectedStatusLabel}</span>
              </button>
              {activeDropdown === 'status' && (
                <div className="admin-audit-popover">
                  {[
                    { key: '', label: 'All Statuses' },
                    { key: 'verified', label: 'Verified' },
                    { key: 'missing_ballot', label: 'Missing Ballot' },
                    { key: 'hash_mismatch', label: 'Hash Mismatch' },
                  ].map((st) => (
                    <button
                      type="button"
                      key={st.key}
                      className={`admin-audit-dropdown-item ${filters.vote_status === st.key ? 'is-selected' : ''}`}
                      onClick={() => {
                        setFilters((prev) => ({ ...prev, vote_status: st.key }));
                        setActiveDropdown(null);
                      }}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="admin-audit-toolbar-right">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={handleExportCsv}
              disabled={exporting || rows.length === 0}
              title="Export receipt audit trail as streamed CSV"
            >
              {exporting ? (
                <>
                  <span className="btn-spinner" aria-hidden="true" />
                  <span>Exporting...</span>
                </>
              ) : (
                <>
                  <Icon name="download" size={15} />
                  <span>Export CSV</span>
                </>
              )}
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={fetchRows}
            >
              <Icon name="refresh" size={15} />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {/* Data Table */}
        {loading ? (
          <LoadingSpinner text="Loading receipt audit data..." />
        ) : rows.length > 0 ? (
          <div className="admin-audit-table-card">
            <div className="admin-audit-table-scroll">
              <table className="admin-audit-table">
                <thead>
                  <tr>
                    <SortableHeader label="STUDENT" sortKey="student" sortConfig={sortConfig} onSort={handleSort} />
                    <SortableHeader label="ELECTION" sortKey="election" sortConfig={sortConfig} onSort={handleSort} />
                    <SortableHeader label="RECEIPT CODE" sortKey="receipt" sortConfig={sortConfig} onSort={handleSort} />
                    <SortableHeader label="CREATED AT" sortKey="created_at" sortConfig={sortConfig} onSort={handleSort} />
                    <SortableHeader label="STATUS" sortKey="status" sortConfig={sortConfig} onSort={handleSort} align="center" />
                    <th>BLOCK HASH</th>
                    <th>PREVIOUS HASH</th>
                  </tr>
                </thead>
                <tbody>
                  {sortedRows.map((row) => {
                    const studentName = row.user_full_name || row.user_username || 'Student';
                    const cleanInitials = getInitials(studentName).replace(/\./g, '').toUpperCase() || 'U';

                    return (
                      <tr key={row.id}>
                        <td>
                          <div className="admin-audit-user-cell">
                            <div className="admin-audit-avatar" aria-hidden="true">
                              {cleanInitials}
                            </div>
                            <div>
                              <div className="admin-audit-user-name">
                                {studentName}
                              </div>
                              <div className="admin-audit-user-id font-mono-tabular">
                                {row.student_id || row.user_username || '—'}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td>
                          <span className="admin-audit-election-title">
                            {row.election_title || '—'}
                          </span>
                        </td>
                        <td>
                          {row.masked_receipt_code ? (
                            <div className="admin-audit-code-cell">
                              <code className="admin-audit-masked-code font-mono-tabular">
                                {MASKED_VALUE}
                              </code>
                              <button
                                type="button"
                                className="btn btn-secondary btn-sm admin-audit-icon-btn"
                                title="Show Receipt Code"
                                aria-label="Show Receipt Code"
                                onClick={() => openReceiptModal(row)}
                                disabled={revealingReceiptId === row.id}
                              >
                                <Icon name={revealingReceiptId === row.id ? 'clock' : 'eye'} size={14} />
                              </button>
                            </div>
                          ) : (
                            <span className="admin-audit-muted">N/A</span>
                          )}
                        </td>
                        <td>
                          <span className="admin-audit-timestamp font-mono-tabular">
                            {formatDate(row.created_at, 'datetime') || (row.created_at ? new Date(row.created_at).toLocaleString() : '—')}
                          </span>
                        </td>
                        <td className="admin-audit-cell-center">
                          {row.vote_status === 'verified' ? (
                            <span className="admin-audit-status admin-audit-status--success">
                              <Icon name="checkCircle" size={13} />
                              Verified
                            </span>
                          ) : row.vote_status === 'missing_ballot' ? (
                            <span className="admin-audit-status admin-audit-status--warning">
                              <Icon name="alertTriangle" size={13} />
                              Missing Ballot
                            </span>
                          ) : row.vote_status === 'hash_mismatch' ? (
                            <span className="admin-audit-status admin-audit-status--danger">
                              <Icon name="xCircle" size={13} />
                              Hash Mismatch
                            </span>
                          ) : (
                            <span className="admin-audit-status admin-audit-status--neutral">
                              {row.vote_status || '—'}
                            </span>
                          )}
                        </td>
                        <td>
                          {row.block_hash ? (
                            <div className="admin-audit-code-cell">
                              <code className="admin-audit-masked-code font-mono-tabular">
                                {MASKED_VALUE}
                              </code>
                              <button
                                type="button"
                                className="btn btn-secondary btn-sm admin-audit-icon-btn"
                                title="View Block Hash"
                                aria-label="View Block Hash"
                                onClick={() => openRevealModal('Block Hash', row.block_hash)}
                              >
                                <Icon name="eye" size={14} />
                              </button>
                            </div>
                          ) : (
                            <span className="admin-audit-muted">N/A</span>
                          )}
                        </td>
                        <td>
                          {row.previous_hash ? (
                            <div className="admin-audit-code-cell">
                              <code className="admin-audit-masked-code font-mono-tabular">
                                {MASKED_VALUE}
                              </code>
                              <button
                                type="button"
                                className="btn btn-secondary btn-sm admin-audit-icon-btn"
                                title="View Previous Hash"
                                aria-label="View Previous Hash"
                                onClick={() => openRevealModal('Previous Hash', row.previous_hash)}
                              >
                                <Icon name="eye" size={14} />
                              </button>
                            </div>
                          ) : (
                            <span className="admin-audit-muted">N/A</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Table Footer / Pagination */}
            <div className="admin-audit-pagination">
              <div className="admin-audit-page-size">
                <label htmlFor="receipt-audit-page-size" className="admin-audit-page-size-label">
                  Show
                </label>
                <select
                  id="receipt-audit-page-size"
                  className="form-select form-select-sm font-mono-tabular"
                  value={String(pageSize)}
                  onChange={(e) => setPageSize(Number(e.target.value))}
                >
                  <option value="10">10</option>
                  <option value="20">20</option>
                  <option value="50">50</option>
                  <option value="100">100</option>
                </select>
                <span className="admin-audit-page-size-label">entries</span>
              </div>

              <div className="admin-audit-pagination-controls">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={prevPage}
                  disabled={page <= 1}
                >
                  Previous
                </button>

                {paginationPages.map((p) => (
                  <button
                    key={p}
                    type="button"
                    className={`btn btn-sm font-mono-tabular ${p === page ? 'btn-primary' : 'btn-secondary'}`}
                    aria-current={p === page ? 'page' : undefined}
                    onClick={() => goToPage(p)}
                  >
                    {p}
                  </button>
                ))}

                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={nextPage}
                  disabled={page >= totalPages}
                >
                  Next
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="admin-audit-empty">
            <div className="admin-audit-empty-icon" aria-hidden="true">
              <Icon name="fileText" size={28} />
            </div>
            <h2 className="admin-audit-empty-title">No audit records found</h2>
            <p className="admin-audit-empty-text">
              Try changing the election filter, vote status, or search query.
            </p>
          </div>
        )}

        {/* Sensitive Value Reveal Modal */}
        <Modal
          show={revealModal.show}
          onHide={closeRevealModal}
          title={revealModal.title}
          className="admin-audit-modal"
          container={typeof document !== 'undefined' ? document.body : undefined}
          footer={
            <div className="admin-audit-modal-footer">
              <button
                type="button"
                className="btn btn-primary"
                onClick={closeRevealModal}
              >
                Close
              </button>
            </div>
          }
        >
          <div className="admin-audit-reveal-box">
            <p className="admin-audit-reveal-label">
              Full Audited Hash / Code
            </p>
            <code className="admin-audit-reveal-code font-mono-tabular">
              {revealModal.value}
            </code>
          </div>
        </Modal>
      </div>
    </Container>
  );
};

export default ReceiptAuditPage;
