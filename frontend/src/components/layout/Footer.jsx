/**
 * Footer Component
 * Material 3 tonal site footer with institutional branding and navigation
 */

import React from 'react';
import { Link } from 'react-router-dom';
import { useBranding } from '../../hooks/useBranding';
import { useAuth } from '../../hooks/useAuth';
import { Icon } from '../common';

const Footer = () => {
  const currentYear = new Date().getFullYear();
  const branding = useBranding();
  const { isAdmin } = useAuth();
  const institutionLabel = branding.institution_acronym || branding.institution_full_name;

  return (
    <footer className="footer">
      <div className="container">
        <div className="footer-content">
          <div className="footer-grid">
            <div className="footer-col footer-brand">
              <div className="footer-brand-row">
                <span className="footer-brand-icon" aria-hidden="true">
                  <Icon name="vote" size={16} />
                </span>
                <div className="footer-brand-name">
                  {branding.app_name || 'E-Botar'}
                </div>
              </div>
              <p className="footer-tagline">
                {branding.tagline || 'Empowering democratic decision-making through secure and transparent voting systems.'}
              </p>
            </div>

            <div className="footer-col">
              <h2 className="footer-heading">Quick Links</h2>
              <ul className="footer-links">
                <li>
                  <Link to="/">Home</Link>
                </li>
                <li>
                  <Link to="/elections">Elections</Link>
                </li>
                <li>
                  <Link to="/candidates">Candidates</Link>
                </li>
                <li>
                  <Link to="/verify-receipt">Verify Receipt</Link>
                </li>
                {isAdmin && (
                  <li>
                    <Link to="/admin">Admin Panel</Link>
                  </li>
                )}
              </ul>
            </div>

            <div className="footer-col">
              <h2 className="footer-heading">About</h2>
              <p className="footer-about-text">
                A comprehensive electronic voting platform designed for{' '}
                {branding.institution_full_name || 'educational institutions'} and transparent student governance.
              </p>
            </div>
          </div>

          <div className="footer-bottom">
            <p className="footer-copyright">
              &copy; {currentYear} {branding.app_name || 'E-Botar'} Voting System. All rights reserved.
            </p>
            {institutionLabel && (
              <span className="footer-institution-badge font-mono-tabular">
                {institutionLabel}
              </span>
            )}
          </div>
        </div>
      </div>
    </footer>
  );
};

export default Footer;

