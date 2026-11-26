import React from 'react';
import type { ReviewPath } from '@journal/shared-types';
import { Badge } from '../../ui/index.js';

/** Marks a paper on the editorial direct path. The word carries the meaning; colour only supports it. */
export const DirectBadge: React.FC<{ reviewPath: ReviewPath }> = ({ reviewPath }) =>
  reviewPath === 'EDITORIAL_DIRECT' ? (
    <span title="Editorial direct publication: not externally peer reviewed" data-badge="direct">
      <Badge tone="indigo">
        Direct<span className="sr-only"> publication, not peer reviewed</span>
      </Badge>
    </span>
  ) : null;
