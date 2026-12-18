import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  NotFoundException,
} from '@nestjs/common';

/**
 * Reasons shared by several modules. Module-specific reasons are written where they are thrown; every refusal names
 * one in `extensions.reason` (src/commons/refusal-contract.spec.ts checks it).
 */
export const Refusal = {
  /** Rate limit of an operation (per IP or user): `retryAfterSeconds`. */
  RATE_LIMITED: 'RATE_LIMITED',
  /** The caller's role lacks a permission the operation needs: `permissions` lists the missing ones. */
  MISSING_PERMISSION: 'MISSING_PERMISSION',
  /** A unique value is taken: `fields` names the columns when known. */
  ALREADY_EXISTS: 'ALREADY_EXISTS',
  /** Other records still refer to this one, so it cannot be changed or removed. */
  IN_USE: 'IN_USE',
  /** The record's status does not allow this step, or it changed since it was read: read it again. */
  INVALID_STATUS_TRANSITION: 'INVALID_STATUS_TRANSITION',
} as const;

export type RefusalDetails = Record<string, unknown>;

function body(reason: string, message: string, details?: RefusalDetails) {
  return { message, extensions: { ...details, reason } };
}

export function badRequest(reason: string, message: string, details?: RefusalDetails): BadRequestException {
  return new BadRequestException(body(reason, message, details));
}

export function conflict(reason: string, message: string, details?: RefusalDetails): ConflictException {
  return new ConflictException(body(reason, message, details));
}

export function forbidden(reason: string, message: string, details?: RefusalDetails): ForbiddenException {
  return new ForbiddenException(body(reason, message, details));
}

export function notFound(reason: string, message: string, details?: RefusalDetails): NotFoundException {
  return new NotFoundException(body(reason, message, details));
}

/** HTTP 429 / TOO_MANY_REQUESTS; REST responses also get a Retry-After header (AllExceptionsFilter). */
export function tooManyRequests(
  reason: string,
  message: string,
  retryAfterSeconds: number,
  details?: RefusalDetails,
): HttpException {
  return new HttpException(body(reason, message, { ...details, retryAfterSeconds }), HttpStatus.TOO_MANY_REQUESTS);
}
