import { z } from 'zod';

const orcidFormat = z
  .string()
  .trim()
  .max(19, 'Invalid ORCID format (e.g., 0000-0002-1825-0097)')
  .regex(/^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/, 'Invalid ORCID format (e.g., 0000-0002-1825-0097)');

/**
 * ORCID is optional. A blank form field means "none provided", not "malformed", so blank input is
 * normalised to null (the stored representation of "no ORCID") before the format check runs.
 */
export const optionalOrcid = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? null : value),
  orcidFormat.nullable().optional(),
);
