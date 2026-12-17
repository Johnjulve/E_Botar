/**
 * UserManagementPage
 * View and manage all users in modern table format matching exact UI specifications
 */

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { Link } from 'react-router-dom';
import { Container } from '../../../../components/layout';
import { LoadingSpinner, Modal, Button, SortableHeader, Icon, PageHeader } from '../../../../components/common';
import { authService, adaptUserProfileList, adaptUserProfileListItem } from '../../../../services';
import { useAuth } from '../../../../hooks/useAuth';
import { useTableSort } from '../../../../hooks/useTableSort';
import { useDebounce } from '../../../../hooks/useDebounce';
import { downloadFile, getInitials, parseYearLevelNumber, formatYearLevelNumeric } from '../../../../utils/helpers';
import { formatDate } from '../../../../utils/formatters';
import { RosterSyncModal } from '../../components/RosterSyncModal';
import '../../styles/admin-users.css';

const csvEscape = (val) => {
  const s = String(val ?? '');
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
};

const _canStaffManageStudent = (actorProfile, targetRow) => {
  if (!actorProfile) return false;
  const staffY = parseYearLevelNumber(actorProfile.year_level);
  if (staffY == null) return false;
  if (targetRow.user?.is_superuser || targetRow.user?.is_staff) return false;
  const ty = parseYearLevelNumber(targetRow.year_level);
  if (ty == null) return true;
  return ty <= staffY;
};

const getUserRoleKey = (u) => {
  if (u.user?.is_superuser || u.is_superuser) return 'admin';
  if (u.user?.is_staff || u.is_staff) return 'staff';
  return 'student';
};

