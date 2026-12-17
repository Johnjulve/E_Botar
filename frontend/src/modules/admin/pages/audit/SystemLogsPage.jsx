/**
 * SystemLogsPage
 * System monitoring and activity logs
 */

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { Link } from 'react-router-dom';
import { Container } from '../../../../components/layout';
import { LoadingSpinner, Alert, Icon, PageHeader, Badge, Button } from '../../../../components/common';
import { logService } from '../../../../services';
import { formatDate } from '../../../../utils/formatters';
import '../../styles/admin-logs.css';

const defaultSummary = {
  total: 0,
  success: 0,
  info: 0,
  warnings: 0,
  errors: 0
};

const SystemLogsPage = () => {
  const [loading, setLoading] = useState(true);
  const [logs, setLogs] = useState([]);
  const [filter, setFilter] = useState('all'); // all, info, success, warning, error
  const [logTypeFilter, setLogTypeFilter] = useState('all'); // all, security, activity
  const [resourceTypeFilter, setResourceTypeFilter] = useState('all'); // all, Election, Candidate, User, etc.
  const [actionFilter, setActionFilter] = useState('all'); // all, create, update, delete, login, etc.
  const [searchInput, setSearchInput] = useState(''); // Input value; apply only when Search is clicked
  const appliedSearchRef = useRef(''); // last search term actually applied to API
  const [summary, setSummary] = useState({ ...defaultSummary });
  const [error, setError] = useState('');
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [groupBy, setGroupBy] = useState('none'); // none | day | hour
  const [expandedGroups, setExpandedGroups] = useState(() => new Set());

  const normalizeSummary = (data = {}) => ({
    total: data.total ?? 0,
    success: data.success ?? 0,
    info: data.info ?? 0,
    warnings: data.warnings ?? data.warning ?? 0,
    errors: data.errors ?? data.error ?? 0
  });

  // Load summary separately (always without severity, search, or other filters to get accurate counts)
  const loadSummary = useCallback(async () => {
    try {
      const params = {};
      // Only apply log_type filter to summary (if user wants to see counts for security vs activity)
      // Don't include severity, search, resource_type, or action filters
      if (logTypeFilter !== 'all') {
        params.log_type = logTypeFilter;
      }
      // Explicitly don't include severity, search, or other filters
      const response = await logService.getSystemLogs(params);
      const data = response.data || {};
      setSummary(normalizeSummary(data.summary || {}));
    } catch (err) {
      console.error('Error fetching summary:', err);
      // Don't update summary on error, keep existing values
    }
  }, [logTypeFilter]);

  const loadLogs = useCallback(async ({ silent = false } = {}) => {
    if (silent) {
      setIsRefreshing(true);
    } else {
      setLoading(true);
    }
    setError('');
    try {
      // Build query parameters
      const params = {};
      
      // Log type filter (all, security, activity)
      if (logTypeFilter !== 'all') {
        params.log_type = logTypeFilter;
      }
      
      // Severity filter (all, info, success, warning, error)
      // Note: We don't send severity to backend for summary, but we do for logs
      if (filter !== 'all') {
        params.severity = filter;
      }
      
      // Search query
      const appliedSearch = appliedSearchRef.current || '';
      if (appliedSearch.trim()) {
        params.search = appliedSearch.trim();
      }
      
      const response = await logService.getSystemLogs(params);
      const data = response.data || {};
      let allLogs = data.logs || [];
      
      // Apply resource type filter (client-side)
      if (resourceTypeFilter !== 'all') {
        allLogs = allLogs.filter(log => {
          // For activity logs, check resource_type field (now included in response)
          if (log.source === 'activity' && log.resource_type) {
            return log.resource_type.toLowerCase().includes(resourceTypeFilter.toLowerCase());
          }
          // For security events, check message/description for resource type mentions
          if (log.source === 'security' && log.message) {
            return log.message.toLowerCase().includes(resourceTypeFilter.toLowerCase());
          }
          return false;
        });
      }
      
      // Apply action filter (client-side)
      if (actionFilter !== 'all') {
        allLogs = allLogs.filter(log => {
          // Check event_type (for security) or action (for activity)
          const action = log.event_type || log.action || '';
          return action.toLowerCase() === actionFilter.toLowerCase();
        });
      }
      
      setLogs(allLogs);
      // Don't update summary here - it's loaded separately
    } catch (err) {
      console.error('Error fetching system logs:', err);
      const detail = err.response?.data?.detail || err.message || 'Failed to load system logs';
      setError(detail);
      setLogs([]);
    } finally {
      if (silent) {
        setIsRefreshing(false);
      } else {
        setLoading(false);
      }
    }
  }, [filter, logTypeFilter, resourceTypeFilter, actionFilter]);

  // Load summary when logTypeFilter changes (but not when severity filter changes)
  useEffect(() => {
    loadSummary();
  }, [loadSummary]);

  // Load logs when any filter changes
  useEffect(() => {
    loadLogs();
  }, [loadLogs]);

  // Extract unique resource types and actions from all logs (before filtering)
  // We need to fetch all logs first to populate these dropdowns
  const [allLogsForFilters, setAllLogsForFilters] = useState([]);

  // Load all logs for filter options (without filters applied)
  useEffect(() => {
    const loadFilterOptions = async () => {
      try {
        const response = await logService.getSystemLogs({ limit: 500 }); // Get more logs for filter options
        setAllLogsForFilters(response.data?.logs || []);
      } catch (err) {
        console.error('Error loading filter options:', err);
      }
    };
    loadFilterOptions();
  }, []);

  const uniqueResourceTypes = React.useMemo(() => {
    const types = new Set();
    allLogsForFilters.forEach(log => {
      // Activity logs have resource_type field (now included in API response)
      if (log.source === 'activity' && log.resource_type) {
        types.add(log.resource_type);
      }
    });
    // Add common resource types that might appear in security logs
    // These are extracted from the message content
    const commonTypes = ['Election', 'Candidate', 'User', 'Application', 'Vote', 'Ballot', 'Party', 'Position', 'Profile'];
    allLogsForFilters.forEach(log => {
      if (log.source === 'security' && log.message) {
        commonTypes.forEach(type => {
          if (log.message.toLowerCase().includes(type.toLowerCase())) {
            types.add(type);
          }
        });
      }
    });
    return Array.from(types).sort();
  }, [allLogsForFilters]);

  const uniqueActions = React.useMemo(() => {
    const actions = new Set();
    allLogsForFilters.forEach(log => {
      if (log.event_type) {
        actions.add(log.event_type);
      }
      if (log.action) {
        actions.add(log.action);
      }
    });
    return Array.from(actions).sort();
  }, [allLogsForFilters]);

  const getSeverity = (log) => log?.severity || log?.type || 'info';

  // Additional client-side filtering for severity (already handled in loadLogs, but keeping for consistency)
  const filteredLogs = filter === 'all' ? logs : logs.filter(log => getSeverity(log) === filter);

  const buildGroupKey = useCallback((log) => {
    const d = new Date(log?.timestamp);
    if (Number.isNaN(d.getTime())) return 'Unknown time';

    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');

    if (groupBy === 'hour') return `${yyyy}-${mm}-${dd} ${hh}:00`;
    return `${yyyy}-${mm}-${dd}`;
  }, [groupBy]);

  const groupedLogs = useMemo(() => {
    if (groupBy === 'none') {
      return [{ key: 'all', title: 'All logs', logs: filteredLogs }];
    }

    const map = new Map();
    filteredLogs.forEach((log) => {
      const key = buildGroupKey(log);
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(log);
    });

    const groups = Array.from(map.entries()).map(([key, groupLogs]) => ({
      key,
      title: groupBy === 'hour' ? key : formatDate(`${key}T00:00:00`, 'date'),
      logs: groupLogs,
    }));

    // Sort groups newest first based on key (YYYY-MM-DD or YYYY-MM-DD HH:00)
    groups.sort((a, b) => String(b.key).localeCompare(String(a.key)));
    return groups;
  }, [filteredLogs, groupBy, buildGroupKey]);

  useEffect(() => {
    // Auto-expand the newest group after regrouping for nicer UX
    if (groupBy === 'none') return;
    const first = groupedLogs[0]?.key;
    if (!first) return;
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      next.add(first);
      return next;
    });
  }, [groupBy, groupedLogs]);

  const toggleGroup = (key) => {
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const getLogIcon = (type) => {
    switch (type) {
      case 'success': return <Icon name="checkCircle" size={20} />;
      case 'error': return <Icon name="xCircle" size={20} />;
      case 'warning': return <Icon name="alertCircle" size={20} />;
      default: return <Icon name="info" size={20} />;
    }
  };

  const getSeverityKey = (type) => {
    switch (type) {
      case 'success':
      case 'error':
      case 'warning':
      case 'info':
        return type;
      default:
        return 'info';
    }
  };

  const filterButtons = [
    { key: 'all', label: 'All Logs', count: summary.total },
    { key: 'info', label: 'Info', count: summary.info },
    { key: 'success', label: 'Success', count: summary.success },
    { key: 'warning', label: 'Warnings', count: summary.warnings },
    { key: 'error', label: 'Errors', count: summary.errors },
  ];

  // Simple monthly backup reminder: show warning during the last 7 days of each month
  const today = new Date();
  const lastDayOfMonth = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate();
  const daysUntilMonthEnd = lastDayOfMonth - today.getDate();
  const showBackupReminder = daysUntilMonthEnd <= 7;

  return (
    <Container>
      {loading ? (
        <LoadingSpinner fullScreen text="Loading system logs..." />
      ) : (
        <div className="admin-logs-page">
          {/* Header */}
          <PageHeader
            title="System Logs & Monitoring"
            subtitle="View system activity and monitor events"
            icon={<Icon name="activity" size={22} />}
            actions={
              <div className="admin-logs-header-actions">
                <Link to="/admin" className="btn btn-secondary btn-sm">
                  Back to Dashboard
                </Link>
                <Button
                  variant="secondary"
                  size="sm"
                  loading={isRefreshing}
                  onClick={() => loadLogs({ silent: true })}
                >
                  {isRefreshing ? 'Refreshing...' : 'Refresh Logs'}
                </Button>
              </div>
            }
          />

          {error && (
            <Alert variant="danger" dismissible onClose={() => setError('')}>
              {error}
            </Alert>
          )}

          {showBackupReminder && (
            <div className="admin-logs-backup-reminder" role="status">
              <div className="admin-logs-backup-icon" aria-hidden="true">
                !
              </div>
              <div>
                <div className="admin-logs-backup-title">
                  Monthly backup reminder
                </div>
                <p className="admin-logs-backup-text">
                  You are in the last week of the month. For transparency and data safety, export and
                  back up your system and security logs for this period and store them in secure
                  offline or archival storage.
                </p>
              </div>
            </div>
          )}

          {/* Stats */}
          <div className="admin-logs-stats-grid">
            <div className="admin-logs-stat-card">
              <div className="admin-logs-stat-icon admin-logs-stat-icon--total" aria-hidden="true">
                <Icon name="activity" size={20} />
              </div>
              <div className="admin-logs-stat-value font-mono-tabular">{summary.total}</div>
              <div className="admin-logs-stat-label">Total Events</div>
            </div>

            <div className="admin-logs-stat-card">
              <div className="admin-logs-stat-icon admin-logs-stat-icon--success" aria-hidden="true">
                <Icon name="checkCircle" size={20} />
              </div>
              <div className="admin-logs-stat-value font-mono-tabular">{summary.success}</div>
              <div className="admin-logs-stat-label">Success</div>
            </div>

            <div className="admin-logs-stat-card">
              <div className="admin-logs-stat-icon admin-logs-stat-icon--warning" aria-hidden="true">
                <Icon name="alertCircle" size={20} />
              </div>
              <div className="admin-logs-stat-value font-mono-tabular">{summary.warnings}</div>
              <div className="admin-logs-stat-label">Warnings</div>
            </div>

            <div className="admin-logs-stat-card">
              <div className="admin-logs-stat-icon admin-logs-stat-icon--danger" aria-hidden="true">
                <Icon name="xCircle" size={20} />
              </div>
              <div className="admin-logs-stat-value font-mono-tabular">{summary.errors}</div>
              <div className="admin-logs-stat-label">Errors</div>
            </div>
          </div>

          {/* Advanced Filters */}
          <section className="admin-logs-filters-card" aria-labelledby="logs-filters-heading">
            <div className="admin-logs-filters-header">
              <h2 id="logs-filters-heading" className="admin-logs-section-title">
                <Icon name="activity" size={18} />
                <span>Filter Options</span>
              </h2>
              {(logTypeFilter !== 'all' || resourceTypeFilter !== 'all' || actionFilter !== 'all' || searchInput) && (
                <button
                  type="button"
                  onClick={() => {
                    setLogTypeFilter('all');
                    setResourceTypeFilter('all');
                    setActionFilter('all');
                    setSearchInput('');
                    appliedSearchRef.current = '';
                    loadLogs();
                  }}
                  className="btn btn-secondary btn-sm"
                >
                  Clear All Filters
                </button>
              )}
            </div>

            <div className="admin-logs-filters-grid">
              {/* Log Type Filter */}
              <div className="admin-logs-filter-field">
                <label htmlFor="logs-type-filter" className="admin-logs-filter-label">
                  Log Type
                </label>
                <select
                  id="logs-type-filter"
                  value={logTypeFilter}
                  onChange={(e) => setLogTypeFilter(e.target.value)}
                  className="form-select form-select-sm"
                >
                  <option value="all">All Logs</option>
                  <option value="security">Security Events</option>
                  <option value="activity">Activity Logs</option>
                </select>
              </div>

              {/* Resource Type Filter */}
              <div className="admin-logs-filter-field">
                <label htmlFor="logs-resource-filter" className="admin-logs-filter-label">
                  Resource Type
                </label>
                <select
                  id="logs-resource-filter"
                  value={resourceTypeFilter}
                  onChange={(e) => setResourceTypeFilter(e.target.value)}
                  className="form-select form-select-sm"
                >
                  <option value="all">All Resources</option>
                  {uniqueResourceTypes.map(type => (
                    <option key={type} value={type}>{type}</option>
                  ))}
                </select>
              </div>

              {/* Action Filter */}
              <div className="admin-logs-filter-field">
                <label htmlFor="logs-action-filter" className="admin-logs-filter-label">
                  Action
                </label>
                <select
                  id="logs-action-filter"
                  value={actionFilter}
                  onChange={(e) => setActionFilter(e.target.value)}
                  className="form-select form-select-sm"
                >
                  <option value="all">All Actions</option>
                  {uniqueActions.map(action => (
                    <option key={action} value={action}>
                      {action.charAt(0).toUpperCase() + action.slice(1)}
                    </option>
                  ))}
                </select>
              </div>

              {/* Search */}
              <div className="admin-logs-filter-field">
                <label htmlFor="logs-search-input" className="admin-logs-filter-label">
                  Search
                </label>
                <div className="admin-logs-search-row">
                  <input
                    id="logs-search-input"
                    type="text"
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    placeholder="Search logs..."
                    className="form-control form-control-sm"
                  />
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => {
                      appliedSearchRef.current = searchInput;
                      loadLogs();
                    }}
                  >
                    Search
                  </button>
                </div>
              </div>
            </div>
          </section>

          {/* Severity Filter Tabs */}
          <div className="admin-logs-tabs" role="group" aria-label="Filter logs by severity">
            {filterButtons.map(btn => (
              <button
                key={btn.key}
                type="button"
                onClick={() => setFilter(btn.key)}
                className={`admin-logs-tab-btn ${filter === btn.key ? 'is-active' : ''}`}
                aria-pressed={filter === btn.key}
              >
                <span>{btn.label}</span>
                <span className="font-mono-tabular">({btn.count})</span>
              </button>
            ))}
          </div>

          {/* Logs List */}
          {filteredLogs.length > 0 ? (
            <div className="admin-logs-list">
              <div className="admin-logs-grouping-card">
                <div className="admin-logs-grouping-header">
                  <div className="admin-logs-section-title">
                    <Icon name="activity" size={18} />
                    <span>Grouping</span>
                  </div>
                  <div className="admin-logs-tabs" role="group" aria-label="Group logs by time">
                    <button
                      type="button"
                      className={`admin-logs-tab-btn ${groupBy === 'none' ? 'is-active' : ''}`}
                      aria-pressed={groupBy === 'none'}
                      onClick={() => setGroupBy('none')}
                    >
                      None
                    </button>
                    <button
                      type="button"
                      className={`admin-logs-tab-btn ${groupBy === 'day' ? 'is-active' : ''}`}
                      aria-pressed={groupBy === 'day'}
                      onClick={() => setGroupBy('day')}
                    >
                      By Day
                    </button>
                    <button
                      type="button"
                      className={`admin-logs-tab-btn ${groupBy === 'hour' ? 'is-active' : ''}`}
                      aria-pressed={groupBy === 'hour'}
                      onClick={() => setGroupBy('hour')}
                    >
                      By Hour
                    </button>
                  </div>
                </div>
                <div className="admin-logs-grouping-hint">
                  Click a group header to expand/collapse logs.
                </div>
              </div>

              {groupedLogs.map((group) => {
                const isExpanded = groupBy === 'none' ? true : expandedGroups.has(group.key);
                return (
                  <div key={group.key} className="admin-logs-group">
                    {groupBy !== 'none' && (
                      <button
                        type="button"
                        onClick={() => toggleGroup(group.key)}
                        aria-expanded={isExpanded}
                        className="admin-logs-group-toggle"
                      >
                        <span className="admin-logs-group-heading">
                          <span>{group.title}</span>
                          <span className="admin-logs-group-count font-mono-tabular">
                            ({group.logs.length})
                          </span>
                        </span>
                        <span className="admin-logs-group-indicator" aria-hidden="true">{isExpanded ? '−' : '+'}</span>
                      </button>
                    )}

                    {isExpanded && (
                      <>
                        {group.logs.map((log) => {
                          const severity = getSeverity(log);
                          const severityKey = getSeverityKey(severity);
                          return (
                            <div
                              key={log.id}
                              className="admin-logs-item"
                            >
                              <div className={`admin-logs-icon-container severity-${severityKey}`} aria-hidden="true">
                                {getLogIcon(severityKey)}
                              </div>

                              <div className="admin-logs-content">
                                <div className="admin-logs-message">
                                  {log.message || log.event_label}
                                </div>
                                {log.event_label && (
                                  <div className="admin-logs-event-label">
                                    {log.event_label}
                                    {log.source && (
                                      <>
                                        {' • '}
                                        {log.source === 'security' ? 'Security Event' : 'Activity Log'}
                                      </>
                                    )}
                                  </div>
                                )}
                                <div className="admin-logs-meta">
                                  <span className="font-mono-tabular">{formatDate(log.timestamp, 'datetime')}</span>
                                  <span aria-hidden="true">•</span>
                                  <span>By: {log.user || 'System'}</span>
                                </div>
                              </div>

                              <Badge
                                soft
                                variant={severityKey === 'error' ? 'danger' : severityKey}
                                className="admin-logs-severity-badge"
                              >
                                {severity}
                              </Badge>
                            </div>
                          );
                        })}
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="admin-logs-empty">
              <div className="admin-logs-empty-icon" aria-hidden="true">
                <Icon name="activity" size={28} />
              </div>
              <h2 className="admin-logs-empty-title">
                No Logs Found
              </h2>
              <p className="admin-logs-empty-text">
                No {filter !== 'all' ? filter : ''} logs to display.
              </p>
            </div>
          )}
        </div>
      )}
    </Container>
  );
};

export default SystemLogsPage;
