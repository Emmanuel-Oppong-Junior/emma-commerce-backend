import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  ImATeapotException,
  InternalServerErrorException,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { classifyError, describeErrorForLog, uniqueViolationFields } from './error-classification';
import { InputValidationException } from '../validation-pipe';

// The meta shape Prisma 7 gives through the pg driver adapter: no target, the constraint name instead.
const adapterUniqueMeta = (modelName: string, constraint: Record<string, unknown>) => ({
  modelName,
  driverAdapterError: {
    name: 'DriverAdapterError',
    cause: { originalCode: '23505', kind: 'UniqueConstraintViolation', constraint, table: modelName },
  },
});

const prismaError = (code: string, meta?: Record<string, unknown>) =>
  new Prisma.PrismaClientKnownRequestError('Invalid `prisma.order.delete()` invocation: secret table details', {
    code,
    clientVersion: 'test',
    meta,
  });

describe('classifyError', () => {
  it.each([
    [new BadRequestException('Insufficient stock'), 400, 'BAD_REQUEST', 'Insufficient stock'],
    [new UnauthorizedException('Invalid email or password'), 401, 'UNAUTHENTICATED', 'Invalid email or password'],
    [new ForbiddenException('Not yours'), 403, 'FORBIDDEN', 'Not yours'],
    [new NotFoundException('Product not found'), 404, 'NOT_FOUND', 'Product not found'],
    [new ConflictException('SKU in use'), 409, 'CONFLICT', 'SKU in use'],
    [new HttpException('Slow down', 429), 429, 'TOO_MANY_REQUESTS', 'Slow down'],
    [new ImATeapotException('teapot'), 418, 'BAD_REQUEST', 'teapot'],
  ])('maps %p to its GraphQL code', (exception, status, code, message) => {
    expect(classifyError(exception)).toEqual({ status, code, message });
  });

  it('passes on the extensions an HttpException carries (e.g. an MFA reason)', () => {
    const error = new ForbiddenException({ message: 'Step up first', extensions: { reason: 'STEP_UP_REQUIRED' } });

    expect(classifyError(error)).toEqual({
      status: 403,
      code: 'FORBIDDEN',
      message: 'Step up first',
      extensions: { reason: 'STEP_UP_REQUIRED' },
    });
    expect(classifyError(new ForbiddenException('Plain'))).not.toHaveProperty('extensions');
  });

  it('labels ValidationPipe failures BAD_USER_INPUT and joins their messages', () => {
    const exception = new InputValidationException(['email must be an email', 'name is too short']);

    expect(classifyError(exception)).toEqual({
      status: 400,
      code: 'BAD_USER_INPUT',
      message: 'email must be an email; name is too short',
    });
  });

  it('hides the message of server errors', () => {
    expect(classifyError(new InternalServerErrorException('db password is wrong'))).toEqual({
      status: 500,
      code: 'INTERNAL_SERVER_ERROR',
      message: 'Internal server error',
    });
    expect(classifyError(new Error('boom'))).toEqual({
      status: 500,
      code: 'INTERNAL_SERVER_ERROR',
      message: 'Internal server error',
    });
  });

  it('hides the message of a server error that names no reason', () => {
    expect(classifyError(new ServiceUnavailableException('Redis at 10.0.0.3 is down'))).toEqual({
      status: 503,
      code: 'INTERNAL_SERVER_ERROR',
      message: 'Internal server error',
    });
  });

  it('passes on the message of a server error that names a reason', () => {
    const unavailable = new ServiceUnavailableException({
      message: 'Online payment is unavailable',
      extensions: { reason: 'PAYMENT_PROVIDER_MISCONFIGURED' },
    });

    expect(classifyError(unavailable)).toEqual({
      status: 503,
      code: 'SERVICE_UNAVAILABLE',
      message: 'Online payment is unavailable',
      extensions: { reason: 'PAYMENT_PROVIDER_MISCONFIGURED' },
    });
  });

  it('maps a unique-constraint violation (P2002) to CONFLICT naming the field', () => {
    expect(classifyError(prismaError('P2002', { target: ['sku'] }))).toEqual({
      status: 409,
      code: 'CONFLICT',
      message: 'A record with this sku already exists',
      extensions: { reason: 'ALREADY_EXISTS', fields: ['sku'] },
    });
  });

  it.each([
    ['a single-field index', adapterUniqueMeta('Brand', { index: 'Brand_name_key' }), 'A Brand', ['name']],
    [
      'a compound index',
      adapterUniqueMeta('CouponUsage', { index: 'CouponUsage_couponId_userId_key' }),
      'A CouponUsage',
      ['couponId', 'userId'],
    ],
    ['reported fields', adapterUniqueMeta('Product', { fields: ['sku'] }), 'A Product', ['sku']],
  ])('names the model and fields of a driver-adapter P2002 from %s', (_case, meta, model, fields) => {
    expect(classifyError(prismaError('P2002', meta))).toEqual({
      status: 409,
      code: 'CONFLICT',
      message: `${model} with this ${fields.join(' and ')} already exists`,
      extensions: { reason: 'ALREADY_EXISTS', fields },
    });
  });

  it('keeps a driver-adapter P2002 generic when the constraint has a custom name', () => {
    expect(classifyError(prismaError('P2002', adapterUniqueMeta('Brand', { index: 'brand_unique_name' })))).toEqual({
      status: 409,
      code: 'CONFLICT',
      message: 'A Brand with these values already exists',
      extensions: { reason: 'ALREADY_EXISTS' },
    });
  });

  it('maps a foreign-key violation (P2003) to CONFLICT without Prisma details', () => {
    const result = classifyError(prismaError('P2003', { field_name: 'ReturnRequest_orderId_fkey' }));

    expect(result).toEqual({
      status: 409,
      code: 'CONFLICT',
      message: 'This record is referenced by other records and cannot be changed or removed',
      extensions: { reason: 'IN_USE' },
    });
  });

  it('maps a missing record (P2025) to NOT_FOUND', () => {
    expect(classifyError(prismaError('P2025'))).toEqual({
      status: 404,
      code: 'NOT_FOUND',
      message: 'Record not found',
    });
  });

  it('treats other Prisma errors as internal', () => {
    expect(classifyError(prismaError('P1001'))).toEqual({
      status: 500,
      code: 'INTERNAL_SERVER_ERROR',
      message: 'Internal server error',
    });
  });
});

