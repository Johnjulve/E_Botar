/**
 * UserDirectoryPage
 * Admin/staff read-only directory for students and staff/admin users.
 */

import React, { useState, useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { Container } from '../../../../components/layout';
import { LoadingSpinner, SearchBar, Icon, PageHeader } from '../../../../components/common';
import { authService, adaptUserProfileList } from '../../../../services';
import { getInitials, formatYearLevelNumeric, parseYearLevelNumber } from '../../../../utils/helpers';
import { useTableSort } from '../../../../hooks/useTableSort';
import { SortableHeader } from '../../../../components/common/SortableHeader';
import '../../styles/admin-users.css';

const UserDirectoryPage = () => {
  const [loading, setLoading] = useState(true);
  const [users, setUsers] = useState([]);
  const [type, setType] = useState('students'); // students | staff
  const [filters, setFilters] = useState({
    college: '',
    course: '',
    year_level: '',
    is_active: '',
    is_verified: '',
    search: '',
  });
  const [showSearchFilters, setShowSearchFilters] = useState(false);
  const [searchFields, setSearchFields] = useState({
    name: true,
    email: true,
    username: true,
    studentId: true,
    college: false,
    course: false,
    yearLevel: false,
    role: false,
  });

  useEffect(() => {
    fetchDirectory();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type]);

  const fetchDirectory = async () => {
    try {
      setLoading(true);
      const params = {
        type,
      };
      const response = await authService.getDirectory({
        ...params,
        page: 1,
        page_size: 100,
      });
      const payload = response.data || {};
      const rawList = Array.isArray(payload.results) ? payload.results : (Array.isArray(payload) ? payload : []);
      setUsers(adaptUserProfileList(rawList));
    } catch (error) {
      console.error('Error fetching user directory:', error);
      setUsers([]);
    } finally {
      setLoading(false);
    }
  };

  const handleToggleActive = async (u) => {
    try {
      await authService.toggleUserActive(u.id);
      setUsers((prev) =>
        prev.map((item) =>
          item.id === u.id
            ? { ...item, user: { ...item.user, is_active: !item.user?.is_active } }
            : item
        )
      );
    } catch (error) {
      console.error('Error toggling active status:', error);
      alert(error.response?.data?.detail || error.message || 'Failed to update user status.');
      fetchDirectory();
    }
  };

  const handleToggleVerified = async (u) => {
    const nextVerified = !u.is_verified;
    try {
      await authService.setUserVerified(u.id, nextVerified);
      setUsers((prev) =>
        prev.map((item) =>
          item.id === u.id ? { ...item, is_verified: nextVerified } : item
        )
      );
    } catch (error) {
      console.error('Error toggling verification status:', error);
      alert(error.response?.data?.detail || error.message || 'Failed to update verification status.');
      fetchDirectory();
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

  const filteredUsers = useMemo(() => {
    let data = users;

    if (filters.college) {
      data = data.filter((u) => u.department?.code === filters.college);
    }

    if (filters.course) {
      data = data.filter((u) => u.course?.code === filters.course);
    }

    if (filters.year_level) {
      const want = String(filters.year_level).trim();
      data = data.filter(
        (u) => formatYearLevelNumeric(u.year_level) === want || String(u.year_level || '') === want
      );
    }

    if (filters.is_active) {
      const active = filters.is_active === 'true';
      data = data.filter((u) => u.user?.is_active === active);
    }

    if (filters.is_verified) {
      const verified = filters.is_verified === 'true';
      data = data.filter((u) => Boolean(u.is_verified) === verified);
    }

    if (filters.search.trim()) {
      const q = filters.search.trim().toLowerCase();
      const activeFields = searchFields;
      data = data.filter((u) => {
        const values = [];

        if (activeFields.name) {
          values.push(
            `${u.user?.first_name || ''} ${u.user?.last_name || ''}`.toLowerCase()
          );
        }
        if (activeFields.email) {
          values.push((u.user?.email || '').toLowerCase());
        }
        if (activeFields.studentId) {
          values.push((u.student_id || '').toLowerCase());
        }
        if (activeFields.username) {
          values.push((u.user?.username || '').toLowerCase());
        }
        if (activeFields.college) {
          values.push(
            (u.department?.name || '').toLowerCase(),
            (u.department?.code || '').toLowerCase()
          );
        }
        if (activeFields.course) {
          values.push(
            (u.course?.name || '').toLowerCase(),
            (u.course?.code || '').toLowerCase()
          );
        }
        if (activeFields.yearLevel) {
          const raw = String(u.year_level || '').toLowerCase();
          const num = formatYearLevelNumeric(u.year_level).toLowerCase();
          values.push(raw, num);
        }
        if (activeFields.role) {
          let role = 'student';
          if (u.user?.is_superuser) role = 'admin';
          else if (u.user?.is_staff) role = 'staff';
          values.push(role);
        }

        return values.some((val) => val && val.includes(q));
      });
    }

    return data;
  }, [users, filters, searchFields]);

  const getDirectorySortValue = (u, key) => {
    switch (key) {
      case 'user':
        return `${u.user?.first_name || ''} ${u.user?.last_name || ''}`.trim().toLowerCase();
      case 'contact':
        return (u.user?.email || '').toLowerCase();
      case 'course':
        return (u.course?.code || u.course?.name || u.department?.name || '').toLowerCase();
      case 'year_level': {
        const n = parseYearLevelNumber(u.year_level);
        return n == null ? Number.POSITIVE_INFINITY : n;
      }
      case 'status':
        return u.user?.is_active ? 1 : 0;
      case 'verified':
        return u.is_verified ? 1 : 0;
      default:
        return '';
    }
  };

  const { sortedRows: sortedUsers, sortConfig, handleSort } = useTableSort(
    filteredUsers,
    getDirectorySortValue
  );

  const summary = useMemo(() => {

    if (!filteredUsers.length) {
      return {
        total: 0,
        colleges: 0,
        courses: 0,
      };
    }

    const collegeSet = new Set();
    const courseSet = new Set();

    filteredUsers.forEach((u) => {
      if (u.department?.name || u.department?.code) {
        collegeSet.add(u.department.code || u.department.name);
      }
      if (u.course?.code || u.course?.name) {
        courseSet.add(u.course.code || u.course.name);
      }
    });

    return {
      total: filteredUsers.length,
      colleges: collegeSet.size,
      courses: courseSet.size,
    };
  }, [filteredUsers]);

  if (loading) {
    return <LoadingSpinner fullScreen text="Loading user directory..." />;
  }

  const isStudentsView = type === 'students';

  return (
    <Container>
      <div className="admin-users-page admin-user-directory-page">
        <PageHeader
          title="User Directory"
          subtitle={`Read-only directory of ${isStudentsView ? 'students' : 'staff and administrators'} with academic information.`}
          icon={<Icon name="users" size={24} />}
          actions={
            <Link to="/admin" className="btn btn-secondary btn-sm">
              Back to Dashboard
            </Link>
          }
        />

        <div className="admin-users-tabs" role="group" aria-label="Directory user type">
          <button
            type="button"
            onClick={() => setType('students')}
            className={`admin-users-tab-btn ${isStudentsView ? 'is-active' : ''}`}
            aria-pressed={isStudentsView}
          >
            <Icon name="users" size={16} />
            <span>Students</span>
          </button>
          <button
            type="button"
            onClick={() => setType('staff')}
            className={`admin-users-tab-btn ${!isStudentsView ? 'is-active' : ''}`}
            aria-pressed={!isStudentsView}
          >
            <Icon name="shield" size={16} />
            <span>Staff &amp; Admin</span>
          </button>
        </div>

        <SearchBar
          value={filters.search}
          onChange={(value) => handleFilterChange('search', value)}
          placeholder="Search by name, email, username, or student ID..."
          onAdvancedToggle={() => setShowSearchFilters((prev) => !prev)}
          advancedOpen={showSearchFilters}
          alignActions="center"
        />

        {showSearchFilters && (
          <div className="admin-users-advanced-panel">
            <div className="admin-users-advanced-row">
              <span className="admin-users-advanced-label">Search in:</span>
              <div className="admin-users-chips">
                <label className={`admin-users-chip ${searchFields.name ? 'is-active' : ''}`}>
                  <input
                    type="checkbox"
                    checked={searchFields.name}
                    onChange={() => toggleSearchField('name')}
                  />
                  <span>Name</span>
                </label>
                <label className={`admin-users-chip ${searchFields.email ? 'is-active' : ''}`}>
                  <input
                    type="checkbox"
                    checked={searchFields.email}
                    onChange={() => toggleSearchField('email')}
                  />
                  <span>Email</span>
                </label>
                <label className={`admin-users-chip ${searchFields.username ? 'is-active' : ''}`}>
                  <input
                    type="checkbox"
                    checked={searchFields.username}
                    onChange={() => toggleSearchField('username')}
                  />
                  <span>Username</span>
                </label>
                <label className={`admin-users-chip ${searchFields.studentId ? 'is-active' : ''}`}>
                  <input
                    type="checkbox"
                    checked={searchFields.studentId}
                    onChange={() => toggleSearchField('studentId')}
                  />
                  <span>ID</span>
                </label>
                <label className={`admin-users-chip ${searchFields.college ? 'is-active' : ''}`}>
                  <input
                    type="checkbox"
                    checked={searchFields.college}
                    onChange={() => toggleSearchField('college')}
                  />
                  <span>College</span>
                </label>
                <label className={`admin-users-chip ${searchFields.course ? 'is-active' : ''}`}>
                  <input
                    type="checkbox"
                    checked={searchFields.course}
                    onChange={() => toggleSearchField('course')}
                  />
                  <span>Course</span>
                </label>
                <label className={`admin-users-chip ${searchFields.yearLevel ? 'is-active' : ''}`}>
                  <input
                    type="checkbox"
                    checked={searchFields.yearLevel}
                    onChange={() => toggleSearchField('yearLevel')}
                  />
                  <span>Year</span>
                </label>
                <label className={`admin-users-chip ${searchFields.role ? 'is-active' : ''}`}>
                  <input
                    type="checkbox"
                    checked={searchFields.role}
                    onChange={() => toggleSearchField('role')}
                  />
                  <span>Role</span>
                </label>
              </div>
            </div>
          </div>
        )}

        {filteredUsers.length > 0 && (
          <div className="admin-users-stats-grid admin-users-stats-grid--three">
            <div className="admin-users-stat-card admin-users-stat-card--static">
              <div className="admin-users-stat-icon admin-users-stat-icon--total" aria-hidden="true">
                <Icon name="users" size={20} />
              </div>
              <div className="admin-users-stat-value font-mono-tabular">{summary.total}</div>
              <div className="admin-users-stat-label">
                {isStudentsView ? 'Students in view' : 'Staff/Admin in view'}
              </div>
            </div>
            <div className="admin-users-stat-card admin-users-stat-card--static">
              <div className="admin-users-stat-icon admin-users-stat-icon--verified" aria-hidden="true">
                <Icon name="users" size={20} />
              </div>
              <div className="admin-users-stat-value font-mono-tabular">{summary.colleges}</div>
              <div className="admin-users-stat-label">Colleges represented</div>
            </div>
            <div className="admin-users-stat-card admin-users-stat-card--static">
              <div className="admin-users-stat-icon admin-users-stat-icon--student" aria-hidden="true">
                <Icon name="users" size={20} />
              </div>
              <div className="admin-users-stat-value font-mono-tabular">{summary.courses}</div>
              <div className="admin-users-stat-label">Courses represented</div>
            </div>
          </div>
        )}

        {filteredUsers.length > 0 ? (
          <div className="admin-users-table-card">
            <div className="admin-users-table-scroll">
              <table className="admin-users-table">
                <thead>
                  <tr>
                    <SortableHeader label="USER" sortKey="user" sortConfig={sortConfig} onSort={handleSort} />
                    <SortableHeader label="CONTACT" sortKey="contact" sortConfig={sortConfig} onSort={handleSort} />
                    <SortableHeader label="COLLEGE / COURSE" sortKey="course" sortConfig={sortConfig} onSort={handleSort} />
                    <SortableHeader label="YEAR LEVEL" sortKey="year_level" sortConfig={sortConfig} onSort={handleSort} align="center" />
                    <SortableHeader label="STATUS" sortKey="status" sortConfig={sortConfig} onSort={handleSort} align="center" />
                    <SortableHeader label="VERIFIED" sortKey="verified" sortConfig={sortConfig} onSort={handleSort} align="center" />
                  </tr>
                </thead>
                <tbody>
                  {sortedUsers.map((u) => (
                    <tr key={u.id}>
                      <td>
                        <div className="admin-users-identity">
                          <div className="admin-users-avatar" aria-hidden="true">
                            {getInitials(
                              `${u.user?.first_name || ''} ${u.user?.last_name || ''}`
                            )}
                          </div>
                          <div>
                            <div className="admin-users-name">
                              {u.user?.first_name} {u.user?.last_name}
                            </div>
                            <div className="admin-users-subtext font-mono-tabular">
                              {u.student_id || u.user?.username}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td>
                        <div className="admin-users-subtext">
                          {u.user?.email || 'No email'}
                        </div>
                      </td>
                      <td>
                        {u.department?.name || u.course?.name ? (
                          <>
                            <div className="admin-users-academic-primary">
                              {u.department?.name || 'Unassigned College'}
                            </div>
                            <div className="admin-users-academic-secondary">
                              {u.course?.name || 'Unassigned Course'}
                            </div>
                          </>
                        ) : (
                          <span className="admin-users-muted">Not specified</span>
                        )}
                      </td>
                      <td className="admin-users-cell-center font-mono-tabular">
                        {formatYearLevelNumeric(u.year_level) || (
                          <span className="admin-users-muted">N/A</span>
                        )}
                      </td>
                      <td className="admin-users-cell-center">
                        <button
                          type="button"
                          onClick={() => handleToggleActive(u)}
                          className={`admin-users-badge admin-users-status-btn ${
                            u.user?.is_active ? 'admin-users-badge--success' : 'admin-users-badge--neutral'
                          }`}
                          title={u.user?.is_active ? 'Click to set Inactive' : 'Click to set Active'}
                        >
                          <Icon name={u.user?.is_active ? 'checkCircle' : 'clock'} size={13} />
                          {u.user?.is_active ? 'Active' : 'Inactive'}
                        </button>
                      </td>
                      <td className="admin-users-cell-center">
                        <button
                          type="button"
                          onClick={() => handleToggleVerified(u)}
                          className={`admin-users-badge admin-users-status-btn ${
                            u.is_verified ? 'admin-users-badge--success' : 'admin-users-badge--warning'
                          }`}
                          title={u.is_verified ? 'Click to revoke verification' : 'Click to mark as Verified'}
                        >
                          <Icon name={u.is_verified ? 'checkCircle' : 'xCircle'} size={13} />
                          {u.is_verified ? 'Verified' : 'Unverified'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          <div className="admin-users-empty">
            <div className="admin-users-empty-icon" aria-hidden="true">
              <Icon name="users" size={28} />
            </div>
            <h2 className="admin-users-empty-title">
              No {isStudentsView ? 'students' : 'staff/admin users'} found
            </h2>
            <p className="admin-users-empty-text">
              Try adjusting your search or filters to see more results.
            </p>
          </div>
        )}
      </div>
    </Container>
  );
};

export default UserDirectoryPage;

