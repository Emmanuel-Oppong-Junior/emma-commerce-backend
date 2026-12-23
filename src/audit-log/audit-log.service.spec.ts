import { BadRequestException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { auditLogWhere } from './audit-log.service';

describe('auditLogWhere', () => {
  it('matches everything without filters', () => {
    expect(auditLogWhere({})).toEqual({});
  });

  it('maps each filter to its own condition, names and the actor email ignoring case (UAT-120), the range to [from, to)', () => {
    const from = new Date('2026-01-01T00:00:00Z');
    const to = new Date('2026-02-01T00:00:00Z');
    const insensitive = (equals: string) => ({ equals, mode: Prisma.QueryMode.insensitive });

    expect(
      auditLogWhere({
        entity: 'variant',
        entityId: 'v1',
        action: ' update ',
        actorId: 'u1',
        actorEmail: 'Owner@Example.com',
        from,
        to,
      }),
    ).toEqual({
      entity: insensitive('variant'),
      entityId: 'v1',
      action: insensitive('update'),
      userId: 'u1',
      user: { email: insensitive('Owner@Example.com') },
      createdAt: { gte: from, lt: to },
    });
    expect(auditLogWhere({ to })).toEqual({ createdAt: { lt: to } });
  });

  it('refuses an empty or reversed range', () => {
    const at = new Date('2026-01-01T00:00:00Z');

    expect(() => auditLogWhere({ from: at, to: at })).toThrow(BadRequestException);
    expect(() => auditLogWhere({ from: new Date('2026-02-01T00:00:00Z'), to: at })).toThrow(BadRequestException);
  });
});
