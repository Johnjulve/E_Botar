/**
 * AdminDashboardPage
 * Main admin dashboard with overview statistics
 */

import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { Container } from '../../../../components/layout';
import { Icon, LoadingSpinner, PageHeader } from '../../../../components/common';
import { electionService, candidateService, authService } from '../../../../services';
import { formatNumber } from '../../../../utils/formatters';
import '../../styles/admin-dashboard.css';

const dashboardMetrics = [
  { key: 'totalElections', label: 'Total Elections', icon: 'calendar' },
  { key: 'activeElections', label: 'Active Elections', icon: 'checkCircle' },
  { key: 'totalCandidates', label: 'Candidates', icon: 'users' },
  { key: 'pendingApplications', label: 'Pending Applications', icon: 'clock' },
  { key: 'totalVotes', label: 'Total Votes', icon: 'vote' },
  { key: 'totalUsers', label: 'Registered Users', icon: 'userCheck' },
];

const AdminDashboardPage = () => {
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [stats, setStats] = useState({
    totalElections: 0,
    activeElections: 0,
    totalCandidates: 0,
    pendingApplications: 0,
    totalVotes: 0,
    totalUsers: 0
  });
  const [recentElections, setRecentElections] = useState([]);
  const [pendingApplications, setPendingApplications] = useState([]);

  useEffect(() => {
    let isCurrent = true;

    const fetchDashboardData = async () => {
      try {
        const [
          electionsRes,
          activeRes,
          candidatesRes,
          applicationsRes,
          userCountRes
        ] = await Promise.all([
          electionService.getAll(),
          electionService.getActive(),
          candidateService.getAll(),
          candidateService.getPendingApplications(),
          authService.getUserCount()
        ]);

        if (!isCurrent) return;

        const elections = electionsRes.data || [];
        const active = activeRes.data || [];
        const candidates = candidatesRes.data || [];
        const applications = applicationsRes.data || [];
        const userCounts = userCountRes.data || {};
        const totalVotes = elections.reduce((sum, e) => sum + (e.total_votes || 0), 0);

        setStats({
          totalElections: elections.length,
          activeElections: active.length,
          totalCandidates: candidates.length,
          pendingApplications: applications.length,
          totalVotes,
          totalUsers: userCounts.total_users || 0
        });
        setRecentElections(elections.slice(0, 5));
        setPendingApplications(applications.slice(0, 5));
      } catch (error) {
        if (isCurrent) {
          console.error('Error fetching dashboard data:', error);
          setLoadFailed(true);
        }
      } finally {
        if (isCurrent) setLoading(false);
      }
    };

    fetchDashboardData();
    return () => {
      isCurrent = false;
    };
  }, []);

  if (loading) {
    return <LoadingSpinner fullScreen text="Loading admin dashboard..." />;
  }

  return (
    <Container>
      <div className="admin-dashboard">
        <PageHeader
          title="Admin Dashboard"
          icon={<Icon name="chart" size={22} />}
          actions={(
            <Link to="/admin/elections/create" className="admin-dashboard-link admin-dashboard-link-primary">
              <Icon name="plus" size={18} />
              Create Election
            </Link>
          )}
        />

        {loadFailed ? (
          <p className="admin-dashboard-unavailable" role="alert">
            Dashboard totals, recent elections, and pending applications could not be loaded.
          </p>
        ) : (
          <section className="admin-dashboard-section" aria-labelledby="admin-dashboard-overview">
            <h2 id="admin-dashboard-overview">Overview</h2>
            <dl className="admin-dashboard-metrics">
              {dashboardMetrics.map(({ key, label, icon }) => (
                <div key={key} className="admin-dashboard-metric">
                  <dt>
                    <span className="admin-dashboard-metric-icon"><Icon name={icon} size={18} /></span>
                    {label}
                  </dt>
                  <dd>{formatNumber(stats[key])}</dd>
                </div>
              ))}
            </dl>
          </section>
        )}

        <section className="admin-dashboard-panel" aria-labelledby="admin-dashboard-actions">
          <h2 id="admin-dashboard-actions">Quick Actions</h2>
          <div className="admin-dashboard-actions">
            <Link to="/admin/applications" className="admin-dashboard-link">
              <Icon name="tasks" size={18} />
              <span>Review Applications{!loadFailed && ` (${formatNumber(stats.pendingApplications)})`}</span>
            </Link>
            <Link to="/admin/elections" className="admin-dashboard-link">
              <Icon name="calendar" size={18} />
              Manage Elections
            </Link>
            <Link to="/admin/users" className="admin-dashboard-link">
              <Icon name="users" size={18} />
              Manage Users
            </Link>
            <Link to="/admin/logs" className="admin-dashboard-link">
              <Icon name="activity" size={18} />
              System Logs
            </Link>
            <Link to="/admin/programs" className="admin-dashboard-link">
              <Icon name="building" size={18} />
              Manage Programs
            </Link>
          </div>
        </section>

        {!loadFailed && (
          <div className="admin-dashboard-activity">
            <section className="admin-dashboard-panel" aria-labelledby="admin-dashboard-elections">
              <div className="admin-dashboard-panel-header">
                <h2 id="admin-dashboard-elections">Recent Elections</h2>
                <Link to="/admin/elections" className="admin-dashboard-link">View All Elections</Link>
              </div>

              {recentElections.length > 0 ? (
                <ul className="admin-dashboard-list" role="list">
                  {recentElections.map(election => (
                    <li key={election.id} className="admin-dashboard-row">
                      <div>
                        <strong>{election.title}</strong>
                        <p>{election.total_votes || 0} votes</p>
                      </div>
                      <span className={`admin-dashboard-status${election.is_active_now ? ' active' : ''}`}>
                        {election.is_active_now ? 'Active' : 'Inactive'}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="admin-dashboard-empty">No elections yet.</p>
              )}
            </section>

            <section className="admin-dashboard-panel" aria-labelledby="admin-dashboard-applications">
              <div className="admin-dashboard-panel-header">
                <h2 id="admin-dashboard-applications">Pending Applications</h2>
                <Link to="/admin/applications" className="admin-dashboard-link">Review All Applications</Link>
              </div>

              {pendingApplications.length > 0 ? (
                <ul className="admin-dashboard-list" role="list">
                  {pendingApplications.map(app => {
                    const applicantName = [app.user?.first_name, app.user?.last_name].filter(Boolean).join(' ');

                    return (
                      <li key={app.id} className="admin-dashboard-row">
                        <div>
                          <strong>{applicantName}</strong>
                          <p>{app.position?.name} - {app.election?.title}</p>
                        </div>
                        <Link
                          to={`/admin/applications/${app.id}`}
                          className="admin-dashboard-link admin-dashboard-review-link"
                          aria-label={applicantName ? `Review application from ${applicantName}` : `Review application ${app.id}`}
                        >
                          Review
                          <Icon name="arrowRight" size={16} />
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="admin-dashboard-empty">No pending applications.</p>
              )}
            </section>
          </div>
        )}
      </div>
    </Container>
  );
};

export default AdminDashboardPage;

