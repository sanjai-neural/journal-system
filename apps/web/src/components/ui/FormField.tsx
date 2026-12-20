import React, { useId } from 'react';

interface FieldShellProps {
  label: string;
  error?: string | null;
  help?: string;
  required?: boolean;
  htmlFor: string;
  children: React.ReactNode;
  className?: string;
  /** Announce the error as a live alert. Turn off when a form-level error summary already announces it. */
  announceError?: boolean;
}

export const FieldShell: React.FC<FieldShellProps> = ({
  label,
  error,
  help,
  required,
  htmlFor,
  children,
  className = '',
  announceError = true,
}) => (
  <div className={`space-y-1 ${className}`}>
    <label htmlFor={htmlFor} className="block text-xs font-semibold text-slate-700">
      {label}
      {required ? (
        <span className="text-danger-600" aria-hidden="true">
          {' '}
          *
        </span>
      ) : null}
    </label>
    {children}
    {help && !error ? (
      <p id={`${htmlFor}-help`} className="text-[11px] text-slate-500">
        {help}
      </p>
    ) : null}
    {error ? (
      <p
        id={`${htmlFor}-error`}
        role={announceError ? 'alert' : undefined}
        className="text-[11px] font-medium text-danger-700"
      >
        {error}
      </p>
    ) : null}
  </div>
);

const controlClasses = (hasError: boolean) =>
  `block w-full rounded-lg border bg-white px-3 text-sm text-slate-900 placeholder:text-slate-500 focus:outline-none focus:ring-2 disabled:bg-slate-50 disabled:text-slate-500 ${
    hasError ? 'border-danger-400 focus:ring-danger-300' : 'border-slate-300 focus:ring-accent-300'
  }`;
// 44px, the brief's touch-target minimum — single-line controls only; TextArea sizes by its `rows` prop.
const singleLineHeight = 'h-11';

interface CommonProps {
  label: string;
  error?: string | null;
  help?: string;
  containerClassName?: string;
  announceError?: boolean;
}

export const TextInput = React.forwardRef<
  HTMLInputElement,
  CommonProps & React.InputHTMLAttributes<HTMLInputElement>
>(function TextInput(
  { label, error, help, containerClassName, announceError, className = '', id, required, ...rest },
  ref,
) {
  const auto = useId();
  const inputId = id ?? auto;
  return (
    <FieldShell
      label={label}
      error={error}
      help={help}
      required={required}
      htmlFor={inputId}
      className={containerClassName}
      announceError={announceError}
    >
      <input
        ref={ref}
        id={inputId}
        required={required}
        aria-invalid={Boolean(error) || undefined}
        aria-describedby={error ? `${inputId}-error` : help ? `${inputId}-help` : undefined}
        className={`${controlClasses(Boolean(error))} ${singleLineHeight} ${className}`}
        {...rest}
      />
    </FieldShell>
  );
});

export const TextArea = React.forwardRef<
  HTMLTextAreaElement,
  CommonProps & React.TextareaHTMLAttributes<HTMLTextAreaElement> & { counter?: boolean }
>(function TextArea(
  {
    label,
    error,
    help,
    containerClassName,
    announceError,
    className = '',
    id,
    required,
    counter,
    value,
    maxLength,
    ...rest
  },
  ref,
) {
  const auto = useId();
  const inputId = id ?? auto;
  const length = typeof value === 'string' ? value.length : 0;
  return (
    <FieldShell
      label={label}
      error={error}
      help={help}
      required={required}
      htmlFor={inputId}
      className={containerClassName}
      announceError={announceError}
    >
      <textarea
        ref={ref}
        id={inputId}
        required={required}
        value={value}
        maxLength={maxLength}
        aria-invalid={Boolean(error) || undefined}
        aria-describedby={error ? `${inputId}-error` : help ? `${inputId}-help` : undefined}
        className={`${controlClasses(Boolean(error))} py-2 ${className}`}
        {...rest}
      />
      {counter && maxLength ? (
        <p className="text-right text-[10px] text-slate-500" aria-hidden="true">
          {length}/{maxLength}
        </p>
      ) : null}
    </FieldShell>
  );
});

