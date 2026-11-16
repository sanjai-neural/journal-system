import argon2 from 'argon2';

/**
 * Standard Argon2id configuration matching bootstrap and migration hardening.
 * - Memory cost: 65,536 KB (64 MB)
 * - Time cost: 3 iterations
 * - Parallelism: 4 threads
 * - Algorithm: Argon2id
 */
export const ARGON2_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 65536,
  timeCost: 3,
  parallelism: 4,
} as const;

/**
 * Pre-computed valid Argon2id hash with m=65536, t=3, p=4.
 * Used during login attempts for non-existent users to execute identical
 * key derivation workloads, neutralizing timing-based user enumeration.
 */
const DUMMY_ARGON2_HASH =
  '$argon2id$v=19$m=65536,t=3,p=4$EFjGW6HMOLGqbIOOVue+Pw$3rV5Zbz1aR7OwAojdJxP5kDbef6laayV+/6Rywi04aI';

export class PasswordService {
  /**
   * Hashes a plaintext password using Argon2id with production memory and CPU cost.
   */
  public static async hashPassword(password: string): Promise<string> {
    return argon2.hash(password, ARGON2_OPTIONS);
  }

  /**
   * Verifies a candidate password against an Argon2id hash in constant time.
   */
  public static async verifyPassword(hash: string, candidate: string): Promise<boolean> {
    try {
      return await argon2.verify(hash, candidate);
    } catch {
      return false;
    }
  }

  /**
   * Performs dummy Argon2id verification for account enumeration protection.
   * Takes approximately equal execution time as real password verification.
   */
  public static async dummyVerify(candidate: string): Promise<boolean> {
    try {
      await argon2.verify(DUMMY_ARGON2_HASH, candidate);
    } catch {
      // Ignore errors in dummy verification
    }
    return false;
  }

  /**
   * Validates whether a plaintext password adheres to the system security policy:
   * - >= 12 characters long
   * - At least one uppercase character
   * - At least one lowercase character
   * - At least one digit
   * - At least one special symbol
   */
  public static validatePasswordPolicy(password: string): { isValid: boolean; error?: string } {
    if (!password || password.length < 12) {
      return { isValid: false, error: 'Password must be at least 12 characters long.' };
    }
    if (!/[A-Z]/.test(password)) {
      return { isValid: false, error: 'Password must contain at least one uppercase letter.' };
    }
    if (!/[a-z]/.test(password)) {
      return { isValid: false, error: 'Password must contain at least one lowercase letter.' };
    }
    if (!/[0-9]/.test(password)) {
      return { isValid: false, error: 'Password must contain at least one number.' };
    }
    if (!/[^A-Za-z0-9]/.test(password)) {
      return { isValid: false, error: 'Password must contain at least one special character.' };
    }
    return { isValid: true };
  }
}
