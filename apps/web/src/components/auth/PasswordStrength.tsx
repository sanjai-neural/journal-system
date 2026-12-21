import React from 'react';
import { Check, X } from 'lucide-react';

interface PasswordCriteria {
  label: string;
  met: boolean;
}

interface PasswordStrengthProps {
  password: string;
}

export const PasswordStrength: React.FC<PasswordStrengthProps> = ({ password }) => {
  const criteria: PasswordCriteria[] = [
    { label: 'Minimum 12 characters', met: password.length >= 12 },
    { label: 'At least one uppercase letter (A-Z)', met: /[A-Z]/.test(password) },
    { label: 'At least one lowercase letter (a-z)', met: /[a-z]/.test(password) },
    { label: 'At least one number (0-9)', met: /[0-9]/.test(password) },
    { label: 'At least one special symbol (!@#$%^&*)', met: /[^A-Za-z0-9]/.test(password) },
  ];

  const metCount = criteria.filter((c) => c.met).length;

  const getStrengthLabel = (): string => {
    if (metCount === 5) return 'Very Strong';
    if (metCount >= 4) return 'Strong';
    if (metCount >= 3) return 'Moderate';
    return 'Weak';
  };

  const getStrengthColor = (): string => {
    if (metCount === 5) return 'bg-success-600';
    if (metCount >= 4) return 'bg-teal-600';
    if (metCount >= 3) return 'bg-amber-500';
    return 'bg-danger-500';
  };

  return (
    <div className="space-y-3 mt-2" aria-label="Password complexity requirements">
      {/* Strength Bar */}
      <div className="space-y-1">
        <div className="flex justify-between text-xs text-academic-secondary">
          <span>Security Strength:</span>
          <span className="font-semibold">{getStrengthLabel()}</span>
        </div>
        <div className="h-1.5 w-full bg-slate-200 rounded-full overflow-hidden flex gap-1">
          {[1, 2, 3, 4, 5].map((level) => (
            <div
              key={level}
              className={`h-full flex-1 transition-all duration-300 ${
                level <= metCount ? getStrengthColor() : 'bg-transparent'
              }`}
            />
          ))}
        </div>
      </div>

      {/* Criteria Checklist */}
      <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs text-academic-secondary">
        {criteria.map((c, index) => (
          <li key={index} className="flex items-center gap-1.5">
            {c.met ? (
              <Check className="w-3.5 h-3.5 text-success-600 shrink-0" aria-label="Met" />
            ) : (
              <X className="w-3.5 h-3.5 text-slate-500 shrink-0" aria-label="Not met" />
            )}
            <span className={c.met ? 'text-slate-800 font-medium' : 'text-slate-500'}>
              {c.label}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
};
