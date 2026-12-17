/**
 * DashboardPage (Home Page)
 * Main landing page showing current administration, active/standby election bento, and previous elections archive
 */

import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { Container } from '../../../components/layout';
import { LoadingSpinner, EmptyState } from '../../../components/common';
import { electionService, candidateService, votingService, authService } from '../../../services';
import systemService from '../../../services/systemService';
import { useAuth } from '../../../hooks/useAuth';
import { useBranding } from '../../../hooks/useBranding';
import { formatDate } from '../../../utils/formatters';
import '../../../modules/profile/dashboard.css';

/**
 * Pick the finished election to show for the selected academic year.
 * Only returns an election when one matches the A.Y.; otherwise null (no Current Administration shown).
 * @param {Array} finishedList - List of finished elections (newest first)
 * @param {string} academicYear - Selected A.Y. e.g. "2026-2027"
 * @returns {{ election: object|null }}
 */
const getElectionForAcademicYear = (finishedList, academicYear) => {
  if (!finishedList || finishedList.length === 0) {
    return { election: null };
  }
  const match = finishedList.find(
    (e) => e.start_year != null && e.end_year != null && `${e.start_year}-${e.end_year}` === academicYear
  );
  return { election: match || null };
};

const DashboardPage = () => {
  const { isAdmin, isAuthenticated } = useAuth();
  const branding = useBranding();
  const [loading, setLoading] = useState(true);
  const [currentElection, setCurrentElection] = useState(null);
  const [finishedElections, setFinishedElections] = useState([]); // All finished elections (newest first)
  const [previousElection, setpreviousElection] = useState(null); // Election whose winners we show (only when it matches selected A.Y.)
  const [candidates, setCandidates] = useState([]);
  const [statistics, setStatistics] = useState(null);
  const [currentAdministration, setCurrentAdministration] = useState([]); // Winners from selected administration election
  const [totalStudents, setTotalStudents] = useState(0); // Total number of students
  const [academicYear, setAcademicYear] = useState('2025-2026'); // Current academic year
  const [academicYearDisplay, setAcademicYearDisplay] = useState('A.Y 2025-2026'); // Display format
  const [isUpdatingAcademicYear, setIsUpdatingAcademicYear] = useState(false);
  const [loadedAdministrationElectionId, setLoadedAdministrationElectionId] = useState(null);

  useEffect(() => {
    fetchDashboardData();
  }, [isAuthenticated]);

  // Fetch the Current Administration winners eagerly as soon as the
  // previous election is known. The payload is small and gating it behind
  // an IntersectionObserver caused the section to render empty when the
  // observer didn't fire (e.g. when the page loaded already scrolled to
  // that section).
  useEffect(() => {
    if (!previousElection) {
      return;
    }
    if (loadedAdministrationElectionId === previousElection.id) {
      return;
    }
    fetchWinnersForElection(previousElection);
    setLoadedAdministrationElectionId(previousElection.id);
  }, [previousElection, loadedAdministrationElectionId]);

  const fetchWinnersForElection = async (election) => {
    if (!election) {
      setCurrentAdministration([]);
      return;
    }
    try {
      const resultsResponse = await votingService.getElectionResults(election.id);
      const resultsData = resultsResponse.data;
      const winners = [];
      if (resultsData.positions) {
        resultsData.positions.forEach(position => {
          if (position.candidates && position.candidates.length > 0) {
            const winner = position.candidates.find(c => c.is_winner) ||
              (position.candidates.length > 0 && position.candidates[0].vote_count > 0 ? position.candidates[0] : null);
            if (winner && winner.vote_count > 0) {
              winners.push({
                position: position.position_name || position.name,
                candidate: winner,
                vote_count: winner.vote_count,
                percentage: winner.percentage || 0
              });
            }
          }
        });
      }
      setCurrentAdministration(winners);
    } catch (error) {
      console.error('Error fetching current administration:', error);
      setCurrentAdministration([]);
    }
  };

  const fetchDashboardData = async () => {
    try {
      setLoading(true);
      
      // Fetch academic year and finished elections in parallel so we can pick administration by A.Y.
      const [academicData, activeResponse, finishedResponse] = await Promise.all([
        systemService.getAcademicYear(),
        electionService.getActiveCompact(),
        electionService.getFinishedCompact()
      ]);
      
      const academicYearValue = academicData?.academic_year || '2025-2026';
      setAcademicYear(academicYearValue);
      setAcademicYearDisplay(academicData?.display || `A.Y ${academicYearValue}`);
      
      const activeElection = activeResponse.data?.[0] || null;
      setCurrentElection(activeElection);
      
      const finishedList = [...(finishedResponse.data || [])].sort(
        (a, b) => new Date(b.end_date) - new Date(a.end_date)
      );
      setFinishedElections(finishedList);
      
      const { election: administrationElection } = getElectionForAcademicYear(finishedList, academicYearValue);
      setpreviousElection(administrationElection);
      setCurrentAdministration([]);
      setLoadedAdministrationElectionId(null);
      
      // Fetch candidates for current election (public data)
      if (activeElection) {
        const candidatesResponse = await candidateService.getByElectionCompact(activeElection.id);
        setCandidates(candidatesResponse.data || []);
        
        // Fetch statistics - only if authenticated
        if (isAuthenticated) {
          try {
            const statsResponse = await votingService.getStatistics(activeElection.id);
            setStatistics(statsResponse.data);
          } catch (error) {
            console.error('Stats not available:', error);
            setStatistics(null);
          }
        } else {
          setStatistics(null);
        }
      }
      
      // Fetch total students count - only if authenticated
      if (isAuthenticated) {
        try {
          const studentCountResponse = await authService.getStudentCount();
          const studentCount = studentCountResponse.data?.total_students || 0;
          setTotalStudents(studentCount);
        } catch (error) {
          console.error('Error fetching student count:', error);
          setTotalStudents(0);
        }
      } else {
        // For guest users, don't show student count
        setTotalStudents(0);
      }
    } catch (error) {
      console.error('Error fetching dashboard data:', error);
    } finally {
      setLoading(false);
    }
  };

  const handleAcademicYearChange = async (event) => {
    const newYear = event.target.value;
    if (newYear === academicYear) return; // No change
    
    try {
      setIsUpdatingAcademicYear(true);
      const data = await systemService.updateAcademicYear(newYear);
      setAcademicYear(data.academic_year);
      setAcademicYearDisplay(data.display);
      
      // Recompute which administration to show for the new A.Y. (only show when a finished election matches)
      const { election: administrationElection } = getElectionForAcademicYear(finishedElections, data.academic_year);
      setpreviousElection(administrationElection);
      setCurrentAdministration([]);
      setLoadedAdministrationElectionId(null);
    } catch (error) {
      console.error('Error updating academic year:', error);
      alert('Failed to update academic year. Please try again.');
    } finally {
      setIsUpdatingAcademicYear(false);
    }
  };

  const groupCandidatesByPosition = () => {
    const grouped = {};
    candidates.forEach(candidate => {
      const positionName = candidate.position?.name || 'Unknown Position';
      if (!grouped[positionName]) {
        grouped[positionName] = [];
      }
      grouped[positionName].push(candidate);
    });
    return grouped;
  };

  if (loading) {
    return <LoadingSpinner fullScreen text="Loading dashboard..." />;
  }

  const candidatesByPosition = groupCandidatesByPosition();
  const academicYearOptions = systemService.generateAcademicYearOptions();
  const archivedElections = finishedElections.slice(0, 6);

  return (
    <div className="dashboard-page">
      <Container>
        {/* Section 1: Split Hero & Election Status Bento */}
        <section className="dashboard-bento-hero" aria-label="Election overview">
          {/* Left Hero Card */}
          <div className="dashboard-hero-card">
            <div className="dashboard-hero-body">
              <p className="dashboard-hero-eyebrow">
                Electronic Voting System for School Administration
              </p>
              <h1 className="dashboard-hero-title">
                {branding.app_name?.toUpperCase() || 'E-BOTAR'}
              </h1>
              <p className="dashboard-hero-desc">
                Official digital ballot, candidate roster, and verified election archive
                {branding.institution_full_name ? ` for ${branding.institution_full_name}` : ''}.
              </p>
            </div>

            <div className="dashboard-hero-footer">
              {isAdmin ? (
                <select
                  value={academicYear}
                  onChange={handleAcademicYearChange}
                  disabled={isUpdatingAcademicYear}
                  className="dashboard-hero-year-select font-mono-tabular"
                  aria-label="Academic Year"
                  title="Select Academic Year"
                >
                  {academicYearOptions.map(year => (
                    <option key={year} value={year}>
                      A.Y {year}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="dashboard-hero-year-pill font-mono-tabular">
                  {academicYearDisplay}
                </span>
              )}
              <span className="dashboard-hero-sep" aria-hidden="true">•</span>
              <span className="dashboard-hero-tagline">
                {branding.tagline || 'University Student Council & College Elections'}
              </span>
            </div>
          </div>

          {/* Right Election Status Card */}
          <div className="dashboard-status-card">
            {currentElection ? (
              <>
                <div className="dashboard-status-top">
                  <div className="dashboard-status-icon is-active" aria-hidden="true">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <rect x="3" y="4" width="18" height="18" rx="2" ry="2"/>
                      <line x1="16" y1="2" x2="16" y2="6"/>
                      <line x1="8" y1="2" x2="8" y2="6"/>
                      <line x1="3" y1="10" x2="21" y2="10"/>
                    </svg>
                  </div>
                  <span className="dashboard-status-pill is-active">
                    <span className="dashboard-status-dot" aria-hidden="true" />
                    Active
                  </span>
                </div>

                <div className="dashboard-status-content">
                  <h2 className="dashboard-status-title">{currentElection.title}</h2>
                  <div className="dashboard-status-dates font-mono-tabular">
                    <div className="dashboard-status-date-row">
                      <span className="dashboard-status-date-label">Start</span>
                      <span>{formatDate(currentElection.start_date, 'datetime')}</span>
                    </div>
                    <div className="dashboard-status-date-row">
                      <span className="dashboard-status-date-label">End</span>
                      <span>{formatDate(currentElection.end_date, 'datetime')}</span>
                    </div>
                  </div>

                  {isAuthenticated && (
                    <div className="dashboard-status-stats">
                      <div className="dashboard-status-stat">
                        <span className="dashboard-status-stat-value font-mono-tabular">
                          {totalStudents || 0}
                        </span>
                        <span className="dashboard-status-stat-label">Students</span>
                      </div>
                      <div className="dashboard-status-stat">
                        <span className="dashboard-status-stat-value font-mono-tabular">
                          {statistics?.total_voters || statistics?.total_ballots || 0}
                        </span>
                        <span className="dashboard-status-stat-label">Votes Recorded</span>
                      </div>
                    </div>
                  )}
                </div>

                <div className="dashboard-status-actions">
                  <Link to={`/vote/${currentElection.id}`} className="btn btn-primary">
                    Cast Your Vote
                  </Link>
                  <Link to={`/elections/${currentElection.id}`} className="btn btn-secondary">
                    View Details
                  </Link>
                  <Link to={`/results/${currentElection.id}`} className="btn btn-secondary">
                    View Results
                  </Link>
                  {isAdmin && (
                    <Link to="/admin" className="btn btn-outline-primary">
                      Admin Panel
                    </Link>
                  )}
                </div>
              </>
            ) : (
              <>
                <div className="dashboard-status-top">
                  <div className="dashboard-status-icon is-standby" aria-hidden="true">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <rect x="3" y="4" width="18" height="18" rx="2" ry="2"/>
                      <line x1="16" y1="2" x2="16" y2="6"/>
                      <line x1="8" y1="2" x2="8" y2="6"/>
                      <line x1="3" y1="10" x2="21" y2="10"/>
                    </svg>
                  </div>
                  <span className="dashboard-status-pill is-standby">
                    <span className="dashboard-status-dot" aria-hidden="true" />
                    Standby
                  </span>
                </div>

                <div className="dashboard-status-content">
                  <h2 className="dashboard-status-title">No Active Election</h2>
                  <p className="dashboard-status-desc">
                    Stay tuned for upcoming school administration elections. Administrators can schedule and open a new ballot cycle at any time.
                  </p>
                </div>

                {(isAdmin || finishedElections.length > 0) && (
                  <div className="dashboard-status-actions">
                    {isAdmin && (
                      <Link to="/admin/elections" className="btn btn-primary">
                        Create Election
                      </Link>
                    )}
                    {finishedElections.length > 0 && (
                      <a href="#previous-elections" className="btn btn-secondary">
                        Past Results
                      </a>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        </section>

        {/* Section 2: Current Administration (Winners from finished election for selected A.Y.) */}
        {previousElection && (
          <section className="dashboard-admin-card" aria-labelledby="current-admin-heading">
            <div className="dashboard-section-header">
              <div className="dashboard-section-heading">
                <div className="dashboard-section-icon is-gold" aria-hidden="true">
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/>
                    <path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/>
                    <path d="M4 22h16"/>
                    <path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/>
                    <path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/>
                    <path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/>
                  </svg>
                </div>
                <div className="dashboard-section-text">
                  <div className="dashboard-section-title-row">
                    <h2 id="current-admin-heading" className="dashboard-section-title">
                      Current Administration
                    </h2>
                    <span className="dashboard-election-pill">
                      {previousElection.title}
                    </span>
                  </div>
                  <p className="dashboard-section-subtitle">
                    Current officers serving from the recently concluded election
                  </p>
                </div>
              </div>

              <Link to={`/results/${previousElection.id}`} className="btn btn-secondary">
                <span>View Results</span>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <polyline points="9 18 15 12 9 6"/>
                </svg>
              </Link>
            </div>

            {currentAdministration.length > 0 ? (
              <div className="dashboard-officers-grid">
                {currentAdministration.map((item, index) => (
                  <div key={item.candidate?.id || `${item.position}-${index}`} className="dashboard-officer-card">
                    <div className="dashboard-officer-avatar">
                      {item.candidate.photo_url ? (
                        <img
                          src={item.candidate.photo_url}
                          alt={item.candidate.candidate_name || 'Officer'}
                          className="dashboard-officer-avatar-img"
                          onError={(e) => {
                            e.currentTarget.style.display = 'none';
                            const fallback = e.currentTarget.parentElement.querySelector('.dashboard-officer-avatar-initials');
                            if (fallback) fallback.classList.remove('is-hidden');
                          }}
                        />
                      ) : null}
                      <span
                        className={`dashboard-officer-avatar-initials ${item.candidate.photo_url ? 'is-hidden' : ''}`}
                        aria-hidden="true"
                      >
                        {item.candidate.candidate_name?.charAt(0)?.toUpperCase() || 'W'}
                      </span>
                    </div>
                    <div className="dashboard-officer-info">
                      <div className="dashboard-officer-name">
                        {item.candidate.candidate_name || 'Unknown'}
                      </div>
                      <div className="dashboard-officer-position">
                        {item.position}
                      </div>
                      <div className="dashboard-officer-badges">
                        <span className="dashboard-officer-badge-gold">
                          Current Officer
                        </span>
                        {item.candidate.party && (
                          <span className="dashboard-officer-badge-party">
                            {item.candidate.party}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="dashboard-section-empty">
                Official winners for this election can be viewed in the full results report.
              </p>
            )}
          </section>
        )}

        {/* Section 3: Candidates Section (when an active election exists) */}
        {currentElection && (
          <section className="dashboard-candidates-card" aria-labelledby="active-candidates-heading">
            <div className="dashboard-section-header">
              <div className="dashboard-section-heading">
                <div className="dashboard-section-icon is-primary" aria-hidden="true">
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/>
                    <circle cx="9" cy="7" r="4"/>
                    <path d="M23 21v-2a4 4 0 0 0-3-3.87"/>
                    <path d="M16 3.13a4 4 0 0 1 0 7.75"/>
                  </svg>
                </div>
                <div className="dashboard-section-text">
                  <h2 id="active-candidates-heading" className="dashboard-section-title">
                    Candidates
                  </h2>
                  <p className="dashboard-section-subtitle">{currentElection.title}</p>
                </div>
              </div>
            </div>

            {Object.keys(candidatesByPosition).length > 0 ? (
              <div className="dashboard-positions-list">
                {Object.entries(candidatesByPosition).map(([position, positionCandidates]) => (
                  <div key={position} className="dashboard-position-group">
                    <h3 className="dashboard-position-name">{position}</h3>
                    <div className="dashboard-candidates-grid">
                      {positionCandidates.map(candidate => (
                        <div key={candidate.id} className="dashboard-candidate-item">
                          <div className="dashboard-candidate-avatar" aria-hidden="true">
                            {candidate.user?.first_name?.[0]?.toUpperCase() || 'C'}
                          </div>
                          <div className="dashboard-candidate-info">
                            <div className="dashboard-candidate-fullname">
                              {candidate.user?.first_name} {candidate.user?.last_name}
                            </div>
                            {candidate.party && (
                              <span className="dashboard-candidate-party">{candidate.party.name}</span>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <EmptyState
                icon="fas fa-user-slash"
                title="No Candidates Yet"
                message="No candidates have been registered for this election."
              />
            )}
          </section>
        )}

        {/* Section 4: Previous Elections Archive */}
        {finishedElections.length > 0 && (
          <section id="previous-elections" className="dashboard-archive-section" aria-labelledby="previous-elections-heading">
            <div className="dashboard-archive-header">
              <div className="dashboard-section-text">
                <h2 id="previous-elections-heading" className="dashboard-section-title">
                  Previous Elections
                </h2>
                <p className="dashboard-section-subtitle">
                  Explore concluded university and departmental election results from prior academic terms.
                </p>
              </div>
              <span className="dashboard-archive-count font-mono-tabular">
                {finishedElections.length} Archived Election{finishedElections.length === 1 ? '' : 's'}
              </span>
            </div>

            <div className="dashboard-archive-grid">
              {archivedElections.map(election => (
                <article key={election.id} className="dashboard-archive-card">
                  <div className="dashboard-archive-card-top">
                    {election.start_year != null && election.end_year != null ? (
                      <span className="dashboard-archive-ay font-mono-tabular">
                        A.Y {election.start_year}-{election.end_year}
                      </span>
                    ) : (
                      <span className="dashboard-archive-ay font-mono-tabular">Archive</span>
                    )}
                    <span className="dashboard-archive-status">Concluded</span>
                  </div>

                  <h3 className="dashboard-archive-title">{election.title}</h3>
                  <p className="dashboard-archive-date font-mono-tabular">
                    Concluded {formatDate(election.end_date, 'date')}
                  </p>

                  {election.description && (
                    <p className="dashboard-archive-desc">{election.description}</p>
                  )}

                  <div className="dashboard-archive-footer">
                    <Link to={`/results/${election.id}`} className="btn btn-secondary btn-sm">
                      View Results
                    </Link>
                  </div>
                </article>
              ))}
            </div>

            {finishedElections.length > 6 && (
              <div className="dashboard-archive-more">
                <Link to="/elections" className="btn btn-outline-primary btn-sm">
                  View All Elections
                </Link>
              </div>
            )}
          </section>
        )}
      </Container>
    </div>
  );
};

export default DashboardPage;
