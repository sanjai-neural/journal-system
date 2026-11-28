import type { Conference, Prisma } from '@prisma/client';
import { AppError } from '../../middlewares/error.middleware.js';
import { ErrorCode, HttpStatus } from '../../constants/http.constants.js';

export interface Actor {
  id: string;
}

export const conflict = (message: string, code: string) =>
  new AppError(message, HttpStatus.CONFLICT, code);
export const missing = (message: string, code: string) =>
  new AppError(message, HttpStatus.NOT_FOUND, code);
export const badRequest = (message: string, code: string) =>
  new AppError(message, HttpStatus.BAD_REQUEST, code);

export const conferenceNotFound = () =>
  missing('Conference not found', ErrorCode.CONFERENCE_NOT_FOUND);
export const trackNotFound = () => missing('Track not found', ErrorCode.TRACK_NOT_FOUND);

/** Refuses a change made from an out-of-date view (archive settings' established pattern). */
export function assertVersion(actual: number, expected: number): void {
  if (actual !== expected) {
    throw conflict(
      'This was changed by someone else since you opened it. Reload and try again.',
      ErrorCode.STALE_VERSION,
    );
  }
}

/**
 * Locks the conference row for the rest of the transaction. Every change to a conference, its tracks, files
 * or extensions takes this lock first, so concurrent edits are serialised.
 */
export async function lockConference(
  tx: Prisma.TransactionClient,
  conferenceId: string,
): Promise<Conference> {
  await tx.$executeRaw`SELECT 1 FROM "Conference" WHERE "id" = ${conferenceId} FOR UPDATE`;
  const conference = await tx.conference.findUnique({ where: { id: conferenceId } });
  if (!conference) throw conferenceNotFound();
  return conference;
}

export const bumpConference = (tx: Prisma.TransactionClient, conferenceId: string) =>
  tx.conference.update({ where: { id: conferenceId }, data: { version: { increment: 1 } } });
