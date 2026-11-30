import { z } from 'zod';
import { ConferenceDecisionOutcome } from '@prisma/client';
import { sanitizedString } from '../../utils/sanitize.js';
import { uuidSchema } from '../../middlewares/validate.middleware.js';

export const conferenceDecisionParams = z.object({ paperId: uuidSchema });

export const recordConferenceDecisionBody = z
  .object({
    outcome: z.nativeEnum(ConferenceDecisionOutcome),
    decisionLetter: sanitizedString({
      min: 20,
      max: 20000,
      minMessage: 'The decision letter must be at least 20 characters',
    }),
    // Required only when replacing an already-recorded decision (checked in the service, where whether
    // one exists is known); optional here so a first recording never needs it.
    overrideReason: sanitizedString({
      min: 25,
      max: 5000,
      minMessage: 'The reason for changing a recorded decision must be at least 25 characters',
    }).optional(),
  })
  .strict();
