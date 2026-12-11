/**
 * ElectionManagementPage
 * Manage all elections (CRUD operations)
 */

import React, { useState, useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { Container } from '../../../../components/layout';
import { LoadingSpinner, Icon, PageHeader } from '../../../../components/common';
import { electionService } from '../../../../services';
import { useAuth } from '../../../../hooks/useAuth';
import { formatDate, getElectionStatus } from '../../../../utils/formatters';
import '../../styles/admin-elections.css';

const getStatusBadgeModifier = (status) => {
  switch (status?.label) {
    case 'Active':
      return 'admin-election-status--active';
    case 'Upcoming':
      return 'admin-election-status--upcoming';
    case 'Paused':
      return 'admin-election-status--paused';
    case 'Inactive':
      return 'admin-election-status--inactive';
    case 'Finished':
      return 'admin-election-status--finished';
    default:
      if (status?.variant === 'success') return 'admin-election-status--active';
      if (status?.variant === 'info') return 'admin-election-status--upcoming';
      if (status?.variant === 'warning') return 'admin-election-status--paused';
      return 'admin-election-status--neutral';
  }
};

const ElectionManagementPage = () => {
  const { isAdmin, isStaffOrAdmin } = useAuth();
  const [elections, setElections] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busyElectionId, setBusyElectionId] = useState(null);
  const [filter, setFilter] = useState('all'); // all, active, upcoming, finished
  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    fetchElections();
  }, [filter]);

  const fetchElections = async () => {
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
  };

  const filteredElections = useMemo(() => {
    if (!searchQuery.trim()) return elections;
    const q = searchQuery.toLowerCase().trim();
    return elections.filter((e) => {
      const title = (e.title || '').toLowerCase();
      const desc = (e.description || '').toLowerCase();
      const dept = (e.allowed_department_code || '').toLowerCase();
      return title.includes(q) || desc.includes(q) || dept.includes(q);
    });
  }, [elections, searchQuery]);

  const handleDeleteElection = async (election) => {
    if (
      !window.confirm(
        `Delete “${election.title}”? This removes the election and related links. This cannot be undone.`
      )
    ) {
      return;
    }
    setBusyElectionId(election.id);
    try {
      await electionService.delete(election.id);
      await fetchElections();
    } catch (err) {
      console.error(err);
      alert(err.response?.data?.detail || 'Only superusers can delete elections.');
    } finally {
      setBusyElectionId(null);
    }
  };

  const handlePauseElection = async (election) => {
    if (!window.confirm(`Pause voting for “${election.title}”? Students cannot vote until you resume.`)) {
      return;
    }
    setBusyElectionId(election.id);
    try {
      await electionService.pause(election.id);
      await fetchElections();
    } catch (err) {
      console.error(err);
      alert(err.response?.data?.detail || 'Failed to pause election.');
    } finally {
      setBusyElectionId(null);
    }
  };

  const handleResumeElection = async (election) => {
    setBusyElectionId(election.id);
    try {
      await electionService.resume(election.id);
      await fetchElections();
    } catch (err) {
      console.error(err);
      alert(err.response?.data?.detail || 'Failed to resume election.');
    } finally {
      setBusyElectionId(null);
    }
  };

  if (loading) {
    return <LoadingSpinner fullScreen text="Loading elections..." />;
  }

  const filterButtons = [
    { key: 'all', label: 'All Elections', icon: 'calendar' },
    { key: 'active', label: 'Active', icon: 'checkCircle' },
    { key: 'upcoming', label: 'Upcoming', icon: 'clock' },
    { key: 'finished', label: 'Finished', icon: 'trendingUp' }
  ];

  return (
    <Container>
      <div className="admin-elections-page">
        <PageHeader
          title="Elections"
          subtitle="Schedule ballots, attach positions and parties, and monitor voting from one place."
          icon={<Icon name="calendar" size={22} />}
          actions={
            <>
              <Link to="/admin" className="btn btn-secondary btn-sm">
                Back to Dashboard
              </Link>
              <Link to="/admin/elections/create" className="btn btn-primary btn-sm">
                <Icon name="plus" size={16} />
                Create Election
              </Link>
            </>
          }
        />

        <nav className="admin-elections-subnav" aria-label="Election admin sections">
          <Link
            to="/admin/elections"
            className="admin-elections-subnav-tab active"
            aria-current="page"
          >
            Elections
          </Link>
          <Link to="/admin/parties" className="admin-elections-subnav-tab">
            Parties
          </Link>
          <Link to="/admin/positions" className="admin-elections-subnav-tab">
            Positions
          </Link>
        </nav>

        {/* Toolbar with Search and Filter Tabs */}
        <div className="admin-elections-toolbar">
          <div className="admin-elections-search">
            <Icon name="search" size={16} className="admin-elections-search-icon" aria-hidden="true" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search elections by title or department..."
              aria-label="Search elections"
              className="admin-elections-search-input"
            />
            {searchQuery && (
              <button
                type="button"
                className="admin-elections-search-clear"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
              >
                ×
              </button>
            )}
          </div>

          <div className="admin-elections-filters" role="group" aria-label="Filter elections">
            {filterButtons.map(btn => (
              <button
                key={btn.key}
                type="button"
                onClick={() => setFilter(btn.key)}
                aria-pressed={filter === btn.key}
                className={`admin-elections-filter-btn ${filter === btn.key ? 'active' : ''}`}
              >
                <Icon name={btn.icon} size={15} />
                {btn.label}
              </button>
            ))}
          </div>
        </div>

        {/* Elections Grid */}
        {filteredElections.length > 0 ? (
          <div className="admin-elections-grid">
            {filteredElections.map(election => {
              const status = getElectionStatus(election);
              const statusModifier = getStatusBadgeModifier(status);

              return (
                <article key={election.id} className="admin-election-card">
                  <div className="admin-election-card-header">
                    <div className="admin-election-card-heading">
                      <div className="admin-election-title-row">
                        <h2 className="admin-election-title">{election.title}</h2>
                        {election.election_type === 'university' ? (
                          <span className="admin-election-type-badge admin-election-type-badge--usc">
                            USC
                          </span>
                        ) : (
                          <span className="admin-election-type-badge admin-election-type-badge--dept">
                            {election.allowed_department_code || 'Dept'}
                          </span>
                        )}
                      </div>
                      {election.description && (
                        <p className="admin-election-description">
                          {election.description.substring(0, 60)}
                          {election.description.length > 60 ? '...' : ''}
                        </p>
                      )}
                    </div>
                    <span className={`admin-election-status ${statusModifier}`}>
                      {status.label}
                    </span>
                  </div>

                  <div className="admin-election-schedule">
                    <div className="admin-election-schedule-row">
                      <span className="admin-election-schedule-label">
                        <Icon name="clock" size={14} />
                        Start
                      </span>
                      <span className="admin-election-schedule-value font-mono-tabular">
                        {formatDate(election.start_date, 'datetime')}
                      </span>
                    </div>
                    <div className="admin-election-schedule-row">
                      <span className="admin-election-schedule-label">
                        <Icon name="calendar" size={14} />
                        End
                      </span>
                      <span className="admin-election-schedule-value font-mono-tabular">
                        {formatDate(election.end_date, 'datetime')}
                      </span>
                    </div>
                  </div>

                  <div className="admin-election-metrics">
                    <span className="admin-election-metric-chip admin-election-metric-chip--votes">
                      <Icon name="checkCircle" size={14} />
                      <strong className="font-mono-tabular">{election.total_votes || 0}</strong> Votes
                    </span>
                    <span className="admin-election-metric-chip">
                      <Icon name="users" size={14} />
                      <strong className="font-mono-tabular">{election.total_positions || 0}</strong> Positions
                    </span>
                  </div>

                  <div className="admin-election-actions">
                    <Link
                      to={`/elections/${election.id}`}
                      className="btn btn-secondary btn-sm"
                    >
                      <Icon name="eye" size={14} />
                      View
                    </Link>
                    <Link
                      to={`/admin/elections/${election.id}/edit`}
                      className="btn btn-secondary btn-sm"
                    >
                      <Icon name="edit" size={14} />
                      Edit
                    </Link>
                    <Link
                      to={`/results/${election.id}`}
                      className="btn btn-secondary btn-sm"
                    >
                      <Icon name="barChart" size={14} />
                      Results
                    </Link>
                    {isStaffOrAdmin && !election.is_finished && !election.is_paused && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={busyElectionId === election.id}
                        onClick={() => handlePauseElection(election)}
                        title="Temporarily stop voting (e.g. technical issue)"
                      >
                        <Icon name="pause" size={14} />
                        Pause
                      </button>
                    )}
                    {isStaffOrAdmin && election.is_paused && !election.is_finished && (
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={busyElectionId === election.id}
                        onClick={() => handleResumeElection(election)}
                      >
                        <Icon name="play" size={14} />
                        Resume
                      </button>
                    )}
                    {isAdmin && (
                      <button
                        type="button"
                        className="btn btn-destructive-soft btn-sm"
                        disabled={busyElectionId === election.id}
                        onClick={() => handleDeleteElection(election)}
                      >
                        <Icon name="trash" size={14} />
                        Delete
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <div className="admin-elections-empty">
            <div className="admin-elections-empty-icon" aria-hidden="true">
              <Icon name="calendar" size={28} />
            </div>
            <h2 className="admin-elections-empty-title">
              {searchQuery
                ? `No elections matching "${searchQuery}"`
                : filter === 'all'
                ? 'No elections yet'
                : `No ${filter} elections`}
            </h2>
            <p className="admin-elections-empty-text">
              {searchQuery
                ? 'Try adjusting your search terms or clear the search filter.'
                : filter === 'all'
                ? 'Create an election to open nominations, voting, and results.'
                : 'Try another filter or create a new election.'}
            </p>
            <Link to="/admin/elections/create" className="btn btn-primary">
              <Icon name="plus" size={16} />
              Create Election
            </Link>
          </div>
        )}
      </div>
    </Container>
  );
};

export default ElectionManagementPage;
