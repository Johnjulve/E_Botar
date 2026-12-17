/**
 * RegisterPage
 * User registration page - Modern Design
 */

import React, { useState, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Container, Form } from 'react-bootstrap';
import { Icon } from '../../../components/common';
import { useAuth } from '../../../hooks/useAuth';
import { useBranding } from '../../../hooks/useBranding';
import { validatePassword, isValidEmailDomain } from '../../../utils/validators';
import './auth.css';

const RegisterPage = () => {
  const navigate = useNavigate();
  const { register, isAuthenticated } = useAuth();
  const branding = useBranding();

  const [formData, setFormData] = useState({
    username: '',
    email: '',
    first_name: '',
    middle_name: '',
    last_name: '',
    password: '',
    password_confirm: '',
  });
  
  const [errors, setErrors] = useState({});
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  const [passwordStrength, setPasswordStrength] = useState(0); // 0: none, 1: weak, 2: medium, 3: strong
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  // Redirect if already authenticated
  useEffect(() => {
    if (isAuthenticated) {
      navigate('/');
    }
  }, [isAuthenticated, navigate]);

  const handleChange = (e) => {
    const { name, value } = e.target;
    setFormData(prev => ({
      ...prev,
      [name]: value
    }));
    
    // Calculate password strength
    if (name === 'password') {
      const strength = calculatePasswordStrength(value);
      setPasswordStrength(strength);
    }
    
    // Clear error for this field
    if (errors[name]) {
      setErrors(prev => ({
        ...prev,
        [name]: ''
      }));
    }
  };

  const calculatePasswordStrength = (password) => {
    if (!password) return 0;
    
    let strength = 0;
    if (password.length >= 8) strength++;
    if (/[a-z]/.test(password) && /[A-Z]/.test(password)) strength++;
    if (/\d/.test(password)) strength++;
    if (/[^a-zA-Z0-9]/.test(password)) strength++;
    
    return Math.min(strength, 3);
  };

  const validate = () => {
    const newErrors = {};
    
    // Username validation
    if (!formData.username.trim()) {
      newErrors.username = 'Username is required';
    } else if (formData.username.length < 3) {
      newErrors.username = 'Username must be at least 3 characters';
    }
    
    // Email validation
    if (!formData.email.trim()) {
      newErrors.email = 'Email is required';
    } else {
      const emailValidation = isValidEmailDomain(formData.email);
      if (!emailValidation.valid) {
        newErrors.email = emailValidation.message;
      }
    }
    
    // Password validation
    if (!formData.password) {
      newErrors.password = 'Password is required';
    } else {
      const passwordValidation = validatePassword(formData.password);
      if (!passwordValidation.valid) {
        newErrors.password = passwordValidation.errors[0];
      }
    }
    
    // Password confirmation
    if (!formData.password_confirm) {
      newErrors.password_confirm = 'Please confirm your password';
    } else if (formData.password !== formData.password_confirm) {
      newErrors.password_confirm = 'Passwords do not match';
    }
    
    return newErrors;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMessage('');
    setSuccessMessage('');
    
    const newErrors = validate();
    if (Object.keys(newErrors).length > 0) {
      setErrors(newErrors);
      return;
    }

    setLoading(true);
    
    try {
      // Prepare data
      const registrationData = {
        username: formData.username,
        email: formData.email,
        password: formData.password,
        password_confirm: formData.password_confirm,
        first_name: formData.first_name.trim() || '',
        middle_name: formData.middle_name.trim() || '',
        last_name: formData.last_name.trim() || ''
      };

      const result = await register(registrationData);
      
      if (result.success) {
        setSuccessMessage('Registration successful! Please complete your profile. Redirecting...');
        setTimeout(() => {
          navigate('/profile/edit');
        }, 2000);
      } else {
        setErrorMessage(result.error);
      }
    } catch {
      setErrorMessage('An unexpected error occurred. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const getPasswordStrengthClass = () => {
    if (passwordStrength === 0) return '';
    if (passwordStrength === 1) return 'password-strength-weak';
    if (passwordStrength === 2) return 'password-strength-medium';
    return 'password-strength-strong';
  };

  const getPasswordStrengthText = () => {
    if (passwordStrength === 0) return '';
    if (passwordStrength === 1) return 'Weak';
    if (passwordStrength === 2) return 'Medium';
    return 'Strong';
  };

  const isRegistrationDisabled = (branding?.feature_flags?.user_registration ?? false) === false;

  return (
    <div className="auth-page auth-page-register">
      <Container className="auth-container">
        <div className="auth-card">
          <header className="auth-header">
            <span className="auth-icon" aria-hidden="true"><Icon name="userPlus" size={24} /></span>
            <h1>{isRegistrationDisabled ? 'Student Registration' : 'Create Your Account'}</h1>
            <p>
              {isRegistrationDisabled
                ? `Voter accounts in ${branding.app_name} are provisioned via registrar roster sync`
                : `Join ${branding.app_name} and participate in student elections`}
            </p>
          </header>

          {isRegistrationDisabled ? (
            <section className="auth-registration-closed" aria-labelledby="registration-closed-heading">
              <h2 id="registration-closed-heading">Public Self-Registration Closed</h2>
              <p>
                Student voter accounts are officially synchronized and provisioned through the university
                registrar roster. If you are an enrolled student, sign in directly using your school Google
                account or temporary student credentials.
              </p>
              <Link to="/login" className="auth-submit-btn">
                <Icon name="login" size={18} /> Go to Sign In
              </Link>
            </section>
          ) : (
            <>
              {errorMessage && (
                <div className="auth-alert alert-danger" role="alert">
                  <Icon name="alertCircle" />
                  <span>{errorMessage}</span>
                  <button
                    type="button"
                    className="btn-close ms-auto"
                    onClick={() => setErrorMessage('')}
                    aria-label="Close"
                  ></button>
                </div>
              )}

              {successMessage && (
                <div className="auth-alert alert-success" role="alert">
                  <Icon name="checkCircle" />
                  <span>{successMessage}</span>
                </div>
              )}

              <Form onSubmit={handleSubmit} className="auth-form">
                <div className="auth-two-column">
                  <Form.Group className="form-group">
                    <Form.Label htmlFor="register-username">
                      Username <span className="auth-required" aria-hidden="true">*</span>
                    </Form.Label>
                    <Form.Control
                      type="text"
                      id="register-username"
                      name="username"
                      autoComplete="username"
                      value={formData.username}
                      onChange={handleChange}
                      isInvalid={!!errors.username}
                      aria-required="true"
                      aria-invalid={errors.username ? true : undefined}
                      aria-describedby={errors.username ? 'register-username-error' : undefined}
                      placeholder="Choose a username"
                      disabled={loading}
                    />
                    {errors.username && (
                      <div id="register-username-error" className="invalid-feedback d-block">
                        {errors.username}
                      </div>
                    )}
                  </Form.Group>

                  <Form.Group className="form-group">
                    <Form.Label htmlFor="register-email">
                      Email <span className="auth-required" aria-hidden="true">*</span>
                    </Form.Label>
                    <Form.Control
                      type="email"
                      id="register-email"
                      name="email"
                      autoComplete="email"
                      value={formData.email}
                      onChange={handleChange}
                      isInvalid={!!errors.email}
                      aria-required="true"
                      aria-invalid={errors.email ? true : undefined}
                      aria-describedby={errors.email ? 'register-email-error register-email-help' : 'register-email-help'}
                      placeholder="your.email@ssct.edu.ph"
                      disabled={loading}
                    />
                    {errors.email && (
                      <div id="register-email-error" className="invalid-feedback d-block">
                        {errors.email}
                      </div>
                    )}
                    <Form.Text id="register-email-help">
                      Email must be from snsu.edu.ph or ssct.edu.ph domain
                    </Form.Text>
                  </Form.Group>
                </div>

                <div className="auth-name-grid">
                  <Form.Group className="form-group">
                    <Form.Label htmlFor="register-first-name">
                      First Name
                    </Form.Label>
                    <Form.Control
                      type="text"
                      id="register-first-name"
                      name="first_name"
                      autoComplete="given-name"
                      value={formData.first_name}
                      onChange={handleChange}
                      isInvalid={!!errors.first_name}
                      aria-invalid={errors.first_name ? true : undefined}
                      aria-describedby={errors.first_name ? 'register-first-name-error' : undefined}
                      placeholder="Your first name (optional)"
                      disabled={loading}
                    />
                    {errors.first_name && (
                      <div id="register-first-name-error" className="invalid-feedback d-block">
                        {errors.first_name}
                      </div>
                    )}
                  </Form.Group>

                  <Form.Group className="form-group">
                    <Form.Label htmlFor="register-middle-name">
                      Middle Name
                    </Form.Label>
                    <Form.Control
                      type="text"
                      id="register-middle-name"
                      name="middle_name"
                      autoComplete="additional-name"
                      value={formData.middle_name}
                      onChange={handleChange}
                      isInvalid={!!errors.middle_name}
                      aria-invalid={errors.middle_name ? true : undefined}
                      aria-describedby={errors.middle_name ? 'register-middle-name-error' : undefined}
                      placeholder="Your middle name (optional)"
                      disabled={loading}
                    />
                    {errors.middle_name && (
                      <div id="register-middle-name-error" className="invalid-feedback d-block">
                        {errors.middle_name}
                      </div>
                    )}
                  </Form.Group>

                  <Form.Group className="form-group">
                    <Form.Label htmlFor="register-last-name">
                      Last Name
                    </Form.Label>
                    <Form.Control
                      type="text"
                      id="register-last-name"
                      name="last_name"
                      autoComplete="family-name"
                      value={formData.last_name}
                      onChange={handleChange}
                      isInvalid={!!errors.last_name}
                      aria-invalid={errors.last_name ? true : undefined}
                      aria-describedby={errors.last_name ? 'register-last-name-error' : undefined}
                      placeholder="Your last name (optional)"
                      disabled={loading}
                    />
                    {errors.last_name && (
                      <div id="register-last-name-error" className="invalid-feedback d-block">
                        {errors.last_name}
                      </div>
                    )}
                  </Form.Group>
                </div>

                <div className="auth-two-column">
                  <Form.Group className="form-group">
                    <Form.Label htmlFor="register-password">
                      Password <span className="auth-required" aria-hidden="true">*</span>
                    </Form.Label>
                    <div className="auth-password-wrap">
                      <Form.Control
                        type={showPassword ? 'text' : 'password'}
                        id="register-password"
                        name="password"
                        autoComplete="new-password"
                        value={formData.password}
                        onChange={handleChange}
                        isInvalid={!!errors.password}
                        aria-required="true"
                        aria-invalid={errors.password ? true : undefined}
                        aria-describedby={[
                          errors.password && 'register-password-error',
                          passwordStrength > 0 && 'register-password-strength',
                        ].filter(Boolean).join(' ') || undefined}
                        placeholder="Create a strong password"
                        disabled={loading}
                      />
                      <button
                        type="button"
                        className="auth-password-toggle"
                        onClick={() => setShowPassword((p) => !p)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        aria-controls="register-password"
                      >
                        <Icon name={showPassword ? 'eyeOff' : 'eye'} size={18} />
                      </button>
                    </div>
                    {errors.password && (
                      <div id="register-password-error" className="invalid-feedback d-block">
                        {errors.password}
                      </div>
                    )}
                    {formData.password && (
                      <div className="password-strength" aria-hidden="true">
                        <div className={`password-strength-bar ${getPasswordStrengthClass()}`}></div>
                      </div>
                    )}
                    {passwordStrength > 0 && (
                      <Form.Text id="register-password-strength">
                        Password strength: {getPasswordStrengthText()}
                      </Form.Text>
                    )}
                  </Form.Group>

                  <Form.Group className="form-group">
                    <Form.Label htmlFor="register-password-confirm">
                      Confirm Password <span className="auth-required" aria-hidden="true">*</span>
                    </Form.Label>
                    <div className="auth-password-wrap">
                      <Form.Control
                        type={showConfirmPassword ? 'text' : 'password'}
                        id="register-password-confirm"
                        name="password_confirm"
                        autoComplete="new-password"
                        value={formData.password_confirm}
                        onChange={handleChange}
                        isInvalid={!!errors.password_confirm}
                        aria-required="true"
                        aria-invalid={errors.password_confirm ? true : undefined}
                        aria-describedby={errors.password_confirm ? 'register-password-confirm-error' : undefined}
                        placeholder="Re-enter your password"
                        disabled={loading}
                      />
                      <button
                        type="button"
                        className="auth-password-toggle"
                        onClick={() => setShowConfirmPassword((p) => !p)}
                        aria-label={showConfirmPassword ? 'Hide password confirmation' : 'Show password confirmation'}
                        aria-controls="register-password-confirm"
                      >
                        <Icon name={showConfirmPassword ? 'eyeOff' : 'eye'} size={18} />
                      </button>
                    </div>
                    {errors.password_confirm && (
                      <div id="register-password-confirm-error" className="invalid-feedback d-block">
                        {errors.password_confirm}
                      </div>
                    )}
                  </Form.Group>
                </div>

                <div className="auth-info-box">
                  <Icon name="info" size={18} />
                  <span>
                    You can add your name, department, course and other details in your profile after registration.
                  </span>
                </div>

                <button
                  type="submit"
                  className={`auth-submit-btn ${loading ? 'auth-loading' : ''}`}
                  disabled={loading}
                >
                  {loading && <span className="auth-spinner" aria-hidden="true"></span>}
                  {loading ? 'Creating Account...' : 'Create Account'}
                </button>

                <div className="auth-link-text">
                  Already have an account?{' '}
                  <Link to="/login" className="auth-link">
                    Sign in here
                  </Link>
                </div>
              </Form>
            </>
          )}
          <p className="auth-terms">By creating an account, you agree to our Terms of Service.</p>
        </div>
      </Container>
    </div>
  );
};

export default RegisterPage;

