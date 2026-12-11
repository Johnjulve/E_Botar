/**
 * CandidateProfilePage
 * View candidate profile and manifesto - Modern Design
 */

import React, { useState, useEffect } from 'react';
import { useParams, Link } from 'react-router-dom';
import { Container } from '../../../components/layout';
import { LoadingSpinner } from '../../../components/common';
import { candidateService } from '../../../services';
import { getInitials } from '../../../utils/helpers';
import '../candidates.css';

const CandidateProfilePage = () => {
  const { id } = useParams();
  const [candidate, setCandidate] = useState(null);
  const [loading, setLoading] = useState(true);
  const [photoLoadFailed, setPhotoLoadFailed] = useState(false);

  useEffect(() => {
    fetchCandidate();
  }, [id]);

  useEffect(() => {
    setPhotoLoadFailed(false);
  }, [candidate?.photo_url]);

  const fetchCandidate = async () => {
    try {
      setLoading(true);
      const response = await candidateService.getById(id);
      setCandidate(response.data);
    } catch (error) {
      console.error('Error fetching candidate:', error);
    } finally {
      setLoading(false);
    }
  };

  if (loading) {
    return <LoadingSpinner fullScreen text="Loading candidate profile..." />;
  }

  if (!candidate) {
    return (
      <div className="candidate-profile-page">
        <Container>
          <div className="candidates-empty">
            <i className="fas fa-user-slash" aria-hidden="true"></i>
            <h1>Candidate Not Found</h1>
            <p>The candidate profile you're looking for doesn't exist.</p>
            <Link to="/candidates" className="profile-back-btn mt-4">
              <i className="fas fa-arrow-left" aria-hidden="true"></i>
              Back to Candidates
            </Link>
          </div>
        </Container>
      </div>
    );
  }

  return (
    <div className="candidate-profile-page">
      <Container>
        {/* Back Button */}
        <Link to="/candidates" className="profile-back-btn">
          <i className="fas fa-arrow-left" aria-hidden="true"></i>
          Back to Candidates
        </Link>

        <div className="row g-4">
          {/* Profile Sidebar */}
          <div className="col-lg-4">
            <div className="profile-sidebar-card">
              <div
                className="profile-avatar-large"
                style={{
                  backgroundImage: (candidate.photo_url && !photoLoadFailed)
                    ? `url(${candidate.photo_url})`
                    : undefined
                }}
              >
                {candidate.photo_url && !photoLoadFailed && (
                  <img
                    src={candidate.photo_url}
                    alt=""
                    aria-hidden="true"
                    className="visually-hidden"
                    onError={() => setPhotoLoadFailed(true)}
                  />
                )}
                {(!candidate.photo_url || photoLoadFailed) && getInitials(`${candidate.user?.first_name} ${candidate.user?.last_name}`)}
              </div>
              
              <h1 className="profile-name">
                {candidate.user?.first_name} {candidate.user?.last_name}
              </h1>
              
              <div className="profile-candidate-badge">
                <i className="fas fa-check-circle" aria-hidden="true"></i>
                Candidate
              </div>
              
              {candidate.party && (
                <div className="profile-party">
                  <i className="fas fa-flag" aria-hidden="true"></i>
                  <span>{candidate.party.name}</span>
                </div>
              )}

              <hr className="profile-divider" />

              <div className="profile-details">
                <h2>Position Information</h2>
                
                <div className="profile-detail-item">
                  <i className="fas fa-award" aria-hidden="true"></i>
                  <div className="profile-detail-content">
                    <strong>Position</strong>
                    <span>{candidate.position?.name}</span>
                  </div>
                </div>

                <div className="profile-detail-item">
                  <i className="fas fa-calendar-alt" aria-hidden="true"></i>
                  <div className="profile-detail-content">
                    <strong>Election</strong>
                    <span>{candidate.election?.title}</span>
                  </div>
                </div>

                {candidate.position?.max_votes > 1 && (
                  <div className="profile-detail-item">
                    <i className="fas fa-users" aria-hidden="true"></i>
                    <div className="profile-detail-content">
                      <strong>Available Seats</strong>
                      <span>{candidate.position.max_votes} seats</span>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Main Content */}
          <div className="col-lg-8">
            {/* Manifesto */}
            <div className="manifesto-card">
              <div className="manifesto-header">
                <i className="fas fa-file-alt" aria-hidden="true"></i>
                <h2>Platform & Manifesto</h2>
              </div>
              
              {candidate.manifesto ? (
                <div className="manifesto-content">
                  {candidate.manifesto}
                </div>
              ) : (
                <div className="manifesto-empty">
                  <i className="fas fa-pencil-alt" aria-hidden="true"></i>
                  <p>No manifesto provided yet.</p>
                </div>
              )}
            </div>

            {/* Actions Card */}
            {candidate.election && (
              <div className="actions-card">
                <h2>Quick Actions</h2>
                <div className="action-buttons">
                  <Link 
                    to={`/elections/${candidate.election.id}`}
                    className="action-btn action-btn-view-election"
                  >
                    <i className="fas fa-info-circle" aria-hidden="true"></i>
                    Election Details
                  </Link>

                  {candidate.election.status === 'active' && (
                    <Link 
                      to={`/vote/${candidate.election.id}`}
                      className="action-btn action-btn-success"
                    >
                      <i className="fas fa-vote-yea" aria-hidden="true"></i>
                      Vote Now
                    </Link>
                  )}

                  {candidate.election.status === 'finished' && (
                    <Link 
                      to={`/results/${candidate.election.id}`}
                      className="action-btn action-btn-info"
                    >
                      <i className="fas fa-chart-bar" aria-hidden="true"></i>
                      View Results
                    </Link>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </Container>
    </div>
  );
};

export default CandidateProfilePage;
