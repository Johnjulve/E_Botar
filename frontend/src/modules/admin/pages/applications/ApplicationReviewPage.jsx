/**
 * ApplicationReviewPage
 * Review and manage candidate applications
 */

import React, { useState, useEffect } from 'react';
import { Link, useParams, useNavigate } from 'react-router-dom';
import { Container } from '../../../../components/layout';
import { LoadingSpinner, Alert, Modal, Icon, PageHeader } from '../../../../components/common';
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

const ApplicationReviewPage = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const [application, setApplication] = useState(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [reviewModal, setReviewModal] = useState({
    showModal: false,
    action: '', // 'approve' or 'reject'
    notes: '',
  });

  useEffect(() => {
    if (id) {
      fetchApplication();
    }
  }, [id]);

  const fetchApplication = async () => {
    try {
      setLoading(true);
      const response = await candidateService.getApplicationById(id);
      setApplication(response.data);
    } catch (error) {
      console.error('Error fetching application:', error);
      setError('Failed to load application');
    } finally {
      setLoading(false);
    }
  };

  const handleReview = (action) => {
    setError('');
    setReviewModal((prev) => ({
      ...prev,
      action,
      showModal: true,
    }));
  };

  const submitReview = async () => {
    // Validate review notes for rejection
    if (reviewModal.action === 'reject' && !reviewModal.notes.trim()) {
      setError('Review notes are required when rejecting an application.');
      return;
    }

    let hasError = false;
    
    try {
      setSubmitting(true);
      setError('');

      await candidateService.reviewApplication(id, {
        action: reviewModal.action,
        review_notes: reviewModal.notes.trim() || ''
      });

      // Redirect back to applications list on success
      navigate('/admin/applications');
    } catch (error) {
      hasError = true;
      console.error('Error reviewing application:', error);
      const errorData = error.response?.data || {};
      
      // Handle different error formats
      let errorMessage = 'Failed to submit review';
      
      if (errorData.detail) {
        errorMessage = errorData.detail;
      } else if (errorData.review_notes) {
        // Field-specific error
        errorMessage = Array.isArray(errorData.review_notes) 
          ? errorData.review_notes.join(', ') 
          : errorData.review_notes;
      } else if (errorData.non_field_errors) {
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
      // Don't close modal on error so user can fix and retry
      if (!hasError) {
        setReviewModal((prev) => ({ ...prev, showModal: false }));
      }
    }
  };

  if (loading) {
    return <LoadingSpinner fullScreen text="Loading application..." />;
  }

  if (error && !application) {
    return (
      <Container>
        <div className="admin-review-page">
          <div className="admin-review-error-fallback">
            <Alert variant="danger">{error}</Alert>
            <Link to="/admin/applications" className="btn btn-secondary btn-sm">
              <Icon name="chevronLeft" size={16} />
              Back to Applications
            </Link>
          </div>
        </div>
      </Container>
    );
  }

  if (!application) {
    return null;
  }

  const status = getApplicationStatus(application.status);
  const statusModifier = getStatusModifier(status.variant);
  const canReview = application.status === 'pending';
  const isApproveAction = reviewModal.action === 'approve';

  const handleCloseModal = () => {
    if (!submitting) {
      setError('');
      setReviewModal((prev) => ({ ...prev, showModal: false }));
    }
  };

  return (
    <Container>
      <div className="admin-review-page">
        <PageHeader
          title="Application Review"
          subtitle="Review candidate application details"
          icon={<Icon name="tasks" size={22} />}
          actions={
            <>
              <span className={`admin-app-status ${statusModifier}`}>
                {status.label}
              </span>
              <Link to="/admin/applications" className="btn btn-secondary btn-sm">
                <Icon name="chevronLeft" size={16} />
                Back to Applications
              </Link>
            </>
          }
        />

        {error && !reviewModal.showModal && (
          <Alert variant="danger" dismissible onClose={() => setError('')}>
            {error}
          </Alert>
        )}

        {/* Candidate Summary Card */}
        <section className="admin-review-summary-card">
          <div className="admin-review-candidate">
            {application.photo ? (
              <img
                src={application.photo}
                alt={`${application.user?.first_name || ''} ${application.user?.last_name || ''}`.trim() || 'Candidate'}
                className="admin-review-avatar-photo"
              />
            ) : (
              <div className="admin-review-avatar-initials" aria-hidden="true">
                {getInitials(`${application.user?.first_name || ''} ${application.user?.last_name || ''}`.trim()) || '?'}
              </div>
            )}

            <div className="admin-review-candidate-text">
              <h2 className="admin-review-candidate-name">
                {application.user?.first_name} {application.user?.last_name}
              </h2>
              <p className="admin-review-candidate-email">
                {application.user?.email}
              </p>
            </div>
          </div>

          <div className="admin-review-meta-grid">
            <div className="admin-review-meta-tile">
              <span className="admin-review-meta-label">Position</span>
              <span className="admin-review-meta-value">{application.position?.name}</span>
            </div>
            <div className="admin-review-meta-tile">
              <span className="admin-review-meta-label">Election</span>
              <span className="admin-review-meta-value">{application.election?.title}</span>
            </div>
            {application.party && (
              <div className="admin-review-meta-tile">
                <span className="admin-review-meta-label">Party</span>
                <span className="admin-review-meta-value">{application.party.name}</span>
              </div>
            )}
            <div className="admin-review-meta-tile">
              <span className="admin-review-meta-label">Submitted</span>
              <span className="admin-review-meta-value font-mono-tabular">
                {formatDate(application.submitted_at, 'datetime')}
              </span>
            </div>
            <div className="admin-review-meta-tile">
              <span className="admin-review-meta-label">Reviewed</span>
              <span className="admin-review-meta-value font-mono-tabular">
                {application.reviewed_at ? formatDate(application.reviewed_at, 'datetime') : '—'}
              </span>
            </div>
          </div>
        </section>

        {canReview && (
          <div className="admin-review-action-bar">
            <p className="admin-review-action-copy">
              This application is pending review. Choose an action below to finalize.
            </p>
            <div className="admin-review-action-buttons">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => handleReview('approve')}
              >
                <Icon name="checkCircle" size={16} />
                Approve Application
              </button>
              <button
                type="button"
                className="btn btn-destructive-soft"
                onClick={() => handleReview('reject')}
              >
                <Icon name="xCircle" size={16} />
                Reject Application
              </button>
            </div>
          </div>
        )}

        {/* Manifesto */}
        <section className="admin-review-section">
          <h2 className="admin-review-section-heading">
            Manifesto
          </h2>
          {application.manifesto ? (
            <div className="admin-review-content-box">
              {application.manifesto}
            </div>
          ) : (
            <p className="admin-review-empty-text">
              No manifesto provided
            </p>
          )}
        </section>

        {/* Candidate Photo */}
        {application.photo && (
          <section className="admin-review-section">
            <h2 className="admin-review-section-heading">
              Candidate Photo
            </h2>
            <div className="admin-review-photo-frame">
              <img
                src={application.photo}
                alt={`${application.user?.first_name || ''} ${application.user?.last_name || ''}`.trim() || 'Candidate'}
                className="admin-review-photo-img"
              />
            </div>
          </section>
        )}

        {/* Review Notes */}
        {application.review_notes && (
          <section className="admin-review-section">
            <h2 className="admin-review-section-heading">
              Review Notes
            </h2>
            <div className="admin-review-content-box">
              {application.review_notes}
            </div>
            {application.reviewed_by && (
              <p className="admin-review-reviewer-meta">
                Reviewed by:{' '}
                <strong>
                  {application.reviewed_by.first_name} {application.reviewed_by.last_name}
                </strong>
              </p>
            )}
          </section>
        )}

        {/* Review Confirmation Modal */}
        <Modal
          show={reviewModal.showModal}
          onHide={handleCloseModal}
          title={`${isApproveAction ? 'Approve' : 'Reject'} Application`}
          className="admin-applications-modal"
          container={typeof document !== 'undefined' ? document.body : undefined}
          backdrop={submitting ? 'static' : true}
          keyboard={!submitting}
          footer={
            <div className="admin-applications-modal-footer">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={handleCloseModal}
                disabled={submitting}
              >
                Cancel
              </button>
              <button
                type="button"
                className={`btn ${isApproveAction ? 'btn-primary' : 'btn-danger'}`}
                onClick={submitReview}
                disabled={submitting}
              >
                {submitting ? (
                  <>
                    <span className="btn-spinner" aria-hidden="true" />
                    {isApproveAction ? 'Approving...' : 'Rejecting...'}
                  </>
                ) : (
                  <>
                    <Icon name={isApproveAction ? 'checkCircle' : 'xCircle'} size={16} />
                    {isApproveAction ? 'Approve' : 'Reject'}
                  </>
                )}
              </button>
            </div>
          }
        >
          <Alert variant={isApproveAction ? 'success' : 'warning'}>
            <strong>
              {isApproveAction
                ? 'Approve this candidate application?'
                : 'Reject this candidate application?'}
            </strong>
          </Alert>

          {error && (
            <Alert variant="danger" dismissible onClose={() => setError('')}>
              {error}
            </Alert>
          )}

          <div className="admin-applications-modal-field">
            <label htmlFor="review-modal-notes" className="form-label">
              Review Notes
              {reviewModal.action === 'reject' && (
                <span className="admin-applications-modal-required" aria-hidden="true">*</span>
              )}
            </label>
            <textarea
              id="review-modal-notes"
              className="form-control"
              rows="4"
              value={reviewModal.notes}
              onChange={(e) => setReviewModal((prev) => ({ ...prev, notes: e.target.value }))}
              placeholder={
                reviewModal.action === 'reject'
                  ? 'Please provide a reason for rejecting this application (required)...'
                  : 'Add notes about why you approved this application (optional)...'
              }
              required={reviewModal.action === 'reject'}
            />
            {reviewModal.action === 'reject' && (
              <p className="admin-applications-modal-help">
                Review notes are required when rejecting an application.
              </p>
            )}
          </div>

          <div className="admin-applications-modal-summary">
            <div>
              <strong>Applicant:</strong> {application.user?.first_name} {application.user?.last_name}
            </div>
            <div>
              <strong>Position:</strong> {application.position?.name}
            </div>
            <div>
              <strong>Election:</strong> {application.election?.title}
            </div>
          </div>
        </Modal>
      </div>
    </Container>
  );
};

export default ApplicationReviewPage;
