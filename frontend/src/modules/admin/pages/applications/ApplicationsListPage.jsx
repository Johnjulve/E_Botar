/**
 * ApplicationsListPage
 * View and filter all candidate applications
 */

import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { Container } from '../../../../components/layout';
import { LoadingSpinner, Icon, PageHeader } from '../../../../components/common';
import { candidateService } from '../../../../services';
import { formatDate, getApplicationStatus } from '../../../../utils/formatters';
import { getInitials } from '../../../../utils/helpers';
import '../../styles/admin-applications.css';

const getStatusModifier = (variant) => {
  switch (variant) {
    case 'warning':
      return 'admin-app-status--warning';
    case 'success':
      return 'admin-app-status--success';
    case 'danger':
      return 'admin-app-status--danger';
    default:
      return 'admin-app-status--neutral';
  }
};

const ApplicationsListPage = () => {
  const [applications, setApplications] = useState([]);
  const [filteredApps, setFilteredApps] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('all'); // all, pending, approved, rejected
  const [searchQuery, setSearchQuery] = useState('');
  const [pageSize, setPageSize] = useState(20); // 20 | 50 | Infinity (All)
  const [currentPage, setCurrentPage] = useState(1);

  useEffect(() => {
    fetchApplications();
  }, []);

  useEffect(() => {
    filterApplications();
  }, [filter, applications, searchQuery]);

  useEffect(() => {
    setCurrentPage(1);
  }, [filter, pageSize, searchQuery]);

  const fetchApplications = async () => {
    try {
      setLoading(true);
      const response = await candidateService.getAllApplications();
      setApplications(response.data || []);
    } catch (error) {
      console.error('Error fetching applications:', error);
    } finally {
      setLoading(false);
    }
  };

  const filterApplications = () => {
    let list = applications;
    if (filter !== 'all') {
      list = list.filter(app => app.status === filter);
    }
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      list = list.filter(app => {
        const fullName = `${app.user?.first_name || ''} ${app.user?.last_name || ''}`.toLowerCase();
        const email = (app.user?.email || '').toLowerCase();
        const pos = (app.position?.name || '').toLowerCase();
        const elec = (app.election?.title || '').toLowerCase();
        const party = (app.party?.name || '').toLowerCase();
        return fullName.includes(q) || email.includes(q) || pos.includes(q) || elec.includes(q) || party.includes(q);
      });
    }
    setFilteredApps(list);
  };

  const totalRows = filteredApps.length;
  const effectivePageSize = Number.isFinite(pageSize) ? pageSize : totalRows || 1;
  const totalPages = Math.max(1, Math.ceil(totalRows / effectivePageSize));
  const safeCurrentPage = Math.min(Math.max(1, currentPage), totalPages);
  const startIndex = (safeCurrentPage - 1) * effectivePageSize;
  const endIndexExclusive = Math.min(startIndex + effectivePageSize, totalRows);
  const paginatedApps = filteredApps.slice(startIndex, endIndexExclusive);

  if (loading) {
    return <LoadingSpinner fullScreen text="Loading applications..." />;
  }

  const pendingCount = applications.filter(a => a.status === 'pending').length;
  const approvedCount = applications.filter(a => a.status === 'approved').length;
  const rejectedCount = applications.filter(a => a.status === 'rejected').length;

  const filterButtons = [
    { key: 'all', label: 'All Applications', count: applications.length, icon: 'tasks' },
    { key: 'pending', label: 'Pending', count: pendingCount, icon: 'clock' },
    { key: 'approved', label: 'Approved', count: approvedCount, icon: 'checkCircle' },
    { key: 'rejected', label: 'Rejected', count: rejectedCount, icon: 'xCircle' }
  ];

  return (
    <Container>
      <div className="admin-applications-page">
        <PageHeader
          title="Candidate Applications"
          subtitle="Review and manage all candidate applications"
          icon={<Icon name="tasks" size={22} />}
          actions={
            <Link to="/admin" className="btn btn-secondary btn-sm">
              Back to Dashboard
            </Link>
          }
        />

        {/* Search & Filter Toolbar */}
        <div className="admin-apps-toolbar">
          <div className="admin-apps-search">
            <Icon name="search" size={16} className="admin-apps-search-icon" aria-hidden="true" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search candidate, position, or election..."
              aria-label="Search applications"
              className="admin-apps-search-input"
            />
            {searchQuery && (
              <button
                type="button"
                className="admin-apps-search-clear"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
              >
                ×
              </button>
            )}
          </div>

          <div className="admin-apps-filters" role="group" aria-label="Filter applications">
            {filterButtons.map(btn => {
              const isActive = filter === btn.key;
              return (
                <button
                  key={btn.key}
                  type="button"
                  onClick={() => setFilter(btn.key)}
                  aria-pressed={isActive}
                  className={`admin-apps-filter-btn admin-apps-filter-btn--${btn.key} ${isActive ? 'active' : ''}`}
                >
                  <Icon name={btn.icon} size={15} />
                  <span>{btn.label}</span>
                  <span className="admin-apps-filter-count font-mono-tabular">{btn.count}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Applications Grid */}
        {filteredApps.length > 0 ? (
          <>
            <div className="admin-apps-grid">
              {paginatedApps.map(application => {
                const status = getApplicationStatus(application.status);
                const statusModifier = getStatusModifier(status.variant);

                return (
                  <article key={application.id} className="admin-app-card">
                    <div className="admin-app-card-top">
                      <div className="admin-app-card-identity">
                        <div className="admin-app-avatar" aria-hidden="true">
                          {getInitials(`${application.user?.first_name || ''} ${application.user?.last_name || ''}`.trim()) || '?'}
                        </div>
                        <div className="admin-app-identity-text">
                          <h2 className="admin-app-name">
                            {application.user?.first_name} {application.user?.last_name}
                          </h2>
                          <p className="admin-app-email">
                            {application.user?.email}
                          </p>
                        </div>
                      </div>
                      <span className={`admin-app-status ${statusModifier}`}>
                        {status.label}
                      </span>
                    </div>

                    <div className="admin-app-meta">
                      <div className="admin-app-meta-row">
                        <span className="admin-app-meta-label">
                          <Icon name="briefcase" size={14} />
                          Position
                        </span>
                        <span className="admin-app-meta-value">
                          {application.position?.name}
                        </span>
                      </div>
                      <div className="admin-app-meta-row">
                        <span className="admin-app-meta-label">
                          <Icon name="calendar" size={14} />
                          Election
                        </span>
                        <span className="admin-app-meta-value">
                          {application.election?.title}
                        </span>
                      </div>
                      {application.party && (
                        <div className="admin-app-meta-row">
                          <span className="admin-app-meta-label">
                            <Icon name="users" size={14} />
                            Party
                          </span>
                          <span className="admin-app-meta-value">
                            {application.party.name}
                          </span>
                        </div>
                      )}
                      <div className="admin-app-meta-row">
                        <span className="admin-app-meta-label">
                          <Icon name="clock" size={14} />
                          Submitted
                        </span>
                        <span className="admin-app-meta-value font-mono-tabular">
                          {formatDate(application.submitted_at, 'date')}
                        </span>
                      </div>
                    </div>

                    {application.manifesto && (
                      <p className="admin-app-manifesto">
                        {application.manifesto}
                      </p>
                    )}

                    <div className="admin-app-card-footer">
                      <Link
                        to={`/admin/applications/${application.id}`}
                        className={`btn btn-sm ${
                          application.status === 'pending' ? 'btn-primary' : 'btn-secondary'
                        }`}
                      >
                        {application.status === 'pending' ? (
                          <>
                            <Icon name="tasks" size={14} />
                            Review Application
                          </>
                        ) : (
                          <>
                            <Icon name="eye" size={14} />
                            View Details
                          </>
                        )}
                      </Link>
                    </div>
                  </article>
                );
              })}
            </div>

            <div className="admin-apps-pagination">
              <div className="admin-apps-pagination-info">
                <span className="font-mono-tabular">
                  Page {safeCurrentPage} of {totalPages}
                </span>
                <span className="admin-apps-pagination-range font-mono-tabular">
                  ({totalRows === 0 ? 0 : startIndex + 1}-{endIndexExclusive} of {totalRows})
                </span>
              </div>

              <div className="admin-apps-pagination-controls">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  disabled={safeCurrentPage <= 1}
                >
                  Prev
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                  disabled={safeCurrentPage >= totalPages}
                >
                  Next
                </button>

                <div className="admin-apps-page-size">
                  <label htmlFor="apps-page-size" className="admin-apps-page-size-label">
                    View
                  </label>
                  <select
                    id="apps-page-size"
                    className="form-select form-select-sm font-mono-tabular"
                    value={Number.isFinite(pageSize) ? String(pageSize) : 'all'}
                    onChange={(e) => {
                      const value = e.target.value;
                      if (value === 'all') setPageSize(Infinity);
                      else setPageSize(Number(value));
                    }}
                  >
                    <option value="20">20</option>
                    <option value="50">50</option>
                    <option value="all">All</option>
                  </select>
                </div>
              </div>
            </div>
          </>
        ) : (
          <div className="admin-apps-empty">
            <div className="admin-apps-empty-icon" aria-hidden="true">
              <Icon name="tasks" size={28} />
            </div>
            <h2 className="admin-apps-empty-title">
              {searchQuery
                ? `No applications matching "${searchQuery}"`
                : `No ${filter !== 'all' ? filter : ''} Applications`}
            </h2>
            <p className="admin-apps-empty-text">
              {searchQuery
                ? 'Try adjusting your search keywords or clear the search field.'
                : `There are no ${filter !== 'all' ? filter : ''} applications at this time.`}
            </p>
          </div>
        )}
      </div>
    </Container>
  );
};

export default ApplicationsListPage;

