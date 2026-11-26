import React, { useState } from 'react';
import { MoreHorizontal } from 'lucide-react';
import type { AdminPaperListItemDTO } from '@journal/shared-types';
import { Popover } from '../../ui/Popover.js';

/** The row menu of a submission. Shown only when it has something to offer. */
export const PaperRowActions: React.FC<{
  paper: AdminPaperListItemDTO;
  onPublishDirectly: (paper: AdminPaperListItemDTO) => void;
}> = ({ paper, onPublishDirectly }) => {
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  if (!paper.directPublish.available) return null;
  return (
    <>
      <button
        ref={setAnchor}
        type="button"
        aria-label={`More actions for ${paper.paperCode}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex h-6 w-8 items-center justify-center rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600"
      >
        <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
      </button>
      <Popover
        anchor={anchor}
        open={open}
        onClose={() => setOpen(false)}
        label={`Actions for ${paper.paperCode}`}
        role="menu"
        width={260}
      >
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            setOpen(false);
            anchor?.focus(); // the dialog gives focus back here when it closes
            onPublishDirectly(paper);
          }}
          className="block w-full px-3 py-2 text-left text-sm text-slate-800 hover:bg-slate-100 focus:bg-slate-100 focus:outline-none"
        >
          Publish directly (editorial)
        </button>
      </Popover>
    </>
  );
};
