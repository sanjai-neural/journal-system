import {
  ArticleType,
  DIRECT_REASON_MAX,
  DIRECT_REASON_MIN,
  type DirectPublishPayload,
  type DirectPublishStateDTO,
} from '@journal/shared-types';

/** The words the public will see. The API adds them by itself; this is only to tell the editor beforehand. */
export const PUBLIC_NOTICE_PREVIEW = 'Editorially accepted — not externally peer reviewed';

export const ARTICLE_TYPES = Object.values(ArticleType);

export interface DirectPublishForm {
  reason: string;
  articleType: ArticleType | '';
  confirmCancel: boolean;
}

export const EMPTY_FORM: DirectPublishForm = { reason: '', articleType: '', confirmCancel: false };

/** Characters as the server and the database count them: trimmed, and an emoji is one. */
export const reasonLength = (reason: string): number => [...reason.trim()].length;

export function reasonCounter(reason: string): string {
  const length = reasonLength(reason);
  return length < DIRECT_REASON_MIN
    ? `${length} characters; at least ${DIRECT_REASON_MIN} needed`
    : `${length} of ${DIRECT_REASON_MAX} characters`;
}

/** The wording of the checkbox that sets reviews aside. */
export function cancelLabel(openAssignments: number): string {
  if (openAssignments === 0) {
    return 'Set the finished reviews aside. They are kept on record but not used.';
  }
  const what = openAssignments === 1 ? 'assignment' : 'assignments';
  return `Cancel ${openAssignments} open evaluator ${what} and set the reviews aside. Reviews already submitted are kept on record; evaluators lose access to the manuscript.`;
}

export function validateDirectPublish(
  form: DirectPublishForm,
  state: DirectPublishStateDTO,
): { reason?: string; confirmCancel?: string } {
  const errors: { reason?: string; confirmCancel?: string } = {};
  const length = reasonLength(form.reason);
  if (length < DIRECT_REASON_MIN) {
    errors.reason = `Give a reason of at least ${DIRECT_REASON_MIN} characters.`;
  } else if (length > DIRECT_REASON_MAX) {
    errors.reason = `The reason may have at most ${DIRECT_REASON_MAX} characters.`;
  }
  if (state.needsCancelConfirmation && !form.confirmCancel) {
    errors.confirmCancel = 'Tick this box to continue, or close the dialog.';
  }
  return errors;
}

/** What is sent. The confirmation goes along only when it was asked for. */
export function toDirectPayload(
  form: DirectPublishForm,
  state: DirectPublishStateDTO,
  expectedUpdatedAt: string,
): DirectPublishPayload {
  return {
    reason: form.reason.trim(),
    expectedUpdatedAt,
    ...(state.needsCancelConfirmation ? { confirmCancelOpenReviews: form.confirmCancel } : {}),
    ...(form.articleType ? { articleType: form.articleType } : {}),
  };
}
