/**
 * ApplicationFormPage
 * Apply as a candidate for an election
 */

import React, { useState, useEffect } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { Container } from '../../../components/layout';
import { Icon, LoadingSpinner, PageHeader } from '../../../components/common';
import { candidateService, electionService, authService } from '../../../services';
import { useAuth } from '../../../hooks/useAuth';
import { isValidFileSize, isValidFileType } from '../../../utils/validators';
import '../applications.css';

const ApplicationFormPage = () => {
  const navigate = useNavigate();
  const { user: authUser } = useAuth();
  const [elections, setElections] = useState([]);
  const [positions, setPositions] = useState([]);
  const [parties, setParties] = useState([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);
  const [profileComplete, setProfileComplete] = useState(true);
  const [missingFields, setMissingFields] = useState([]);
  
  const [formData, setFormData] = useState({
    election: '',
    position: '',
    party: '',
    manifesto: '',
    photo: null
  });
  const [errors, setErrors] = useState({});

  const extractPositionsFromElection = (electionData) => {
    if (!electionData) return [];

    if (Array.isArray(electionData.election_positions)) {
      return electionData.election_positions
        .filter((ep) => ep?.position && (ep.is_enabled ?? true))
        .map((ep) => ({
          ...ep.position,
          order: ep.order ?? ep.position?.display_order ?? 0,
        }))
        .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    }

    if (Array.isArray(electionData.positions)) {
      return electionData.positions
        .map((ep) => ep?.position || ep)
        .filter(Boolean);
    }

    return [];
  };

  useEffect(() => {
    fetchData();
  }, []);

  useEffect(() => {
    if (!formData.election) {
      setPositions([]);
      if (formData.position) {
        setFormData((prev) => ({ ...prev, position: '' }));
      }
      return;
    }

    setPositions([]);
    setFormData((prev) => ({ ...prev, position: '' }));
    fetchElectionPositions(formData.election);
  }, [formData.election]);

  const fetchData = async () => {
    try {
      setLoading(true);
      const [electionsRes, partiesRes, userRes] = await Promise.all([
        electionService.getUpcoming(),
        electionService.getAllParties(),
        authService.getCurrentUser().catch(() => null) // Don't fail if this fails
      ]);
      setElections(electionsRes.data || []);
      setParties(partiesRes.data || []);
      
      // Check profile completeness
      if (userRes?.data?.profile) {
        const profile = userRes.data.profile;
        const isComplete = profile.is_profile_complete ?? true;
        const missing = profile.missing_fields || [];
        
        setProfileComplete(isComplete);
        setMissingFields(missing);
        
        // For staff/admin, profile is always considered complete
        if (authUser?.user?.is_staff || authUser?.user?.is_superuser) {
          setProfileComplete(true);
          setMissingFields([]);
        }
      }
    } catch (error) {
      console.error('Error fetching data:', error);
      setError('Failed to load application data');
    } finally {
      setLoading(false);
    }
  };

  const fetchElectionPositions = async (electionId) => {
    try {
      const response = await electionService.getById(electionId);
      const electionData = response.data;
      // Extract positions from election
      const positionsList = extractPositionsFromElection(electionData);
      setPositions(positionsList);
    } catch (error) {
      console.error('Error fetching positions:', error);
    }
  };

  const handleChange = (e) => {
    const { name, value } = e.target;
    setFormData(prev => ({ ...prev, [name]: value }));
    if (errors[name]) {
      setErrors(prev => ({ ...prev, [name]: '' }));
    }
  };

  const handleFileChange = (e) => {
    const file = e.target.files[0];
    if (file) {
      // Validate file
      if (!isValidFileSize(file, 5)) {
        setErrors(prev => ({ ...prev, photo: 'File size must be less than 5MB' }));
        return;
      }
      if (!isValidFileType(file)) {
        setErrors(prev => ({ ...prev, photo: 'Only JPG, JPEG, and PNG files are allowed' }));
        return;
      }
      setFormData(prev => ({ ...prev, photo: file }));
      setErrors(prev => ({ ...prev, photo: '' }));
    }
  };

  const validate = () => {
    const newErrors = {};
    
    if (!formData.election) newErrors.election = 'Please select an election';
    if (!formData.position) newErrors.position = 'Please select a position';
    if (!formData.manifesto.trim()) newErrors.manifesto = 'Campaign manifesto is required';
    if (formData.manifesto.length < 100) newErrors.manifesto = 'Manifesto must be at least 100 characters';
    
    return newErrors;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting) {
      // Prevent double-submit while previous request is in-flight
      return;
    }
    setError('');
    
    const newErrors = validate();
    if (Object.keys(newErrors).length > 0) {
      setErrors(newErrors);
      return;
    }

    try {
      setSubmitting(true);
      
      const applicationData = {
        election: parseInt(formData.election),
        position: parseInt(formData.position),
        party: formData.party ? parseInt(formData.party) : null,
        manifesto: formData.manifesto,
        photo: formData.photo
      };

      await candidateService.submitApplication(applicationData);
      
      setSuccess(true);
      setTimeout(() => {
        navigate('/my-applications');
      }, 2000);
    } catch (error) {
      console.error('Error submitting application:', error);
      const errorData = error.response?.data || {};
      
      // Handle different error formats
      let errorMessage = 'Failed to submit application. Please try again.';
      
      if (errorData.detail) {
        errorMessage = errorData.detail;
      } else if (errorData.error) {
        errorMessage = errorData.error;
      } else if (errorData.election) {
        // Field-specific error (e.g., from serializer validation)
        errorMessage = Array.isArray(errorData.election) 
          ? errorData.election.join(', ') 
          : errorData.election;
      } else if (errorData.non_field_errors) {
        // Model validation errors
        errorMessage = Array.isArray(errorData.non_field_errors)
          ? errorData.non_field_errors.join(', ')
          : errorData.non_field_errors;
      } else if (typeof errorData === 'object') {
        // Try to extract first error message from any field
        const firstError = Object.values(errorData).find(val => val);
        if (firstError) {
          errorMessage = Array.isArray(firstError) ? firstError[0] : firstError;
        }
      }
      
      setError(errorMessage);
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return <LoadingSpinner fullScreen text="Loading application form..." />;
  }

  const positionHelp = !formData.election
    ? 'Please select an election first'
    : (positions.length === 0 && !errors.position && 'No positions available for the selected election.');

  return (
    <div className="application-form-page">
      <Container>
        <div className="form-container">
          <PageHeader title="Candidate Application" icon={<Icon name="fileText" size={22} />} />
          {success ? (
            <div className="success-state" role="status">
              <div className="success-icon">
                <Icon name="checkCircle" size={28} />
              </div>
              <h2>Application Submitted</h2>
              <p>Your candidate application has been submitted for review.</p>
              <p>Redirecting to your applications...</p>
            </div>
          ) : (
            <>
              {!profileComplete && (
                <div className="alert-message warning">
                  <Icon name="alertTriangle" />
                  <div className="alert-message-content">
                    <strong>Profile Incomplete</strong>
                    <p>
                      Please complete your profile before applying. Missing information: <strong>{missingFields.join(', ')}</strong>
                    </p>
                    <Link to="/profile/edit" className="alert-message-link">
                      Complete Profile
                      <Icon name="arrowRight" size={16} />
                    </Link>
                  </div>
                </div>
              )}

              {error && (
                <div className="alert-message error">
                  <Icon name="alertCircle" />
                  <span className="alert-message-content" role="alert">{error}</span>
                  {elections.length > 0 && (
                    <button type="button" onClick={() => setError('')} className="alert-close" aria-label="Dismiss error">
                      <Icon name="x" size={18} />
                    </button>
                  )}
                </div>
              )}

              {elections.length === 0 ? (
                !error && (
                  <section className="application-empty" aria-labelledby="application-empty-heading">
                    <div className="application-empty-icon">
                      <Icon name="calendar" size={24} />
                    </div>
                    <h2 id="application-empty-heading">No Upcoming Elections</h2>
                    <p>There are no upcoming elections accepting candidate applications at this time.</p>
                  </section>
                )
              ) : (
                <form className="candidate-application-form" onSubmit={handleSubmit}>
                  <section className="application-form-panel" aria-labelledby="application-election-heading">
                    <h2 id="application-election-heading">Election Details</h2>
                    <div className="application-form-fields">
                      <div className="form-group">
                        <label htmlFor="election" className="form-label">
                          Election <span className="required" aria-hidden="true">*</span>
                        </label>
                        <select
                          id="election"
                          name="election"
                          className={`form-select ${errors.election ? 'error' : ''}`}
                          value={formData.election}
                          onChange={handleChange}
                          disabled={submitting}
                          aria-required="true"
                          aria-invalid={Boolean(errors.election)}
                          aria-describedby={errors.election ? 'application-election-error' : undefined}
                        >
                          <option value="">Select Election</option>
                          {elections.map(election => (
                            <option key={election.id} value={election.id}>
                              {election.title}
                            </option>
                          ))}
                        </select>
                        {errors.election && <span className="form-error" id="application-election-error">{errors.election}</span>}
                      </div>

                      <div className="form-group">
                        <label htmlFor="position" className="form-label">
                          Position <span className="required" aria-hidden="true">*</span>
                        </label>
                        <select
                          id="position"
                          name="position"
                          className={`form-select ${errors.position ? 'error' : ''}`}
                          value={formData.position}
                          onChange={handleChange}
                          disabled={!formData.election || submitting || positions.length === 0}
                          aria-required="true"
                          aria-invalid={Boolean(errors.position)}
                          aria-describedby={errors.position ? 'application-position-error' : (positionHelp ? 'application-position-help' : undefined)}
                        >
                          <option value="">Select Position</option>
                          {positions.map(position => (
                            <option key={position.id} value={position.id}>
                              {position.name}
                            </option>
                          ))}
                        </select>
                        {errors.position && <span className="form-error" id="application-position-error">{errors.position}</span>}
                        {positionHelp && <span className="form-help" id="application-position-help">{positionHelp}</span>}
                      </div>

                      <div className="form-group">
                        <label htmlFor="party" className="form-label">
                          Party <span className="optional">(Optional)</span>
                        </label>
                        <select
                          id="party"
                          name="party"
                          className="form-select"
                          value={formData.party}
                          onChange={handleChange}
                          disabled={submitting}
                        >
                          <option value="">Independent (No Party)</option>
                          {parties.map(party => (
                            <option key={party.id} value={party.id}>
                              {party.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  </section>

                  <section className="application-form-panel" aria-labelledby="application-campaign-heading">
                    <h2 id="application-campaign-heading">Campaign Details</h2>
                    <div className="form-group">
                      <label htmlFor="manifesto" className="form-label">
                        Campaign Manifesto <span className="required" aria-hidden="true">*</span>
                      </label>
                      <textarea
                        id="manifesto"
                        name="manifesto"
                        className={`form-textarea ${errors.manifesto ? 'error' : ''}`}
                        rows="10"
                        value={formData.manifesto}
                        onChange={handleChange}
                        placeholder="Share your vision, goals, and plans for the position you're running for..."
                        disabled={submitting}
                        aria-required="true"
                        aria-invalid={Boolean(errors.manifesto)}
                        aria-describedby={errors.manifesto ? 'application-manifesto-error application-manifesto-count' : 'application-manifesto-count'}
                      />
                      <div className="manifesto-feedback">
                        {errors.manifesto && <span className="form-error" id="application-manifesto-error">{errors.manifesto}</span>}
                        <span className="character-count" id="application-manifesto-count">
                          {formData.manifesto.length} characters (minimum 100)
                        </span>
                      </div>
                    </div>

                    <div className="form-group">
                      <label htmlFor="photo" className="form-label">
                        Candidate Photo <span className="optional">(Optional)</span>
                      </label>
                      <input
                        type="file"
                        id="photo"
                        className={`form-input ${errors.photo ? 'error' : ''}`}
                        accept="image/jpeg,image/jpg,image/png"
                        onChange={handleFileChange}
                        disabled={submitting}
                        aria-invalid={Boolean(errors.photo)}
                        aria-describedby={errors.photo ? 'application-photo-error application-photo-help' : 'application-photo-help'}
                      />
                      {errors.photo && <span className="form-error" id="application-photo-error">{errors.photo}</span>}
                      <span className="form-help" id="application-photo-help">
                        Max file size: 5MB. Accepted formats: JPG, JPEG, PNG
                      </span>
                    </div>
                  </section>

                  <div className="form-actions">
                    <button
                      type="button"
                      className="btn-cancel"
                      onClick={() => navigate('/candidates')}
                      disabled={submitting}
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="btn-submit"
                      disabled={submitting || !profileComplete}
                      title={!profileComplete ? 'Please complete your profile before applying' : ''}
                    >
                      {submitting ? (
                        <>
                          <span className="spinner" aria-hidden="true"></span>
                          Submitting...
                        </>
                      ) : (
                        <>
                          Submit Application
                          <Icon name="arrowRight" size={18} />
                        </>
                      )}
                    </button>
                  </div>
                </form>
              )}
            </>
          )}
        </div>
      </Container>
    </div>
  );
};

export default ApplicationFormPage;
