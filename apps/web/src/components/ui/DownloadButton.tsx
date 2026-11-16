import React, { useState } from 'react';
import { Download } from 'lucide-react';
import { saveBlob, type DownloadedFile } from '../../services/api-client.js';
import { Button } from './Button.js';
import { useToast } from './Toast.js';

interface DownloadButtonProps {
  fetchFile: () => Promise<DownloadedFile>;
  label?: string;
  /** Accessible name when several identical buttons share a page (e.g. one per table row). */
  ariaLabel?: string;
  size?: 'sm' | 'md';
  variant?: 'primary' | 'secondary' | 'ghost';
  className?: string;
}

/**
 * Downloads a protected file through an authenticated fetch (a plain link cannot carry the in-memory
 * bearer token) and saves it from a Blob. Failures are surfaced as toasts, never silently swallowed.
 */
export const DownloadButton: React.FC<DownloadButtonProps> = ({
  fetchFile,
  label = 'Download',
  ariaLabel,
  size = 'sm',
  variant = 'secondary',
  className,
}) => {
  const [loading, setLoading] = useState(false);
  const toast = useToast();

  const onClick = async () => {
    setLoading(true);
    try {
      saveBlob(await fetchFile());
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Download failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Button
      size={size}
      variant={variant}
      loading={loading}
      onClick={onClick}
      aria-label={ariaLabel}
      icon={<Download className="h-3.5 w-3.5" aria-hidden="true" />}
      className={className}
    >
      {label}
    </Button>
  );
};
