import fs from 'node:fs';
import path from 'node:path';
import { E2E } from '../../../playwright.config';

export interface OutboxMessage {
  id: string;
  to: string;
  subject: string;
  text: string;
  html: string;
}

export function readOutbox(): OutboxMessage[] {
  if (!fs.existsSync(E2E.outboxDir)) return [];
  return fs
    .readdirSync(E2E.outboxDir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => JSON.parse(fs.readFileSync(path.join(E2E.outboxDir, f), 'utf8')) as OutboxMessage);
}

/** Polls the e-mail outbox until a message to `to` whose subject contains `subject` arrives. */
export async function waitForEmail(
  to: string,
  subject: string,
  timeoutMs = 20_000,
): Promise<OutboxMessage> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const found = readOutbox()
      .filter(
        (m) =>
          m.to.toLowerCase() === to.toLowerCase() &&
          m.subject.toLowerCase().includes(subject.toLowerCase()),
      )
      .pop();
    if (found) return found;
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(
    `No e-mail to ${to} with subject containing "${subject}" arrived within ${timeoutMs} ms. Outbox: ${JSON.stringify(readOutbox().map((m) => [m.to, m.subject]))}`,
  );
}

/** Extracts the first URL path (and query) from a message that matches `pattern`. */
export function linkFrom(message: OutboxMessage, pattern: RegExp): string {
  const match = pattern.exec(message.text);
  if (!match)
    throw new Error(`No link matching ${pattern} in e-mail "${message.subject}":\n${message.text}`);
  const url = new URL(match[0]);
  return `${url.pathname}${url.search}`;
}
