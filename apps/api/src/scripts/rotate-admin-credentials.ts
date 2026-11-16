import { Writable } from 'node:stream';
import readline from 'node:readline';
import argon2 from 'argon2';
import dotenv from 'dotenv';
import { z } from 'zod';
import { PrismaClient } from '@prisma/client';
import { prisma as defaultPrisma } from '../db/client.js';

dotenv.config();

// Password strength validation schema
const passwordSchema = z
  .string()
  .min(12, 'Password must be at least 12 characters long')
  .regex(/[A-Z]/, 'Password must contain at least one uppercase letter')
  .regex(/[a-z]/, 'Password must contain at least one lowercase letter')
  .regex(/[0-9]/, 'Password must contain at least one number')
  .regex(/[^A-Za-z0-9]/, 'Password must contain at least one special character');

const emailSchema = z.string().email('Must be a valid email address');

/**
 * Prompts user for text with standard terminal echo.
 */
function promptVisible(query: string): Promise<string> {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  return new Promise((resolve) => {
    rl.question(query, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

/**
 * Prompts user for confidential text (password) without displaying typed characters.
 */
function promptHidden(query: string): Promise<string> {
  return new Promise((resolve) => {
    let muted = false;
    const mutableStdout = new Writable({
      write: (chunk, encoding, callback) => {
        if (!muted) {
          process.stdout.write(chunk, encoding);
        }
        callback();
      },
    });

    const rl = readline.createInterface({
      input: process.stdin,
      output: mutableStdout,
      terminal: true,
    });

    process.stdout.write(query);
    muted = true;

    rl.question('', (answer) => {
      rl.close();
      process.stdout.write('\n'); // Append clean newline after hidden input
      resolve(answer.trim());
    });
  });
}

export interface RotateAdminParams {
  adminId: string;
  newEmail?: string;
  newPassword: string;
}

/**
 * Core transactional credential rotation logic.
 * Usable both interactively by the CLI and programmatically by automated test suites.
 */
export async function executeAdminCredentialRotation(
  prismaClient: PrismaClient,
  params: RotateAdminParams,
): Promise<{ id: string; email: string; sessionsRevokedCount: number }> {
  const { adminId, newEmail, newPassword } = params;

  // 1. Validate password complexity
  const passwordValidation = passwordSchema.safeParse(newPassword);
  if (!passwordValidation.success) {
    throw new Error(
      `Password validation failed: ${passwordValidation.error.issues.map((i) => i.message).join(', ')}`,
    );
  }

  // 2. Locate target admin
  const targetAdmin = await prismaClient.user.findUnique({
    where: { id: adminId },
  });

  if (!targetAdmin) {
    throw new Error(`Admin account with ID "${adminId}" not found.`);
  }

  if (targetAdmin.role !== 'ADMIN') {
    throw new Error(`Target account "${adminId}" does not have ADMIN role.`);
  }

  // 3. Validate new email if provided
  let effectiveEmail = targetAdmin.email;
  if (newEmail && newEmail.toLowerCase() !== targetAdmin.email.toLowerCase()) {
    const emailValidation = emailSchema.safeParse(newEmail);
    if (!emailValidation.success) {
      throw new Error(`Email validation failed: ${emailValidation.error.issues[0]?.message}`);
    }

    const emailInUse = await prismaClient.user.findUnique({
      where: { email: newEmail.toLowerCase() },
    });

    if (emailInUse && emailInUse.id !== adminId) {
      throw new Error(`Email "${newEmail}" is already in use by another account.`);
    }

    effectiveEmail = newEmail.toLowerCase();
  }

  // 4. Hash password using Argon2id
  const passwordHash = await argon2.hash(newPassword, {
    type: argon2.argon2id,
    memoryCost: 65536, // 64 MB
    timeCost: 3,
    parallelism: 4,
  });

  // 5. Execute atomic credential rotation inside a database transaction
  const result = await prismaClient.$transaction(async (tx) => {
    // A. Update user credentials
    const updatedUser = await tx.user.update({
      where: { id: adminId },
      data: {
        email: effectiveEmail,
        passwordHash,
        updatedAt: new Date(),
      },
    });

    // B. Revoke all active sessions belonging to this user
    const revoked = await tx.userSession.updateMany({
      where: { userId: adminId, isRevoked: false },
      data: { isRevoked: true },
    });

    // C. Append forensic audit log entry
    await tx.auditLog.create({
      data: {
        userId: adminId,
        userRole: 'ADMIN',
        action: 'ADMIN_CREDENTIALS_ROTATED',
        entityType: 'User',
        entityId: adminId,
        details: {
          previousEmail: targetAdmin.email,
          newEmail: effectiveEmail,
          sessionsRevoked: revoked.count,
          rotatedAt: new Date().toISOString(),
          rotationSource: 'CLI_LOCAL',
        },
      },
    });

    return {
      id: updatedUser.id,
      email: updatedUser.email,
      sessionsRevokedCount: revoked.count,
    };
  });

  return result;
}

/**
 * Interactive CLI runner for manual credential rotation by project owner.
 */
export async function runInteractiveAdminCredentialRotation(): Promise<void> {
  console.log('================================================================');
  console.log('🔐 SECURE ADMINISTRATOR CREDENTIAL ROTATION TOOL');
  console.log('   Strictly Local Execution — Zero Network Leaks');
  console.log('================================================================\n');

  try {
    // 1. Identify existing administrator account(s)
    const admins = await defaultPrisma.user.findMany({
      where: { role: 'ADMIN' },
      select: { id: true, email: true, createdAt: true },
    });

    if (admins.length === 0) {
      console.error('❌ No administrator accounts exist in the database.');
      console.error(
        '   Please run "npm run admin:bootstrap" first to provision an initial administrator.',
      );
      process.exit(1);
    }

    let targetAdmin = admins[0];

    if (admins.length > 1) {
      console.log('Multiple administrator accounts detected:');
      admins.forEach((a, i) => console.log(` [${i + 1}] ${a.email} (ID: ${a.id})`));
      const selection = await promptVisible('\nSelect admin account number to rotate [1]: ');
      const index = parseInt(selection || '1', 10) - 1;
      if (isNaN(index) || index < 0 || index >= admins.length) {
        console.error('❌ Invalid selection.');
        process.exit(1);
      }
      targetAdmin = admins[index];
    }

    console.log(`\nTarget Administrator: ${targetAdmin.email} (ID: ${targetAdmin.id})`);

    // 2. Prompt for new email (optional change)
    const emailInput = await promptVisible(
      `Enter new administrator email address (Press Enter to retain [${targetAdmin.email}]): `,
    );
    const newEmail = emailInput ? emailInput.trim() : targetAdmin.email;

    // 3. Prompt for new password (input hidden)
    const newPassword = await promptHidden(
      'Enter new administrator password (hidden, min 12 chars, upper/lower/number/symbol): ',
    );

    if (!newPassword) {
      console.error('❌ Password cannot be empty.');
      process.exit(1);
    }

    // 4. Confirm new password (input hidden)
    const confirmPassword = await promptHidden('Confirm new administrator password (hidden): ');

    if (newPassword !== confirmPassword) {
      console.error('❌ Password confirmation does not match. Rotation aborted.');
      process.exit(1);
    }

    // 5. Execute rotation
    console.log('\n🔒 Encrypting password with Argon2id and updating database transactionally...');
    const result = await executeAdminCredentialRotation(defaultPrisma, {
      adminId: targetAdmin.id,
      newEmail: newEmail !== targetAdmin.email ? newEmail : undefined,
      newPassword,
    });

    console.log('\n✅ ADMINISTRATOR CREDENTIALS SUCCESSFULLY ROTATED:');
    console.log(`   - Administrator ID: ${result.id}`);
    console.log(`   - Effective Email:  ${result.email}`);
    console.log(`   - Sessions Revoked: ${result.sessionsRevokedCount}`);
    console.log('   - Audit Trail:      Recorded in immutable AuditLog table.');
    console.log('\n💡 You can now log in with the new credentials in Phase 3.');
  } catch (error: unknown) {
    console.error(
      '\n❌ Credential rotation failed:',
      error instanceof Error ? error.message : error,
    );
    process.exit(1);
  } finally {
    await defaultPrisma.$disconnect();
  }
}

// Execute if called directly from CLI
const isMainModule =
  process.argv[1] &&
  (process.argv[1].endsWith('rotate-admin-credentials.ts') ||
    process.argv[1].endsWith('rotate-admin-credentials.js'));

if (isMainModule) {
  runInteractiveAdminCredentialRotation();
}
