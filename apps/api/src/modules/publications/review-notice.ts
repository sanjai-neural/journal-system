import { ReviewPath } from '@prisma/client';

/**
 * Public honesty about direct publication. Every public surface takes its wording from here, and from nothing but the
 * paper's review path (which the database makes permanent). There is no setting that changes or hides it.
 */
export const EDITORIAL_DIRECT_NOTICE = 'Editorially accepted — not externally peer reviewed';

export const reviewNoticeFor = (reviewPath: ReviewPath): string | null =>
  reviewPath === ReviewPath.EDITORIAL_DIRECT ? EDITORIAL_DIRECT_NOTICE : null;
