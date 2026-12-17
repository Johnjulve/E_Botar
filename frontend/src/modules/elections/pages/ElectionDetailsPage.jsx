/**
 * ElectionDetailsPage
 * Show election details with positions and candidates
 */

import React, { useState, useEffect, useCallback } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { Container } from '../../../components/layout';
import { LoadingSpinner, EmptyState, PageHeader } from '../../../components/common';
import { electionService, candidateService } from '../../../services';
import { formatDate, getElectionStatus } from '../../../utils/formatters';
import '../elections.css';

const ElectionDetailsPage = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const [election, setElection] = useState(null);
  const [candidates, setCandidates] = useState([]);
  const [loading, setLoading] = useState(true);

  const fetchElectionDetails = useCallback(async () => {
    try {
      setLoading(true);
      
      // Fetch election details
      const electionResponse = await electionService.getById(id);
      setElection(electionResponse.data);
      
      // Fetch candidates
      const candidatesResponse = await candidateService.getByElection(id);
      setCandidates(candidatesResponse.data || []);
    } catch (error) {
      console.error('Error fetching election details:', error);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    fetchElectionDetails();
  }, [fetchElectionDetails]);

  const groupCandidatesByPosition = () => {
    const grouped = {};
    candidates.forEach(candidate => {
      const positionName = candidate.position?.name || 'Unknown Position';
      if (!grouped[positionName]) {
        grouped[positionName] = {
          position: candidate.position,
          candidates: []
        };
      }
      grouped[positionName].candidates.push(candidate);
    });
    return grouped;
  };

  if (loading) {
    return <LoadingSpinner fullScreen text="Loading election details..." />;
  }

  if (!election) {
    return (
      <Container>
        <EmptyState
          icon="fas fa-exclamation-circle"
          title="Election Not Found"
          message="The election you're looking for doesn't exist."
          actionText="Back to Elections"
          onAction={() => navigate('/elections')}
        />
      </Container>
    );
  }

  const status = getElectionStatus(election);
  const statusClass = status.label.toLowerCase().replace(' ', '-');
  const candidatesByPosition = groupCandidatesByPosition();
  const councilLabel = election.election_type === 'university'
    ? 'University Student Council (USC)'
    : `Department Election — ${election.allowed_department_name || election.allowed_department_code || 'N/A'}`;
  const ayLabel = election.start_year != null && election.end_year != null
    ? `A.Y ${election.start_year}-${election.end_year}`
    : null;
  const headerSubtitle = ayLabel ? `${councilLabel} • ${ayLabel}` : councilLabel;

  return (
    <div className="election-details-page">
      <Container>
        {/* Header */}
        <PageHeader
          title={election.title}
          subtitle={headerSubtitle}
          icon={
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="4" width="18" height="18" rx="2" ry="2"/>
              <line x1="16" y1="2" x2="16" y2="6"/>
              <line x1="8" y1="2" x2="8" y2="6"/>
              <line x1="3" y1="10" x2="21" y2="10"/>
            </svg>
          }
          actions={
            <>
              <span className={`status-badge ${statusClass}`}>
                <span className="status-dot" aria-hidden="true" />
                {status.label}
              </span>
              <Link to="/elections" className="btn btn-secondary btn-sm">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <line x1="19" y1="12" x2="5" y2="12"/>
                  <polyline points="12 19 5 12 12 5"/>
                </svg>
                <span>Back to Elections</span>
              </Link>
            </>
          }
        />

        {/* Election Info Card */}
        <section className="info-card" aria-labelledby="election-info-heading">
          <div className="info-card-header">
            <div className="info-icon" aria-hidden="true">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="10"/>
                <line x1="12" y1="16" x2="12" y2="12"/>
                <line x1="12" y1="8" x2="12.01" y2="8"/>
              </svg>
            </div>
            <h2 id="election-info-heading" className="info-title">Election Information</h2>
          </div>
          
          {election.description && (
            <p className="info-description">{election.description}</p>
          )}

          <div className="info-grid">
            <div className="info-item">
              <div className="info-item-icon is-primary" aria-hidden="true">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="12" r="10"/>
                  <polyline points="12 6 12 12 16 14"/>
                </svg>
              </div>
              <div className="info-item-content">
                <div className="info-item-label">Start Date</div>
                <div className="info-item-value font-mono-tabular">
                  {formatDate(election.start_date, 'datetime')}
                </div>
              </div>
            </div>

            <div className="info-item">
              <div className="info-item-icon is-success" aria-hidden="true">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/>
                  <polyline points="22 4 12 14.01 9 11.01"/>
                </svg>
              </div>
              <div className="info-item-content">
                <div className="info-item-label">End Date</div>
                <div className="info-item-value font-mono-tabular">
                  {formatDate(election.end_date, 'datetime')}
                </div>
              </div>
            </div>

            <div className="info-item">
              <div className="info-item-icon is-gold" aria-hidden="true">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M9 11l3 3L22 4"/>
                  <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>
                </svg>
              </div>
              <div className="info-item-content">
                <div className="info-item-label">Total Votes Cast</div>
                <div className="info-item-value font-mono-tabular">
                  {election.total_votes || 0}
                </div>
              </div>
            </div>

            <div className="info-item">
              <div className="info-item-icon is-primary" aria-hidden="true">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/>
                  <circle cx="9" cy="7" r="4"/>
                  <path d="M23 21v-2a4 4 0 0 0-3-3.87"/>
                  <path d="M16 3.13a4 4 0 0 1 0 7.75"/>
                </svg>
              </div>
              <div className="info-item-content">
                <div className="info-item-label">Total Candidates</div>
                <div className="info-item-value font-mono-tabular">{candidates.length}</div>
              </div>
            </div>

            <div className="info-item info-item-wide">
              <div className="info-item-icon is-neutral" aria-hidden="true">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  {election.election_type === 'university' ? (
                    <>
                      <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/>
                      <circle cx="9" cy="7" r="4"/>
                      <path d="M23 21v-2a4 4 0 0 0-3-3.87"/>
                      <path d="M16 3.13a4 4 0 0 1 0 7.75"/>
                    </>
                  ) : (
                    <>
                      <path d="M3 21h18"/>
                      <path d="M5 21V7l8-4v18"/>
                      <path d="M19 21V11l-6-4"/>
                    </>
                  )}
                </svg>
              </div>
              <div className="info-item-content">
                <div className="info-item-label">Council Type</div>
                <div className="info-item-value">{councilLabel}</div>
              </div>
            </div>
          </div>

          {/* Action Buttons */}
          {(status.label === 'Active' || status.label === 'Finished') && (
            <div className="action-buttons">
              {status.label === 'Active' && (
                <>
                  <Link to={`/vote/${election.id}`} className="btn btn-primary">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M9 11l3 3L22 4"/>
                      <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>
                    </svg>
                    <span>Cast Your Vote</span>
                  </Link>
                  <Link to={`/results/${election.id}`} className="btn btn-secondary">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <line x1="18" y1="20" x2="18" y2="10"/>
                      <line x1="12" y1="20" x2="12" y2="4"/>
                      <line x1="6" y1="20" x2="6" y2="14"/>
                    </svg>
                    <span>View Results</span>
                  </Link>
                  <Link to={`/candidates?election=${election.id}`} className="btn btn-outline-primary">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/>
                      <circle cx="9" cy="7" r="4"/>
                      <path d="M23 21v-2a4 4 0 0 0-3-3.87"/>
                      <path d="M16 3.13a4 4 0 0 1 0 7.75"/>
                    </svg>
                    <span>View Candidates</span>
                  </Link>
                </>
              )}

              {status.label === 'Finished' && (
                <Link to={`/results/${election.id}`} className="btn btn-primary">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <line x1="18" y1="20" x2="18" y2="10"/>
                    <line x1="12" y1="20" x2="12" y2="4"/>
                    <line x1="6" y1="20" x2="6" y2="14"/>
                  </svg>
                  <span>View Final Results</span>
                </Link>
              )}
            </div>
          )}
        </section>

        {/* Candidates by Position */}
        <section aria-labelledby="candidates-by-position-heading">
          <div className="candidates-section-header">
            <div className="candidates-section-icon" aria-hidden="true">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/>
                <circle cx="9" cy="7" r="4"/>
                <path d="M23 21v-2a4 4 0 0 0-3-3.87"/>
                <path d="M16 3.13a4 4 0 0 1 0 7.75"/>
              </svg>
            </div>
            <h2 id="candidates-by-position-heading" className="candidates-section-title">
              Candidates by Position
            </h2>
          </div>

          {Object.keys(candidatesByPosition).length > 0 ? (
            <div className="positions-stack">
              {Object.entries(candidatesByPosition).map(([positionName, data]) => (
                <div key={positionName} className="position-card">
                  <div className="position-header-row">
                    <h3 className="position-header">{positionName}</h3>
                    <span className="position-count-pill font-mono-tabular">
                      {data.candidates.length} {data.candidates.length === 1 ? 'Candidate' : 'Candidates'}
                    </span>
                  </div>
                  <div className="candidates-list">
                    {data.candidates.map(candidate => (
                      <Link
                        key={candidate.id}
                        to={`/candidates/${candidate.id}`}
                        className="candidate-card-item"
                      >
                        <div className="candidate-avatar">
                          {candidate.photo_url ? (
                            <img
                              src={candidate.photo_url}
                              alt={`${candidate.user?.first_name || ''} ${candidate.user?.last_name || ''}`.trim() || 'Candidate'}
                              className="candidate-avatar-img"
                              onError={(e) => {
                                e.currentTarget.style.display = 'none';
                                const fallback = e.currentTarget.parentElement.querySelector('.candidate-avatar-initials');
                                if (fallback) fallback.classList.remove('is-hidden');
                              }}
                            />
                          ) : null}
                          <span
                            className={`candidate-avatar-initials ${candidate.photo_url ? 'is-hidden' : ''}`}
                            aria-hidden="true"
                          >
                            {candidate.user?.first_name?.[0]?.toUpperCase() || 'C'}
                          </span>
                        </div>
                        <div className="candidate-details">
                          <div className="candidate-name">
                            {candidate.user?.first_name} {candidate.user?.last_name}
                          </div>
                          {candidate.party && (
                            <span className="candidate-party-badge">
                              {candidate.party.name}
                            </span>
                          )}
                        </div>
                      </Link>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <EmptyState
              icon="fas fa-user-slash"
              title="No Candidates Yet"
              message="No candidates have registered for this election."
            />
          )}
        </section>
      </Container>
    </div>
  );
};

export default ElectionDetailsPage;