export const SelectInput = React.forwardRef<
  HTMLSelectElement,
  CommonProps & React.SelectHTMLAttributes<HTMLSelectElement>
>(function SelectInput(
  {
    label,
    error,
    help,
    containerClassName,
    announceError,
    className = '',
    id,
    required,
    children,
    ...rest
  },
  ref,
) {
  const auto = useId();
  const inputId = id ?? auto;
  return (
    <FieldShell
      label={label}
      error={error}
      help={help}
      required={required}
      htmlFor={inputId}
      className={containerClassName}
      announceError={announceError}
    >
      <select
        ref={ref}
        id={inputId}
        required={required}
        aria-invalid={Boolean(error) || undefined}
        aria-describedby={error ? `${inputId}-error` : help ? `${inputId}-help` : undefined}
        className={`${controlClasses(Boolean(error))} ${singleLineHeight} ${className}`}
        {...rest}
      >
        {children}
      </select>
    </FieldShell>
  );
});

interface ToggleProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label: React.ReactNode;
  help?: string;
  error?: string | null;
  containerClassName?: string;
}

const toggleInputClasses = (hasError: boolean) =>
  `mt-0.5 h-5 w-5 border-slate-400 text-accent-600 focus:outline-none focus:ring-2 ${
    hasError ? 'border-danger-400 focus:ring-danger-300' : 'focus:ring-accent-300'
  }`;

/** A single checkbox with its label, help text and error — same field-shell conventions as TextInput. */
export const Checkbox = React.forwardRef<HTMLInputElement, ToggleProps>(function Checkbox(
  { label, help, error, containerClassName = '', className = '', id, ...rest },
  ref,
) {
  const auto = useId();
  const inputId = id ?? auto;
  return (
    <div className={containerClassName}>
      <label htmlFor={inputId} className="flex items-start gap-2 text-sm text-slate-800">
        <input
          ref={ref}
          type="checkbox"
          id={inputId}
          aria-invalid={Boolean(error) || undefined}
          aria-describedby={error ? `${inputId}-error` : help ? `${inputId}-help` : undefined}
          className={`rounded ${toggleInputClasses(Boolean(error))} ${className}`}
          {...rest}
        />
        <span>{label}</span>
      </label>
      {help && !error ? (
        <p id={`${inputId}-help`} className="ml-7 text-[11px] text-slate-500">
          {help}
        </p>
      ) : null}
      {error ? (
        <p
          id={`${inputId}-error`}
          role="alert"
          className="ml-7 text-[11px] font-medium text-danger-700"
        >
          {error}
        </p>
      ) : null}
    </div>
  );
});

/** A single radio input with its label — group several under one `name` and a `<fieldset>`/`<legend>`. */
export const Radio = React.forwardRef<HTMLInputElement, ToggleProps>(function Radio(
  { label, help, error, containerClassName = '', className = '', id, ...rest },
  ref,
) {
  const auto = useId();
  const inputId = id ?? auto;
  return (
    <div className={containerClassName}>
      <label htmlFor={inputId} className="flex items-start gap-2 text-sm text-slate-800">
        <input
          ref={ref}
          type="radio"
          id={inputId}
          aria-invalid={Boolean(error) || undefined}
          aria-describedby={error ? `${inputId}-error` : help ? `${inputId}-help` : undefined}
          className={`${toggleInputClasses(Boolean(error))} ${className}`}
          {...rest}
        />
        <span>{label}</span>
      </label>
      {help && !error ? (
        <p id={`${inputId}-help`} className="ml-7 text-[11px] text-slate-500">
          {help}
        </p>
      ) : null}
      {error ? (
        <p
          id={`${inputId}-error`}
          role="alert"
          className="ml-7 text-[11px] font-medium text-danger-700"
        >
          {error}
        </p>
      ) : null}
    </div>
  );
});
