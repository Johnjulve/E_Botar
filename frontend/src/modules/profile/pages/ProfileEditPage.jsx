/**
 * ProfileEditPage
 * Edit user profile information
 */

import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Container } from '../../../components/layout';
import { Icon, LoadingSpinner, PageHeader } from '../../../components/common';
import { authService } from '../../../services';
import { useAuth } from '../../../hooks/useAuth';
import { getFullName, getInitials, coerceYearLevelToFormValue } from '../../../utils/helpers';
import { getChangedFields } from '../../../utils/patchPayload';
import '../profile.css';

const ProfileEditPage = () => {
  const navigate = useNavigate();
  const { updateUser, user: authUser } = useAuth();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [departments, setDepartments] = useState([]);
  const [courses, setCourses] = useState([]);
  const [avatarPreview, setAvatarPreview] = useState(null);
  const [avatarFile, setAvatarFile] = useState(null);
  const [avatarRemoved, setAvatarRemoved] = useState(false);
  const [currentUser, setCurrentUser] = useState(null);
  const [initialFormData, setInitialFormData] = useState(null);
  
  // Check if user is admin/staff
  const isAdmin = authUser?.user?.is_superuser || authUser?.user?.is_staff || false;
  
  const [formData, setFormData] = useState({
    first_name: '',
    middle_name: '',
    last_name: '',
    username: '',
    email: '',
    student_id: '',
    department: '',
    course: '',
    year_level: '',
    section: '',
  });

  const [hasExistingEmail, setHasExistingEmail] = useState(false);
  const formFieldRules = {
    first_name: 'string',
    middle_name: 'string',
    last_name: 'string',
    email: 'string',
    student_id: 'string',
    year_level: 'string',
    section: 'string',
    department: 'string',
    course: 'string',
  };

  useEffect(() => {
    fetchData();
  }, []);

  useEffect(() => {
    if (formData.department) {
      fetchCourses(formData.department);
    }
  }, [formData.department]);

  const fetchData = async () => {
    try {
      setLoading(true);
      const [userResponse, departmentsResponse] = await Promise.all([
        authService.getCurrentUser(),
        authService.getDepartments()
      ]);

      const user = userResponse.data.user;
      const profile = userResponse.data.profile;

      // Store user data for avatar display
      setCurrentUser(user);
      
      // Set avatar preview if exists (prefer avatar_url which has full path)
      if (profile?.avatar_url) {
        setAvatarPreview(profile.avatar_url);
      } else if (profile?.avatar) {
        setAvatarPreview(profile.avatar);
      }

      // Check if user has existing email
      const emailExists = !!(user?.email && user.email.trim() !== '');
      setHasExistingEmail(emailExists);

      const nextFormData = {
        first_name: user?.first_name || '',
        middle_name: profile?.middle_name || '',
        last_name: user?.last_name || '',
        username: user?.username || '',
        email: user?.email || '',
        student_id: profile?.student_id || '',
        department: profile?.department?.code || '',
        course: profile?.course?.code || '',
        year_level: coerceYearLevelToFormValue(profile?.year_level),
        section: profile?.section != null ? String(profile.section) : '',
      };
      setFormData(nextFormData);
      setInitialFormData(nextFormData);

      setDepartments(departmentsResponse.data || []);
      
      if (profile?.department?.code) {
        const coursesResponse = await authService.getCoursesByDepartment(profile.department.code);
        setCourses(coursesResponse.data || []);
      }
    } catch (error) {
      console.error('Error fetching data:', error);
      setError('Failed to load profile data');
    } finally {
      setLoading(false);
    }
  };

  const fetchCourses = async (departmentCode) => {
    try {
      const response = await authService.getCoursesByDepartment(departmentCode);
      setCourses(response.data || []);
    } catch (error) {
      console.error('Error fetching courses:', error);
    }
  };

  const handleChange = (e) => {
    const { name, value } = e.target;
    setFormData(prev => ({
      ...prev,
      [name]: value
    }));
    
    // Reset course when department changes and fetch courses for new department
    if (name === 'department') {
      setFormData(prev => ({
        ...prev,
        course: ''
      }));
      if (value) {
        fetchCourses(value); // value is now department code
      } else {
        setCourses([]);
      }
    }
  };

  const handleAvatarChange = (e) => {
    const file = e.target.files[0];
    if (file) {
      // Validate file type
      if (!file.type.startsWith('image/')) {
        setError('Please select a valid image file');
        return;
      }
      
      // Validate file size (max 5MB)
      if (file.size > 5 * 1024 * 1024) {
        setError('Image size should be less than 5MB');
        return;
      }

      setAvatarFile(file);
      setAvatarRemoved(false);
      
      // Create preview
      const reader = new FileReader();
      reader.onloadend = () => {
        setAvatarPreview(reader.result);
      };
      reader.readAsDataURL(file);
    }
  };

  const handleRemoveAvatar = () => {
    setAvatarFile(null);
    setAvatarPreview(null);
    setAvatarRemoved(true);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    
    try {
      setSaving(true);
      
      // Create FormData for file upload
      const submitData = new FormData();
      const {
        normalizedCurrent: normalizedCurrentData,
        changedFields,
        hasChanges: hasFieldChanges,
      } = getChangedFields({
        currentValues: formData,
        initialValues: initialFormData,
        fieldRules: formFieldRules,
      });
      const hasAvatarChanges = Boolean(avatarFile) || avatarRemoved;

      if (!hasFieldChanges && !hasAvatarChanges) {
        setSuccess('No changes to save.');
        return;
      }
      
      // Append user fields
      if (Object.prototype.hasOwnProperty.call(changedFields, 'first_name')) submitData.append('first_name', normalizedCurrentData.first_name);
      if (Object.prototype.hasOwnProperty.call(changedFields, 'middle_name')) submitData.append('middle_name', normalizedCurrentData.middle_name);
      if (Object.prototype.hasOwnProperty.call(changedFields, 'last_name')) submitData.append('last_name', normalizedCurrentData.last_name);
      if (!hasExistingEmail && Object.prototype.hasOwnProperty.call(changedFields, 'email')) submitData.append('email', normalizedCurrentData.email);
      
      // Append profile fields
      if (Object.prototype.hasOwnProperty.call(changedFields, 'student_id')) submitData.append('student_id', normalizedCurrentData.student_id);
      if (Object.prototype.hasOwnProperty.call(changedFields, 'year_level')) submitData.append('year_level', normalizedCurrentData.year_level);
      if (Object.prototype.hasOwnProperty.call(changedFields, 'section')) submitData.append('section', normalizedCurrentData.section);
      
      // Append department and course as IDs (ensure they're numbers)
      if (Object.prototype.hasOwnProperty.call(changedFields, 'department')) {
        submitData.append('department', normalizedCurrentData.department);
      }
      if (Object.prototype.hasOwnProperty.call(changedFields, 'course')) {
        submitData.append('course', normalizedCurrentData.course);
      }
      
      // Append avatar file if exists
      if (avatarFile) {
        submitData.append('avatar', avatarFile);
      } else if (avatarRemoved) {
        // If avatar was removed, send removal flag
        submitData.append('remove_avatar', 'true');
      }
      
      // Update profile and refresh auth context
      const result = await updateUser(submitData);
      
      if (result.success) {
        setSuccess('Profile updated successfully!');
        setAvatarRemoved(false);
        setAvatarFile(null);
        setInitialFormData({
          ...formData,
          section: formData.section != null ? String(formData.section).trim() : '',
          student_id: formData.student_id != null ? String(formData.student_id).trim() : '',
        });
        setTimeout(() => {
          navigate('/profile');
        }, 1500);
      } else {
        setError(result.error || 'Failed to update profile');
      }
    } catch (error) {
      console.error('Error updating profile:', error);
      
      if (error.response?.data) {
        const errorData = error.response.data;
        if (typeof errorData === 'object') {
          // Prefer top-level message keys (e.g. 503 Service Unavailable from the
          // media storage exception handler returns { detail, code }).
          if (errorData.detail) {
            setError(typeof errorData.detail === 'string' ? errorData.detail : 'Failed to update profile');
          } else if (errorData.error) {
            setError(typeof errorData.error === 'string' ? errorData.error : 'Failed to update profile');
          } else if (errorData.non_field_errors) {
            setError(
              Array.isArray(errorData.non_field_errors)
                ? errorData.non_field_errors.join(', ')
                : String(errorData.non_field_errors)
            );
          } else {
            const errorMessages = Object.entries(errorData)
              .filter(([key]) => key !== 'code')
              .map(([field, messages]) => {
                if (Array.isArray(messages)) {
                  return `${field}: ${messages.join(', ')}`;
                }
                return `${field}: ${messages}`;
              })
              .join('\n');
            setError(errorMessages || 'Failed to update profile');
          }
        } else {
          setError(error.response?.data?.message || 'Failed to update profile');
        }
      } else {
        setError('Failed to update profile. Please try again.');
      }
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <LoadingSpinner fullScreen text="Loading profile..." />;
  }

  return (
    <div className="profile-page profile-edit-page">
      <Container>
        <PageHeader
          title="Edit Profile"
          icon={<Icon name="edit" size={22} />}
          actions={(
            <button type="button" onClick={() => navigate('/profile')} className="profile-back-btn">
              <Icon name="arrowLeft" size={18} />
              Back to Profile
            </button>
          )}
        />

        {/* Alerts */}
        {error && (
          <div className="profile-alert profile-alert-error">
            <Icon name="alertCircle" />
            <span className="profile-alert-content" role="alert">{error}</span>
            <button type="button" onClick={() => setError('')} className="profile-alert-close" aria-label="Dismiss error">
              <Icon name="x" size={18} />
            </button>
          </div>
        )}

        {success && (
          <div className="profile-alert profile-alert-success">
            <Icon name="checkCircle" />
            <span className="profile-alert-content" role="status">{success}</span>
            <button type="button" onClick={() => setSuccess('')} className="profile-alert-close" aria-label="Dismiss confirmation">
              <Icon name="x" size={18} />
            </button>
          </div>
        )}

        {/* Form */}
        <form onSubmit={handleSubmit} className="profile-form">
          {/* Profile Picture Section */}
          <section className="profile-form-section" aria-labelledby="profile-picture-heading">
            <h2 className="profile-section-title" id="profile-picture-heading">Profile Picture</h2>
            <div className="profile-avatar-upload-section">
              <div className="profile-avatar-preview-container">
                {avatarPreview ? (
                  <img
                    src={avatarPreview}
                    alt="Profile Preview"
                    className="profile-avatar-preview"
                    onError={() => setAvatarPreview(null)}
                  />
                ) : (
                  <div className="profile-avatar-preview-placeholder">
                    {currentUser && getInitials(getFullName(currentUser, { middle_name: formData.middle_name }))}
                  </div>
                )}
              </div>
              
              <div className="profile-avatar-upload-details">
                <div className="profile-avatar-upload-controls">
                  <input
                    type="file"
                    id="avatar"
                    accept="image/*"
                    onChange={handleAvatarChange}
                    aria-describedby="profile-avatar-help"
                    className="visually-hidden profile-avatar-file"
                  />
                  <label htmlFor="avatar" className="profile-btn-upload">
                    <Icon name="upload" size={18} />
                    {avatarPreview ? 'Change Picture' : 'Upload Picture'}
                  </label>
                  {avatarPreview && (
                    <button
                      type="button"
                      onClick={handleRemoveAvatar}
                      className="profile-btn-remove-avatar"
                    >
                      <Icon name="trash" size={18} />
                      Remove
                    </button>
                  )}
                </div>

                <p id="profile-avatar-help" className="profile-avatar-help-text">
                  Recommended: Square image, at least 400x400 pixels. Max size: 5MB
                </p>
              </div>
            </div>
          </section>

          {/* Personal Information */}
          <section className="profile-form-section" aria-labelledby="profile-personal-heading">
            <h2 className="profile-section-title" id="profile-personal-heading">Personal Information</h2>
            <div className="profile-form-grid">
              <div className="profile-form-group">
                <label htmlFor="first_name" className="profile-form-label">
                  First Name <span className="profile-required">*</span>
                </label>
                <input
                  type="text"
                  className="profile-form-input"
                  id="first_name"
                  name="first_name"
                  value={formData.first_name}
                  onChange={handleChange}
                  required
                  placeholder="Enter first name"
                />
              </div>

              <div className="profile-form-group">
                <label htmlFor="middle_name" className="profile-form-label">
                  Middle Name
                </label>
                <input
                  type="text"
                  className="profile-form-input"
                  id="middle_name"
                  name="middle_name"
                  value={formData.middle_name}
                  onChange={handleChange}
                  placeholder="Enter middle name (optional)"
                />
              </div>

              <div className="profile-form-group">
                <label htmlFor="last_name" className="profile-form-label">
                  Last Name <span className="profile-required">*</span>
                </label>
                <input
                  type="text"
                  className="profile-form-input"
                  id="last_name"
                  name="last_name"
                  value={formData.last_name}
                  onChange={handleChange}
                  required
                  placeholder="Enter last name"
                />
              </div>

              <div className="profile-form-group">
                <label htmlFor="username" className="profile-form-label">
                  Username
                </label>
                <div className="profile-input-with-prefix disabled">
                  <span className="profile-input-prefix">@</span>
                  <input
                    type="text"
                    className="profile-form-input profile-with-prefix"
                    id="username"
                    name="username"
                    value={formData.username}
                    disabled
                    aria-describedby="profile-username-help"
                    placeholder="username"
                  />
                </div>
                <small id="profile-username-help" className="profile-form-help">Username cannot be changed</small>
              </div>

              <div className="profile-form-group">
                <label htmlFor="email" className="profile-form-label">
                  Email {!hasExistingEmail && <span className="profile-required">*</span>}
                </label>
                <input
                  type="email"
                  className="profile-form-input"
                  id="email"
                  name="email"
                  value={formData.email}
                  onChange={handleChange}
                  required={!hasExistingEmail}
                  disabled={hasExistingEmail}
                  aria-describedby={hasExistingEmail ? 'profile-email-help' : undefined}
                  placeholder="Enter email address"
                />
                {hasExistingEmail && (
                  <small id="profile-email-help" className="profile-form-help">Email cannot be changed once set</small>
                )}
              </div>
            </div>
          </section>

          {/* Academic Information */}
          <section className="profile-form-section" aria-labelledby="profile-academic-heading">
            <h2 className="profile-section-title" id="profile-academic-heading">
              Academic Information
              {isAdmin && (
                <span className="profile-section-title-subtext">
                  (Optional for Administrators)
                </span>
              )}
            </h2>
            <div className="profile-form-grid">
              <div className="profile-form-group">
                <label htmlFor="student_id" className="profile-form-label">
                  Student ID {!isAdmin && <span className="profile-required">*</span>}
                </label>
                <input
                  type="text"
                  className="profile-form-input"
                  id="student_id"
                  name="student_id"
                  value={formData.student_id}
                  onChange={handleChange}
                  required={!isAdmin}
                  placeholder="e.g., 2021-12345"
                />
                {isAdmin && (
                  <small className="profile-form-help">
                    Optional for administrators. Leave blank if not applicable.
                  </small>
                )}
              </div>

              <div className="profile-form-group">
                <label htmlFor="year_level" className="profile-form-label">
                  Year Level {!isAdmin && <span className="profile-required">*</span>}
                </label>
                <select
                  className="profile-form-select"
                  id="year_level"
                  name="year_level"
                  value={formData.year_level}
                  onChange={handleChange}
                  required={!isAdmin}
                >
                  <option value="">Select Year Level</option>
                  <option value="1">1</option>
                  <option value="2">2</option>
                  <option value="3">3</option>
                  <option value="4">4</option>
                  <option value="5">5</option>
                </select>
              </div>

              <div className="profile-form-group">
                <label htmlFor="section" className="profile-form-label">
                  Section {!isAdmin && <span className="profile-required">*</span>}
                </label>
                <input
                  type="text"
                  className="profile-form-input"
                  id="section"
                  name="section"
                  value={formData.section}
                  onChange={handleChange}
                  required={!isAdmin}
                  maxLength={50}
                  placeholder="e.g. A, B, Block 1"
                />
                <small className="profile-form-help">
                  Your class or block section (as used by your college).
                </small>
              </div>

              <div className="profile-form-group">
                <label htmlFor="department" className="profile-form-label">
                  College {!isAdmin && <span className="profile-required">*</span>}
                </label>
                <select
                  className="profile-form-select"
                  id="department"
                  name="department"
                  value={formData.department}
                  onChange={handleChange}
                  required={!isAdmin}
                >
                  <option value="">Select College</option>
                  {departments.map(dept => (
                    <option key={dept.code} value={dept.code}>
                      {dept.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="profile-form-group">
                <label htmlFor="course" className="profile-form-label">
                  Course {!isAdmin && <span className="profile-required">*</span>}
                </label>
                <select
                  className="profile-form-select"
                  id="course"
                  name="course"
                  value={formData.course}
                  onChange={handleChange}
                  required={!isAdmin}
                  disabled={!formData.department}
                >
                  <option value="">
                    {formData.department ? 'Select Course' : 'Select College First'}
                  </option>
                  {courses.map(course => (
                    <option key={course.code} value={course.code}>
                      {course.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </section>

          {/* Action Buttons */}
          <div className="profile-form-actions">
            <button
              type="button"
              className="profile-btn-secondary"
              onClick={() => navigate('/profile')}
              disabled={saving}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="profile-save-btn"
              disabled={saving}
            >
              {saving ? (
                <>
                  <span className="profile-spinner" aria-hidden="true"></span>
                  Saving...
                </>
              ) : (
                <>
                  <Icon name="save" size={18} />
                  Save Changes
                </>
              )}
            </button>
          </div>
        </form>
      </Container>
    </div>
  );
};

export default ProfileEditPage;
