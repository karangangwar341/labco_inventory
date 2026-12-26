import React from 'react';

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'destructive' | 'quiet' | 'danger' | 'ghost' | 'warning' | 'success';
  size?: 'sm' | 'md' | 'lg';
  isLoading?: boolean;
  loadingText?: string;
  isSuccess?: boolean;
  successText?: string;
}

export function Button({
  children,
  variant = 'primary',
  size = 'md',
  isLoading = false,
  loadingText = 'Working...',
  isSuccess = false,
  successText = 'Done',
  className = '',
  disabled,
  type = 'button',
  ...props
}: ButtonProps) {
  const baseStyles =
    'inline-flex items-center justify-center font-medium rounded-lg transition-all duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] select-none disabled:opacity-50 disabled:cursor-not-allowed disabled:transform-none active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 cursor-pointer';

  const sizeStyles = {
    sm: 'px-3 py-1.5 text-xs gap-1.5 font-medium min-h-[32px]',
    md: 'px-4 py-2 text-[13px] gap-2 font-medium min-h-[38px]',
    lg: 'px-5 py-2.5 text-sm gap-2 font-semibold min-h-[44px]',
  };

  let variantClasses = '';
  const effectiveVariant = isSuccess ? 'success' : variant;
  switch (effectiveVariant) {
    case 'secondary':
      variantClasses =
        'bg-white hover:bg-slate-50 text-slate-700 border border-slate-200/90 shadow-xs hover:border-slate-300 hover:shadow-sm focus-visible:ring-blue-500/30';
      break;
    case 'destructive':
    case 'danger':
      variantClasses =
        'bg-red-600 hover:bg-red-700 text-white shadow-xs hover:shadow-sm focus-visible:ring-red-500/40 border border-transparent';
      break;
    case 'quiet':
    case 'ghost':
      variantClasses =
        'bg-transparent hover:bg-slate-100 text-slate-600 hover:text-slate-900 focus-visible:ring-blue-500/30';
      break;
    case 'warning':
      variantClasses =
        'bg-amber-600 hover:bg-amber-700 text-white shadow-xs hover:shadow-sm focus-visible:ring-amber-500/40 border border-transparent';
      break;
    case 'success':
      variantClasses =
        'bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs hover:shadow-sm focus-visible:ring-emerald-500/40 border border-transparent';
      break;
    case 'primary':
    default:
      variantClasses =
        'bg-blue-600 hover:bg-blue-700 text-white shadow-xs hover:shadow-sm shadow-blue-500/10 focus-visible:ring-blue-500/40 border border-transparent';
      break;
  }

  return (
    <button
      type={type}
      disabled={disabled || isLoading}
      aria-busy={isLoading || undefined}
      className={`${baseStyles} ${sizeStyles[size]} ${variantClasses} ${className}`}
      {...props}
    >
      {isLoading ? (
        <span className="inline-flex items-center gap-1.5 animate-fade-in">
          <svg
            className="animate-spin h-3.5 w-3.5 text-current shrink-0"
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
          >
            <circle
              className="opacity-25"
              cx="12"
              cy="12"
              r="10"
              stroke="currentColor"
              strokeWidth="4"
            />
            <path
              className="opacity-75"
              fill="currentColor"
              d="M4 12a8 8 0 018-8v8H4z"
            />
          </svg>
          <span>{loadingText}</span>
        </span>
      ) : isSuccess ? (
        <span className="inline-flex items-center gap-1.5 animate-check-pop">
          <svg
            className="h-3.5 w-3.5 shrink-0"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={2.75}
            aria-hidden="true"
          >
            <path
              className="animate-check-draw"
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M5 13l4 4L19 7"
            />
          </svg>
          <span>{successText}</span>
        </span>
      ) : (
        children
      )}
    </button>
  );
}

export default Button;
