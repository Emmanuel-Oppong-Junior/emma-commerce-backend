import { BadRequestException } from '@nestjs/common';
import { auditLogWhere } from './audit-log.service';

describe('auditLogWhere', () => {
  it('matches everything without filters', () => {
    expect(auditLogWhere({})).toEqual({});
  });

  it('maps each filter to its own condition, the actor to userId and the range to [from, to)', () => {
    const from = new Date('2026-01-01T00:00:00Z');
    const to = new Date('2026-02-01T00:00:00Z');

    expect(auditLogWhere({ entity: 'Variant', entityId: 'v1', action: 'UPDATE', actorId: 'u1', from, to })).toEqual({
      entity: 'Variant',
      entityId: 'v1',
      action: 'UPDATE',
      userId: 'u1',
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