describe('uniqueViolationFields', () => {
  it('reads the fields of a driver-adapter P2002', () => {
    expect(
      uniqueViolationFields(prismaError('P2002', adapterUniqueMeta('User', { index: 'User_phoneNumber_key' }))),
    ).toEqual(['phoneNumber']);
  });

  it.each([
    ['another Prisma error', prismaError('P2025')],
    ['a non-Prisma error', new Error('boom')],
  ])('is undefined for %s', (_case, error) => {
    expect(uniqueViolationFields(error)).toBeUndefined();
  });
});

describe('describeErrorForLog', () => {
  it('describes a Prisma error by code, model and fields, without its message', () => {
    const error = prismaError('P2002', { modelName: 'User', target: ['email'] });

    expect(describeErrorForLog(error)).toBe('Prisma P2002 on User.email');
  });

  it('describes a driver-adapter P2002 by model and the fields of its constraint', () => {
    const error = prismaError('P2002', adapterUniqueMeta('User', { index: 'User_email_key' }));

    expect(describeErrorForLog(error)).toBe('Prisma P2002 on User.email');
  });

  it('falls back to the bare code when Prisma gives no target', () => {
    expect(describeErrorForLog(prismaError('P2025'))).toBe('Prisma P2025');
  });

  it('never repeats a Prisma validation error message, which echoes the arguments', () => {
    const error = new Prisma.PrismaClientValidationError('Argument email: "kwame@test.local" is invalid', {
      clientVersion: 'test',
    });

    expect(describeErrorForLog(error)).toBe('Prisma validation error');
  });

  it('keeps our own exception messages', () => {
    expect(describeErrorForLog(new NotFoundException('Product not found'))).toBe('Product not found');
  });

  // Cloudinary's upload callback rejects with a plain object like this one.
  it('reads the name and message of an error that is not an Error', () => {
    expect(describeErrorForLog({ message: 'Invalid image file', name: 'Error', http_code: 400 })).toBe(
      'Error: Invalid image file',
    );
    expect(describeErrorForLog({ message: 'Invalid image file' })).toBe('Invalid image file');
    expect(describeErrorForLog('plain text')).toBe('plain text');
  });
});
