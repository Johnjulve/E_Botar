/**
 * VotingPage
 * Ballot submission interface
 */

import React, { useState, useEffect, useCallback } from 'react';
import { useParams, useNavigate, useSearchParams, Link } from 'react-router-dom';
import { Container } from '../../../components/layout';
import { Alert, Button, EmptyState, Icon, LoadingSpinner, Modal, PageHeader } from '../../../components/common';
import { electionService, candidateService, votingService, authService } from '../../../services';
import { formatDate } from '../../../utils/formatters';
import { useAuth } from '../../../hooks/useAuth';
import '../voting.css';

const VotingPage = () => {
  const { id } = useParams();
  const [searchParams] = useSearchParams();
  const { isAdmin } = useAuth();
  const navigate = useNavigate();
  const [election, setElection] = useState(null);
  const [candidates, setCandidates] = useState([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [votes, setVotes] = useState({});  // { positionId: candidateId }
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);
  const [receipt, setReceipt] = useState(null);
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [hasVoted, setHasVoted] = useState(false);
  const [profileComplete, setProfileComplete] = useState(true);
  const [missingFields, setMissingFields] = useState([]);
  const isPreview = (searchParams.get('preview') === '1' || searchParams.get('preview') === 'true') && isAdmin;
  const isAdminBypassActive = isAdmin && !isPreview;

  const fetchVotingData = useCallback(async () => {
    try {
      setLoading(true);
      
      // Check profile completeness (skip for admin/staff)
      if (!isAdmin) {
        try {
          const userResponse = await authService.getCurrentUser();
          const profile = userResponse.data?.profile;
          if (profile) {
            const isComplete = profile.is_profile_complete ?? true;
            const missing = profile.missing_fields || [];
            setProfileComplete(isComplete);
            setMissingFields(missing);
          }
        } catch (profileError) {
          console.error('Error checking profile completeness:', profileError);
          // Don't block voting if we can't check profile
        }
      }
      
      // Check if user has already voted (skip in admin preview)
      if (!isPreview) {
        const voteStatus = await votingService.getVoteStatus(id);
        if (voteStatus.data.has_voted) {
          setHasVoted(true);
          setLoading(false);
          return;
        }
      }
      
      // Fetch election
      const electionResponse = await electionService.getById(id);
      const electionData = electionResponse.data;
      setElection(electionData);
      
      // Check if election is active (allow admins in preview mode)
      // Note: is_active_now is calculated on backend using timezone-aware datetime
      const isElectionActive = electionData.is_active_now !== undefined 
        ? electionData.is_active_now 
        : (electionData.status === 'ongoing');
      
      if (!isElectionActive && !isPreview && !isAdminBypassActive) {
        const statusMsg = electionData.status === 'upcoming' 
          ? 'This election has not started yet.'
          : electionData.status === 'finished'
          ? 'This election has ended.'
          : 'This election is not currently active for voting.';
        setError(statusMsg);
        setLoading(false);
        return;
      }
      
      // Fetch candidates
      const candidatesResponse = await candidateService.getByElection(id);
      setCandidates(candidatesResponse.data || []);
    } catch (error) {
      console.error('Error fetching voting data:', error);
      setError('Failed to load voting information. Please try again.');
    } finally {
      setLoading(false);
    }
  }, [id, isAdmin, isPreview, isAdminBypassActive]);

  useEffect(() => {
    fetchVotingData();
  }, [fetchVotingData]);

  const groupCandidatesByPosition = () => {
    const grouped = {};
    candidates.forEach(candidate => {
      const positionId = candidate.position?.id;
      if (!grouped[positionId]) {
        grouped[positionId] = {
          position: candidate.position,
          candidates: []
        };
      }
      grouped[positionId].candidates.push(candidate);
    });
    return grouped;
  };

  const handleVoteChange = (positionId, candidateId) => {
    setVotes(prev => ({
      ...prev,
      [positionId]: candidateId
    }));
    setError('');
  };

  const validateVotes = () => {
    const candidatesByPosition = groupCandidatesByPosition();
    const positions = Object.keys(candidatesByPosition);
    
    if (positions.length === 0) {
      setError('No positions available for voting.');
      return false;
    }
    
    // Check if all positions have a vote
    for (const positionId of positions) {
      if (!votes[positionId]) {
        setError('Please select a candidate for all positions before submitting.');
        return false;
      }
    }
    
    return true;
  };

  const handleSubmit = () => {
    // Check profile completeness before allowing vote submission
    if (!isAdmin && !profileComplete) {
      setError(`Your profile is incomplete. Please complete your profile with the following information before voting: ${missingFields.join(', ')}. You can update your profile in the Profile section.`);
      return;
    }
    
    if (!validateVotes()) {
      return;
    }
    setShowConfirmModal(true);
  };

  const confirmSubmit = async () => {
    try {
      setSubmitting(true);
      setError('');
      
      // Prepare ballot data
      const ballotData = {
        election_id: parseInt(id),
        votes: Object.entries(votes).map(([positionId, candidateId]) => ({
          position_id: parseInt(positionId),
          candidate_id: parseInt(candidateId)
        }))
      };
      
      // Submit ballot
      const response = await votingService.submitBallot(ballotData);
      
      setSuccess(true);
      setReceipt(response.data.receipt_code);
      setShowConfirmModal(false);
      
      // Redirect to receipt page after 3 seconds
      setTimeout(() => {
        navigate('/my-votes');
      }, 3000);
    } catch (error) {
      console.error('Error submitting ballot:', error);
      const errorData = error.response?.data || {};
      
      // Handle different error formats
      let errorMessage = 'Failed to submit ballot. Please try again.';
      
      if (errorData.detail) {
        errorMessage = errorData.detail;
      } else if (errorData.non_field_errors) {
        // Profile completeness or other validation errors
        errorMessage = Array.isArray(errorData.non_field_errors)
          ? errorData.non_field_errors.join(', ')
          : errorData.non_field_errors;
      } else if (errorData.election_id) {
        errorMessage = Array.isArray(errorData.election_id)
          ? errorData.election_id.join(', ')
          : errorData.election_id;
      } else if (typeof errorData === 'object') {
        // Try to extract first error message from any field
        const firstError = Object.values(errorData).find(val => val);
        if (firstError) {
          errorMessage = Array.isArray(firstError) ? firstError[0] : firstError;
        }
      }
      
      setError(errorMessage);
      setShowConfirmModal(false);
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return <LoadingSpinner fullScreen text="Loading ballot..." />;
  }

  if (hasVoted && !isPreview) {
    return (
      <Container>
        <div className="voting-ballot">
          <PageHeader title="Voting Ballot" icon={<Icon name="vote" size={22} />} />
          <EmptyState
            icon="fas fa-check-circle"
            title="You've Already Voted"
            message="You have already cast your vote in this election. Thank you for participating!"
            actionText="View My Votes"
            onAction={() => navigate('/my-votes')}
          />
        </div>
      </Container>
    );
  }

  if (error && !election) {
    return (
      <Container>
        <div className="voting-ballot">
          <PageHeader title="Cast Your Vote" icon={<Icon name="vote" size={22} />} />
          <Alert variant="danger" className="voting-ballot-alert">{error}</Alert>
          <Button className="voting-ballot-primary" onClick={() => navigate('/elections')}>Back to Elections</Button>
        </div>
      </Container>
    );
  }

  if (success) {
    return (
      <Container>
        <div className="voting-ballot">
          <PageHeader title="Vote Submitted Successfully!" icon={<Icon name="checkCircle" size={22} />} />
          <section className="voting-ballot-success" role="status">
            <p>Your vote has been securely recorded.</p>
            {receipt && (
              <div className="voting-ballot-receipt">
                <strong>Receipt Code:</strong> <code>{receipt}</code>
                <p>Save this code to verify your vote later.</p>
              </div>
            )}
            <p>Redirecting to your votes...</p>
          </section>
        </div>
      </Container>
    );
  }

  const candidatesByPosition = groupCandidatesByPosition();
  const hasCandidates = Object.keys(candidatesByPosition).length > 0;

  return (
    <Container>
      <div className="voting-ballot">
        <PageHeader
          title="Cast Your Vote"
          subtitle={election?.title}
          icon={<Icon name="vote" size={22} />}
          actions={(
            <p className="voting-ballot-deadline">
              <Icon name="calendar" size={16} />
              <span>Voting ends: {formatDate(election?.end_date, 'datetime')}</span>
            </p>
          )}
        />
        {isPreview && (
          <Alert variant="warning" className="voting-ballot-alert" icon="fas fa-eye">
            Preview Mode (Admin): You can review the ballot layout, but submission is disabled.
          </Alert>
        )}
        {!election?.is_active_now && isAdminBypassActive && (
          <Alert variant="warning" className="voting-ballot-alert">
            Admin Override: This election is currently inactive. Your test vote will still be recorded.
          </Alert>
        )}

        {error && (
          <Alert
            variant="danger"
            className="voting-ballot-alert"
            dismissible={hasCandidates}
            onClose={() => setError('')}
          >
            {error}
          </Alert>
        )}

        {!profileComplete && !isAdmin && (
          <Alert variant="warning" className="voting-ballot-alert" icon="fas fa-exclamation-triangle">
            <strong>Profile Incomplete</strong>
            <p className="voting-alert-text">
              Please complete your profile with the following information before voting: <strong>{missingFields.join(', ')}</strong>
            </p>
            <Link to="/profile/edit" className="voting-alert-link">
              Complete Profile <Icon name="arrowRight" size={16} />
            </Link>
          </Alert>
        )}

        {(hasCandidates || !error) && (
          <p className="voting-ballot-instructions">
            Select one candidate for each position. Once submitted, votes cannot be changed.
          </p>
        )}

        {hasCandidates && (
          <div className="voting-ballot-positions">
            {Object.entries(candidatesByPosition).map(([positionId, data]) => (
              <section key={positionId} className="voting-ballot-position" aria-labelledby={`ballot-position-${positionId}`}>
                <h2 id={`ballot-position-${positionId}`} className="voting-position-title">
                  {data.position.name}
                </h2>

                <div className="voting-ballot-candidates" role="radiogroup" aria-labelledby={`ballot-position-${positionId}`}>
                  {data.candidates.map(candidate => (
                    <div
                      key={candidate.id}
                      className={`voting-candidate-card ${
                        votes[positionId] === candidate.id ? 'selected' : ''
                      }`}
                      onClick={() => handleVoteChange(positionId, candidate.id)}
                    >
                      <div className="voting-candidate-content">
                        <input
                          type="radio"
                          className="form-check-input voting-radio-input"
                          name={`position-${positionId}`}
                          id={`candidate-${candidate.id}`}
                          checked={votes[positionId] === candidate.id}
                          onChange={() => handleVoteChange(positionId, candidate.id)}
                        />
                        <div className="voting-candidate-avatar" aria-hidden="true">
                          {candidate.photo_url ? (
                            <img
                              src={candidate.photo_url}
                              alt={`${candidate.user?.first_name || ''} ${candidate.user?.last_name || ''}`}
                              className="voting-candidate-avatar-img"
                              onError={(e) => {
                                e.currentTarget.style.display = 'none';
                                const fallback = e.currentTarget.parentElement.querySelector('.voting-candidate-avatar-initials');
                                if (fallback) fallback.style.display = 'flex';
                              }}
                            />
                          ) : null}
                          <span
                            className="voting-candidate-avatar-initials"
                            style={{ display: candidate.photo_url ? 'none' : 'flex' }}
                          >
                            {candidate.user?.first_name?.[0]?.toUpperCase() || 'C'}
                          </span>
                        </div>
                        <label className="form-check-label voting-candidate-label" htmlFor={`candidate-${candidate.id}`}>
                          <span className="voting-candidate-name">
                            {candidate.user?.first_name} {candidate.user?.last_name}
                          </span>
                          {candidate.party && (
                            <span className="voting-candidate-party">
                              {candidate.party.name}
                            </span>
                          )}
                        </label>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}

        {!hasCandidates && !error && (
          <EmptyState
            icon="fas fa-inbox"
            title="No Candidates Available"
            message="There are no candidates registered for this election yet."
          />
        )}

        {/* Submit Button */}
        {hasCandidates && (
          <div className="voting-ballot-actions">
            <Button
              variant="secondary"
              onClick={() => navigate(`/elections/${id}`)}
            >
              Cancel
            </Button>
            <Button
              variant="success"
              size="lg"
              className="voting-ballot-primary"
              onClick={isPreview ? () => setError('Submission is disabled in preview mode.') : handleSubmit}
              disabled={isPreview || Object.keys(votes).length === 0 || (!isAdmin && !profileComplete)}
              title={!isAdmin && !profileComplete ? 'Please complete your profile before voting' : ''}
            >
              <Icon name="check" size={18} />
              Submit Ballot
            </Button>
          </div>
        )}
      </div>

      {/* Confirmation Modal */}
      <Modal
        show={showConfirmModal}
        className="voting-ballot-confirmation"
        aria-label="Confirm Your Vote"
        onHide={() => setShowConfirmModal(false)}
        title="Confirm Your Vote"
        confirmText="Submit Vote"
        cancelText="Review Again"
        onConfirm={isPreview ? () => setShowConfirmModal(false) : confirmSubmit}
        confirmVariant="success"
        confirmLoading={submitting}
      >
        <Alert variant="warning" className="voting-ballot-alert" icon="fas fa-exclamation-triangle">
          <strong>Important:</strong> Once submitted, your vote cannot be changed. Please review your selections carefully.
        </Alert>

        <h2 className="voting-ballot-selections-title">Your Selections:</h2>
        <dl className="voting-ballot-selections">
          {Object.entries(votes).map(([positionId, candidateId]) => {
            const positionData = candidatesByPosition[positionId];
            const selectedCandidate = positionData?.candidates.find(c => c.id === candidateId);
            return (
              <div key={positionId}>
                <dt>{positionData?.position.name}</dt>
                <dd>{selectedCandidate?.user?.first_name} {selectedCandidate?.user?.last_name}</dd>
              </div>
            );
          })}
        </dl>
      </Modal>
    </Container>
  );
};

export default VotingPage;
