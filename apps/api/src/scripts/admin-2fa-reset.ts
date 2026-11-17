import readline from 'node:readline';
import dotenv from 'dotenv';
import { prisma } from '../db/client.js';
import { TwoFactorService } from '../modules/auth/two-factor/two-factor.service.js';

dotenv.config();

const usage = 'Usage: npm run admin:2fa-reset -- --email <administrator e-mail> [--yes]';

/**
 * Server-side recovery for a locked-out administrator (typically the only one): clears their two-factor setup, revokes
 * their sessions and issues a new one-time enrolment code. Running it requires access to the server, which is the point:
 * it is the path that does not depend on any administrator being able to sign in. Audited as performed by the SYSTEM.
 */
export async function resetAdminTwoFactor(
  email: string,
): Promise<{ enrolmentCode: string; expiresAt: Date; sessionsRevoked: number }> {
  const user = await prisma.user.findUnique({
    where: { email: email.toLowerCase() },
    select: { id: true, role: true },
  });
  if (!user || user.role !== 'ADMIN')
    throw new Error(`No administrator account with the e-mail "${email}".`);
  return TwoFactorService.reset(user.id, null, 'Reset from the server command line', {
    userAgent: 'admin:2fa-reset',
  });
}

function confirm(question: string): Promise<boolean> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) =>
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim().toUpperCase() === 'RESET');
    }),
  );
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const email = args[args.indexOf('--email') + 1];
  if (!args.includes('--email') || !email) {
    console.error(usage);
    process.exit(1);
  }
  if (
    !args.includes('--yes') &&
    !(await confirm(
      `This removes the two-factor setup of ${email} and signs them out. Type RESET to continue: `,
    ))
  ) {
    console.log('Cancelled.');
    return;
  }
  try {
    const result = await resetAdminTwoFactor(email);
    console.log('✅ Two-factor setup reset.');
    console.log(`   Sessions revoked: ${result.sessionsRevoked}`);
    console.log(
      '   One-time enrolment code (shown ONCE, valid until ' +
        result.expiresAt.toISOString() +
        '):',
    );
    console.log(`     ${result.enrolmentCode}`);
    console.log('   Sign in with the password and this code to enrol an authenticator again.');
  } catch (error) {
    console.error('❌', error instanceof Error ? error.message : error);
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

if (process.argv[1] && /admin-2fa-reset\.(ts|js)$/.test(process.argv[1])) {
  void main();
}
