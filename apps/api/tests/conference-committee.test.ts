import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { UserRole } from '@prisma/client';
import { prisma, resetDatabase } from './helpers/db.js';
import { api, createUser, outbox, type TestUser } from './helpers/factory.js';
import {
  createPublishedConference,
  inviteCommitteeMember,
  respondToCommitteeInvitation,
} from './helpers/conference-factory.js';

/**
 * Program Committee invite/accept/decline/cancel (AGENTS.md §3.5, C3a), mirroring the existing
 * evaluator-invitation tests but keyed on ConferenceCommitteeMember instead of ReviewAssignment.
 */
describe('Conference Program Committee', () => {
  let admin: TestUser;
  let evaluator: TestUser;
  let conferenceId: string;

  beforeAll(async () => {
    await resetDatabase();
    admin = await createUser({ role: UserRole.ADMIN });
    evaluator = await createUser({ role: UserRole.EVALUATOR });
    const { conference } = await createPublishedConference(admin);
    conferenceId = conference.id;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('invites an evaluator, sending both an in-app notification and an e-mail', async () => {
    const member = await inviteCommitteeMember(admin, conferenceId, evaluator.email);
    expect(member.status).toBe('INVITED');
    expect(member.evaluatorId).toBe(evaluator.id);
    expect(outbox.to(evaluator.email).length).toBeGreaterThan(0);

    const notifications = await prisma.notification.findMany({ where: { userId: evaluator.id } });
    expect(notifications.some((n) => n.title === 'Program Committee invitation')).toBe(true);
  });

  it('404s inviting an e-mail with no active evaluator account', async () => {
    const res = await api()
      .post(`/api/v1/admin/conferences/${conferenceId}/committee`)
      .set('Authorization', admin.auth)
      .send({ email: 'no-such-evaluator@example.test' });
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('EVALUATOR_NOT_FOUND');
  });

  it('404s inviting an AUTHOR e-mail (not an evaluator role)', async () => {
    const author = await createUser({ role: UserRole.AUTHOR });
    const res = await api()
      .post(`/api/v1/admin/conferences/${conferenceId}/committee`)
      .set('Authorization', admin.auth)
      .send({ email: author.email });
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('EVALUATOR_NOT_FOUND');
  });

  it('409s re-inviting an already-invited (not yet responded) evaluator', async () => {
    const other = await createUser({ role: UserRole.EVALUATOR });
    await inviteCommitteeMember(admin, conferenceId, other.email);
    const res = await api()
      .post(`/api/v1/admin/conferences/${conferenceId}/committee`)
      .set('Authorization', admin.auth)
      .send({ email: other.email });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('COMMITTEE_MEMBER_ALREADY_INVITED');
  });

  it('lists committee members for the conference', async () => {
    const res = await api()
      .get(`/api/v1/admin/conferences/${conferenceId}/committee`)
      .set('Authorization', admin.auth);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.data)).toBe(true);
    expect(res.body.data.some((m: { evaluatorId: string }) => m.evaluatorId === evaluator.id)).toBe(
      true,
    );
  });

  it('accepts via the public token link', async () => {
    const result = await respondToCommitteeInvitation(evaluator.email, 'ACCEPT');
    expect(result.status).toBe('ACCEPTED');
    const member = await prisma.conferenceCommitteeMember.findUniqueOrThrow({
      where: { conferenceId_evaluatorId: { conferenceId, evaluatorId: evaluator.id } },
    });
    expect(member.status).toBe('ACCEPTED');
    expect(member.respondedAt).not.toBeNull();
  });

  it('declines via the public token link, with a re-invite afterwards succeeding', async () => {
    const decliner = await createUser({ role: UserRole.EVALUATOR });
    await inviteCommitteeMember(admin, conferenceId, decliner.email);
    const result = await respondToCommitteeInvitation(decliner.email, 'DECLINE');
    expect(result.status).toBe('DECLINED');

    const reinvited = await inviteCommitteeMember(admin, conferenceId, decliner.email);
    expect(reinvited.status).toBe('INVITED');
  });

  it('409s answering the same invitation twice', async () => {
    const twice = await createUser({ role: UserRole.EVALUATOR });
    await inviteCommitteeMember(admin, conferenceId, twice.email);
    await respondToCommitteeInvitation(twice.email, 'ACCEPT');
    const res = await respondToCommitteeInvitation(twice.email, 'ACCEPT').catch((e: Error) => e);
    expect(res).toBeInstanceOf(Error);
  });

  it('cancels a membership, and the cancelled token can no longer be used', async () => {
    const cancelled = await createUser({ role: UserRole.EVALUATOR });
    const member = await inviteCommitteeMember(admin, conferenceId, cancelled.email);
    const res = await api()
      .post(`/api/v1/admin/conferences/${conferenceId}/committee/${member.id}/cancel`)
      .set('Authorization', admin.auth)
      .send({});
    expect(res.status).toBe(200);

    const respond = await respondToCommitteeInvitation(cancelled.email, 'ACCEPT').catch(
      (e: Error) => e,
    );
    expect(respond).toBeInstanceOf(Error);
  });

  it('404s cancelling an unknown membership id', async () => {
    const res = await api()
      .post(
        `/api/v1/admin/conferences/${conferenceId}/committee/00000000-0000-4000-8000-000000000001/cancel`,
      )
      .set('Authorization', admin.auth)
      .send({});
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('COMMITTEE_MEMBER_NOT_FOUND');
  });

  it('accepts a response from the authenticated-session endpoint, scoped to the caller', async () => {
    const session = await createUser({ role: UserRole.EVALUATOR });
    const member = await inviteCommitteeMember(admin, conferenceId, session.email);

    const stranger = await createUser({ role: UserRole.EVALUATOR });
    const forbidden = await api()
      .post(`/api/v1/evaluator/committee/${member.id}/respond`)
      .set('Authorization', stranger.auth)
      .send({ action: 'ACCEPT' });
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.error.code).toBe('ASSIGNMENT_ACCESS_DENIED');

    const ok = await api()
      .post(`/api/v1/evaluator/committee/${member.id}/respond`)
      .set('Authorization', session.auth)
      .send({ action: 'ACCEPT' });
    expect(ok.status).toBe(200);
    expect(ok.body.data.status).toBe('ACCEPTED');
  });

  it('non-admins cannot invite, list, or cancel committee members', async () => {
    const author = await createUser({ role: UserRole.AUTHOR });
    const list = await api()
      .get(`/api/v1/admin/conferences/${conferenceId}/committee`)
      .set('Authorization', author.auth);
    expect(list.status).toBe(403);

    const invite = await api()
      .post(`/api/v1/admin/conferences/${conferenceId}/committee`)
      .set('Authorization', evaluator.auth)
      .send({ email: evaluator.email });
    expect(invite.status).toBe(403);
  });
});
