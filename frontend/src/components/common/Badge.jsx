/**
 * Badge Component
 * Small status indicator or label supporting solid and soft token variants
 */

import React from 'react';

const VALID_VARIANTS = new Set([
  'primary',
  'secondary',
  'success',
  'danger',
  'warning',
  'info',
]);

const Badge = ({
  children,
  variant = 'secondary',
  pill = false,
  soft = false,
  className = '',
  ...props
}) => {
  const resolvedVariant = VALID_VARIANTS.has(variant) ? variant : 'secondary';
  const variantClass = soft
    ? `badge-soft-${resolvedVariant}`
    : `badge-${resolvedVariant}`;

  const badgeClasses = [
    'badge',
    variantClass,
    pill ? 'rounded-pill' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <span className={badgeClasses} {...props}>
      {children}
    </span>
  );
};

export default Badge;

