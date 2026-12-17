/**
 * Temporary feature switches (superuser): exports, registration, optional Google sign-in, staff preview.
 * Password sign-in is always on; disabling Google greys out that option on Login.
 * Persists via PATCH /api/common/feature-flags/ (partial — only maintenance keys below).
 */

import React, { useEffect, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { Form } from 'react-bootstrap';
import { Container } from '../../../../components/layout';
import { Button, Icon, LoadingSpinner, PageHeader, ToastNotification } from '../../../../components/common';
import systemService, { DEFAULT_FEATURE_FLAGS } from '../../../../services/systemService';
import { useAuth } from '../../../../hooks/useAuth';
import { useBranding } from '../../../../hooks/useBranding';
import '../../styles/admin-system.css';

/** Persisted toggles — password login is never disabled; Google can be switched off below. */
const MAINTENANCE_FLAG_KEYS = [
  'data_export',
  'user_registration',
  'google_login',
  'staff_preview_disabled_features',
];

const TOGGLE_ROWS = [
  {
    key: 'data_export',
    label: 'Data export',
    caption: 'PDF exports on the admin Data Export page (staff).',
  },
  {
    key: 'user_registration',
    label: 'Public registration',
    caption: 'Hides /register and bars new account sign-ups. Username/password sign-in stays available.',
  },
  {
    key: 'google_login',
    label: 'Google sign-in',
    caption:
      'When OFF, “Continue with Google” on Login is shown grayed out and cannot be used.',
  },
  {
    key: 'staff_preview_disabled_features',
    label: 'Staff preview for disabled items',
    caption:
      'When ON, disabled admin links stay visible (grayed) for staff until you turn features back on.',
  },
];

const MaintenanceFeaturesPage = () => {
  const { isAdmin } = useAuth();
  const { feature_flags: featureFlags, loading: brandingLoading, refreshBranding } = useBranding();
  const [draft, setDraft] = useState(() => ({ ...DEFAULT_FEATURE_FLAGS }));
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState(null);
  const [errorDetail, setErrorDetail] = useState(null);

  useEffect(() => {
    if (brandingLoading) {
      return;
    }
    setDraft({ ...DEFAULT_FEATURE_FLAGS, ...(featureFlags || {}) });
  }, [featureFlags, brandingLoading]);

  if (!isAdmin) {
    return <Navigate to="/" replace />;
  }

  if (brandingLoading) {
    return <LoadingSpinner fullScreen text="Loading settings..." />;
  }

  const toggleKey = (key, nextChecked) => {
    setDraft((previous) => ({ ...previous, [key]: nextChecked }));
  };

  const handleSave = async (event) => {
    event.preventDefault();
    setSubmitting(true);
    setMessage(null);
    setErrorDetail(null);

    try {
      const patchPayload = MAINTENANCE_FLAG_KEYS.reduce((accumulator, flagKey) => {
        accumulator[flagKey] = draft[flagKey] !== false;
        return accumulator;
      }, {});
      await systemService.patchFeatureFlags(patchPayload);
      setMessage('Feature availability updated.');
      await refreshBranding();
    } catch (error) {
      const responseData = error?.response?.data;
      let detail =
        typeof responseData?.detail === 'string'
          ? responseData.detail
          : '';
      if (typeof responseData === 'object' && responseData) {
        const combined = Object.values(responseData)
          .flat()
          .filter((item) => typeof item === 'string')
          .join(' ');
        if (combined.length > 0) {
          detail = combined;
        }
      }
      if (!detail) {
        detail = error?.message || 'Could not save feature flags.';
      }
      setErrorDetail(detail);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Container>
      <div className="admin-system-page admin-maintenance-page">
        <PageHeader
          title="Feature Availability"
          subtitle="Turn registration, Google sign-in, or staff-only exports off during incidents — password sign-in always stays available."
          icon={<Icon name="settings" size={22} />}
          actions={
            <Link to="/admin" className="btn btn-secondary btn-sm">
              Back to Dashboard
            </Link>
          }
        />

        <ToastNotification
          show={Boolean(message)}
          message={message}
          variant="success"
          onClose={() => setMessage(null)}
        />

        <ToastNotification
          show={Boolean(errorDetail)}
          message={errorDetail}
          variant="danger"
          delay={5000}
          onClose={() => setErrorDetail(null)}
        />

        <Form className="admin-system-card admin-maintenance-form" onSubmit={handleSave}>
          <div className="admin-maintenance-list">
            {TOGGLE_ROWS.map((item) => (
              <div key={item.key} className="admin-maintenance-row">
                <Form.Check
                  type="switch"
                  id={`maintenance-flag-${item.key}`}
                  className="admin-maintenance-switch"
                  checked={draft[item.key] !== false}
                  onChange={(event) => toggleKey(item.key, event.target.checked)}
                  label={item.label}
                />
                <p className="admin-maintenance-caption">{item.caption}</p>
              </div>
            ))}
          </div>

          <div className="admin-maintenance-actions">
            <Button type="submit" variant="primary" loading={submitting}>
              {submitting ? 'Saving…' : 'Save changes'}
            </Button>
          </div>
        </Form>
      </div>
    </Container>
  );
};

export default MaintenanceFeaturesPage;
