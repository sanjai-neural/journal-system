import argon2 from 'argon2';
import dotenv from 'dotenv';
import { z } from 'zod';
import { prisma } from '../db/client.js';

// Load environment variables from monorepo root and api workspace
dotenv.config();

const bootstrapSchema = z.object({
  BOOTSTRAP_ADMIN_EMAIL: z
    .string()
    .email('BOOTSTRAP_ADMIN_EMAIL must be a valid email address')
    .min(5),
  BOOTSTRAP_ADMIN_PASSWORD: z
    .string()
    .min(12, 'BOOTSTRAP_ADMIN_PASSWORD must be at least 12 characters long')
    .regex(/[A-Z]/, 'BOOTSTRAP_ADMIN_PASSWORD must contain at least one uppercase letter')
    .regex(/[a-z]/, 'BOOTSTRAP_ADMIN_PASSWORD must contain at least one lowercase letter')
    .regex(/[0-9]/, 'BOOTSTRAP_ADMIN_PASSWORD must contain at least one number')
    .regex(/[^A-Za-z0-9]/, 'BOOTSTRAP_ADMIN_PASSWORD must contain at least one special character'),
  BOOTSTRAP_ADMIN_NAME: z
    .string()
    .min(2, 'BOOTSTRAP_ADMIN_NAME must be at least 2 characters long')
    .default('System Administrator'),
});

export async function bootstrapAdmin(): Promise<void> {
  console.log('🔒 Initializing secure administrative account bootstrap...');

  const parseResult = bootstrapSchema.safeParse(process.env);
  if (!parseResult.success) {
    console.error('❌ Bootstrap validation failed:');
    for (const issue of parseResult.error.issues) {
      console.error(`   - ${issue.path.join('.')}: ${issue.message}`);
    }
    process.exit(1);
  }

  const { BOOTSTRAP_ADMIN_EMAIL, BOOTSTRAP_ADMIN_PASSWORD, BOOTSTRAP_ADMIN_NAME } =
    parseResult.data;

  try {
    // 1. Guard against unsafe duplicate bootstrap operations
    const existingAdminCount = await prisma.user.count({
      where: { role: 'ADMIN' },
    });

    if (existingAdminCount > 0) {
      console.warn(
        `⚠️ Bootstrap aborted: ${existingAdminCount} administrator account(s) already exist in the database.`,
      );
      console.warn('   To manage administrators, use authorized administrative governance tools.');
      return;
    }

    // Also check if target email already exists under a different role
    const existingUser = await prisma.user.findUnique({
      where: { email: BOOTSTRAP_ADMIN_EMAIL.toLowerCase() },
    });

    if (existingUser) {
      console.error(
        `❌ Bootstrap error: An account with email "${BOOTSTRAP_ADMIN_EMAIL}" already exists with role "${existingUser.role}".`,
      );
      process.exit(1);
    }

    // 2. Hash password with Argon2id
    const passwordHash = await argon2.hash(BOOTSTRAP_ADMIN_PASSWORD, {
      type: argon2.argon2id,
      memoryCost: 65536, // 64 MB
      timeCost: 3,
      parallelism: 4,
    });

    // Parse display name into first and last name
    const nameParts = BOOTSTRAP_ADMIN_NAME.trim().split(/\s+/);
    const firstName = nameParts[0] || 'System';
    const lastName = nameParts.slice(1).join(' ') || 'Admin';

    // 3. Atomically create administrator and audit log in a transaction
    const newAdmin = await prisma.$transaction(async (tx) => {
      const admin = await tx.user.create({
        data: {
          email: BOOTSTRAP_ADMIN_EMAIL.toLowerCase(),
          passwordHash,
          role: 'ADMIN',
          isEmailVerified: true,
          isActive: true,
          authorProfile: {
            create: {
              firstName,
              lastName,
              affiliation: 'Editorial Office',
              country: 'System',
            },
          },
        },
      });

      await tx.auditLog.create({
        data: {
          userId: admin.id,
          userRole: 'ADMIN',
          action: 'BOOTSTRAP_ADMIN_CREATED',
          entityType: 'User',
          entityId: admin.id,
          details: {
            email: admin.email,
            role: admin.role,
            timestamp: new Date().toISOString(),
          },
        },
      });

      return admin;
    });

    console.log('✅ Administrator account successfully provisioned:');
    console.log(`   - ID: ${newAdmin.id}`);
    console.log(`   - Email: ${newAdmin.email}`);
    console.log(`   - Role: ${newAdmin.role}`);
    console.log(`   - Verified: ${newAdmin.isEmailVerified}`);
    console.log('   - Audit Log Entry: Recorded in immutable forensic trail.');
  } catch (error) {
    console.error('❌ Failed to bootstrap administrative account:', error);
    process.exit(1);
  } finally {
    await prisma.$disconnect();
  }
}

// Execute directly if run as a standalone CLI script
const isMainModule =
  process.argv[1] &&
  (process.argv[1].endsWith('bootstrap-admin.ts') ||
    process.argv[1].endsWith('bootstrap-admin.js'));

if (isMainModule) {
  bootstrapAdmin();
}
