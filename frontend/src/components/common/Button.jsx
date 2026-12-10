/**
 * Button Component
 * Reusable button backed by unified token-driven CSS classes
 */

import React from 'react';

const VALID_VARIANTS = new Set([
  'primary',
  'secondary',
  'success',
  'danger',
  'warning',
  'info',
  'link',
  'outline-primary',
  'outline-secondary',
  'outline-danger',
  'dark',
]);

const SIZE_CLASSES = {
  sm: 'btn-sm',
  md: '',
  lg: 'btn-lg',
};

const Button = ({
  children,
  variant = 'primary',
  size = 'md',
  type = 'button',
  disabled = false,
  loading = false,
  fullWidth = false,
  icon = null,
  onClick,
  className = '',
  style,
  ...props
}) => {
  const variantClass =
    variant === 'outline'
      ? 'btn-outline-primary'
      : VALID_VARIANTS.has(variant)
        ? `btn-${variant}`
        : 'btn-primary';

  const sizeClass = SIZE_CLASSES[size] || '';

  const buttonClasses = [
    'btn',
    variantClass,
    sizeClass,
    fullWidth ? 'w-100' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <button
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      onClick={onClick}
      className={buttonClasses}
      style={style}
      {...props}
    >
      {loading && <span className="btn-spinner" aria-hidden="true" />}
      {icon && !loading && icon}
      {children}
    </button>
  );
};

export default Button;

