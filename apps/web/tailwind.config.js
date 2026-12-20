/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        // Redesign (docs/ui/DESIGN_SYSTEM.md, approved docs/ui/REDESIGN_PLAN.md stage 2): the brand frame.
        // Not aliased to an existing Tailwind family — 900 and 800 are the approved brief's own hex values
        // (Primary Navy / Navy Hover); the rest are generated steps toward white/black from that anchor.
        navy: {
          50: '#f5f6f7',
          100: '#e7e9eb',
          200: '#c9ced4',
          300: '#a2aab4',
          400: '#7b8695',
          500: '#5c697b',
          600: '#415065',
          700: '#2b3c54',
          800: '#16345b',
          900: '#0b1f3a',
          950: '#071426',
        },
        // The app's one action colour (buttons, links, focus rings). Was a bespoke blue; now Tailwind's own
        // `blue` scale, so accent-600/700 land exactly on the approved brief's Primary Action Blue (#2563eb)
        // and Action Hover (#1d4ed8), and accent-50 on its Subtle Blue Background (#eff6ff).
        accent: {
          50: '#eff6ff',
          100: '#dbeafe',
          200: '#bfdbfe',
          300: '#93c5fd',
          400: '#60a5fa',
          500: '#3b82f6',
          600: '#2563eb',
          700: '#1d4ed8',
          800: '#1e40af',
          900: '#1e3a8a',
          950: '#172554',
        },
        // Semantic aliases over Tailwind's own scales, so status colours read as what they mean
        // (`bg-success-50`) rather than an arbitrary palette name. `success` now follows `green`, landing
        // success-700 exactly on the brief's Success colour (#15803d); `warning` (`amber`) and `info`
        // (`sky`) already matched the brief and are unchanged.
        success: {
          50: '#f0fdf4',
          100: '#dcfce7',
          200: '#bbf7d0',
          300: '#86efac',
          400: '#4ade80',
          500: '#22c55e',
          600: '#16a34a',
          700: '#15803d',
          800: '#166534',
          900: '#14532d',
        },
        warning: {
          50: '#fffbeb',
          100: '#fef3c7',
          200: '#fde68a',
          300: '#fcd34d',
          400: '#fbbf24',
          500: '#f59e0b',
          600: '#d97706',
          700: '#b45309',
          800: '#92400e',
          900: '#78350f',
        },
        // `danger` now follows `red`, landing danger-600 exactly on the brief's Danger colour (#dc2626).
        danger: {
          50: '#fef2f2',
          100: '#fee2e2',
          200: '#fecaca',
          300: '#fca5a5',
          400: '#f87171',
          500: '#ef4444',
          600: '#dc2626',
          700: '#b91c1c',
          800: '#991b1b',
          900: '#7f1d1d',
        },
        info: {
          50: '#f0f9ff',
          100: '#e0f2fe',
          200: '#bae6fd',
          300: '#7dd3fc',
          400: '#38bdf8',
          500: '#0ea5e9',
          600: '#0284c7',
          700: '#0369a1',
          800: '#075985',
          900: '#0c4a6e',
        },
        academic: {
          primary: '#0f172a',
          secondary: '#334155',
          accent: '#1e3a8a',
          surface: '#f8fafc',
          border: '#e2e8f0',
        },
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', 'sans-serif'],
        serif: ['"Source Serif 4"', 'Georgia', 'serif'],
      },
      // Radius/shadow single-source-of-truth: these equal Tailwind's own defaults (0.25/0.375/0.5rem,
      // the default shadow scale) via the CSS variables in index.css. The redesign (docs/ui/DESIGN_SYSTEM.md)
      // keeps these values — only colours moved — so index.css is still the one place to change them.
      borderRadius: {
        DEFAULT: 'var(--radius)',
        md: 'var(--radius-md)',
        lg: 'var(--radius-lg)',
      },
      boxShadow: {
        sm: 'var(--shadow-sm)',
        DEFAULT: 'var(--shadow)',
        lg: 'var(--shadow-lg)',
      },
    },
  },
  plugins: [],
};
