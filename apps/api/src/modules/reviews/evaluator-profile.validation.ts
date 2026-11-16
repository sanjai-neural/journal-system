import { z } from 'zod';
import { sanitizedString } from '../../utils/sanitize.js';
import { optionalOrcid } from '../../utils/orcid.js';

/** Fields an evaluator may change about themselves. Capacity and identity (name, e-mail) stay with the editors. */
export const updateEvaluatorProfileBody = z
  .object({
    affiliation: sanitizedString({
      min: 2,
      max: 255,
      minMessage: 'Affiliation is required',
    }).optional(),
    department: sanitizedString({ max: 255 }).nullable().optional(),
    country: sanitizedString({ min: 2, max: 100, minMessage: 'Country is required' }).optional(),
    orcid: optionalOrcid,
    discipline: sanitizedString({
      min: 2,
      max: 100,
      minMessage: 'Discipline is required',
    }).optional(),
    specializations: z
      .array(
        sanitizedString({
          min: 2,
          max: 60,
          minMessage: 'Each specialization needs at least 2 characters',
        }),
      )
      .max(15, 'A maximum of 15 specializations is allowed')
      .optional(),
    isAvailable: z.boolean().optional(),
    reminderLeadDays: z
      .number()
      .int('Reminder lead time must be a whole number of days')
      .min(1, 'Choose between 1 and 14 days')
      .max(14, 'Choose between 1 and 14 days')
      .nullable()
      .optional(),
  })
  .strict()
  .refine((body) => Object.keys(body).length > 0, {
    message: 'Provide at least one field to update',
  });
