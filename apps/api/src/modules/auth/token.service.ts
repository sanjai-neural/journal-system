import jwt from 'jsonwebtoken';
import { UserRole } from '@prisma/client';
import { env } from '../../config/env.js';

export interface AccessTokenPayload {
  sub: string;
  email: string;
  role: UserRole;
  sid: string;
  isEmailVerified: boolean;
  iss: string;
  aud: string;
  exp: number;
  iat: number;
}

export interface GenerateAccessTokenParams {
  userId: string;
  email: string;
  role: UserRole;
  sessionId: string;
  isEmailVerified: boolean;
}

export class TokenService {
  /**
   * Generates a signed, short-lived JWT access token (15-minute standard TTL).
   */
  public static generateAccessToken(params: GenerateAccessTokenParams): string {
    const payload = {
      sub: params.userId,
      email: params.email,
      role: params.role,
      sid: params.sessionId,
      isEmailVerified: params.isEmailVerified,
    };

    return jwt.sign(payload, env.JWT_ACCESS_SECRET, {
      algorithm: 'HS256',
      expiresIn: `${env.ACCESS_TOKEN_TTL_MINUTES}m`,
      issuer: env.JWT_ISSUER,
      audience: env.JWT_AUDIENCE,
    });
  }

  /**
   * Verifies and decodes an access token against system secret, issuer, and audience.
   * Throws JsonWebTokenError or TokenExpiredError if invalid or expired.
   */
  public static verifyAccessToken(token: string): AccessTokenPayload {
    const decoded = jwt.verify(token, env.JWT_ACCESS_SECRET, {
      algorithms: ['HS256'],
      issuer: env.JWT_ISSUER,
      audience: env.JWT_AUDIENCE,
    });

    return decoded as AccessTokenPayload;
  }
}
