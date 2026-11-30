import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { UserRole } from '@prisma/client';
import {
  AuditExportService,
  AUDIT_EXPORT_HEADER,
  csvCell,
  csvRow,
} from '../src/modules/audit/audit-export.service.js';
import { prisma, resetDatabase } from './helpers/db.js';
import { api, createUser, type TestUser } from './helpers/factory.js';
import { stepUpAdmin } from './helpers/two-factor.js';

/** Audit-log CSV export: admin-only, audited, same filters as the viewer, capped, and safe to open in a spreadsheet. */
const LEADERS = ['=', '+', '-', '@', '\t', '\r'] as const;
const DANGEROUS = /^[=+\-@\t\r]/;

/** RFC 4180 parser: returns what a spreadsheet would put in each cell. Strips the UTF-8 BOM. */
function parseCsv(input: string): string[][] {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r' && text[i + 1] === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      i += 1;
    } else cell += ch;
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

const binary = (
  response: import('superagent').Response,
  callback: (err: Error | null, body: Buffer) => void,
) => {
  const chunks: Buffer[] = [];
  response.on('data', (c: Buffer) => chunks.push(c));
  response.on('end', () => callback(null, Buffer.concat(chunks)));
};

describe('csvCell / csvRow (pure)', () => {
  it.each(LEADERS)('neutralises a cell starting with %j', (leader) => {
    const out = csvCell(`${leader}1+1`);
    expect(out.replace(/^"/, '').startsWith("'")).toBe(true);
    expect(parseCsv(out)[0][0]).toBe(`'${leader}1+1`);
  });

  it('leaves ordinary cells alone, including numbers, dashes inside text and values that merely contain a trigger', () => {
    for (const safe of [
      'plain',
      '2026-03-01T10:00:00.000Z',
      'a=b',
      'x+y',
      'well-known',
      'me@host',
      '',
      "'already",
    ]) {
      expect(parseCsv(csvCell(safe) + '\r\n')[0][0]).toBe(safe);
    }
    expect(csvCell(null)).toBe('');
  });

  it('quotes commas, quotes and line breaks and round-trips them with Unicode', () => {
    const tricky = [
      'a,b',
      'say "hi"',
      'line\nbreak',
      'both,"\r\n',
      'Γεώργιος 張偉 தமிழ் 😀',
      '{"k":"v,w"}',
    ];
    expect(parseCsv(csvRow(tricky))[0]).toEqual(tricky);
  });

  it('cuts an enormous cell below the spreadsheet limit instead of corrupting the row', () => {
    const out = parseCsv(csvRow(['x'.repeat(40_000), 'next']))[0];
    expect(out[0].length).toBeLessThan(32_767);
    expect(out[0]).toMatch(/…\[truncated\]$/);
    expect(out[1]).toBe('next');
  });
});

describe('GET /admin/audit-logs/export', () => {
  let admin: TestUser;
  let author: TestUser;
  let evaluator: TestUser;
  let actorOne: TestUser;
  let actorTwo: TestUser;
  const exportCsv = (query = '', who: TestUser = admin) =>
    api()
      .get(`/api/v1/admin/audit-logs/export${query}`)
      .set('Authorization', who.auth)
      .buffer(true)
      .parse(binary);
  const viewer = (query = '') =>
    api()
      .get(`/api/v1/admin/audit-logs?pageSize=200${query ? '&' + query.replace(/^\?/, '') : ''}`)
      .set('Authorization', admin.auth);
  const body = (res: { body: unknown }) => (res.body as Buffer).toString('utf8');
  const rowsOf = async (query = '') => parseCsv(body(await exportCsv(query)));

  const entry = (
    data: Partial<{
      userId: string | null;
      userRole: string;
      action: string;
      entityType: string;
      entityId: string;
      ipAddress: string | null;
      details: object | number | string;
      createdAt: Date;
    }> = {},
  ) =>
    prisma.auditLog.create({
      data: {
        userId: data.userId ?? null,
        userRole: data.userRole ?? 'ADMIN',
        action: data.action ?? 'TEST_ACTION',
        entityType: data.entityType ?? 'Thing',
        entityId: data.entityId ?? 'thing-1',
        ipAddress: data.ipAddress ?? '203.0.113.7',
        details: (data.details ?? {}) as never,
        ...(data.createdAt ? { createdAt: data.createdAt } : {}),
      },
    });

  beforeAll(async () => {
    await resetDatabase();
    admin = await createUser({ role: UserRole.ADMIN });
    author = await createUser({ role: UserRole.AUTHOR });
    evaluator = await createUser({ role: UserRole.EVALUATOR });
    actorOne = await createUser({
      role: UserRole.EVALUATOR,
      email: 'actor.one@export.example.test',
    });
    actorTwo = await createUser({ role: UserRole.AUTHOR, email: 'actor.two@export.example.test' });
    await stepUpAdmin(admin);
  });

  afterEach(() => {
    AuditExportService.batchSize = 1000;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('is closed to anonymous callers, authors and evaluators', async () => {
    expect((await api().get('/api/v1/admin/audit-logs/export')).status).toBe(401);
    for (const who of [author, evaluator]) {
      const res = await exportCsv('', who);
      expect(res.status).toBe(403);
      expect(body(res)).not.toContain('Entry ID');
    }
    expect(await prisma.auditLog.count({ where: { action: 'AUDIT_LOG_EXPORTED' } })).toBe(0);
  });

  it('answers with a UTF-8 CSV that opens correctly in a spreadsheet: BOM, header, CRLF, attachment, no caching', async () => {
    await entry({
      action: 'FIRST_ENTRY',
      details: { note: 'Γεώργιος Παπαδόπουλος, 張偉明, கமலா' },
    });
    const res = await exportCsv();
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(res.headers['content-disposition']).toMatch(
      /^attachment; filename="audit-log-\d{8}-\d{6}\.csv"$/,
    );
    expect(res.headers['cache-control']).toContain('no-store');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    const bytes = res.body as Buffer;
    expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]); // BOM
    const text = bytes.toString('utf8');
    expect(text.slice(1).startsWith(AUDIT_EXPORT_HEADER.join(',') + '\r\n')).toBe(true);
    expect(text.replace(/\r\n/g, '').includes('\n')).toBe(false); // every line ends CRLF (no bare LF outside quotes)
    const rows = parseCsv(text);
    const mine = rows.find((r) => r[4] === 'FIRST_ENTRY');
    expect(mine?.[8]).toContain('Γεώργιος Παπαδόπουλος, 張偉明, கமலா'); // Unicode intact (details is JSON; quotes and commas survive)
    expect(JSON.parse(mine?.[8] ?? '{}').note).toBe('Γεώργιος Παπαδόπουλος, 張偉明, கமலா');
  });

  describe('hostile values are neutralised in every column', () => {
    const columns = {
      action: 4,
      entityType: 5,
      entityId: 6,
      ipAddress: 7,
      userRole: 3,
    } as const;

    it.each(LEADERS)(
      'a value starting with %j in action, entity type, entity id, address and role',
      async (leader) => {
        const tag = leader === '\t' ? 'TAB' : leader === '\r' ? 'CR' : leader;
        const hostile = `${leader}CMD|' /C calc'!A0`;
        const marker = `hostile-${tag.replace(/[^A-Za-z]/g, 'x')}-${Math.random().toString(36).slice(2, 7)}`;
        // only the marker identifies the row; every checked column carries the hostile value
        await entry({
          action: hostile.slice(0, 100),
          entityType: hostile.slice(0, 100),
          entityId: `${leader}${marker}`.slice(0, 36),
          ipAddress: hostile.slice(0, 45),
          userRole: hostile,
          details: {},
        });
        const rows = await rowsOf();
        const row = rows.find((r) => r[6] === `'${leader}${marker}`.slice(0, 37));
        expect(row, `row for ${JSON.stringify(leader)}`).toBeDefined();
        for (const [name, index] of Object.entries(columns)) {
          expect(row?.[index].startsWith("'"), `${name} must start with an apostrophe`).toBe(true);
          expect(DANGEROUS.test(row?.[index] ?? '')).toBe(false);
        }
        expect(row?.[4]).toBe(`'${hostile}`.slice(0, 101));
      },
    );

    it('also neutralises a hostile actor e-mail and a details value that is a bare number or text', async () => {
      const mailbox = await createUser({
        role: UserRole.EVALUATOR,
        email: '=hyperlink("http://evil.example")@export.example.test',
      });
      await entry({ userId: mailbox.id, action: 'HOSTILE_EMAIL', details: -5 });
      await entry({ action: 'HOSTILE_DETAILS_TEXT', details: '=1+1' });
      const rows = await rowsOf('?q=HOSTILE_');
      const byAction = new Map(rows.map((r) => [r[4], r]));
      expect(byAction.get('HOSTILE_EMAIL')?.[2]).toBe(
        `'=hyperlink("http://evil.example")@export.example.test`,
      );
      expect(byAction.get('HOSTILE_EMAIL')?.[8]).toBe("'-5"); // JSON text -5 would otherwise be a formula-looking cell
      expect(byAction.get('HOSTILE_DETAILS_TEXT')?.[8]).toBe('"=1+1"'); // JSON text starts with a quote: inert
    });

    it('leaves no cell anywhere in the file that a spreadsheet would run as a formula', async () => {
      const rows = await rowsOf();
      expect(rows.length).toBeGreaterThan(10);
      for (const row of rows.slice(1)) {
        for (const cell of row) expect(DANGEROUS.test(cell), JSON.stringify(cell)).toBe(false);
      }
      expect(rows.every((r) => r.length === AUDIT_EXPORT_HEADER.length)).toBe(true);
    });
  });

  describe('filters match the audit viewer exactly', () => {
    beforeAll(async () => {
      await resetDatabase();
      admin = await createUser({ role: UserRole.ADMIN });
      actorOne = await createUser({
        role: UserRole.EVALUATOR,
        email: 'actor.one@export.example.test',
      });
      actorTwo = await createUser({
        role: UserRole.AUTHOR,
        email: 'actor.two@export.example.test',
      });
      await stepUpAdmin(admin);
      const days = (n: number) => new Date(Date.UTC(2026, 1, n, 12, 0, 0));
      for (let i = 1; i <= 28; i += 1) {
        await entry({
          userId: i % 3 === 0 ? actorOne.id : i % 3 === 1 ? actorTwo.id : null,
          action:
            i % 4 === 0
              ? 'PAPER_SUBMITTED'
              : i % 4 === 1
                ? 'REVIEW_SUBMITTED'
                : 'REVIEW_REMINDER_SENT',
          entityType: i % 2 === 0 ? 'Paper' : 'ReviewAssignment',
          // Unique per row (not entity-${i % 5} as before): some rows use action REVIEW_REMINDER_SENT,
          // which the real reminder sweep now enforces at most once per (action, entityId) — see the
          // unique index added in migration 20261129100000_reminder_log_claim.
          entityId: `entity-${i}`,
          createdAt: days(i),
        });
      }
    });

    const cases: Array<[string, string]> = [
      ['no filter', ''],
      ['action', '?action=PAPER_SUBMITTED'],
      ['entity type', '?entityType=ReviewAssignment'],
      ['entity id', '?entityId=entity-3'],
      ['actor', '?userId=ACTOR_ONE'],
      ['text in action', '?q=review'],
      ['start date', '?startDate=2026-02-10'],
      ['end date', '?endDate=2026-02-15'],
      ['date range', '?startDate=2026-02-05&endDate=2026-02-20'],
      ['combined', '?entityType=Paper&q=PAPER&startDate=2026-02-03&userId=ACTOR_ONE'],
      ['nothing matches', '?action=DOES_NOT_EXIST'],
    ];

    it.each(cases)('%s: same rows, same order as the viewer', async (_label, rawQuery) => {
      const query = rawQuery.replace('ACTOR_ONE', actorOne.id);
      const shown = await viewer(query);
      const exported = (await rowsOf(query)).slice(1);
      expect(shown.status).toBe(200);
      expect(exported.map((r) => r[0])).toEqual(shown.body.data.map((e: { id: string }) => e.id));
      // and the cells say the same thing as the viewer's
      const first = shown.body.data[0];
      if (first) {
        expect(exported[0].slice(1, 8)).toEqual([
          first.timestamp,
          first.user?.email ?? '',
          first.userRole,
          first.action,
          first.entityType,
          first.entityId,
          first.ipAddress ?? '',
        ]);
      }
    });

    it('ignores paging parameters (the viewer pages, the export does not) and rejects malformed filters', async () => {
      expect((await rowsOf('?action=PAPER_SUBMITTED&page=3&pageSize=5')).length).toBe(
        (await rowsOf('?action=PAPER_SUBMITTED')).length,
      );
      for (const bad of [
        '?startDate=yesterday',
        '?userId=not-a-uuid',
        '?action=',
        '?entityId=' + 'x'.repeat(37),
      ]) {
        expect((await exportCsv(bad)).status, bad).toBe(400);
      }
    });
  });

  describe('row cap and streaming', () => {
    beforeAll(async () => {
      await resetDatabase();
      admin = await createUser({ role: UserRole.ADMIN });
      await stepUpAdmin(admin);
      const base = Date.UTC(2026, 5, 1);
      await prisma.auditLog.createMany({
        data: Array.from({ length: 250 }, (_, i) => ({
          userRole: 'ADMIN',
          action: 'BULK_ROW',
          entityType: 'Thing',
          entityId: `row-${String(i).padStart(3, '0')}`,
          details: {},
          createdAt: new Date(base + i * 1000),
        })),
      });
    });

    it('sends the newest rows up to the cap and says so, in headers and in the audit entry', async () => {
      const res = await exportCsv('?action=BULK_ROW');
      expect(res.headers['x-export-row-cap']).toBe('200');
      expect(res.headers['x-export-rows']).toBe('200');
      expect(res.headers['x-export-truncated']).toBe('true');
      const rows = parseCsv(body(res)).slice(1);
      expect(rows).toHaveLength(200);
      expect(rows[0][6]).toBe('row-249'); // newest first
      expect(rows[199][6]).toBe('row-050'); // the 50 oldest were left out, not the newest
      const logged = await prisma.auditLog.findFirstOrThrow({
        where: { action: 'AUDIT_LOG_EXPORTED' },
        orderBy: { createdAt: 'desc' },
      });
      expect(logged.details).toMatchObject({
        matchedRows: 250,
        exportedRows: 200,
        truncated: true,
        rowCap: 200,
        filters: { action: 'BULK_ROW' },
      });
    });

    it('reports a complete export as not truncated', async () => {
      const res = await exportCsv('?action=BULK_ROW&startDate=2026-06-01T00:03:20.000Z');
      expect(res.headers['x-export-truncated']).toBe('false');
      expect(Number(res.headers['x-export-rows'])).toBe(parseCsv(body(res)).length - 1);
    });

    it('streams across batch boundaries without gaps or duplicates, even when many rows share one timestamp', async () => {
      const same = new Date(Date.UTC(2026, 0, 1));
      await prisma.auditLog.createMany({
        data: Array.from({ length: 120 }, (_, i) => ({
          userRole: 'ADMIN',
          action: 'SAME_TIME',
          entityType: 'Thing',
          entityId: `same-${i}`,
          details: {},
          createdAt: same,
        })),
      });
      AuditExportService.batchSize = 25;
      const rows = (await rowsOf('?action=SAME_TIME')).slice(1);
      expect(rows).toHaveLength(120);
      expect(new Set(rows.map((r) => r[0])).size).toBe(120);
      expect(new Set(rows.map((r) => r[6])).size).toBe(120);
    });
  });

  describe('audit of the export itself', () => {
    it('records who exported what before anything is sent, and an export never contains its own record', async () => {
      const before = await prisma.auditLog.count({ where: { action: 'AUDIT_LOG_EXPORTED' } });
      const res = await exportCsv('?action=BULK_ROW&entityType=Thing');
      expect(res.status).toBe(200);
      const logged = await prisma.auditLog.findMany({
        where: { action: 'AUDIT_LOG_EXPORTED' },
        orderBy: { createdAt: 'desc' },
      });
      expect(logged.length).toBe(before + 1);
      expect(logged[0]).toMatchObject({
        userId: admin.id,
        userRole: 'ADMIN',
        entityType: 'AuditLog',
      });
      expect(parseCsv(body(res)).some((r) => r[0] === logged[0].id)).toBe(false);

      // the next export does contain it: the trail is complete, just not recursive
      const next = await rowsOf('?action=AUDIT_LOG_EXPORTED');
      expect(next.some((r) => r[0] === logged[0].id)).toBe(true);
    });

    it('excludes its own record by id, not by time (regression: a same-millisecond entry pushed out the oldest row)', async () => {
      // With the snapshot a minute ahead of the clock, the export's own entry falls INSIDE the time range, exactly the
      // situation that used to happen by chance when both landed in one millisecond.
      await prisma.auditLog.create({
        data: {
          userRole: 'ADMIN',
          action: 'OLDEST_MARKER',
          entityType: 'Thing',
          entityId: 'oldest',
          details: {},
          createdAt: new Date(Date.UTC(2020, 0, 1)),
        },
      });
      const expected = await prisma.auditLog.count();
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(Date.now() + 60_000);
      let res;
      try {
        res = await exportCsv();
      } finally {
        vi.useRealTimers();
      }
      const rows = parseCsv(body(res)).slice(1);
      expect(rows).toHaveLength(Math.min(expected, 200));
      expect(Number((res as { headers: Record<string, string> }).headers['x-export-rows'])).toBe(
        rows.length,
      );
      expect(rows.length).toBeGreaterThan(0);
      // nothing was displaced to make room for it: the oldest matching row is still there when it fits under the cap
      if (expected <= 200) expect(rows.some((r) => r[4] === 'OLDEST_MARKER')).toBe(true);
    });

    it('does not record a refused attempt as an export', async () => {
      const before = await prisma.auditLog.count({ where: { action: 'AUDIT_LOG_EXPORTED' } });
      await exportCsv('', author);
      await exportCsv('?startDate=nonsense');
      expect(await prisma.auditLog.count({ where: { action: 'AUDIT_LOG_EXPORTED' } })).toBe(before);
    });
  });
});
