import type { PaperStatus } from '@prisma/client';
import type { DirectPublishStateDTO } from '@journal/shared-types';
import {
  DIRECT_PUBLISH_CONFIRM_STATUSES,
  DIRECT_PUBLISH_SOURCE_STATUSES,
} from '../papers/paper-status.machine.js';

/**
 * Whether a paper may be published directly and whether the editor must confirm that reviews are set aside. Used for
 * what the screens offer and for what the server accepts, so the two cannot disagree. Confirmation is needed for every
 * status that can hold reviews, and whenever any assignment is still open.
 */
export function directPublishState(
  status: PaperStatus,
  openAssignments: number,
): DirectPublishStateDTO {
  const available = DIRECT_PUBLISH_SOURCE_STATUSES.includes(status);
  return {
    available,
    openAssignments: available ? openAssignments : 0,
    needsCancelConfirmation:
      available && (openAssignments > 0 || DIRECT_PUBLISH_CONFIRM_STATUSES.includes(status)),
  };
}
