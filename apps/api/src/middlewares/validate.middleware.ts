import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { z, type ZodType } from 'zod';

interface ValidationSchemas {
  body?: ZodType;
  params?: ZodType;
  query?: ZodType;
}

/**
 * Validates and normalises `req.params`, `req.query` and `req.body` against Zod schemas.
 * Parsed (stripped) values replace the originals so downstream code only ever sees
 * validated data. ZodErrors are forwarded to the central error handler (400 envelope).
 */
export function validate(schemas: ValidationSchemas): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction): void => {
    try {
      if (schemas.params) req.params = schemas.params.parse(req.params) as Request['params'];
      if (schemas.query) req.query = schemas.query.parse(req.query) as Request['query'];
      if (schemas.body) req.body = schemas.body.parse(req.body);
      next();
    } catch (error) {
      next(error);
    }
  };
}

export const uuidSchema = z.string().max(36, 'Must be a valid UUID').uuid('Must be a valid UUID');

/** Builds a params schema for one or more UUID path parameters. */
export const uuidParams = <K extends string>(...names: K[]) =>
  z.object(Object.fromEntries(names.map((n) => [n, uuidSchema])) as Record<K, typeof uuidSchema>);
