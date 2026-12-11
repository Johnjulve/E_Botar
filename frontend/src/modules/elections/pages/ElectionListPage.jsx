/**
 * ElectionListPage
 * Display all elections with filtering
 */

import React, { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { Container } from '../../../components/layout';
import { LoadingSpinner, EmptyState, PageHeader } from '../../../components/common';
import { electionService } from '../../../services';
import { formatDate, getElectionStatus } from '../../../utils/formatters';
import '../elections.css';

const ElectionListPage = () => {
  const [elections, setElections] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('all'); // all, active, upcoming, finished

  const fetchElections = useCallback(async () => {
    try {
      setLoading(true);
      let response;
      
      switch (filter) {
        case 'active':
          response = await electionService.getActive();
          break;
        case 'upcoming':
          response = await electionService.getUpcoming();
          break;
        case 'finished':
          response = await electionService.getFinished();
          break;
        default:
          response = await electionService.getAll();
      }
      
      setElections(response.data || []);
    } catch (error) {
      console.error('Error fetching elections:', error);
    } finally {
      setLoading(false);
    }
  }, [filter]);

  useEffect(() => {
    fetchElections();
  }, [fetchElections]);

  if (loading) {
    return <LoadingSpinner fullScreen text="Loading elections..." />;
  }

  return (
    <div className="elections-page">
      <Container>
        {/* Page Header */}
        <PageHeader
          title="Elections"
          subtitle="Browse and participate in school administration elections"
          icon={
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="4" width="18" height="18" rx="2" ry="2"/>
              <line x1="16" y1="2" x2="16" y2="6"/>
              <line x1="8" y1="2" x2="8" y2="6"/>
              <line x1="3" y1="10" x2="21" y2="10"/>
            </svg>
          }
          actions={
            <span className="elections-count-pill font-mono-tabular">
              {elections.length} {elections.length === 1 ? 'Election' : 'Elections'}
            </span>
          }
        />

        {/* Filter Tabs */}
        <div className="filter-tabs" role="group" aria-label="Filter elections by status">
          <button
            type="button"
            className={`filter-tab ${filter === 'all' ? 'active' : ''}`}
            aria-pressed={filter === 'all'}
            onClick={() => setFilter('all')}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <line x1="8" y1="6" x2="21" y2="6"/>
              <line x1="8" y1="12" x2="21" y2="12"/>
              <line x1="8" y1="18" x2="21" y2="18"/>
              <line x1="3" y1="6" x2="3.01" y2="6"/>
              <line x1="3" y1="12" x2="3.01" y2="12"/>
              <line x1="3" y1="18" x2="3.01" y2="18"/>
            </svg>
            <span>All Elections</span>
          </button>
          <button
            type="button"
            className={`filter-tab ${filter === 'active' ? 'active' : ''}`}
            aria-pressed={filter === 'active'}
            onClick={() => setFilter('active')}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="10"/>
              <polyline points="12 6 12 12 16 14"/>
            </svg>
            <span>Active</span>
          </button>
          <button
            type="button"
            className={`filter-tab ${filter === 'upcoming' ? 'active' : ''}`}
            aria-pressed={filter === 'upcoming'}
            onClick={() => setFilter('upcoming')}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="3" y="4" width="18" height="18" rx="2" ry="2"/>
              <line x1="16" y1="2" x2="16" y2="6"/>
              <line x1="8" y1="2" x2="8" y2="6"/>
              <line x1="3" y1="10" x2="21" y2="10"/>
            </svg>
            <span>Upcoming</span>
          </button>
          <button
            type="button"
            className={`filter-tab ${filter === 'finished' ? 'active' : ''}`}
            aria-pressed={filter === 'finished'}
            onClick={() => setFilter('finished')}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/>
              <polyline points="22 4 12 14.01 9 11.01"/>
            </svg>
            <span>Finished</span>
          </button>
        </div>

        {/* Elections Grid */}
        {elections.length > 0 ? (
          <div className="elections-grid">
            {elections.map(election => {
              const status = getElectionStatus(election);
              const statusClass = status.label.toLowerCase().replace(' ', '-');

              return (
                <article key={election.id} className="election-card">
                  <div className="election-card-meta">
                    <div className="election-header-badges">
                      <span className={`status-badge ${statusClass}`}>
                        <span className="status-dot" aria-hidden="true" />
                        {status.label}
                      </span>
                      {election.election_type === 'university' ? (
                        <span className="election-type-badge university">
                          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/>
                            <circle cx="9" cy="7" r="4"/>
                            <path d="M23 21v-2a4 4 0 0 0-3-3.87"/>
                            <path d="M16 3.13a4 4 0 0 1 0 7.75"/>
                          </svg>
                          USC
                        </span>
                      ) : (
                        <span className="election-type-badge department">
                          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <path d="M3 21h18"/>
                            <path d="M5 21V7l8-4v18"/>
                            <path d="M19 21V11l-6-4"/>
                          </svg>
                          {election.allowed_department_code || 'Dept'}
                        </span>
                      )}
                    </div>
                    {election.start_year != null && election.end_year != null && (
                      <span className="election-ay-label font-mono-tabular">
                        A.Y {election.start_year}-{election.end_year}
                      </span>
                    )}
                  </div>

                  <h2 className="election-title">{election.title}</h2>

                  {election.description && (
                    <p className="election-description">{election.description}</p>
                  )}

                  <div className="election-dates">
                    <div className="date-row">
                      <span className="date-label">Start</span>
                      <span className="date-value font-mono-tabular">
                        {formatDate(election.start_date, 'datetime')}
                      </span>
                    </div>
                    <div className="date-row">
                      <span className="date-label">End</span>
                      <span className="date-value font-mono-tabular">
                        {formatDate(election.end_date, 'datetime')}
                      </span>
                    </div>
                  </div>

                  <div className="election-footer">
                    <div className="vote-count font-mono-tabular">
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M9 11l3 3L22 4"/>
                        <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>
                      </svg>
                      <span>{election.total_votes || 0} votes</span>
                    </div>
                    <Link
                      to={`/elections/${election.id}`}
                      className={status.label === 'Active' ? 'btn btn-primary btn-sm' : 'btn btn-secondary btn-sm'}
                    >
                      <span>View Details</span>
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <polyline points="9 18 15 12 9 6"/>
                      </svg>
                    </Link>
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <EmptyState
            icon="fas fa-inbox"
            title={`No ${filter !== 'all' ? filter : ''} Elections Found`}
            message="There are no elections matching your filter criteria."
          />
        )}
      </Container>
    </div>
  );
};

export default ElectionListPage;
