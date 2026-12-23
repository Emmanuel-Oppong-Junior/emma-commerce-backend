import { Injectable } from '@nestjs/common';
import { Request } from 'express';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditAction, AuditService } from '../../commons/audit.service';
import { Prisma } from '../../generated/prisma/client';

const USER_AGENT_MAX_LENGTH = 200;

export type SignInMethod = 'PASSWORD' | 'GOOGLE' | 'FACEBOOK';

/** Where a sign-in request came from, as recorded in the audit trail. */
export interface SignInClient {
  ip?: string;
  userAgent?: string;
}

export type SignInEventAction = Extract<
  AuditAction,
  'SIGN_IN' | 'SIGN_IN_FAILED' | 'SIGN_IN_LOCKED' | 'SECOND_FACTOR_LOCKED' | 'SIGN_OUT'
>;

export function signInClient(req: Pick<Request, 'ip' | 'headers'> | undefined): SignInClient {
  const userAgent = req?.headers?.['user-agent'];
  return {
    ...(req?.ip && { ip: req.ip }),
    ...(typeof userAgent === 'string' && userAgent && { userAgent: userAgent.slice(0, USER_AGENT_MAX_LENGTH) }),
  };
}

/**
 * Staff sign-ins, failures, lockouts and sign-outs in the audit trail (UAT-120), entity `User` and the account as both
 * record and actor. Customer accounts are left out: the trail is the Owner's view of staff. Never a password, token or
 * code; only the method, the client address and user agent, and a reason.
 */
@Injectable()
export class SignInAudit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async record(
    userId: string,
    action: SignInEventAction,
    details: { method?: SignInMethod; secondFactor?: boolean; reason?: string; client?: SignInClient } = {},
  ): Promise<void> {
    const staff = await this.prisma.storeMembership.findFirst({ where: { userId }, select: { id: true } });
    if (!staff) return;
    const { client, ...rest } = details;
    const recorded = JSON.parse(JSON.stringify({ ...rest, ...client })) as Prisma.InputJsonObject;
    await this.audit.log({ entity: 'User', entityId: userId, action, userId, details: recorded });
  }
}
