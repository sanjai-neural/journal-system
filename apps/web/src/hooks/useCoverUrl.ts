import { useEffect, useState } from 'react';
import { archiveAdminApi } from '../services/archive-admin.api.js';

/** The editors' copy of a cover needs the signed-in request, so it is shown from memory. */
export function useCoverUrl(issueId: string, hasCover: boolean, version: number): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!hasCover) {
      setUrl(null);
      return undefined;
    }
    let cancelled = false;
    let created: string | null = null;
    archiveAdminApi
      .cover(issueId)
      .then((file) => {
        if (cancelled) return;
        created = URL.createObjectURL(file.blob);
        setUrl(created);
      })
      .catch(() => setUrl(null));
    return () => {
      cancelled = true;
      if (created) URL.revokeObjectURL(created);
    };
  }, [issueId, hasCover, version]);
  return url;
}
