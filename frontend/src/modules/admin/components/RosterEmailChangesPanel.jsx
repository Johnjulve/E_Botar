/**
 * RosterEmailChangesPanel.jsx
 * Reviewable, paginated table of proposed student email corrections during Roster Sync.
 * Supports explicit opt-in approval, select-all-eligible with indeterminate state,
 * client-side filtering, and 50-row pagination for large rosters (>100 changes).
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../../../components/common';

const PAGE_SIZE = 50;

export const RosterEmailChangesPanel = ({
  emailChanges = [],
  selectedIds = [],
  applyEmailChanges = false,
  disabled = false,
  onToggleItem,
  onToggleAllEligible,
}) => {
  const [filterQuery, setFilterQuery] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const selectAllRef = useRef(null);

  const items = useMemo(
    () => (Array.isArray(emailChanges) ? emailChanges : []),
    [emailChanges]
  );

  const selectedSet = useMemo(
    () => (selectedIds instanceof Set ? selectedIds : new Set(selectedIds || [])),
    [selectedIds]
  );

  const eligibleItems = useMemo(
    () => items.filter((item) => Boolean(item.eligible)),
    [items]
  );

  const selectedEligibleCount = useMemo(
    () => eligibleItems.filter((item) => selectedSet.has(item.student_id)).length,
    [eligibleItems, selectedSet]
  );

  const allEligibleSelected =
    eligibleItems.length > 0 && selectedEligibleCount === eligibleItems.length;
  const someEligibleSelected =
    selectedEligibleCount > 0 && selectedEligibleCount < eligibleItems.length;

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = someEligibleSelected;
    }
  }, [someEligibleSelected]);

  const trimmedQuery = filterQuery.trim().toLowerCase();
  const filteredItems = useMemo(() => {
    if (!trimmedQuery) return items;
    return items.filter((item) => {
      const studentId = String(item.student_id || '').toLowerCase();
      const name = String(item.name || '').toLowerCase();
      const currentEmail = String(item.current_email || '').toLowerCase();
      const newEmail = String(item.new_email || '').toLowerCase();
      return (
        studentId.includes(trimmedQuery) ||
        name.includes(trimmedQuery) ||
        currentEmail.includes(trimmedQuery) ||
        newEmail.includes(trimmedQuery)
      );
    });
  }, [items, trimmedQuery]);

  const totalPages = Math.max(1, Math.ceil(filteredItems.length / PAGE_SIZE));
  const safePage = Math.min(Math.max(1, currentPage), totalPages);
  const startIndex = (safePage - 1) * PAGE_SIZE;
  const paginatedItems = useMemo(
    () => filteredItems.slice(startIndex, startIndex + PAGE_SIZE),
    [filteredItems, startIndex]
  );

  const showingStart = filteredItems.length === 0 ? 0 : startIndex + 1;
  const showingEnd = Math.min(startIndex + PAGE_SIZE, filteredItems.length);

  const willUpdateCount = applyEmailChanges ? selectedEligibleCount : 0;
  const willSkipCount = Math.max(0, items.length - willUpdateCount);

  if (items.length === 0) {
    return (
      <div className="admin-roster-empty">
        No student email address changes detected in this file.
      </div>
    );
  }

  return (
    <div className="admin-roster-email-panel">
      {/* Informational security & audit note */}
      <div className="admin-roster-email-info" role="note">
        <Icon name="info" size={16} className="flex-shrink-0" />
        <span>
          Approved email changes update student sign-in credentials immediately and are recorded in
          the audit log with masked email addresses. Unchecked rows are explicitly skipped and their
          student accounts remain active.
        </span>
      </div>

      {/* Controls toolbar: Select all eligible, live counters, and search filter */}
      <div className="admin-roster-email-toolbar">
        <div className="admin-roster-email-toolbar-left">
          <label
            className="admin-roster-email-select-all"
            htmlFor="rosterSelectAllEligibleEmails"
          >
            <input
              ref={selectAllRef}
              id="rosterSelectAllEligibleEmails"
              type="checkbox"
              className="admin-roster-checkbox"
              checked={allEligibleSelected}
              disabled={disabled || eligibleItems.length === 0}
              onChange={(e) => onToggleAllEligible?.(e.target.checked)}
            />
            <span>
              Select all eligible{' '}
              <span className="font-mono-tabular">({eligibleItems.length})</span>
            </span>
          </label>

          <div
            className="admin-roster-email-counters"
            role="status"
            aria-live="polite"
          >
            <span
              className={`admin-users-badge admin-users-badge--compact font-mono-tabular ${
                willUpdateCount > 0
                  ? 'admin-users-badge--success'
                  : 'admin-users-badge--neutral'
              }`}
            >
              {applyEmailChanges
                ? `${willUpdateCount} Will Update`
                : selectedEligibleCount > 0
                  ? `0 Will Update (${selectedEligibleCount} checked, apply off)`
                  : '0 Selected'}
            </span>
            <span className="admin-users-badge admin-users-badge--neutral admin-users-badge--compact font-mono-tabular">
              {willSkipCount} Will Skip
            </span>
          </div>
        </div>

        {items.length > 10 && (
          <div className="admin-roster-email-filter">
            <label htmlFor="rosterEmailFilterInput" className="visually-hidden">
              Filter proposed email changes by Student ID, name, current email, or proposed email
            </label>
            <Icon name="search" size={14} className="admin-roster-email-filter-icon" />
            <input
              id="rosterEmailFilterInput"
              type="search"
              className="form-control form-control-sm admin-roster-email-filter-input"
              placeholder="Filter ID, name, or email..."
              value={filterQuery}
              onChange={(e) => {
                setFilterQuery(e.target.value);
                setCurrentPage(1);
              }}
              disabled={disabled}
            />
            {filterQuery && (
              <button
                type="button"
                className="admin-roster-email-filter-clear"
                onClick={() => {
                  setFilterQuery('');
                  setCurrentPage(1);
                }}
                aria-label="Clear email filter"
                disabled={disabled}
              >
                <Icon name="x" size={13} />
              </button>
            )}
          </div>
        )}
      </div>

      {/* Table or empty filter state */}
      {filteredItems.length === 0 ? (
        <div className="admin-roster-empty">
          <div>No proposed email changes match &ldquo;{filterQuery.trim()}&rdquo;.</div>
          <button
            type="button"
            className="btn btn-sm btn-outline-primary mt-2"
            onClick={() => {
              setFilterQuery('');
              setCurrentPage(1);
            }}
          >
            Clear Filter
          </button>
        </div>
      ) : (
        <div className="admin-roster-table-scroll">
          <table className="admin-roster-table" aria-label="Proposed student email changes">
            <thead>
              <tr>
                <th className="admin-roster-col-select">Select</th>
                <th>Row #</th>
                <th>Student ID</th>
                <th>Name</th>
                <th>Current Email</th>
                <th>Proposed Email</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {paginatedItems.map((item, idx) => {
                const isEligible = Boolean(item.eligible);
                const isSelected = isEligible && selectedSet.has(item.student_id);
                const willUpdate = isSelected && applyEmailChanges;
                const rowKey = `${item.student_id || 'row'}-${item.row_number ?? idx}`;
                const checkboxId = `roster-email-check-${rowKey}`;

                return (
                  <tr
                    key={rowKey}
                    className={willUpdate ? 'admin-roster-row-selected' : undefined}
                  >
                    <td className="admin-roster-col-select">
                      <input
                        id={checkboxId}
                        type="checkbox"
                        className="admin-roster-checkbox"
                        checked={isSelected}
                        disabled={disabled || !isEligible}
                        onChange={() => onToggleItem?.(item.student_id)}
                        aria-label={`Select email change for ${item.name || item.student_id || `row ${item.row_number}`}`}
                      />
                    </td>
                    <td>
                      <span className="admin-users-badge admin-users-badge--neutral admin-users-badge--compact font-mono-tabular">
                        Row {item.row_number ?? '—'}
                      </span>
                    </td>
                    <td>
                      <code className="font-mono-tabular">{item.student_id || '—'}</code>
                    </td>
                    <td className="fw-semibold">{item.name || '—'}</td>
                    <td className="text-muted admin-roster-email-cell">
                      {item.current_email || '—'}
                    </td>
                    <td className="fw-semibold admin-roster-email-cell">
                      {item.new_email || '—'}
                    </td>
                    <td>
                      <div className="admin-roster-email-status-stack">
                        {!isEligible ? (
                          <span className="admin-users-badge admin-users-badge--danger admin-users-badge--compact">
                            Blocked
                          </span>
                        ) : willUpdate ? (
                          <span className="admin-users-badge admin-users-badge--success admin-users-badge--compact">
                            <Icon name="check" size={11} /> Will Update
                          </span>
                        ) : (
                          <span className="admin-users-badge admin-users-badge--neutral admin-users-badge--compact">
                            Will Skip
                          </span>
                        )}

                        {item.has_profile_changes && (
                          <span
                            className={`admin-users-badge admin-users-badge--compact ${
                              willUpdate
                                ? 'admin-users-badge--staff'
                                : 'admin-users-badge--warning'
                            }`}
                            title={
                              willUpdate
                                ? 'Academic profile updates for this student will be applied together with this email change.'
                                : 'Academic profile updates for this student also wait on email approval and will be skipped if unchecked.'
                            }
                          >
                            {willUpdate ? '+ Profile Updates' : 'Profile waits on approval'}
                          </span>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Pagination footer */}
      {filteredItems.length > 0 && (totalPages > 1 || items.length > PAGE_SIZE || trimmedQuery) && (
        <div className="admin-roster-email-pagination">
          <span className="admin-roster-email-page-info font-mono-tabular">
            Showing {showingStart}&ndash;{showingEnd} of {filteredItems.length}
            {trimmedQuery ? ` matching (${items.length} total)` : ''}
          </span>
          {totalPages > 1 && (
            <div className="admin-roster-email-page-controls">
              <button
                type="button"
                className="btn btn-sm btn-outline-secondary"
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                disabled={disabled || safePage <= 1}
              >
                Previous
              </button>
              <span className="admin-roster-email-page-num font-mono-tabular">
                Page {safePage} / {totalPages}
              </span>
              <button
                type="button"
                className="btn btn-sm btn-outline-secondary"
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                disabled={disabled || safePage >= totalPages}
              >
                Next
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default RosterEmailChangesPanel;
