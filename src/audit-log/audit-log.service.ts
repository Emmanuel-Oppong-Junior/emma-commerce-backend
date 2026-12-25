import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { caseInsensitive } from '../prisma/dialects/case-insensitive';
import { badRequest } from '../commons/refusals';
import { RangeRefusal } from '../analytics/domain/report-range';
import { AUDIT_ACTIONS } from '../commons/audit.service';
import { AuditLogArgs, AuditLogNames, AuditLogPage } from './audit-log.entities';

const ignoringCase = (value: string) => caseInsensitive({ equals: value.trim() });

/** The filters as a Prisma condition: names and the actor's email ignoring case (UAT-120); `from` inclusive, `to` exclusive. */
export function auditLogWhere(args: Omit<AuditLogArgs, 'first' | 'after'>): Prisma.AuditLogWhereInput {
  const { entity, entityId, action, actorId, actorEmail, from, to } = args;
  if (from && to && from >= to) {
    throw badRequest(
      RangeRefusal.INVALID_DATE_RANGE,
      `from (${from.toISOString()}) must be before to (${to.toISOString()})`,
    );
  }
  return {
    ...(entity && { entity: ignoringCase(entity) }),
    ...(entityId && { entityId }),
    ...(action && { action: ignoringCase(action) }),
    ...(actorId && { userId: actorId }),
    ...(actorEmail && { user: { email: ignoringCase(actorEmail) } }),
    ...((from || to) && { createdAt: { ...(from && { gte: from }), ...(to && { lt: to }) } }),
  };
}

@Injectable()
export class AuditLogService {
  constructor(private readonly prisma: PrismaService) {}

  /** Newest first, keyset-paged on (createdAt, id). */
  async list({ first, after, ...filters }: AuditLogArgs): Promise<AuditLogPage> {
    const where = auditLogWhere(filters);
    const cursor = after
      ? await this.prisma.auditLog.findUnique({ where: { id: after }, select: { id: true, createdAt: true } })
      : null;
    if (after && !cursor) throw badRequest('INVALID_CURSOR', `Unknown cursor "${after}"`);
    const [rows, totalCount] = await Promise.all([
      this.prisma.auditLog.findMany({
        where: cursor
          ? {
              AND: [
                where,
                {
                  OR: [{ createdAt: { lt: cursor.createdAt } }, { createdAt: cursor.createdAt, id: { lt: cursor.id } }],
                },
              ],
            }
          : where,
        include: { user: { select: { id: true, name: true, email: true } } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: first + 1,
      }),
      this.prisma.auditLog.count({ where }),
    ]);
    const nodes = rows.slice(0, first).map(({ user, ...entry }) => ({ ...entry, actor: user }));
    return { nodes, totalCount, hasNextPage: rows.length > first };
  }

  /** The record kinds the trail holds and every action name (the catalogue plus any older name still recorded). */
  async names(): Promise<AuditLogNames> {
    const [entities, actions] = await Promise.all([
      this.prisma.auditLog.findMany({ distinct: ['entity'], select: { entity: true }, orderBy: { entity: 'asc' } }),
      this.prisma.auditLog.findMany({ distinct: ['action'], select: { action: true } }),
    ]);
    return {
      entities: entities.map(({ entity }) => entity),
      actions: [...new Set([...AUDIT_ACTIONS, ...actions.map(({ action }) => action)])].sort(),
    };
  }
}
