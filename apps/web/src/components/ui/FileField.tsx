import React, { useId, useRef } from 'react';
import { FileText, UploadCloud, X } from 'lucide-react';
import { fileSizeLabel } from '../../utils/format.js';

interface FileFieldProps {
  label: string;
  help?: string;
  accept?: string;
  file: File | null;
  onChange: (file: File | null) => void;
  error?: string | null;
  required?: boolean;
  /** Announce the error as a live alert (turn off when a form-level error summary announces it). */
  announceError?: boolean;
}

/** Accessible file picker with name/size display and inline validation message. */
export const FileField: React.FC<FileFieldProps> = ({
  label,
  help,
  accept,
  file,
  onChange,
  error,
  required,
  announceError = true,
}) => {
  const id = useId();
  const ref = useRef<HTMLInputElement>(null);
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-xs font-semibold text-slate-700">
        {label}
        {required ? (
          <span className="text-danger-600" aria-hidden="true">
            {' '}
            *
          </span>
        ) : null}
      </label>
      <div
        className={`flex items-center gap-3 rounded-lg border bg-white p-3 ${error ? 'border-danger-400' : 'border-slate-300'}`}
      >
        {file ? (
          <FileText className="h-5 w-5 shrink-0 text-accent-600" aria-hidden="true" />
        ) : (
          <UploadCloud className="h-5 w-5 shrink-0 text-slate-500" aria-hidden="true" />
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-slate-800">
            {file ? file.name : 'No file selected'}
          </p>
          {file ? (
            <p className="text-[11px] text-slate-500">{fileSizeLabel(file.size)}</p>
          ) : help ? (
            <p className="text-[11px] text-slate-500">{help}</p>
          ) : null}
        </div>
        {file ? (
          <button
            type="button"
            onClick={() => {
              onChange(null);
              if (ref.current) ref.current.value = '';
            }}
            aria-label={`Remove ${label}`}
            className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        ) : null}
        <button
          type="button"
          onClick={() => ref.current?.click()}
          className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
        >
          {file ? 'Replace' : 'Choose file'}
        </button>
        <input
          id={id}
          ref={ref}
          type="file"
          accept={accept}
          className="sr-only"
          onChange={(e) => onChange(e.target.files?.[0] ?? null)}
        />
      </div>
      {error ? (
        <p
          role={announceError ? 'alert' : undefined}
          className="text-[11px] font-medium text-danger-700"
        >
          {error}
        </p>
      ) : null}
    </div>
  );
};
