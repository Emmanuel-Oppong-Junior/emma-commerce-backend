import { BadRequestException, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { badRequest, forbidden, Refusal } from '../../commons/refusals';

/** Values of `extensions.reason` on FORBIDDEN / UNAUTHENTICATED errors, for the frontend to branch on. */
export const MFA_ENROLLMENT_REQUIRED = 'MFA_ENROLLMENT_REQUIRED';
export const STEP_UP_REQUIRED = 'STEP_UP_REQUIRED';
export const MFA_REQUIRED = 'MFA_REQUIRED';
export const ACCOUNT_INACTIVE = 'ACCOUNT_INACTIVE';
/** A staff account calling a customer self-service operation. */
export const STAFF_ACCOUNT = 'STAFF_ACCOUNT';

/** The caller lacks permissions: names them, so a client can say what the user's role is missing. */
export function missingPermissions(permissions: readonly string[], when?: string): ForbiddenException {
  const list = permissions.join(' and ');
  return forbidden(
    Refusal.MISSING_PERMISSION,
    `This needs the ${list} permission${permissions.length > 1 ? 's' : ''}${when ? ` (${when})` : ''}`,
    { permissions: [...permissions] },
  );
}

export function mfaEnrollmentRequired(): ForbiddenException {
  return new ForbiddenException({
    message: 'Your staff role requires two-factor authentication: enrol with startMfaEnrollment first',
    extensions: { reason: MFA_ENROLLMENT_REQUIRED },
  });
}

export function stepUpRequired(): ForbiddenException {
  return new ForbiddenException({
    message: 'This action needs a two-factor verification in the last 10 minutes: call stepUp first',
    extensions: { reason: STEP_UP_REQUIRED },
  });
}

/** signIn for an account with two-factor authentication: carries the challenge completeMfaSignIn needs. */
export function mfaRequired(mfaChallenge: string): UnauthorizedException {
  return new UnauthorizedException({
    message: 'Two-factor authentication required: complete sign-in with completeMfaSignIn',
    extensions: { reason: MFA_REQUIRED, mfaChallenge },
  });
}

export const INVALID_MFA_CODE = 'INVALID_MFA_CODE';

/** A wrong authenticator or recovery code: the same refusal at enrolment, sign-in completion and step-up. */
export function invalidMfaCode(): BadRequestException {
  return badRequest(INVALID_MFA_CODE, 'Invalid two-factor code');
}

/** An archived (inactive) account: shown only to someone who proved the first factor, and says nothing more. */
export function accountInactive(): UnauthorizedException {
  return new UnauthorizedException({
    message: 'This account is inactive: contact the store',
    extensions: { reason: ACCOUNT_INACTIVE },
  });
}
