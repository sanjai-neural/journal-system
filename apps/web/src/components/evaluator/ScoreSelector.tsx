import React from 'react';

export const SCORE_WORDS = ['Poor', 'Weak', 'Adequate', 'Good', 'Outstanding'];

interface ScoreSelectorProps {
  name: string;
  label: string;
  description?: string;
  value: number | null;
  onChange: (value: number) => void;
  error?: string | null;
  disabled?: boolean;
}

/** Accessible 1–5 radio scale. Each option announces its numeric value and meaning. */
export const ScoreSelector: React.FC<ScoreSelectorProps> = ({
  name,
  label,
  description,
  value,
  onChange,
  error,
  disabled,
}) => (
  <fieldset className="space-y-1.5" disabled={disabled}>
    <legend className="text-sm font-semibold text-slate-800">{label}</legend>
    {description ? <p className="text-[11px] text-slate-500">{description}</p> : null}
    <div role="radiogroup" aria-label={`${label} score`} className="grid grid-cols-5 gap-1.5">
      {[1, 2, 3, 4, 5].map((n) => {
        const checked = value === n;
        return (
          <label
            key={n}
            className={`flex min-w-0 cursor-pointer flex-col items-center rounded-lg border px-1.5 py-1.5 text-center transition-colors focus-within:ring-2 focus-within:ring-indigo-400 ${
              checked
                ? 'border-slate-900 bg-slate-900 text-white'
                : 'border-slate-300 bg-white text-slate-700 hover:border-slate-500'
            } ${disabled ? 'cursor-not-allowed opacity-60' : ''}`}
          >
            <input
              type="radio"
              name={name}
              value={n}
              checked={checked}
              onChange={() => onChange(n)}
              className="sr-only"
              aria-label={`${n} — ${SCORE_WORDS[n - 1]}`}
            />
            <span className="text-sm font-bold">{n}</span>
            <span className="w-full truncate text-[9px] uppercase tracking-wide opacity-80">
              {SCORE_WORDS[n - 1]}
            </span>
          </label>
        );
      })}
    </div>
    {error ? (
      <p role="alert" className="text-[11px] font-medium text-rose-600">
        {error}
      </p>
    ) : null}
  </fieldset>
);
