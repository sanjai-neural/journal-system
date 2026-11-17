import { E2E } from '../../../playwright.config';
import { createCodeSource } from './totp';

/** Codes for the bootstrap administrator. One source for the whole run, so API and browser sign-ins never collide. */
export const adminCodes = createCodeSource(E2E.adminTotpSecret, E2E.totpStepSeconds);
