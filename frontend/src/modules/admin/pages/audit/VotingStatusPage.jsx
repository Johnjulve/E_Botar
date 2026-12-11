/**
 * VotingStatusPage
 * Admin/staff view of per-election voting status with summary.
 */

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { Link } from 'react-router-dom';
import { Container } from '../../../../components/layout';
import { LoadingSpinner, Icon, PageHeader } from '../../../../components/common';
import { authService, electionService, votingService, adaptVotingStatusList } from '../../../../services';
import { useDebounce } from '../../../../hooks/useDebounce';
import { formatNumber } from '../../../../utils/formatters';
import { formatYearLevelNumeric, parseYearLevelNumber } from '../../../../utils/helpers';
import { useTableSort } from '../../../../hooks/useTableSort';
import { useSlidingWindowPagination } from '../../../../hooks/useSlidingWindowPagination';
import { SortableHeader } from '../../../../components/common/SortableHeader';
import '../../styles/admin-audit.css';

const csvEscape = (val) => {
  const s = String(val ?? '');
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
};

const VotingStatusPage = () => {
  const [loading, setLoading] = useState(true);
  const [elections, setElections] = useState([]);
  const [selectedElectionId, setSelectedElectionId] = useState('');
  const [summary, setSummary] = useState(null);
  const [filters, setFilters] = useState({
    has_voted: '',
    search: '',
  });
  const debouncedSearch = useDebounce(filters.search, 300);
  const [showSearchFilters, setShowSearchFilters] = useState(false);
  const [searchFields, setSearchFields] = useState({
    name: true,
    email: true,
    username: true,
    studentId: true,
  });
  const [courseCatalog, setCourseCatalog] = useState([]);
  const [courseFilters, setCourseFilters] = useState({
    courseListSearch: '',
    advancedCourseCodes: [],
    advancedYearLevels: [],
  });
  const dropdownRef = useRef(null);
  const [activeDropdown, setActiveDropdown] = useState(null);

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target)) {
        setActiveDropdown(null);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, []);

  const fetchVotingData = useCallback(
    async (pageNumber, currentSize) => {
      if (!selectedElectionId) {
        setSummary(null);
        return { results: [], count: 0, totalPages: 1 };
      }
      const params = {
        election_id: selectedElectionId,
        page: pageNumber,
        page_size: currentSize,
      };
      if (filters.has_voted) {
        params.has_voted = filters.has_voted;
      }
      if (debouncedSearch.trim()) {
        params.search = debouncedSearch.trim();
      }
      if (courseFilters.advancedCourseCodes.length > 0) {
        params.course_codes = courseFilters.advancedCourseCodes.join(',');
      }
      if (courseFilters.advancedYearLevels.length > 0) {
        params.year_levels = courseFilters.advancedYearLevels.join(',');
      }
      const res = await votingService.getVotingStatus(params);
      const data = res.data || {};
      setSummary(data.summary || null);
      const rawResults = Array.isArray(data.results) ? data.results : [];
      const adapted = adaptVotingStatusList(rawResults);
      const count = typeof data.count === 'number' ? data.count : adapted.length;
      return {
        results: adapted,
        count,
        totalPages: Math.max(1, Math.ceil(count / currentSize)),
      };
    },
    [
      selectedElectionId,
      filters.has_voted,
      debouncedSearch,
      courseFilters.advancedCourseCodes,
      courseFilters.advancedYearLevels,
    ]
  );

  const {
    items: rows,
    page: safeCurrentPage,
    pageSize,
    totalPages,
    totalCount,
    nextPage,
    prevPage,
    setPageSize,
  } = useSlidingWindowPagination({
    fetchFn: fetchVotingData,
    dependencies: [
      selectedElectionId,
      filters.has_voted,
      debouncedSearch,
      courseFilters.advancedCourseCodes,
      courseFilters.advancedYearLevels,
    ],
    initialPageSize: 50,
    windowSize: 4,
  });

  useEffect(() => {
    fetchElections();
  }, []);

  useEffect(() => {
    let cancelled = false;
    authService
      .getCourses()
      .then((res) => {
        if (!cancelled) setCourseCatalog(Array.isArray(res.data) ? res.data : []);
      })
      .catch(() => {
        if (!cancelled) setCourseCatalog([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const uniqueYearLevels = useMemo(() => {
    const s = new Set();
    rows.forEach((u) => {
      const n = formatYearLevelNumeric(u.year_level);
      if (n) s.add(n);
    });
    return Array.from(s).sort((a, b) => {
      const na = parseYearLevelNumber(a) ?? 999;
      const nb = parseYearLevelNumber(b) ?? 999;
      if (na !== nb) return na - nb;
      return a.localeCompare(b);
    });
  }, [rows]);

  const filteredCourseCatalog = useMemo(() => {
    const q = courseFilters.courseListSearch.trim().toLowerCase();
    const list = courseCatalog.filter((c) => c.code);
    if (!q) return list;
    return list.filter((c) => {
      const name = (c.name || '').toLowerCase();
      const code = (c.code || '').toLowerCase();
      const dept = (c.department || '').toLowerCase();
      const dname = (c.department_name || '').toLowerCase();
      return (
        name.includes(q) ||
        code.includes(q) ||
        dept.includes(q) ||
        dname.includes(q)
      );
    });
  }, [courseCatalog, courseFilters.courseListSearch]);

  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (filters.has_voted) count += 1;
    if (courseFilters.advancedCourseCodes.length > 0) count += courseFilters.advancedCourseCodes.length;
    if (courseFilters.advancedYearLevels.length > 0) count += courseFilters.advancedYearLevels.length;
    return count;
  }, [filters.has_voted, courseFilters.advancedCourseCodes, courseFilters.advancedYearLevels]);

  const fetchElections = async () => {
    try {
      setLoading(true);
      const res = await electionService.getAll();
      setElections(res.data || []);
    } catch (error) {
      console.error('Error fetching elections for voting status:', error);
      setElections([]);
    } finally {
      setLoading(false);
    }
  };

  const handleFilterChange = (field, value) => {
    setFilters((prev) => ({
      ...prev,
      [field]: value,
    }));
  };

  const toggleSearchField = (field) => {
    setSearchFields((prev) => ({
      ...prev,
      [field]: !prev[field],
    }));
  };

  const toggleAdvancedCourse = (code) => {
    if (!code) return;
    setCourseFilters((prev) => ({
      ...prev,
      advancedCourseCodes: prev.advancedCourseCodes.includes(code)
        ? prev.advancedCourseCodes.filter((c) => c !== code)
        : [...prev.advancedCourseCodes, code],
    }));
  };

  const toggleAdvancedYear = (yearLabel) => {
    setCourseFilters((prev) => ({
      ...prev,
      advancedYearLevels: prev.advancedYearLevels.includes(yearLabel)
        ? prev.advancedYearLevels.filter((y) => y !== yearLabel)
        : [...prev.advancedYearLevels, yearLabel],
    }));
  };

  const clearAdvancedAttributeFilters = () => {
    setCourseFilters((prev) => ({
      ...prev,
      advancedCourseCodes: [],
      advancedYearLevels: [],
      courseListSearch: '',
    }));
  };

  const startIndexDisplay = totalCount === 0 ? 0 : (safeCurrentPage - 1) * pageSize + 1;
  const endIndexDisplay = Math.min(safeCurrentPage * pageSize, totalCount);

  const getVotingSortValue = (u, key) => {

    switch (key) {
      case 'first_name':
        return (u.user?.first_name || '').toLowerCase();
      case 'middle_name':
        return (u.middle_name || '').toLowerCase();
      case 'last_name':
        return (u.user?.last_name || '').toLowerCase();
      case 'id':
        return (u.student_id || u.user?.username || '').toLowerCase();
      case 'course':
        return (u.course?.name || u.course?.code || '').toLowerCase();
      case 'year_level': {
        const n = parseYearLevelNumber(u.year_level);
        return n == null ? Number.POSITIVE_INFINITY : n;
      }
      case 'status':
        return u.has_voted ? 1 : 0;
      default:
        return '';
    }
  };

  const { sortedRows: sortedVotingRows, sortConfig, handleSort } = useTableSort(
    rows,
    getVotingSortValue
  );
  const paginatedRows = sortedVotingRows;

  const selectedElection = elections.find((e) => String(e.id) === String(selectedElectionId));


  const handleExportCsv = () => {
    const toExport = paginatedRows;
    if (!toExport.length) return;

    const headers = [
      'First Name',
      'Middle Name',
      'Last Name',
      'ID',
      'Course',
      'Year Level',
      'Vote Status',
    ];
    const lines = [headers.join(',')];

    toExport.forEach((u) => {
      const voteStatus = u.has_voted ? 'Voted' : 'Not Voted';
      const course =
        u.course?.name || u.course?.code || (u.course ? String(u.course) : '');
      lines.push(
        [
          csvEscape(u.user?.first_name || ''),
          csvEscape(u.middle_name || ''),
          csvEscape(u.user?.last_name || ''),
          csvEscape(u.student_id || u.user?.username || ''),
          csvEscape(course),
          csvEscape(formatYearLevelNumeric(u.year_level) || u.year_level || ''),
          csvEscape(voteStatus),
        ].join(',')
      );
    });

    const blob = new Blob([`\uFEFF${lines.join('\r\n')}`], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const titleSlug = (selectedElection?.title || 'voting-status')
      .replace(/[^\w-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 72);
    const scopeLabel = Number.isFinite(pageSize)
      ? `page${safeCurrentPage}_of${totalPages}`
      : 'all_filtered';
    a.href = url;
    a.download = `${titleSlug || 'voting-status'}_${scopeLabel}_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  if (loading && !elections.length && !selectedElectionId) {
    return <LoadingSpinner fullScreen text="Loading voting status..." />;
  }

  return (
    <Container>
      <div className="admin-audit-page admin-voting-status-page">
        <PageHeader
          title="Voting Status"
          subtitle="View who has voted and who has not for a selected election."
          icon={<Icon name="vote" size={22} />}
          actions={
            <Link to="/admin" className="btn btn-secondary btn-sm">
              Back to Dashboard
            </Link>
          }
        />

        {selectedElection && summary && (
          <div className="admin-audit-stats-grid">
            <button
              type="button"
              className={`admin-audit-stat-card ${filters.has_voted === '' ? 'is-active' : ''}`}
              onClick={() => handleFilterChange('has_voted', '')}
              aria-pressed={filters.has_voted === ''}
              title="Show all eligible students"
            >
              <span className="admin-audit-stat-icon admin-audit-stat-icon--total" aria-hidden="true">
                <Icon name="users" size={20} />
              </span>
              <span className="admin-audit-stat-value font-mono-tabular">
                {formatNumber(summary.total_eligible_students || 0)}
              </span>
              <span className="admin-audit-stat-label">Total Eligible</span>
            </button>
            <button
              type="button"
              className={`admin-audit-stat-card ${filters.has_voted === 'true' ? 'is-active' : ''}`}
              onClick={() => handleFilterChange('has_voted', 'true')}
              aria-pressed={filters.has_voted === 'true'}
              title="Filter by voted students"
            >
              <span className="admin-audit-stat-icon admin-audit-stat-icon--voted" aria-hidden="true">
                <Icon name="checkCircle" size={20} />
              </span>
              <span className="admin-audit-stat-value font-mono-tabular">
                {formatNumber(summary.total_voted || 0)}
              </span>
              <span className="admin-audit-stat-label">Total Voted</span>
            </button>
            <button
              type="button"
              className={`admin-audit-stat-card ${filters.has_voted === 'false' ? 'is-active' : ''}`}
              onClick={() => handleFilterChange('has_voted', 'false')}
              aria-pressed={filters.has_voted === 'false'}
              title="Filter by students who have not voted"
            >
              <span className="admin-audit-stat-icon admin-audit-stat-icon--pending" aria-hidden="true">
                <Icon name="clock" size={20} />
              </span>
              <span className="admin-audit-stat-value font-mono-tabular">
                {formatNumber(summary.total_not_voted || 0)}
              </span>
              <span className="admin-audit-stat-label">Total Not Voted</span>
            </button>
          </div>
        )}

        {/* Filter & Action Toolbar */}
        <div className="admin-audit-toolbar" ref={dropdownRef}>
          <div className="admin-audit-toolbar-left">
            {/* Search Input Pill */}
            <div className="admin-audit-search">
              <Icon name="search" size={16} className="admin-audit-search-icon" aria-hidden="true" />
              <input
                type="text"
                value={filters.search}
                onChange={(e) => handleFilterChange('search', e.target.value)}
                placeholder="Search by name, email, username, or student ID..."
                aria-label="Search students"
                className="admin-audit-search-input"
              />
              {filters.search && (
                <button
                  type="button"
                  className="admin-audit-search-clear"
                  onClick={() => handleFilterChange('search', '')}
                  aria-label="Clear search"
                >
                  ×
                </button>
              )}
            </div>

            {/* Election Dropdown Pill */}
            <div className="admin-audit-dropdown-wrap">
              <button
                type="button"
                className={`admin-audit-dropdown-btn ${selectedElectionId ? 'is-active' : ''}`}
                aria-expanded={activeDropdown === 'election'}
                onClick={() => setActiveDropdown((prev) => (prev === 'election' ? null : 'election'))}
              >
                <span className="admin-audit-dropdown-title">
                  <span>Election</span>
                  <Icon name="chevronDown" size={12} />
                </span>
                <span className="admin-audit-dropdown-sub">
                  {selectedElection ? selectedElection.title : 'Select Election'}
                </span>
              </button>
              {activeDropdown === 'election' && (
                <div className="admin-audit-popover">
                  <button
                    type="button"
                    className={`admin-audit-dropdown-item ${!selectedElectionId ? 'is-selected' : ''}`}
                    onClick={() => {
                      setSelectedElectionId('');
                      setActiveDropdown(null);
                    }}
                  >
                    -- Select election --
                  </button>
                  {elections.map((election) => (
                    <button
                      type="button"
                      key={election.id}
                      className={`admin-audit-dropdown-item ${String(selectedElectionId) === String(election.id) ? 'is-selected' : ''}`}
                      onClick={() => {
                        setSelectedElectionId(election.id);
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
                className={`admin-audit-dropdown-btn ${filters.has_voted !== '' ? 'is-active' : ''}`}
                aria-expanded={activeDropdown === 'has_voted'}
                onClick={() => setActiveDropdown((prev) => (prev === 'has_voted' ? null : 'has_voted'))}
              >
                <span className="admin-audit-dropdown-title">
                  <span>Vote Status</span>
                  <Icon name="chevronDown" size={12} />
                </span>
                <span className="admin-audit-dropdown-sub">
                  {filters.has_voted === 'true'
                    ? 'Voted'
                    : filters.has_voted === 'false'
                      ? 'Not Voted'
                      : 'All Statuses'}
                </span>
              </button>
              {activeDropdown === 'has_voted' && (
                <div className="admin-audit-popover">
                  {[
                    { key: '', label: 'All Statuses' },
                    { key: 'true', label: 'Voted' },
                    { key: 'false', label: 'Not Voted' },
                  ].map((st) => (
                    <button
                      type="button"
                      key={st.key}
                      className={`admin-audit-dropdown-item ${filters.has_voted === st.key ? 'is-selected' : ''}`}
                      onClick={() => {
                        handleFilterChange('has_voted', st.key);
                        setActiveDropdown(null);
                      }}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Advanced Filters Button */}
            <button
              type="button"
              className={`admin-audit-advanced-btn ${showSearchFilters ? 'is-active' : ''}`}
              aria-expanded={showSearchFilters}
              onClick={() => setShowSearchFilters((prev) => !prev)}
            >
              <Icon name="sliders" size={15} />
              <span>Advanced Filters</span>
              {activeFilterCount > 0 && (
                <span className="admin-audit-filter-count font-mono-tabular">
                  {activeFilterCount}
                </span>
              )}
            </button>
          </div>

          <div className="admin-audit-toolbar-right">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={handleExportCsv}
              disabled={!rows.length || !selectedElectionId}
              title={selectedElectionId ? `Export current page (${paginatedRows.length} rows) as CSV` : 'Select an election to export'}
            >
              <Icon name="download" size={15} />
              <span>Export CSV</span>
            </button>
          </div>
        </div>

        {selectedElectionId && showSearchFilters && (
          <div className="admin-audit-advanced-panel">
            <div className="admin-audit-advanced-row">
              <label htmlFor="voting-status-advanced-select" className="admin-audit-advanced-label">
                Voting status
              </label>
              <select
                id="voting-status-advanced-select"
                value={filters.has_voted}
                onChange={(e) => handleFilterChange('has_voted', e.target.value)}
                className="form-select form-select-sm admin-audit-advanced-select"
              >
                <option value="">All</option>
                <option value="true">Voted</option>
                <option value="false">Not Voted</option>
              </select>
            </div>

            <div className="admin-audit-advanced-row">
              <span className="admin-audit-advanced-label">Search in</span>
              <div className="admin-audit-chips">
                <label className={`admin-audit-chip ${searchFields.name ? 'is-active' : ''}`}>
                  <input
                    type="checkbox"
                    checked={searchFields.name}
                    onChange={() => toggleSearchField('name')}
                  />
                  <span>Name</span>
                </label>
                <label className={`admin-audit-chip ${searchFields.email ? 'is-active' : ''}`}>
                  <input
                    type="checkbox"
                    checked={searchFields.email}
                    onChange={() => toggleSearchField('email')}
                  />
                  <span>Email</span>
                </label>
                <label className={`admin-audit-chip ${searchFields.username ? 'is-active' : ''}`}>
                  <input
                    type="checkbox"
                    checked={searchFields.username}
                    onChange={() => toggleSearchField('username')}
                  />
                  <span>Username</span>
                </label>
                <label className={`admin-audit-chip ${searchFields.studentId ? 'is-active' : ''}`}>
                  <input
                    type="checkbox"
                    checked={searchFields.studentId}
                    onChange={() => toggleSearchField('studentId')}
                  />
                  <span>ID</span>
                </label>
              </div>
            </div>

            <div className="admin-audit-advanced-row admin-audit-advanced-row--stack">
              <span className="admin-audit-advanced-label">Courses</span>
              <div className="admin-audit-listbox">
                <input
                  type="search"
                  className="form-control form-control-sm"
                  placeholder="Search courses by name, code, or department…"
                  value={courseFilters.courseListSearch}
                  onChange={(e) =>
                    setCourseFilters((prev) => ({
                      ...prev,
                      courseListSearch: e.target.value,
                    }))
                  }
                  aria-label="Filter course list"
                  disabled={courseCatalog.length === 0}
                />
                {courseCatalog.length === 0 ? (
                  <span className="admin-audit-muted-note">Loading courses…</span>
                ) : (
                  <>
                    <div className="admin-audit-listbox-meta font-mono-tabular">
                      {filteredCourseCatalog.length} of {courseCatalog.length} shown
                      {courseFilters.advancedCourseCodes.length > 0 && (
                        <> · {courseFilters.advancedCourseCodes.length} selected</>
                      )}
                    </div>
                    <div
                      className="admin-audit-listbox-list"
                      role="listbox"
                      aria-multiselectable="true"
                      aria-label="Courses. Use checkboxes to select multiple."
                    >
                      {filteredCourseCatalog.length === 0 ? (
                        <div className="admin-audit-muted-note">No courses match your search.</div>
                      ) : (
                        filteredCourseCatalog.map((c) => {
                          const code = c.code;
                          const checked = courseFilters.advancedCourseCodes.includes(code);
                          return (
                            <label
                              key={code}
                              className={`admin-audit-listbox-option ${checked ? 'is-selected' : ''}`}
                              role="option"
                              aria-selected={checked}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleAdvancedCourse(code)}
                              />
                              <span className="admin-audit-listbox-text">
                                <span className="admin-audit-listbox-name">{c.name || code}</span>
                                <span className="admin-audit-listbox-code font-mono-tabular">{code}</span>
                                {(c.department_name || c.department) && (
                                  <span className="admin-audit-listbox-dept">
                                    {c.department_name || c.department}
                                  </span>
                                )}
                              </span>
                            </label>
                          );
                        })
                      )}
                    </div>
                  </>
                )}
              </div>
            </div>

            <div className="admin-audit-advanced-row">
              <span className="admin-audit-advanced-label">Year level</span>
              <div className="admin-audit-chips">
                {uniqueYearLevels.length === 0 ? (
                  <span className="admin-audit-muted-note">No year levels in current list</span>
                ) : (
                  uniqueYearLevels.map((yl) => {
                    const checked = courseFilters.advancedYearLevels.includes(yl);
                    return (
                      <label key={yl} className={`admin-audit-chip ${checked ? 'is-active' : ''}`}>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleAdvancedYear(yl)}
                        />
                        <span className="font-mono-tabular">{yl}</span>
                      </label>
                    );
                  })
                )}
              </div>
            </div>

            {(courseFilters.advancedCourseCodes.length > 0 || courseFilters.advancedYearLevels.length > 0) && (
              <div className="admin-audit-advanced-actions">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={clearAdvancedAttributeFilters}
                >
                  Clear course / year filters
                </button>
              </div>
            )}
          </div>
        )}

        {selectedElectionId ? (
          rows.length > 0 ? (
            <div className="admin-audit-table-card">
              <div className="admin-audit-table-scroll">
                <table className="admin-audit-table">
                  <thead>
                    <tr>
                      <SortableHeader label="FIRST NAME" sortKey="first_name" sortConfig={sortConfig} onSort={handleSort} />
                      <SortableHeader label="MIDDLE NAME" sortKey="middle_name" sortConfig={sortConfig} onSort={handleSort} />
                      <SortableHeader label="LAST NAME" sortKey="last_name" sortConfig={sortConfig} onSort={handleSort} />
                      <SortableHeader label="ID" sortKey="id" sortConfig={sortConfig} onSort={handleSort} />
                      <SortableHeader label="COURSE" sortKey="course" sortConfig={sortConfig} onSort={handleSort} />
                      <SortableHeader label="YEAR LEVEL" sortKey="year_level" sortConfig={sortConfig} onSort={handleSort} />
                      <SortableHeader label="VOTE STATUS" sortKey="status" sortConfig={sortConfig} onSort={handleSort} align="center" />
                    </tr>
                  </thead>

                  <tbody>
                    {paginatedRows.map((u) => (
                      <tr key={u.id}>
                        <td>{u.user?.first_name || '—'}</td>
                        <td>{u.middle_name || '—'}</td>
                        <td>{u.user?.last_name || '—'}</td>
                        <td>
                          <span className="admin-audit-id-text font-mono-tabular">
                            {u.student_id || u.user?.username || '—'}
                          </span>
                        </td>
                        <td>
                          {u.course?.name || u.course?.code ? (
                            <span>{u.course?.name || u.course?.code}</span>
                          ) : (
                            <span className="admin-audit-muted">Not specified</span>
                          )}
                        </td>
                        <td>
                          {formatYearLevelNumeric(u.year_level) ? (
                            <span className="font-mono-tabular">{formatYearLevelNumeric(u.year_level)}</span>
                          ) : (
                            <span className="admin-audit-muted">N/A</span>
                          )}
                        </td>
                        <td className="admin-audit-cell-center">
                          {u.has_voted ? (
                            <span className="admin-audit-status admin-audit-status--success">
                              <Icon name="checkCircle" size={14} />
                              Voted
                            </span>
                          ) : (
                            <span className="admin-audit-status admin-audit-status--warning">
                              <Icon name="clock" size={14} />
                              Not Voted
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="admin-audit-pagination">
                <div className="admin-audit-pagination-info">
                  <span className="font-mono-tabular">
                    Page {safeCurrentPage} of {totalPages}
                  </span>
                  <span className="admin-audit-pagination-range font-mono-tabular">
                    ({totalCount === 0 ? 0 : startIndexDisplay}-{endIndexDisplay} of {totalCount})
                  </span>
                </div>

                <div className="admin-audit-pagination-controls">
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={prevPage}
                    disabled={safeCurrentPage <= 1}
                  >
                    Prev
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={nextPage}
                    disabled={safeCurrentPage >= totalPages}
                  >
                    Next
                  </button>

                  <div className="admin-audit-page-size">
                    <label htmlFor="voting-status-page-size" className="admin-audit-page-size-label">
                      View
                    </label>
                    <select
                      id="voting-status-page-size"
                      className="form-select form-select-sm font-mono-tabular"
                      value={String(pageSize)}
                      onChange={(e) => {
                        setPageSize(Number(e.target.value));
                      }}
                    >
                      <option value="20">20</option>
                      <option value="50">50</option>
                      <option value="100">100</option>
                    </select>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="admin-audit-empty">
              <div className="admin-audit-empty-icon" aria-hidden="true">
                <Icon name="users" size={28} />
              </div>
              <h2 className="admin-audit-empty-title">
                No students match the current filters
              </h2>
              <p className="admin-audit-empty-text">
                Try adjusting voting status, the search box, or Advanced Filters (course / year filters).
              </p>
            </div>
          )
        ) : (
          <div className="admin-audit-empty">
            <div className="admin-audit-empty-icon" aria-hidden="true">
              <Icon name="vote" size={28} />
            </div>
            <h2 className="admin-audit-empty-title">
              Select an election to view voting status
            </h2>
            <p className="admin-audit-empty-text">
              Choose an election from the dropdown above to see who has voted and who has not.
            </p>
          </div>
        )}
      </div>
    </Container>
  );
};

export default VotingStatusPage;

