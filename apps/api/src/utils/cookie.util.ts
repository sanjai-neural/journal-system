import { Response, CookieOptions } from 'express';
import { env } from '../config/env.js';

export const REFRESH_TOKEN_COOKIE_NAME = 'journal_refresh_token';

/**
 * Standard cookie configuration for the refresh token.
 * Strictly scoped to /api/v1/auth with HttpOnly, SameSite=Strict, and Secure flags.
 */
export function getRefreshTokenCookieOptions(): CookieOptions {
  return {
    httpOnly: true,
    secure: env.NODE_ENV === 'production',
    sameSite: 'strict',
    path: '/api/v1/auth',
    maxAge: env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000,
  };
}

/**
 * Attaches the cryptographic refresh token as an HttpOnly secure cookie to the response.
 */
export function setRefreshTokenCookie(res: Response, token: string): void {
  res.cookie(REFRESH_TOKEN_COOKIE_NAME, token, getRefreshTokenCookieOptions());
}

/**
 * Clears the refresh token cookie matching the exact scope and attributes.
 */
export function clearRefreshTokenCookie(res: Response): void {
  const options = getRefreshTokenCookieOptions();
  res.clearCookie(REFRESH_TOKEN_COOKIE_NAME, {
    path: options.path,
    httpOnly: options.httpOnly,
    secure: options.secure,
    sameSite: options.sameSite,
    maxAge: 0,
  });
}
