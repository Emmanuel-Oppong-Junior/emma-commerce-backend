import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { badRequest } from '../commons/refusals';
import { RangeRefusal } from '../analytics/domain/report-range';
import { AuditLogArgs, AuditLogPage } from './audit-log.entities';

/** The filters as a Prisma condition; `from` inclusive, `to` exclusive. */
export function auditLogWhere(args: Omit<AuditLogArgs, 'first' | 'after'>): Prisma.AuditLogWhereInput {
  const { entity, entityId, action, actorId, from, to } = args;
  if (from && to && from >= to) {
    throw badRequest(
      RangeRefusal.INVALID_DATE_RANGE,
      `from (${from.toISOString()}) must be before to (${to.toISOString()})`,
    );
  }
  return {
    ...(entity && { entity }),
    ...(entityId && { entityId }),
    ...(action && { action }),
    ...(actorId && { userId: actorId }),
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
}
