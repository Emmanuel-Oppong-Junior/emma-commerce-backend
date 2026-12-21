import { HttpException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';

/** Values of `extensions.reason` on a refused `refreshToken`. */
export const RefreshRefusal = {
  /** Not a refresh token of ours, expired, or its account is gone. */
  INVALID_REFRESH_TOKEN: 'INVALID_REFRESH_TOKEN',
  /** Signed out, or ended with every session (password change, archive): this session only, sign in again. */
  REFRESH_TOKEN_REVOKED: 'REFRESH_TOKEN_REVOKED',
  /** Already exchanged for a new one: taken as stolen, so every session of the account was ended. */
  REFRESH_TOKEN_REUSED: 'REFRESH_TOKEN_REUSED',
  /** Past the absolute session lifetime. */
  SESSION_EXPIRED: 'SESSION_EXPIRED',
  /** The database was busy: nothing changed, retry with the same refresh token. */
  REFRESH_UNAVAILABLE: 'REFRESH_UNAVAILABLE',
} as const;

type UnauthenticatedReason = Exclude<keyof typeof RefreshRefusal, 'REFRESH_UNAVAILABLE'>;

const MESSAGES: Record<UnauthenticatedReason, string> = {
  INVALID_REFRESH_TOKEN: 'Invalid or expired refresh token',
  REFRESH_TOKEN_REVOKED: 'Invalid or expired refresh token: this session was signed out, sign in again',
  REFRESH_TOKEN_REUSED: 'Invalid or expired refresh token: it was already used, so every session was signed out',
  SESSION_EXPIRED: 'Session has expired, please sign in again',
};

export function refreshRefused(reason: UnauthenticatedReason): UnauthorizedException {
  return new UnauthorizedException({ message: MESSAGES[reason], extensions: { reason } });
}

export function refreshUnavailable(): HttpException {
  return new ServiceUnavailableException({
    message: 'The session could not be refreshed right now: try again with the same refresh token',
    extensions: { reason: RefreshRefusal.REFRESH_UNAVAILABLE },
  });
}
