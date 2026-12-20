import React from 'react';
import { Loader2 } from 'lucide-react';

type Variant = 'primary' | 'secondary' | 'danger' | 'ghost' | 'success';
type Size = 'sm' | 'md';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  loading?: boolean;
  icon?: React.ReactNode;
}

// Redesign (docs/ui/DESIGN_SYSTEM.md): one primary action colour app-wide — the brief's Primary Action
// Blue (accent-600, Tailwind's own `blue` scale) — replacing the near-black that competed with the
// indigo/accent CTAs used elsewhere. Danger/success already read through the danger-*/success-* tokens, so
// their June-2026 redesign of those scales (now `red`/`green`) applies here with no class change.
const VARIANTS: Record<Variant, string> = {
  primary: 'bg-accent-600 text-white hover:bg-accent-700 border-accent-600',
  secondary: 'bg-white text-slate-700 hover:bg-slate-50 border-slate-300',
  danger: 'bg-danger-600 text-white hover:bg-danger-700 border-danger-600',
  success: 'bg-success-700 text-white hover:bg-success-800 border-success-700',
  ghost: 'bg-transparent text-slate-600 hover:bg-slate-100 border-transparent',
};

// 44px (`md`) meets the brief's touch-target range; 32px (`sm`) is for compact, dense contexts (table rows,
// inline actions) only.
const SIZES: Record<Size, string> = {
  sm: 'h-8 px-3 text-xs',
  md: 'h-11 px-4 text-sm',
};

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = 'primary',
    size = 'md',
    loading = false,
    icon,
    className = '',
    children,
    disabled,
    type = 'button',
    ...rest
  },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={`inline-flex items-center justify-center gap-1.5 rounded-lg border font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-50 ${VARIANTS[variant]} ${SIZES[size]} ${className}`}
      {...rest}
    >
      {loading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : icon}
      {children}
    </button>
  );
});
