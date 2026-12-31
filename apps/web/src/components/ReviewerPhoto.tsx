import React, { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { UserRound } from 'lucide-react';
import { apiDownload } from '../services/api-client.js';
import { FileField } from './ui/index.js';

export const MAX_PHOTO_BYTES = 2 * 1024 * 1024;
const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

/** Why this file cannot be used as a profile photo, or null. The server checks the content again. */
export function photoError(file: File): string | null {
  if (!PHOTO_TYPES.includes(file.type)) return 'Choose a JPG, PNG or WebP image.';
  if (file.size > MAX_PHOTO_BYTES) return 'The photo must be 2 MB or smaller.';
  return null;
}

// data: URLs rather than blob: ones because the Content-Security-Policy allows `img-src 'self' data:` only
const toDataUrl = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

/** Round photo fetched with the signed-in user's token; a placeholder when there is none. */
export const ReviewerPhoto: React.FC<{
  /** API path of the photo, or null when the reviewer has not added one. */
  src: string | null;
  alt: string;
  className?: string;
}> = ({ src, alt, className = 'h-10 w-10' }) => {
  const { data } = useQuery({
    queryKey: ['reviewer-photo', src],
    queryFn: async () => toDataUrl((await apiDownload(src!)).blob),
    enabled: src !== null,
    staleTime: Infinity,
  });
  const shape = `${className} shrink-0 rounded-full border border-slate-200`;
  return src !== null && data ? (
    <img src={data} alt={alt} className={`${shape} object-cover`} />
  ) : (
    <span
      role="img"
      aria-label={`${alt} (none)`}
      className={`${shape} inline-flex items-center justify-center bg-slate-100 text-slate-500`}
    >
      <UserRound className="h-1/2 w-1/2" aria-hidden="true" />
    </span>
  );
};

/** Profile photo picker: type and size are checked on selection and a preview is shown. */
export const PhotoField: React.FC<{
  file: File | null;
  onChange: (file: File | null) => void;
  error: string | null;
  onError: (error: string | null) => void;
  required?: boolean;
  announceError?: boolean;
}> = ({ file, onChange, error, onError, required, announceError }) => {
  const [preview, setPreview] = useState<string | null>(null);

  useEffect(() => {
    setPreview(null);
    if (!file) return;
    let current = true;
    void toDataUrl(file).then((url) => {
      if (current) setPreview(url);
    });
    return () => {
      current = false;
    };
  }, [file]);

  return (
    <div className="flex items-start gap-4">
      {preview ? (
        <img
          src={preview}
          alt="Preview of the selected photo"
          className="h-20 w-20 shrink-0 rounded-full border border-slate-200 object-cover"
        />
      ) : null}
      <div className="min-w-0 flex-1">
        <FileField
          label="Profile photo"
          announceError={announceError}
          accept={PHOTO_TYPES.join(',')}
          required={required}
          file={file}
          error={error}
          help="JPG, PNG or WebP, up to 2 MB. Seen only by you and the editors, never by authors."
          onChange={(next) => {
            const problem = next ? photoError(next) : null;
            onError(problem);
            onChange(problem ? null : next);
          }}
        />
      </div>
    </div>
  );
};
