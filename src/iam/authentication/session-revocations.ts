import { Inject, Injectable } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { Redis } from 'ioredis';
import { REDIS_CLIENT } from '../../redis/redis.module';
import jwtConfig from '../config/jwt.config';

export interface AccessTokenClaims {
  sub: string;
  /** Session id; absent on tokens from before sessions had ids. */
  sid?: string;
  /** The user's session generation when the token was issued; absent means 0. */
  sgen?: number;
}

/**
 * True when the access token belongs to a signed-out session, or was issued in an earlier session generation (every
 * session of the user was ended since). A counter rather than a time, so clock skew between instances cannot refuse a
 * token issued just after the change.
 */
export function isAccessTokenRevoked(claims: AccessTokenClaims, sessionRevoked: boolean, generation: number): boolean {
  return sessionRevoked || (claims.sgen ?? 0) !== generation;
}

/**
 * Ended sessions, so an access token stops working at sign-out, refresh-token reuse, password change or reset and email
 * change, not when it expires. In Redis so every API instance sees it at once. A signed-out session's key lives as
 * long as an access token can; the per-user generation has no expiry (one small key per user who ever ended every
 * session), since an expired counter would restart at 0 and refuse that user's current tokens. Losing Redis signs those
 * users out once.
 */
@Injectable()
export class SessionRevocations {
  constructor(
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    @Inject(jwtConfig.KEY) private readonly jwt: ConfigType<typeof jwtConfig>,
  ) {}

  async revokeSession(sessionId: string): Promise<void> {
    await this.redis.set(this.sessionKey(sessionId), '1', 'EX', this.jwt.accessTokenTtl);
  }

  async revokeAllSessions(userId: string): Promise<void> {
    await this.redis.incr(this.generationKey(userId));
  }

  /** The generation to put in a new access token (`sgen`). */
  async generation(userId: string): Promise<number> {
    return Number((await this.redis.get(this.generationKey(userId))) ?? 0);
  }

  async isRevoked(claims: AccessTokenClaims): Promise<boolean> {
    const keys = [this.generationKey(claims.sub), ...(claims.sid ? [this.sessionKey(claims.sid)] : [])];
    const [generation, session = null] = await this.redis.mget(...keys);
    return isAccessTokenRevoked(claims, session !== null, Number(generation ?? 0));
  }

  private sessionKey(sessionId: string): string {
    return `auth:session-revoked:${sessionId}`;
  }

  private generationKey(userId: string): string {
    return `auth:session-generation:${userId}`;
  }
}