const StudentEmailEditor = ({ profile, editing, setEditing, disabled, onChanged }) => {
  const [newEmail, setNewEmail] = useState('');
  const [reason, setReason] = useState('');
  const [reviewing, setReviewing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const submitting = useRef(false);
  const currentEmail = profile.user?.email ?? '';

  const finish = () => {
    setEditing(false);
    setReviewing(false);
    setError('');
    setNewEmail('');
    setReason('');
  };

  const review = (event) => {
    event.preventDefault();
    if (reviewing || saving || !newEmail.trim() || !reason.trim()) return;
    if (newEmail.trim().toLowerCase() === currentEmail.trim().toLowerCase()) {
      setError('Enter a different sign-in email.');
      return;
    }
    const address = newEmail.trim();
    setNewEmail(/^[\x20-\x7E]+$/.test(address) ? address.toLowerCase() : address);
    setError('');
    setReviewing(true);
  };

  const confirm = async (event) => {
    event.preventDefault();
    if (!editing || !reviewing || disabled || submitting.current) return;
    submitting.current = true;
    setSaving(true);
    try {
      const { data } = await authService.changeStudentEmail(profile.id, {
        current_email: currentEmail,
        new_email: newEmail.trim(),
        reason: reason.trim(),
        confirmed: true,
      });
      if (!data?.email) {
        setError('The server did not confirm the new email. Refresh the student record before trying again.');
        setReviewing(false);
        return;
      }
      onChanged(profile.id, data.email);
      finish();
      setSaved(true);
    } catch (err) {
      const details = err.response?.data;
      setError(details?.error || details?.detail || 'Could not change the sign-in email. Please try again.');
      setReviewing(false);
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  };

  return (
    <section className="border rounded p-2 text-break" aria-label="Student sign-in email">
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-2">
        <div>
          <div className="admin-users-form-label">Current sign-in email</div>
          <span>{currentEmail || 'No email set'}</span>
        </div>
        {!editing && (
          <Button size="sm" variant="outline-primary" disabled={disabled}
            onClick={() => { setSaved(false); setEditing(true); }}>
            Change Email
          </Button>
        )}
      </div>
      {saved && <div className="small mt-2" role="status">Sign-in email updated. Other profile edits remain unsaved.</div>}
      {editing && (
        <form className="admin-users-form mt-2" onSubmit={review}>
          <div>
            <label className="admin-users-form-label" htmlFor="student-new-email">New sign-in email</label>
            <input id="student-new-email" type="email" required autoFocus autoComplete="off"
              className="form-control form-control-sm" value={newEmail} readOnly={reviewing}
              onChange={(e) => setNewEmail(e.target.value)} />
          </div>
          <div>
            <label className="admin-users-form-label" htmlFor="student-email-reason">Reason for change (required)</label>
            <textarea id="student-email-reason" rows={2} required maxLength={250}
              className="form-control form-control-sm" value={reason} readOnly={reviewing}
              onChange={(e) => setReason(e.target.value)} />
          </div>
          {error && <div role="alert" className="small text-danger">{error}</div>}
          {reviewing && (
            <div className="small" role="status">
              Change the sign-in email for <strong>{profile.user?.username}</strong> from{' '}
              <strong>{currentEmail || 'no email'}</strong> to <strong>{newEmail.trim()}</strong>?
              This takes effect immediately and is recorded in the audit log.
            </div>
          )}
          <div className="d-flex flex-wrap justify-content-end gap-2">
            {reviewing ? (
              <>
                <Button size="sm" variant="secondary" disabled={saving} onClick={() => setReviewing(false)}>Back</Button>
                <Button key="confirm-email" type="button" size="sm" variant="primary" disabled={saving} onClick={confirm}>
                  {saving ? 'Updating…' : 'Confirm Email Change'}
                </Button>
              </>
            ) : (
              <>
                <Button size="sm" variant="secondary" onClick={finish}>Cancel Email Change</Button>
                <Button key="review-email" size="sm" variant="primary" type="submit" disabled={!newEmail.trim() || !reason.trim()}>
                  Review
                </Button>
              </>
            )}
          </div>
        </form>
      )}
    </section>
  );
};

const UserManagementPage = () => {
  const { isAdmin, isStaff } = useAuth();
  const [users, setUsers] = useState([]);
  const [totalCount, setTotalCount] = useState(0);
  const [initialLoading, setInitialLoading] = useState(true);
  const [rosterExport, setRosterExport] = useState('idle');
  const [filter, setFilter] = useState('all'); // all, admin, staff, student, verified
  const [selectedUser, setSelectedUser] = useState(null);
  const [selectedUserIds, setSelectedUserIds] = useState([]);
  const [activeDropdown, setActiveDropdown] = useState(null); // 'course' | 'year' | 'role' | null
  
  // Modals
  const [showEditModal, setShowEditModal] = useState(false);
  const [emailEditorOpen, setEditingEmail] = useState(false);
  const canChangeEmail = isAdmin && selectedUser && getUserRoleKey(selectedUser) === 'student';
  const editingEmail = canChangeEmail && emailEditorOpen;
  const [showAddModal, setShowAddModal] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [showBulkDeleteModal, setShowBulkDeleteModal] = useState(false);
  const [showPasswordModal, setShowPasswordModal] = useState(false);
  const [showSyncModal, setShowSyncModal] = useState(false);

  const [editDepartments, setEditDepartments] = useState([]);
  const [editCourses, setEditCourses] = useState([]);
  const [editForm, setEditForm] = useState({
    first_name: '',
    last_name: '',
    middle_name: '',
    student_id: '',
    department_code: '',
    course_code: '',
    year_level: '',
    section: '',
    is_verified: false,
  });

  const [addForm, setAddForm] = useState({
    username: '',
    email: '',
    first_name: '',
    middle_name: '',
    last_name: '',
    student_id: '',
    department_code: '',
    course_code: '',
    year_level: '',
    section: '',
    role: 'student',
    password: '',
  });

  const [generatedPassword, setGeneratedPassword] = useState('');
  const [passwordCopied, setPasswordCopied] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const debouncedSearchQuery = useDebounce(searchQuery, 300);
  const [modalSubmitting, setModalSubmitting] = useState(false);
  const [showSearchFilters, setShowSearchFilters] = useState(false);
  const [searchFields, setSearchFields] = useState({
    name: true,
    email: true,
    username: true,
    studentId: true,
  });

  /** Multi-select filters */
  const [courseCatalog, setCourseCatalog] = useState([]);
  const [courseListSearch, setCourseListSearch] = useState('');
  const [advancedCourseCodes, setAdvancedCourseCodes] = useState([]);
  const [advancedYearLevels, setAdvancedYearLevels] = useState([]);
  const [advancedRoles, setAdvancedRoles] = useState([]);
  const [pageSize, setPageSize] = useState(10);
  const [currentPage, setCurrentPage] = useState(1);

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
    setCurrentPage(1);
  }, [debouncedSearchQuery, filter, advancedCourseCodes, advancedYearLevels, advancedRoles, pageSize]);

  const buildProfileListParams = useCallback(() => {
    const params = {
      page: currentPage,
      page_size: Number.isFinite(pageSize) ? pageSize : 100,
    };
    if (filter === 'admin' || filter === 'staff' || filter === 'student') {
      params.role = filter;
    } else if (filter === 'verified') {
      params.is_verified = 'true';
    }
    if (debouncedSearchQuery.trim()) {
      params.search = debouncedSearchQuery.trim();
    }
    if (advancedCourseCodes.length > 0) {
      params.course_codes = advancedCourseCodes.join(',');
    }
    if (advancedYearLevels.length > 0) {
      params.year_levels = advancedYearLevels.join(',');
    }
    return params;
  }, [
    currentPage,
    pageSize,
    filter,
    debouncedSearchQuery,
    advancedCourseCodes,
    advancedYearLevels,
  ]);

  const fetchUsers = useCallback(async (isInitial = false) => {
    try {
      if (isInitial) {
        setInitialLoading(true);
      }
      const response = await authService.getAllProfiles(buildProfileListParams());
      const data = response.data || {};
      const rawResults = Array.isArray(data.results) ? data.results : [];
      setUsers(adaptUserProfileList(rawResults));
      setTotalCount(typeof data.count === 'number' ? data.count : 0);
    } catch (error) {
      console.error('Error fetching users:', error);
      setUsers([]);
      setTotalCount(0);
    } finally {
      setInitialLoading(false);
    }
  }, [buildProfileListParams]);

  useEffect(() => {
    fetchUsers(initialLoading);
  }, [fetchUsers]);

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

  const uniqueYearLevels = useMemo(() => ['1', '2', '3', '4'], []);

  const filteredCourseCatalog = useMemo(() => {
    const q = courseListSearch.trim().toLowerCase();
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
  }, [courseCatalog, courseListSearch]);

  useEffect(() => {
    if (!showEditModal && !showAddModal) return;
    let cancelled = false;
    (async () => {
      try {
        const [deptRes] = await Promise.all([authService.getDepartments()]);
        if (cancelled) return;
        setEditDepartments(deptRes.data || []);
        
        const dept = selectedUser?.department?.code || addForm.department_code || '';
        if (dept) {
          const cr = await authService.getCoursesByDepartment(dept);
          if (!cancelled) setEditCourses(cr.data || []);
        } else {
          setEditCourses([]);
        }
      } catch (e) {
        console.error(e);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [showEditModal, showAddModal, selectedUser?.department?.code, addForm.department_code]);

  const filteredUsers = useMemo(() => {
    if (!advancedRoles.length) {
      return users;
    }
    return users.filter((userRow) => advancedRoles.includes(getUserRoleKey(userRow)));
  }, [users, advancedRoles]);

  const getUserSortValue = useCallback((u, key) => {
    switch (key) {
      case 'first_name':
        return (u.user?.first_name || u.user?.username || '').toLowerCase();
      case 'id':
        return (u.student_id || u.user?.username || '').toLowerCase();
      case 'course':
        return (u.course?.code || u.course?.name || '').toLowerCase();
      case 'year_level': {
        const n = parseYearLevelNumber(u.year_level);
        return n == null ? Number.POSITIVE_INFINITY : n;
      }
      case 'section':
        return (u.section ?? '').toString().toLowerCase();
      case 'role': {
        if (u.user?.is_superuser) return 0;
        if (u.user?.is_staff) return 1;
        return 2;
      }
      case 'status':
        return u.user?.is_active ? 1 : 0;
      case 'verified':
        return u.is_verified ? 1 : 0;
      case 'joined': {

        const raw = u.user?.date_joined || u.created_at;
        const t = raw ? new Date(raw).getTime() : 0;
        return Number.isFinite(t) ? t : 0;
      }
      default:
        return '';
    }
  }, []);

  const { sortedRows: sortedUsers, sortConfig, handleSort } = useTableSort(
    filteredUsers,
    getUserSortValue,
  );

  const pageSizeEffective = Number.isFinite(pageSize) ? pageSize : Math.max(totalCount, 1);
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSizeEffective));
  const safeCurrentPage = Math.min(Math.max(1, currentPage), totalPages);

  const paginatedUsers = sortedUsers;

  // Multi-select helpers
  const isAllSelected = paginatedUsers.length > 0 && paginatedUsers.every((u) => selectedUserIds.includes(u.id));
  const toggleSelectAll = () => {
    if (isAllSelected) {
      const pageIds = paginatedUsers.map((u) => u.id);
      setSelectedUserIds((prev) => prev.filter((id) => !pageIds.includes(id)));
    } else {
      const pageIds = paginatedUsers.map((u) => u.id);
      setSelectedUserIds((prev) => Array.from(new Set([...prev, ...pageIds])));
    }
  };

  const toggleSelectUser = (id) => {
    setSelectedUserIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const toggleDropdown = (name) => {
    setActiveDropdown((prev) => (prev === name ? null : name));
  };

  const toggleAdvancedCourse = (code) => {
    if (!code) return;
    setAdvancedCourseCodes((prev) =>
      prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]
    );
  };

  const toggleAdvancedYear = (yearLabel) => {
    setAdvancedYearLevels((prev) =>
      prev.includes(yearLabel) ? prev.filter((y) => y !== yearLabel) : [...prev, yearLabel]
    );
  };

  const toggleAdvancedRole = (role) => {
    setAdvancedRoles((prev) =>
      prev.includes(role) ? prev.filter((r) => r !== role) : [...prev, role]
    );
  };

  const activeFilterCount =
    advancedCourseCodes.length +
    advancedYearLevels.length +
    advancedRoles.length +
    (filter !== 'all' ? 1 : 0);

  // Pagination pages array
  const paginationPages = useMemo(() => {
    const pages = [];
    for (let i = 1; i <= Math.min(totalPages, 5); i++) {
      pages.push(i);
    }
    return pages;
  }, [totalPages]);

  const handleExportRoster = async () => {
    if (!isAdmin || rosterExport === 'pending') return;
    setRosterExport('pending');
    try {
      const { status, data } = await authService.exportActiveRoster();
      if (status === 204) {
        setRosterExport('empty');
        return;
      }
      if (status !== 200 || !data?.size || data.type.split(';')[0] !== 'text/csv') {
        setRosterExport('error');
        return;
      }
      downloadFile(data, 'active_student_roster.csv', data.type);
      setRosterExport('ready');
    } catch {
      setRosterExport('error');
    }
  };

  // Current-page user report
  const handleExportCsv = () => {
    const list = filteredUsers;
    if (!list.length) return;

    const headers = [
      'Name',
      'Student ID',
      'Username',
      'Email',
      'Department',
      'Course',
      'Year Level',
      'Section',
      'Role',
      'Status',
      'Verified',
      'Date Joined',
    ];

    const rows = list.map((u) => [
      `${u.user?.first_name || ''} ${u.user?.last_name || ''}`.trim() || u.user?.username,
      u.student_id || '',
      u.user?.username || '',
      u.user?.email || '',
      u.department?.name || u.department?.code || '',
      u.course?.code || u.course?.name || '',
      formatYearLevelNumeric(u.year_level),
      u.section || '',
      u.user?.is_superuser ? 'Admin' : u.user?.is_staff ? 'Staff' : 'Student',
      u.user?.is_active ? 'Active' : 'Inactive',
      u.is_verified ? 'Yes' : 'No',
      u.user?.date_joined || u.created_at || '',
    ]);

    const csvContent =
      'data:text/csv;charset=utf-8,' +
      [headers.map(csvEscape).join(','), ...rows.map((r) => r.map(csvEscape).join(','))].join('\n');

    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `users_export_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // Actions
  const openEditUser = (userRow) => {
    setEditingEmail(false);
    setSelectedUser(userRow);
    setEditForm({
      first_name: userRow.user?.first_name || '',
      last_name: userRow.user?.last_name || '',
      middle_name: userRow.middle_name || '',
      student_id: userRow.student_id || '',
      department_code: userRow.department?.code || '',
      course_code: userRow.course?.code || '',
      year_level: userRow.year_level != null ? String(userRow.year_level) : '',
      section: userRow.section || '',
      is_verified: Boolean(userRow.is_verified),
    });
    setShowEditModal(true);
  };

  const handleResetPassword = (userRow) => {
    setSelectedUser(userRow);
    const chars = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let pwd = '';
    for (let i = 0; i < 8; i++) {
      pwd += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    setGeneratedPassword(pwd);
    setPasswordCopied(false);
    setShowPasswordModal(true);
  };

  const handleConfirmPasswordReset = async () => {
    if (!selectedUser?.id || !generatedPassword || modalSubmitting) return;
    try {
      setModalSubmitting(true);
      await authService.resetUserPassword(selectedUser.id, generatedPassword);
      alert('Password has been reset successfully.');
      setShowPasswordModal(false);
      setSelectedUser(null);
      setGeneratedPassword('');
    } catch (error) {
      console.error('Error resetting password:', error);
      alert(error.response?.data?.error || 'Failed to reset password.');
    } finally {
      setModalSubmitting(false);
    }
  };

  const handleEmailChanged = (profileId, email) => {
    const updateEmail = (row) => row?.id === profileId
      ? { ...row, email, user: { ...row.user, email } }
      : row;
    setSelectedUser(updateEmail);
    setUsers((rows) => rows.map(updateEmail));
  };

  const handleSaveEditProfile = async () => {
    if (!selectedUser?.id || modalSubmitting || editingEmail) return;
    try {
      setModalSubmitting(true);
      await authService.updateUserProfile(selectedUser.id, {
        first_name: editForm.first_name,
        last_name: editForm.last_name,
        middle_name: editForm.middle_name,
        student_id: editForm.student_id,
        department_code: editForm.department_code || null,
        course_code: editForm.course_code || null,
        year_level: editForm.year_level,
        section: editForm.section,
      });
      if (Boolean(selectedUser.is_verified) !== Boolean(editForm.is_verified)) {
        await authService.setUserVerified(selectedUser.id, editForm.is_verified);
      }
      alert('Profile updated successfully.');
      setShowEditModal(false);
      setSelectedUser(null);
      await fetchUsers();
    } catch (error) {
      console.error(error);
      alert(error.response?.data?.detail || error.message || 'Failed to update profile.');
    } finally {
      setModalSubmitting(false);
    }
  };

  const handleDeleteUser = async () => {
    if (modalSubmitting || !selectedUser) return;
    try {
      setModalSubmitting(true);
      // Toggle active status as archive/delete
      await authService.toggleUserActive(selectedUser.id);
      setShowDeleteModal(false);
      setSelectedUser(null);
      await fetchUsers();
    } catch (error) {
      console.error('Error archiving user:', error);
      alert('Failed to update user status.');
    } finally {
      setModalSubmitting(false);
    }
  };

  const handleBulkArchive = async () => {
    if (modalSubmitting || !selectedUserIds.length) return;
    try {
      setModalSubmitting(true);
      for (const id of selectedUserIds) {
        await authService.toggleUserActive(id);
      }
      setShowBulkDeleteModal(false);
      setSelectedUserIds([]);
      await fetchUsers();
      alert(`Updated status for ${selectedUserIds.length} users.`);
    } catch (error) {
      console.error('Error in bulk update:', error);
      alert('Failed to update all users.');
    } finally {
      setModalSubmitting(false);
    }
  };

  const handleToggleActive = async (user) => {
    if (!isAdmin && !isStaff) return;
    try {
      await authService.toggleUserActive(user.id);
      setUsers((prevUsers) =>
        prevUsers.map((u) =>
          u.id === user.id
            ? adaptUserProfileListItem({
                ...u,
                is_active: !u.is_active,
                user: { ...u.user, is_active: !u.user?.is_active },
              })
            : u
        )
      );
    } catch (error) {
      console.error('Error toggling user status:', error);
      const detail = error.response?.data?.detail || error.message || 'Failed to update user status.';
      alert(detail);
      await fetchUsers();
    }
  };

  const handleToggleVerified = async (user) => {
    if (!isAdmin && !isStaff) return;
    const nextVerified = !user.is_verified;
    try {
      await authService.setUserVerified(user.id, nextVerified);
      setUsers((prevUsers) =>
        prevUsers.map((u) =>
          u.id === user.id
            ? adaptUserProfileListItem({
                ...u,
                is_verified: nextVerified,
              })
            : u
        )
      );
    } catch (error) {
      console.error('Error toggling verification status:', error);
      const detail = error.response?.data?.detail || error.message || 'Failed to update verification status.';
      alert(detail);
      await fetchUsers();
    }
  };

  const handleAddUserSubmit = async (e) => {

    e.preventDefault();
    if (modalSubmitting) return;
    try {
      setModalSubmitting(true);
      await authService.register({
        username: addForm.username,
        email: addForm.email,
        first_name: addForm.first_name,
        middle_name: addForm.middle_name,
        last_name: addForm.last_name,
        student_id: addForm.student_id,
        department: addForm.department_code,
        course: addForm.course_code,
        year_level: addForm.year_level,
        section: addForm.section,
        password: addForm.password,
        password_confirm: addForm.password,
      });
      alert('User added successfully.');
      setShowAddModal(false);
      setAddForm({
        username: '',
        email: '',
        first_name: '',
        middle_name: '',
        last_name: '',
        student_id: '',
        department_code: '',
        course_code: '',
        year_level: '',
        section: '',
        role: 'student',
        password: '',
      });
      await fetchUsers();
    } catch (error) {
      console.error('Error adding user:', error);
      const data = error.response?.data;
      const msg = typeof data === 'object' ? Object.values(data).flat().join('\n') : error.message;
      alert(msg || 'Failed to add user.');
    } finally {
      setModalSubmitting(false);
    }
  };

  if (initialLoading) {
    return <LoadingSpinner fullScreen text="Loading users..." />;
  }

  const adminCount = users.filter((u) => u.user?.is_superuser).length;
  const staffCount = users.filter((u) => u.user?.is_staff && !u.user?.is_superuser).length;
  const studentCount = users.filter((u) => !u.user?.is_staff && !u.user?.is_superuser).length;
  const verifiedCount = users.filter((u) => u.is_verified || u.user?.is_active).length;

  const modalContainer = typeof document !== 'undefined' ? document.body : undefined;

  return (
    <Container>
      <div className="admin-users-page admin-user-management-page">
        <PageHeader
          title="User Management"
          subtitle="Manage student accounts, staff privileges, and user roster verification."
          icon={<Icon name="users" size={24} />}
          actions={
            <div className="admin-users-header-actions">
              <Link to="/admin" className="btn btn-secondary btn-sm">
                Back to Dashboard
              </Link>
              {isAdmin && (
                <button
                  type="button"
                  className="btn btn-outline-primary btn-sm"
                  onClick={handleExportRoster}
                  disabled={rosterExport === 'pending'}
                  title="Download all active students for Sync Roster, regardless of filters or page"
                >
                  <Icon name="download" size={15} />
                  <span>{rosterExport === 'pending' ? 'Exporting…' : 'Export Active Roster'}</span>
                </button>
              )}
              {isAdmin && (
                <button
                  type="button"
                  className="btn btn-outline-primary btn-sm"
                  onClick={() => setShowSyncModal(true)}
                  title="Upload and synchronize active student roster (.xlsx or .csv)"
                >
                  <Icon name="upload" size={15} />
                  <span>Sync Roster</span>
                </button>
              )}
              {isAdmin && (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => setShowAddModal(true)}
                >
                  <Icon name="plus" size={15} />
                  <span>Add User</span>
                </button>
              )}
            </div>
          }
        />

        {isAdmin && (
          <div role="status" className={rosterExport === 'error' ? 'text-danger' : 'text-muted'}>
            {rosterExport === 'pending' && 'Preparing the complete active student roster…'}
            {rosterExport === 'empty' && 'There are no active students to export.'}
            {rosterExport === 'ready' && 'Roster download started. Preview the CSV in Sync Roster and correct any incomplete records before importing.'}
            {rosterExport === 'error' && 'Could not download the active student roster. Please try again.'}
          </div>
        )}

        {/* 5 Interactive Tonal Summary Stat Cards */}
        <div className="admin-users-stats-grid" role="group" aria-label="Filter users by role or verification">
          <button
            type="button"
            className={`admin-users-stat-card ${filter === 'all' ? 'is-active' : ''}`}
            aria-pressed={filter === 'all'}
            onClick={() => setFilter('all')}
          >
            <div className="admin-users-stat-icon admin-users-stat-icon--total" aria-hidden="true">
              <Icon name="users" size={20} />
            </div>
            <div className="admin-users-stat-value font-mono-tabular">{users.length}</div>
            <div className="admin-users-stat-label">Total Users</div>
          </button>

          <button
            type="button"
            className={`admin-users-stat-card ${filter === 'admin' ? 'is-active' : ''}`}
            aria-pressed={filter === 'admin'}
            onClick={() => setFilter('admin')}
          >
            <div className="admin-users-stat-icon admin-users-stat-icon--admin" aria-hidden="true">
              <Icon name="shield" size={20} />
            </div>
            <div className="admin-users-stat-value font-mono-tabular">{adminCount}</div>
            <div className="admin-users-stat-label">Administrators</div>
          </button>

          <button
            type="button"
            className={`admin-users-stat-card ${filter === 'staff' ? 'is-active' : ''}`}
            aria-pressed={filter === 'staff'}
            onClick={() => setFilter('staff')}
          >
            <div className="admin-users-stat-icon admin-users-stat-icon--staff" aria-hidden="true">
              <Icon name="users" size={20} />
            </div>
            <div className="admin-users-stat-value font-mono-tabular">{staffCount}</div>
            <div className="admin-users-stat-label">Staff</div>
          </button>

          <button
            type="button"
            className={`admin-users-stat-card ${filter === 'student' ? 'is-active' : ''}`}
            aria-pressed={filter === 'student'}
            onClick={() => setFilter('student')}
          >
            <div className="admin-users-stat-icon admin-users-stat-icon--student" aria-hidden="true">
              <Icon name="users" size={20} />
            </div>
            <div className="admin-users-stat-value font-mono-tabular">{studentCount}</div>
            <div className="admin-users-stat-label">Students</div>
          </button>

          <button
            type="button"
            className={`admin-users-stat-card ${filter === 'verified' ? 'is-active' : ''}`}
            aria-pressed={filter === 'verified'}
            onClick={() => setFilter('verified')}
          >
            <div className="admin-users-stat-icon admin-users-stat-icon--verified" aria-hidden="true">
              <Icon name="checkCircle" size={20} />
            </div>
            <div className="admin-users-stat-value font-mono-tabular">{verifiedCount}</div>
            <div className="admin-users-stat-label">Verified</div>
          </button>
        </div>

        {/* Filter & Action Toolbar */}
        <div className="admin-users-toolbar" ref={dropdownRef}>
          <div className="admin-users-toolbar-left">
            {/* Search Input Pill */}
            <div className="admin-users-search">
              <Icon name="search" size={16} className="admin-users-search-icon" aria-hidden="true" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by name, ID, or email..."
                aria-label="Search users by name, ID, or email"
                className="admin-users-search-input"
              />
              {searchQuery && (
                <button
                  type="button"
                  className="admin-users-search-clear"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                >
                  ×
                </button>
              )}
            </div>

            {/* Course Dropdown Pill */}
            <div className="admin-users-dropdown-wrap">
              <button
                type="button"
                className={`admin-users-dropdown-btn ${advancedCourseCodes.length > 0 ? 'is-active' : ''}`}
                onClick={() => toggleDropdown('course')}
                aria-expanded={activeDropdown === 'course'}
                aria-haspopup="true"
              >
                <span className="admin-users-dropdown-title">
                  <span>Course</span>
                  <Icon name="chevronDown" size={12} />
                </span>
                <span className="admin-users-dropdown-sub">
                  {advancedCourseCodes.length > 0
                    ? `Selected: ${advancedCourseCodes.join(', ')}`
                    : 'All Courses'}
                </span>
              </button>
              {activeDropdown === 'course' && (
                <div className="admin-users-popover" role="group" aria-label="Filter by course">
                  <input
                    type="search"
                    className="form-control form-control-sm"
                    placeholder="Filter courses..."
                    aria-label="Filter courses"
                    value={courseListSearch}
                    onChange={(e) => setCourseListSearch(e.target.value)}
                    onClick={(e) => e.stopPropagation()}
                  />
                  {filteredCourseCatalog.map((c) => (
                    <label key={c.code} className="admin-users-popover-item">
                      <input
                        type="checkbox"
                        checked={advancedCourseCodes.includes(c.code)}
                        onChange={() => toggleAdvancedCourse(c.code)}
                      />
                      <span>{c.code} - {c.name || ''}</span>
                    </label>
                  ))}
                </div>
              )}
            </div>

            {/* Year Level Dropdown Pill */}
            <div className="admin-users-dropdown-wrap">
              <button
                type="button"
                className={`admin-users-dropdown-btn ${advancedYearLevels.length > 0 ? 'is-active' : ''}`}
                onClick={() => toggleDropdown('year')}
                aria-expanded={activeDropdown === 'year'}
                aria-haspopup="true"
              >
                <span className="admin-users-dropdown-title">
                  <span>Year Level</span>
                  <Icon name="chevronDown" size={12} />
                </span>
                <span className="admin-users-dropdown-sub">
                  {advancedYearLevels.length > 0
                    ? `Selected: ${advancedYearLevels.join(', ')}`
                    : 'All Years'}
                </span>
              </button>
              {activeDropdown === 'year' && (
                <div className="admin-users-popover" role="group" aria-label="Filter by year level">
                  {uniqueYearLevels.map((yl) => (
                    <label key={yl} className="admin-users-popover-item">
                      <input
                        type="checkbox"
                        checked={advancedYearLevels.includes(yl)}
                        onChange={() => toggleAdvancedYear(yl)}
                      />
                      <span>Year {yl}</span>
                    </label>
                  ))}
                </div>
              )}
            </div>

            {/* Role Dropdown Pill */}
            <div className="admin-users-dropdown-wrap">
              <button
                type="button"
                className={`admin-users-dropdown-btn ${advancedRoles.length > 0 ? 'is-active' : ''}`}
                onClick={() => toggleDropdown('role')}
                aria-expanded={activeDropdown === 'role'}
                aria-haspopup="true"
              >
                <span className="admin-users-dropdown-title">
                  <span>Role</span>
                  <Icon name="chevronDown" size={12} />
                </span>
                <span className="admin-users-dropdown-sub">
                  {advancedRoles.length > 0
                    ? `Selected: ${advancedRoles.map((r) => r === 'admin' ? 'Admin' : r === 'staff' ? 'Staff' : 'Student').join(', ')}`
                    : 'All Roles'}
                </span>
              </button>
              {activeDropdown === 'role' && (
                <div className="admin-users-popover" role="group" aria-label="Filter by role">
                  {[
                    { key: 'student', label: 'Student' },
                    { key: 'staff', label: 'Staff' },
                    { key: 'admin', label: 'Admin' },
                  ].map(({ key, label }) => (
                    <label key={key} className="admin-users-popover-item">
                      <input
                        type="checkbox"
                        checked={advancedRoles.includes(key)}
                        onChange={() => toggleAdvancedRole(key)}
                      />
                      <span>{label}</span>
                    </label>
                  ))}
                </div>
              )}
            </div>

            {/* Advanced Filters Button */}
            <button
              type="button"
              className={`admin-users-advanced-btn ${showSearchFilters ? 'is-active' : ''}`}
              onClick={() => setShowSearchFilters((prev) => !prev)}
              aria-expanded={showSearchFilters}
            >
              <Icon name="sliders" size={15} />
              <span>Advanced Filters</span>
              {activeFilterCount > 0 && (
                <span className="admin-users-filter-count font-mono-tabular">{activeFilterCount}</span>
              )}
            </button>
          </div>

          <div className="admin-users-toolbar-right">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={handleExportCsv}
              title="Download the filtered users on this page as a report"
              disabled={!filteredUsers.length}
            >
              <Icon name="download" size={15} />
              <span>Export CSV</span>
            </button>
          </div>
        </div>

        {/* Bulk Selection Action Bar */}
        {selectedUserIds.length > 0 && (
          <div className="admin-users-bulk-bar" role="region" aria-label="Bulk user actions">
            <div className="admin-users-bulk-summary">
              <Icon name="checkCircle" size={16} />
              <span>
                <span className="font-mono-tabular">{selectedUserIds.length}</span>{' '}
                {selectedUserIds.length === 1 ? 'user' : 'users'} selected
              </span>
            </div>
            <div className="admin-users-bulk-actions">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setSelectedUserIds([])}
              >
                Clear Selection
              </button>
              {isAdmin && (
                <button
                  type="button"
                  className="btn btn-destructive-soft btn-sm"
                  onClick={() => setShowBulkDeleteModal(true)}
                >
                  <Icon name="archive" size={15} />
                  <span>Archive Selected</span>
                </button>
              )}
            </div>
          </div>
        )}

        {/* Advanced search panel drawer */}
        {showSearchFilters && (
          <div className="admin-users-advanced-panel">
            <div className="admin-users-advanced-row">
              <span className="admin-users-advanced-label">Search in:</span>
              <div className="admin-users-chips">
                <label className={`admin-users-chip ${searchFields.name ? 'is-active' : ''}`}>
                  <input
                    type="checkbox"
                    checked={searchFields.name}
                    onChange={() => setSearchFields((f) => ({ ...f, name: !f.name }))}
                  />
                  <span>Name</span>
                </label>
                <label className={`admin-users-chip ${searchFields.email ? 'is-active' : ''}`}>
                  <input
                    type="checkbox"
                    checked={searchFields.email}
                    onChange={() => setSearchFields((f) => ({ ...f, email: !f.email }))}
                  />
                  <span>Email</span>
                </label>
                <label className={`admin-users-chip ${searchFields.username ? 'is-active' : ''}`}>
                  <input
                    type="checkbox"
                    checked={searchFields.username}
                    onChange={() => setSearchFields((f) => ({ ...f, username: !f.username }))}
                  />
                  <span>Username</span>
                </label>
                <label className={`admin-users-chip ${searchFields.studentId ? 'is-active' : ''}`}>
                  <input
                    type="checkbox"
                    checked={searchFields.studentId}
                    onChange={() => setSearchFields((f) => ({ ...f, studentId: !f.studentId }))}
                  />
                  <span>ID</span>
                </label>
              </div>
            </div>

            {(advancedCourseCodes.length > 0 ||
              advancedYearLevels.length > 0 ||
              advancedRoles.length > 0) && (
              <div className="admin-users-advanced-actions">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => {
                    setAdvancedCourseCodes([]);
                    setAdvancedYearLevels([]);
                    setAdvancedRoles([]);
                  }}
                >
                  Clear all filters
                </button>
              </div>
            )}
          </div>
        )}

        {/* Tonal Users Table */}
        {filteredUsers.length > 0 ? (
          <div className="admin-users-table-card">
            <div className="admin-users-table-scroll">
              <table className="admin-users-table">
                <thead>
                  <tr>
                    <th className="admin-users-col-select">
                      <input
                        type="checkbox"
                        className="admin-users-checkbox"
                        checked={isAllSelected}
                        onChange={toggleSelectAll}
                        aria-label="Select all users on page"
                      />
                    </th>
                    <SortableHeader label="NAME" sortKey="first_name" sortConfig={sortConfig} onSort={handleSort} />
                    <SortableHeader label="ID" sortKey="id" sortConfig={sortConfig} onSort={handleSort} />
                    <SortableHeader label="COURSE" sortKey="course" sortConfig={sortConfig} onSort={handleSort} />
                    <SortableHeader label="YEAR LEVEL" sortKey="year_level" sortConfig={sortConfig} onSort={handleSort} />
                    <SortableHeader label="SECTION" sortKey="section" sortConfig={sortConfig} onSort={handleSort} />
                    <SortableHeader label="ROLE" sortKey="role" sortConfig={sortConfig} onSort={handleSort} />
                    <SortableHeader label="STATUS" sortKey="status" sortConfig={sortConfig} onSort={handleSort} align="center" />
                    <SortableHeader label="VERIFIED" sortKey="verified" sortConfig={sortConfig} onSort={handleSort} align="center" />
                    <SortableHeader label="JOINED/CREATED" sortKey="joined" sortConfig={sortConfig} onSort={handleSort} />
                    <th className="admin-users-col-actions">ACTIONS</th>
                  </tr>
                </thead>
                <tbody>
                  {paginatedUsers.map((user) => {
                    const isSelected = selectedUserIds.includes(user.id);
                    const fullName = (user.full_name || `${user.user?.first_name || user.first_name || ''} ${user.user?.last_name || user.last_name || ''}`).trim() || user.username || user.user?.username || '-';
                    const rawInitials = getInitials(fullName !== '-' ? fullName : '');
                    const cleanInitials = (rawInitials || 'U').replace(/\./g, '').toUpperCase();
                    const isActive = Boolean(user.is_active || user.user?.is_active);

                    return (
                      <tr key={user.id} className={isSelected ? 'is-selected' : ''}>
                        <td className="admin-users-col-select">
                          <input
                            type="checkbox"
                            className="admin-users-checkbox"
                            checked={isSelected}
                            onChange={() => toggleSelectUser(user.id)}
                            aria-label={`Select ${fullName}`}
                          />
                        </td>
                        <td>
                          <div className="admin-users-identity">
                            <div className="admin-users-avatar" aria-hidden="true">
                              {cleanInitials}
                            </div>
                            <div className="admin-users-name">
                              {fullName}
                            </div>
                          </div>
                        </td>
                        <td>
                          <span className="admin-users-id font-mono-tabular">
                            {user.student_id || user.studentId || user.user?.username || user.username || '-'}
                          </span>
                        </td>
                        <td>
                          {user.course?.code || user.course_code || user.course?.name || user.course_name || (
                            <span className="admin-users-muted">Not specified</span>
                          )}
                        </td>
                        <td className="font-mono-tabular">
                          {formatYearLevelNumeric(user.year_level) ||
                            (String(user.year_level || '').trim() ? user.year_level : '-')}
                        </td>
                        <td>
                          {user.section != null && String(user.section).trim() !== ''
                            ? user.section
                            : '-'}
                        </td>

                        {/* Role Pill */}
                        <td>
                          {user.user?.is_superuser || user.is_superuser ? (
                            <span className="admin-users-badge admin-users-badge--admin">
                              <Icon name="shield" size={13} />
                              Administrator
                            </span>
                          ) : user.user?.is_staff || user.is_staff ? (
                            <span className="admin-users-badge admin-users-badge--staff">
                              <Icon name="user" size={13} />
                              Staff
                            </span>
                          ) : (
                            <span className="admin-users-badge admin-users-badge--student">
                              <Icon name="user" size={13} />
                              Student
                            </span>
                          )}
                        </td>

                        {/* Status Pill (Clickable) */}
                        <td className="admin-users-cell-center">
                          <button
                            type="button"
                            onClick={() => handleToggleActive(user)}
                            className={`admin-users-badge admin-users-status-btn ${
                              isActive ? 'admin-users-badge--success' : 'admin-users-badge--neutral'
                            }`}
                            title={isActive ? 'Click to set Inactive' : 'Click to set Active'}
                          >
                            <Icon name={isActive ? 'checkCircle' : 'clock'} size={13} />
                            {isActive ? 'Active' : 'Inactive'}
                          </button>
                        </td>

                        {/* Verified Pill (Clickable) */}
                        <td className="admin-users-cell-center">
                          <button
                            type="button"
                            onClick={() => handleToggleVerified(user)}
                            className={`admin-users-badge admin-users-status-btn ${
                              user.is_verified ? 'admin-users-badge--success' : 'admin-users-badge--warning'
                            }`}
                            title={user.is_verified ? 'Click to revoke verification' : 'Click to mark as Verified'}
                          >
                            <Icon name={user.is_verified ? 'checkCircle' : 'xCircle'} size={13} />
                            {user.is_verified ? 'Verified' : 'Unverified'}
                          </button>
                        </td>

                        {/* Joined/Created */}
                        <td className="admin-users-timestamp font-mono-tabular">
                          {formatDate(user.user?.date_joined || user.created_at, 'date')}
                        </td>

                        {/* Row Actions */}
                        <td className="admin-users-col-actions">
                          <div className="admin-users-row-actions">
                            <button
                              type="button"
                              onClick={() => openEditUser(user)}
                              className="btn btn-secondary btn-sm admin-users-icon-btn"
                              title="Edit User"
                              aria-label={`Edit ${fullName}`}
                            >
                              <Icon name="edit" size={15} />
                            </button>

                            {isAdmin && (
                              <button
                                type="button"
                                onClick={() => handleResetPassword(user)}
                                className="btn btn-outline-primary btn-sm admin-users-icon-btn"
                                title="Reset Password"
                                aria-label={`Reset password for ${fullName}`}
                              >
                                <Icon name="lock" size={15} />
                              </button>
                            )}

                            {isAdmin && (
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedUser(user);
                                  setShowDeleteModal(true);
                                }}
                                className="btn btn-destructive-soft btn-sm admin-users-icon-btn"
                                title="Archive/Delete User"
                                aria-label={`Archive or deactivate ${fullName}`}
                              >
                                <Icon name="trash" size={15} />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Footer & Pagination */}
            <div className="admin-users-pagination">
              <div className="admin-users-page-size">
                <label htmlFor="users-page-size" className="admin-users-page-size-label">
                  Show
                </label>
                <select
                  id="users-page-size"
                  className="form-select form-select-sm font-mono-tabular"
                  value={String(pageSize)}
                  onChange={(e) => {
                    setPageSize(Number(e.target.value));
                    setCurrentPage(1);
                  }}
                >
                  <option value="10">10</option>
                  <option value="25">25</option>
                  <option value="50">50</option>
                  <option value="100">100</option>
                </select>
                <span className="admin-users-page-size-label">entries</span>
              </div>

              <div className="admin-users-pagination-controls">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  disabled={safeCurrentPage <= 1}
                >
                  Previous
                </button>

                {paginationPages.map((p) => (
                  <button
                    key={p}
                    type="button"
                    className={`btn btn-sm font-mono-tabular ${p === safeCurrentPage ? 'btn-primary' : 'btn-secondary'}`}
                    onClick={() => setCurrentPage(p)}
                    aria-current={p === safeCurrentPage ? 'page' : undefined}
                  >
                    {p}
                  </button>
                ))}

                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                  disabled={safeCurrentPage >= totalPages}
                >
                  Next
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="admin-users-empty">
            <div className="admin-users-empty-icon" aria-hidden="true">
              <Icon name="users" size={28} />
            </div>
            <h2 className="admin-users-empty-title">No Users Found</h2>
            <p className="admin-users-empty-text">
              {filter !== 'all' ? `No ${filter} users found.` : 'No users registered yet.'}
            </p>
          </div>
        )}

        {/* Add User Modal */}
        {showAddModal && (
          <Modal
            show={showAddModal}
            onClose={() => setShowAddModal(false)}
            title="Add New User"
            className="admin-users-modal"
            container={modalContainer}
          >
            <form onSubmit={handleAddUserSubmit} className="admin-users-form">
              <div className="row g-2">
                <div className="col-md-6">
                  <label className="admin-users-form-label" htmlFor="add-user-username">
                    Username / Student ID *
                  </label>
                  <input
                    id="add-user-username"
                    required
                    className="form-control form-control-sm"
                    value={addForm.username}
                    onChange={(e) => setAddForm((f) => ({ ...f, username: e.target.value, student_id: e.target.value }))}
                    placeholder="e.g. 2025-12345"
                  />
                </div>
                <div className="col-md-6">
                  <label className="admin-users-form-label" htmlFor="add-user-email">
                    Email *
                  </label>
                  <input
                    id="add-user-email"
                    required
                    type="email"
                    className="form-control form-control-sm"
                    value={addForm.email}
                    onChange={(e) => setAddForm((f) => ({ ...f, email: e.target.value }))}
                    placeholder="user@ssct.edu.ph"
                  />
                </div>
              </div>

              <div className="row g-2">
                <div className="col-md-4">
                  <label className="admin-users-form-label" htmlFor="add-user-first-name">
                    First Name *
                  </label>
                  <input
                    id="add-user-first-name"
                    required
                    className="form-control form-control-sm"
                    value={addForm.first_name}
                    onChange={(e) => setAddForm((f) => ({ ...f, first_name: e.target.value }))}
                  />
                </div>
                <div className="col-md-4">
                  <label className="admin-users-form-label" htmlFor="add-user-middle-name">
                    Middle Name
                  </label>
                  <input
                    id="add-user-middle-name"
                    className="form-control form-control-sm"
                    value={addForm.middle_name}
                    onChange={(e) => setAddForm((f) => ({ ...f, middle_name: e.target.value }))}
                  />
                </div>
                <div className="col-md-4">
                  <label className="admin-users-form-label" htmlFor="add-user-last-name">
                    Last Name *
                  </label>
                  <input
                    id="add-user-last-name"
                    required
                    className="form-control form-control-sm"
                    value={addForm.last_name}
                    onChange={(e) => setAddForm((f) => ({ ...f, last_name: e.target.value }))}
                  />
                </div>
              </div>

              <div className="row g-2">
                <div className="col-md-6">
                  <label className="admin-users-form-label" htmlFor="add-user-department">
                    Department
                  </label>
                  <select
                    id="add-user-department"
                    className="form-select form-select-sm"
                    value={addForm.department_code}
                    onChange={async (e) => {
                      const code = e.target.value;
                      setAddForm((f) => ({ ...f, department_code: code, course_code: '' }));
                      if (code) {
                        const cr = await authService.getCoursesByDepartment(code);
                        setEditCourses(cr.data || []);
                      }
                    }}
                  >
                    <option value="">—</option>
                    {editDepartments.map((d) => (
                      <option key={d.code || d.id} value={d.code}>
                        {d.name} ({d.code})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="col-md-6">
                  <label className="admin-users-form-label" htmlFor="add-user-course">
                    Course
                  </label>
                  <select
                    id="add-user-course"
                    className="form-select form-select-sm"
                    value={addForm.course_code}
                    onChange={(e) => setAddForm((f) => ({ ...f, course_code: e.target.value }))}
                  >
                    <option value="">—</option>
                    {editCourses.map((c) => (
                      <option key={c.code || c.id} value={c.code}>
                        {c.name} ({c.code})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="row g-2">
                <div className="col-md-6">
                  <label className="admin-users-form-label" htmlFor="add-user-year">
                    Year Level
                  </label>
                  <select
                    id="add-user-year"
                    className="form-select form-select-sm"
                    value={addForm.year_level}
                    onChange={(e) => setAddForm((f) => ({ ...f, year_level: e.target.value }))}
                  >
                    <option value="">—</option>
                    <option value="1">1</option>
                    <option value="2">2</option>
                    <option value="3">3</option>
                    <option value="4">4</option>
                  </select>
                </div>
                <div className="col-md-6">
                  <label className="admin-users-form-label" htmlFor="add-user-section">
                    Section
                  </label>
                  <input
                    id="add-user-section"
                    className="form-control form-control-sm"
                    value={addForm.section}
                    onChange={(e) => setAddForm((f) => ({ ...f, section: e.target.value }))}
                    placeholder="e.g. A"
                  />
                </div>
              </div>

              <div>
                <label className="admin-users-form-label" htmlFor="add-user-password">
                  Temporary Password *
                </label>
                <input
                  id="add-user-password"
                  required
                  type="password"
                  className="form-control form-control-sm"
                  value={addForm.password}
                  onChange={(e) => setAddForm((f) => ({ ...f, password: e.target.value }))}
                  placeholder="At least 8 characters"
                  minLength={8}
                />
              </div>

              <div className="admin-users-modal-actions">
                <Button variant="secondary" size="sm" onClick={() => setShowAddModal(false)}>
                  Cancel
                </Button>
                <Button variant="primary" size="sm" type="submit" disabled={modalSubmitting}>
                  {modalSubmitting ? 'Creating…' : 'Create User'}
                </Button>
              </div>
            </form>
          </Modal>
        )}

        {/* Edit Profile Modal */}
        {showEditModal && selectedUser && (
          <Modal
            show={showEditModal}
            showCloseButton={!editingEmail && !modalSubmitting}
            onClose={() => {
              if (editingEmail || modalSubmitting) return;
              setShowEditModal(false);
              setSelectedUser(null);
            }}
            title="Edit Profile"
            className="admin-users-modal"
            container={modalContainer}
          >
            <div className="admin-users-form">
              {canChangeEmail && (
                <StudentEmailEditor
                  key={selectedUser.id}
                  profile={selectedUser}
                  editing={editingEmail}
                  setEditing={setEditingEmail}
                  disabled={modalSubmitting}
                  onChanged={handleEmailChanged}
                />
              )}
              <div className="row g-2">
                <div className="col-md-6">
                  <label className="admin-users-form-label" htmlFor="edit-user-first-name">
                    First Name
                  </label>
                  <input
                    id="edit-user-first-name"
                    className="form-control form-control-sm"
                    value={editForm.first_name}
                    onChange={(e) => setEditForm((f) => ({ ...f, first_name: e.target.value }))}
                  />
                </div>
                <div className="col-md-6">
                  <label className="admin-users-form-label" htmlFor="edit-user-last-name">
                    Last Name
                  </label>
                  <input
                    id="edit-user-last-name"
                    className="form-control form-control-sm"
                    value={editForm.last_name}
                    onChange={(e) => setEditForm((f) => ({ ...f, last_name: e.target.value }))}
                  />
                </div>
              </div>
              <div>
                <label className="admin-users-form-label" htmlFor="edit-user-middle-name">
                  Middle Name
                </label>
                <input
                  id="edit-user-middle-name"
                  className="form-control form-control-sm"
                  value={editForm.middle_name}
                  onChange={(e) => setEditForm((f) => ({ ...f, middle_name: e.target.value }))}
                />
              </div>
              <div>
                <label className="admin-users-form-label" htmlFor="edit-user-student-id">
                  Student ID
                </label>
                <input
                  id="edit-user-student-id"
                  className="form-control form-control-sm font-mono-tabular"
                  value={editForm.student_id}
                  onChange={(e) => setEditForm((f) => ({ ...f, student_id: e.target.value }))}
                />
              </div>
              <div className="row g-2">
                <div className="col-md-6">
                  <label className="admin-users-form-label" htmlFor="edit-user-department">
                    Department
                  </label>
                  <select
                    id="edit-user-department"
                    className="form-select form-select-sm"
                    value={editForm.department_code}
                    onChange={async (e) => {
                      const code = e.target.value;
                      setEditForm((f) => ({ ...f, department_code: code, course_code: '' }));
                      if (code) {
                        const cr = await authService.getCoursesByDepartment(code);
                        setEditCourses(cr.data || []);
                      }
                    }}
                  >
                    <option value="">—</option>
                    {editDepartments.map((d) => (
                      <option key={d.code || d.id} value={d.code}>
                        {d.name} ({d.code})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="col-md-6">
                  <label className="admin-users-form-label" htmlFor="edit-user-course">
                    Course
                  </label>
                  <select
                    id="edit-user-course"
                    className="form-select form-select-sm"
                    value={editForm.course_code}
                    onChange={(e) => setEditForm((f) => ({ ...f, course_code: e.target.value }))}
                  >
                    <option value="">—</option>
                    {editCourses.map((c) => (
                      <option key={c.code || c.id} value={c.code}>
                        {c.name} ({c.code})
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="row g-2">
                <div className="col-md-6">
                  <label className="admin-users-form-label" htmlFor="edit-user-year">
                    Year Level
                  </label>
                  <select
                    id="edit-user-year"
                    className="form-select form-select-sm"
                    value={editForm.year_level}
                    onChange={(e) => setEditForm((f) => ({ ...f, year_level: e.target.value }))}
                  >
                    <option value="">—</option>
                    <option value="1">1</option>
                    <option value="2">2</option>
                    <option value="3">3</option>
                    <option value="4">4</option>
                  </select>
                </div>
                <div className="col-md-6">
                  <label className="admin-users-form-label" htmlFor="edit-user-section">
                    Section
                  </label>
                  <input
                    id="edit-user-section"
                    className="form-control form-control-sm"
                    value={editForm.section}
                    onChange={(e) => setEditForm((f) => ({ ...f, section: e.target.value }))}
                    maxLength={50}
                  />
                </div>
              </div>
              <div className="form-check">
                <input
                  type="checkbox"
                  className="form-check-input"
                  id="edit-is-verified"
                  checked={editForm.is_verified}
                  onChange={(e) => setEditForm((f) => ({ ...f, is_verified: e.target.checked }))}
                />
                <label className="form-check-label" htmlFor="edit-is-verified">
                  Student verified (profile reviewed)
                </label>
              </div>
            </div>
            <div className="admin-users-modal-actions">
              <Button
                variant="secondary"
                size="sm"
                disabled={editingEmail || modalSubmitting}
                onClick={() => {
                  setShowEditModal(false);
                  setSelectedUser(null);
                }}
              >
                Cancel
              </Button>
              <Button variant="primary" size="sm" onClick={handleSaveEditProfile} disabled={modalSubmitting || editingEmail}>
                {modalSubmitting ? 'Saving…' : 'Save'}
              </Button>
            </div>
          </Modal>
        )}

        {/* Password Reset Modal */}
        {showPasswordModal && (
          <Modal
            show={showPasswordModal}
            onClose={() => {
              setShowPasswordModal(false);
              setSelectedUser(null);
              setGeneratedPassword('');
              setPasswordCopied(false);
            }}
            title="Reset Password"
            className="admin-users-modal"
            container={modalContainer}
          >
            <div>
              <p className="admin-users-modal-lead">
                Reset password for <strong>{selectedUser?.user?.first_name} {selectedUser?.user?.last_name}</strong>
              </p>

              <div className="admin-users-password-box">
                <p className="admin-users-password-label">Generated Password</p>
                <div className="admin-users-password-row">
                  <code className="admin-users-password-code font-mono-tabular">
                    {generatedPassword}
                  </code>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(generatedPassword);
                      setPasswordCopied(true);
                    }}
                    className={`btn btn-sm ${passwordCopied ? 'btn-success' : 'btn-primary'}`}
                    title="Copy to clipboard"
                  >
                    <Icon name={passwordCopied ? 'checkCircle' : 'copy'} size={15} />
                    <span>{passwordCopied ? 'Copied!' : 'Copy'}</span>
                  </button>
                </div>
              </div>
            </div>

            <div className="admin-users-modal-actions">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setShowPasswordModal(false);
                  setSelectedUser(null);
                }}
              >
                Cancel
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={handleConfirmPasswordReset}
                disabled={modalSubmitting}
              >
                {modalSubmitting ? 'Resetting...' : 'Confirm Reset'}
              </Button>
            </div>
          </Modal>
        )}

        {/* Single Archive/Delete Confirmation Modal */}
        {showDeleteModal && (
          <Modal
            show={showDeleteModal}
            onClose={() => {
              setShowDeleteModal(false);
              setSelectedUser(null);
            }}
            title="Toggle User Status"
            className="admin-users-modal"
            container={modalContainer}
          >
            <p className="admin-users-modal-lead">
              Are you sure you want to {selectedUser?.user?.is_active ? 'deactivate/archive' : 'reactivate'} <strong>{selectedUser?.user?.first_name} {selectedUser?.user?.last_name}</strong>?
            </p>

            <div className="admin-users-modal-actions">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setShowDeleteModal(false);
                  setSelectedUser(null);
                }}
              >
                Cancel
              </Button>
              <Button
                variant="danger"
                size="sm"
                onClick={handleDeleteUser}
                disabled={modalSubmitting}
              >
                {modalSubmitting ? 'Updating...' : 'Confirm'}
              </Button>
            </div>
          </Modal>
        )}

        {/* Bulk Archive Modal */}
        {showBulkDeleteModal && (
          <Modal
            show={showBulkDeleteModal}
            onClose={() => setShowBulkDeleteModal(false)}
            title="Archive Selected Users"
            className="admin-users-modal"
            container={modalContainer}
          >
            <p className="admin-users-modal-lead">
              Are you sure you want to archive / toggle active status for <strong className="font-mono-tabular">{selectedUserIds.length}</strong> selected users?
            </p>

            <div className="admin-users-modal-actions">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setShowBulkDeleteModal(false)}
              >
                Cancel
              </Button>
              <Button
                variant="danger"
                size="sm"
                onClick={handleBulkArchive}
                disabled={modalSubmitting}
              >
                {modalSubmitting ? 'Archiving...' : 'Archive Selected'}
              </Button>
            </div>
          </Modal>
        )}

        {/* Student Roster Sync Modal */}
        {showSyncModal && (
          <RosterSyncModal
            show={showSyncModal}
            isOpen={showSyncModal}
            onHide={() => setShowSyncModal(false)}
            onClose={() => setShowSyncModal(false)}
            onSuccess={() => {
              fetchUsers();
            }}
          />
        )}
      </div>
    </Container>
  );
};

export default UserManagementPage;
