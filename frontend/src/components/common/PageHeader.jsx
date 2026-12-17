/**
 * PageHeader Component
 * Shared page header with optional breadcrumb, icon, subtitle, and action slot
 */

import React from 'react';

const PageHeader = ({
  title,
  subtitle = null,
  icon = null,
  actions = null,
  breadcrumb = null,
  className = '',
}) => {
  const headerClasses = ['app-page-header', className].filter(Boolean).join(' ');

  return (
    <header className={headerClasses}>
      <div className="app-page-header-main">
        {breadcrumb && <div className="app-page-header-breadcrumb">{breadcrumb}</div>}
        <div className="app-page-header-heading">
          {icon && (
            <div className="app-page-header-icon" aria-hidden="true">
              {icon}
            </div>
          )}
          <div className="app-page-header-text">
            <h1 className="app-page-header-title">{title}</h1>
            {subtitle && <p className="app-page-header-subtitle">{subtitle}</p>}
          </div>
        </div>
      </div>
      {actions && <div className="app-page-header-actions">{actions}</div>}
    </header>
  );
};

export default PageHeader;
