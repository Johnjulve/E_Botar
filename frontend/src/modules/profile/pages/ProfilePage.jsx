/**
 * ProfilePage
 * View user profile information
 */

import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { Container } from '../../../components/layout';
import { Icon, LoadingSpinner } from '../../../components/common';
import { authService } from '../../../services';
import { useAuth } from '../../../hooks/useAuth';
import { formatDate } from '../../../utils/formatters';
import { getFullName, getInitials, formatYearLevelNumeric } from '../../../utils/helpers';
import '../profile.css';

const ProfileDetail = ({ label, children }) => (
  <div className="profile-info-item">
    <dt className="profile-info-label">{label}</dt>
    <dd className="profile-info-value">{children}</dd>
  </div>
);

const ProfilePage = () => {
  const { user: authUser } = useAuth();
  const [user, setUser] = useState(null);
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [avatarLoadFailed, setAvatarLoadFailed] = useState(false);
  const [showChangePassword, setShowChangePassword] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);
  const [passwordError, setPasswordError] = useState('');
  const [passwordSuccess, setPasswordSuccess] = useState('');
  const [passwordData, setPasswordData] = useState({
    old_password: '',
    new_password: '',
    confirm_password: ''
  });
  
  // Check if user is admin/staff
  const isAdmin = authUser?.user?.is_superuser || authUser?.user?.is_staff || false;

  useEffect(() => {
    fetchProfile();
  }, []);

  useEffect(() => {
    setAvatarLoadFailed(false);
  }, [profile?.avatar_url, profile?.avatar]);

  const fetchProfile = async () => {
    try {
      setLoading(true);
      const response = await authService.getCurrentUser();
      setUser(response.data.user);
      setProfile(response.data.profile);
    } catch (error) {
      console.error('Error fetching profile:', error);
    } finally {
      setLoading(false);
    }
  };

  const handlePasswordChange = (e) => {
    const { name, value } = e.target;
    setPasswordData(prev => ({
      ...prev,
      [name]: value
    }));
    setPasswordError('');
    setPasswordSuccess('');
  };

  const handleChangePassword = async (e) => {
    e.preventDefault();
    setPasswordError('');
    setPasswordSuccess('');

    // Validation
    if (!passwordData.old_password || !passwordData.new_password || !passwordData.confirm_password) {
      setPasswordError('All password fields are required');
      return;
    }

    if (passwordData.new_password.length < 8) {
      setPasswordError('New password must be at least 8 characters long');
      return;
    }

    if (passwordData.new_password !== passwordData.confirm_password) {
      setPasswordError('New passwords do not match');
      return;
    }

    if (passwordData.old_password === passwordData.new_password) {
      setPasswordError('New password must be different from current password');
      return;
    }

    try {
      setChangingPassword(true);
      const response = await authService.changePassword(passwordData.old_password, passwordData.new_password);
      
      // Verify response
      if (response.data && response.data.message) {
        setPasswordSuccess('Password changed successfully! You will be logged out in 3 seconds. Please log back in with your new password.');
        setPasswordData({
          old_password: '',
          new_password: '',
          confirm_password: ''
        });
        
        // Automatically log out after 3 seconds for security
        setTimeout(() => {
          setShowChangePassword(false);
          setPasswordSuccess('');
          // Clear auth and redirect - use window.location for full page reload
          authService.logout();
          // Use window.location.href for a full page reload to ensure complete logout
          window.location.href = '/login';
        }, 3000);
      } else {
        throw new Error('Unexpected response from server');
      }
    } catch (error) {
      console.error('Error changing password:', error);
      const errorMessage = error.response?.data?.error || 
                          error.response?.data?.detail || 
                          error.message || 
                          'Failed to change password. Please try again.';
      setPasswordError(errorMessage);
    } finally {
      setChangingPassword(false);
    }
  };

  if (loading) {
    return <LoadingSpinner fullScreen text="Loading profile..." />;
  }

  const displayName = getFullName(user, profile);
  const avatarInitials = getInitials(displayName || user?.username || authUser?.user?.username);

  return (
    <div className="profile-page account-profile">
      <Container>
        <div className="profile-content">
          {/* Profile Card */}
          <section className="profile-card" aria-labelledby="profile-name">
            <div className="profile-avatar-section">
              {(profile?.avatar_url || profile?.avatar) && !avatarLoadFailed ? (
                <img
                  src={profile.avatar_url || profile.avatar}
                  alt=""
                  className="profile-avatar"
                  onError={() => setAvatarLoadFailed(true)}
                />
              ) : (
                <div className="profile-avatar-placeholder">
                  {avatarInitials || <Icon name="user" size={24} />}
                </div>
              )}
              
              <div className="profile-name-section">
                <h1 className="profile-name" id="profile-name">
                  {displayName || 'My Profile'}
                </h1>
                {user?.username && (
                  <p className="profile-username">@{user.username}</p>
                )}
                <div className="profile-badges">
                  {user?.is_staff ? (
                    <span className="profile-badge admin">Admin</span>
                  ) : (
                    <span className="profile-badge student">Student</span>
                  )}
                  {profile?.is_verified && (
                    <span className="profile-badge verified">
                      <Icon name="check" size={14} />
                      Verified
                    </span>
                  )}
                </div>
              </div>

              <Link to="/profile/edit" className="profile-edit-summary account-profile-button">
                <Icon name="edit" size={16} />
                Edit Profile
              </Link>
            </div>

            <dl className="profile-info-grid">
              {user?.username && (
                <ProfileDetail label="Username">@{user.username}</ProfileDetail>
              )}
              <ProfileDetail label="Email">{user?.email}</ProfileDetail>
              <ProfileDetail label="Student ID">{profile?.student_id || 'N/A'}</ProfileDetail>
              <ProfileDetail label="Member Since">{formatDate(user?.date_joined, 'date')}</ProfileDetail>
            </dl>
          </section>

          <div className="account-profile-details">
            {/* Academic Information - Only show if user has academic info or is not admin */}
            {(profile?.student_id ||
              profile?.department ||
              profile?.course ||
              profile?.year_level ||
              (profile?.section && String(profile.section).trim() !== '') ||
              !isAdmin) && (
              <section className="profile-section" aria-labelledby="profile-academic-heading">
                <h2 className="profile-section-title" id="profile-academic-heading">Academic Information</h2>
                <dl className="profile-info-grid">
                  {profile?.student_id && <ProfileDetail label="Student ID">{profile.student_id}</ProfileDetail>}
                  {profile?.year_level && String(profile.year_level).trim() !== '' && (
                    <ProfileDetail label="Year Level">
                      {formatYearLevelNumeric(profile.year_level) || profile.year_level}
                    </ProfileDetail>
                  )}
                  {profile?.department && <ProfileDetail label="College">{profile.department.name}</ProfileDetail>}
                  {profile?.course && <ProfileDetail label="Course">{profile.course.name}</ProfileDetail>}
                  {profile?.section && String(profile.section).trim() !== '' && (
                    <ProfileDetail label="Section">{profile.section}</ProfileDetail>
                  )}
                </dl>
                {isAdmin &&
                  !profile?.student_id &&
                  !profile?.department &&
                  !profile?.course &&
                  !profile?.year_level &&
                  !(profile?.section && String(profile.section).trim() !== '') && (
                  <p className="profile-info-value muted-italic">
                    No academic information provided (optional for administrators)
                  </p>
                )}
              </section>
            )}

            <section className="profile-section" aria-labelledby="profile-personal-heading">
              <h2 className="profile-section-title" id="profile-personal-heading">Personal Information</h2>
              <dl className="profile-info-grid">
                <ProfileDetail label="First Name">{user?.first_name || '—'}</ProfileDetail>
                <ProfileDetail label="Middle Name">
                  {(profile?.middle_name && profile.middle_name.trim()) ? profile.middle_name : '—'}
                </ProfileDetail>
                <ProfileDetail label="Last Name">{user?.last_name || '—'}</ProfileDetail>
                <ProfileDetail label="Email Address">{user?.email}</ProfileDetail>
              </dl>
            </section>
          </div>

          {/* Change Password Section */}
          <section className="profile-section" aria-labelledby="profile-security-heading">
            <div className="profile-password-header">
              <div className="profile-password-header-text">
                <h2 className="profile-section-title" id="profile-security-heading">Change Password</h2>
                {!showChangePassword && (
                  <p className="profile-password-subtitle">
                    <Icon name="shield" size={16} />
                    Update your account password for better security
                  </p>
                )}
              </div>
              <button
                type="button"
                aria-expanded={showChangePassword}
                onClick={() => {
                  setShowChangePassword(!showChangePassword);
                  setPasswordError('');
                  setPasswordSuccess('');
                  setPasswordData({
                    old_password: '',
                    new_password: '',
                    confirm_password: ''
                  });
                }}
                className="account-profile-button profile-password-toggle"
              >
                {showChangePassword ? (
                  <>
                    <Icon name="x" size={16} />
                    Cancel
                  </>
                ) : (
                  <>
                    <Icon name="lock" size={16} />
                    Change Password
                  </>
                )}
              </button>
            </div>

            {showChangePassword && (
              <form onSubmit={handleChangePassword} className="profile-password-form">
                {passwordError && (
                  <div className="profile-alert profile-alert-error">
                    <Icon name="alertCircle" />
                    <span className="profile-alert-content" role="alert">{passwordError}</span>
                    <button onClick={() => setPasswordError('')} className="profile-alert-close-btn" aria-label="Dismiss error">×</button>
                  </div>
                )}

                {passwordSuccess && (
                  <div className="profile-alert profile-alert-success">
                    <Icon name="checkCircle" />
                    <span className="profile-alert-content" role="status">{passwordSuccess}</span>
                    <button onClick={() => setPasswordSuccess('')} className="profile-alert-close-btn" aria-label="Dismiss confirmation">×</button>
                  </div>
                )}

                <div className="profile-password-form-grid">
                  <div>
                    <label htmlFor="old_password" className="profile-password-form-label">
                      Current Password <span className="profile-required">*</span>
                    </label>
                    <input
                      type="password"
                      id="old_password"
                      name="old_password"
                      value={passwordData.old_password}
                      onChange={handlePasswordChange}
                      required
                      placeholder="Enter current password"
                      disabled={changingPassword}
                      className="profile-password-form-input"
                    />
                  </div>

                  <div>
                    <label htmlFor="new_password" className="profile-password-form-label">
                      New Password <span className="profile-required">*</span>
                    </label>
                    <input
                      type="password"
                      id="new_password"
                      name="new_password"
                      value={passwordData.new_password}
                      onChange={handlePasswordChange}
                      required
                      minLength={8}
                      placeholder="Enter new password (min 8 characters)"
                      aria-describedby="profile-new-password-help"
                      disabled={changingPassword}
                      className="profile-password-form-input"
                    />
                    <small id="profile-new-password-help" className="profile-password-form-help">Must be at least 8 characters long</small>
                  </div>

                  <div>
                    <label htmlFor="confirm_password" className="profile-password-form-label">
                      Confirm New Password <span className="profile-required">*</span>
                    </label>
                    <input
                      type="password"
                      id="confirm_password"
                      name="confirm_password"
                      value={passwordData.confirm_password}
                      onChange={handlePasswordChange}
                      required
                      minLength={8}
                      placeholder="Confirm new password"
                      disabled={changingPassword}
                      className="profile-password-form-input"
                    />
                  </div>
                </div>

                <div className="profile-password-form-actions">
                  <button
                    type="submit"
                    disabled={changingPassword}
                    className="account-profile-button account-profile-button-emphasis profile-password-submit-btn"
                  >
                    {changingPassword ? (
                      <>
                        <span className="profile-spinner"></span>
                        Changing...
                      </>
                    ) : (
                      <>
                        <Icon name="lock" size={18} />
                        Change Password
                      </>
                    )}
                  </button>
                </div>
              </form>
            )}
          </section>

          {/* Quick Actions */}
          <section className="profile-section" aria-labelledby="profile-actions-heading">
            <h2 className="profile-section-title" id="profile-actions-heading">Quick Actions</h2>
            <div className="profile-quick-actions">
              <Link to="/elections" className="profile-action-link">
                <Icon name="calendar" />
                View Elections
              </Link>
              <Link to="/my-votes" className="profile-action-link">
                <Icon name="clock" />
                My Votes
              </Link>
              <Link to="/my-applications" className="profile-action-link">
                <Icon name="file" />
                My Applications
              </Link>
              <Link to="/candidates" className="profile-action-link">
                <Icon name="users" />
                Browse Candidates
              </Link>
            </div>
          </section>
        </div>
      </Container>
    </div>
  );
};

export default ProfilePage;
