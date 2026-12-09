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

const hasMaxOrLengthCheck = (checks: ReadonlyArray<{ kind: string }>): boolean =>
  checks.some((c) => c.kind === 'max' || c.kind === 'length');

/** Unwraps modifiers (optional/nullable/default/effects/branded) that forward to an inner ZodType. */
function unwrap(schema: z.ZodTypeAny): z.ZodTypeAny {
  if (
    schema instanceof z.ZodOptional ||
    schema instanceof z.ZodNullable ||
    schema instanceof z.ZodDefault
  ) {
    return unwrap(schema._def.innerType as z.ZodTypeAny);
  }
  if (schema instanceof z.ZodEffects) {
    return unwrap(schema._def.schema as z.ZodTypeAny);
  }
  if (schema instanceof z.ZodLazy) {
    return unwrap(schema._def.getter() as z.ZodTypeAny);
  }
  return schema;
}

export function findUnboundedFields(
  schema: z.ZodTypeAny,
  path = '$',
  seen = new Set<unknown>(),
): UnboundedField[] {
  const resolved = unwrap(schema);
  if (seen.has(resolved)) return []; // breaks cycles from recursive (lazy) schemas
  seen.add(resolved);

  const results: UnboundedField[] = [];

  if (resolved instanceof z.ZodString) {
    if (!hasMaxOrLengthCheck(resolved._def.checks)) {
      results.push({ path, kind: 'string' });
    }
    return results;
  }

  if (resolved instanceof z.ZodArray) {
    const hasMax = resolved._def.maxLength !== null || resolved._def.exactLength !== null;
    if (!hasMax) {
      results.push({ path, kind: 'array' });
    }
    results.push(...findUnboundedFields(resolved._def.type, `${path}[]`, seen));
    return results;
  }

  if (resolved instanceof z.ZodObject) {
    for (const [key, value] of Object.entries(resolved.shape)) {
      results.push(...findUnboundedFields(value as z.ZodTypeAny, `${path}.${key}`, seen));
    }
    return results;
  }

  if (resolved instanceof z.ZodRecord) {
    results.push(...findUnboundedFields(resolved._def.valueType, `${path}{}`, seen));
    return results;
  }

  if (resolved instanceof z.ZodTuple) {
    resolved._def.items.forEach((item: z.ZodTypeAny, i: number) => {
      results.push(...findUnboundedFields(item, `${path}[${i}]`, seen));
    });
    return results;
  }

  if (
    resolved instanceof z.ZodUnion ||
    resolved instanceof z.ZodDiscriminatedUnion ||
    resolved instanceof z.ZodIntersection
  ) {
    const options: z.ZodTypeAny[] =
      resolved instanceof z.ZodIntersection
        ? [resolved._def.left, resolved._def.right]
        : Array.from(
            (resolved._def.options as Map<unknown, z.ZodTypeAny> | z.ZodTypeAny[]).values
              ? (resolved._def.options as Map<unknown, z.ZodTypeAny>).values()
              : (resolved._def.options as z.ZodTypeAny[]),
          );
    options.forEach((opt, i) => {
      results.push(...findUnboundedFields(opt, `${path}|${i}`, seen));
    });
    return results;
  }

  return results;
}
