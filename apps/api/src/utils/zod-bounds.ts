import { z } from 'zod';

/**
 * Security review (area C): every string and array/collection a request schema accepts must carry
 * an explicit upper bound, so a single field can never be used to exhaust memory or CPU (oversized
 * strings, deeply nested or huge arrays). This walks a schema's shape and reports every string or
 * array that has no `.max()` (or `.length()`, which bounds both ends) of its own.
 */
export interface UnboundedField {
  path: string;
  kind: 'string' | 'array';
}

const hasMaxOrLengthCheck = (schema: z.ZodType): boolean =>
  (schema._zod.def.checks ?? []).some((c) =>
    ['max_length', 'length_equals'].includes(c._zod.def.check),
  );

/** Unwraps modifiers (optional/nullable/default/transform/preprocess) that forward to an inner ZodType. */
function unwrap(schema: z.ZodType): z.ZodType {
  if (
    schema instanceof z.ZodOptional ||
    schema instanceof z.ZodNullable ||
    schema instanceof z.ZodDefault
  ) {
    return unwrap(schema._def.innerType as z.ZodType);
  }
  if (schema instanceof z.ZodPipe) {
    // preprocess() puts its function first and the schema second; transform() and pipe() the other way round
    const { in: input, out } = schema._def;
    return unwrap((input instanceof z.ZodTransform ? out : input) as z.ZodType);
  }
  if (schema instanceof z.ZodLazy) {
    return unwrap(schema._def.getter() as z.ZodType);
  }
  return schema;
}

export function findUnboundedFields(
  schema: z.ZodType,
  path = '$',
  seen = new Set<unknown>(),
): UnboundedField[] {
  const resolved = unwrap(schema);
  if (seen.has(resolved)) return []; // breaks cycles from recursive (lazy) schemas
  seen.add(resolved);

  const results: UnboundedField[] = [];

  if (resolved instanceof z.ZodString) {
    if (!hasMaxOrLengthCheck(resolved)) {
      results.push({ path, kind: 'string' });
    }
    return results;
  }

  if (resolved instanceof z.ZodArray) {
    if (!hasMaxOrLengthCheck(resolved)) {
      results.push({ path, kind: 'array' });
    }
    results.push(...findUnboundedFields(resolved.element as z.ZodType, `${path}[]`, seen));
    return results;
  }

  if (resolved instanceof z.ZodObject) {
    for (const [key, value] of Object.entries(resolved.shape)) {
      results.push(...findUnboundedFields(value as z.ZodType, `${path}.${key}`, seen));
    }
    return results;
  }

  if (resolved instanceof z.ZodRecord) {
    results.push(...findUnboundedFields(resolved._def.valueType as z.ZodType, `${path}{}`, seen));
    return results;
  }

  if (resolved instanceof z.ZodTuple) {
    resolved._def.items.forEach((item, i) => {
      results.push(...findUnboundedFields(item as z.ZodType, `${path}[${i}]`, seen));
    });
    return results;
  }

  // a discriminated union is a ZodUnion too
  if (resolved instanceof z.ZodUnion || resolved instanceof z.ZodIntersection) {
    const options =
      resolved instanceof z.ZodIntersection
        ? [resolved._def.left, resolved._def.right]
        : resolved._def.options;
    options.forEach((opt, i) => {
      results.push(...findUnboundedFields(opt as z.ZodType, `${path}|${i}`, seen));
    });
    return results;
  }

  return results;
}
