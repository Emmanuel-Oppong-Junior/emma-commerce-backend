import { ArgumentsHost, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { LoggerService } from '../logger.service';
import { AllExceptionsFilter } from './all-exceptions.filter';
import { conflict } from '../refusals';

jest.mock('../../observability/error-reporting', () => ({ reportError: jest.fn() }));

function httpHost(): ArgumentsHost {
  const response = { status: () => response, json: () => response, setHeader: jest.fn() };
  return {
    getType: () => 'http',
    switchToHttp: () => ({
      getRequest: () => ({ path: '/payment/initialize', url: '/payment/initialize' }),
      getResponse: () => response,
    }),
  } as unknown as ArgumentsHost;
}

function graphqlHost(): ArgumentsHost {
  const args = [{}, {}, {}, { path: { key: 'order' } }];
  return { getType: () => 'graphql', getArgs: () => args, getArgByIndex: (index: number) => args[index] } as never;
}

describe('AllExceptionsFilter logging (UAT-134)', () => {
  const logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };
  const filter = new AllExceptionsFilter(logger as unknown as LoggerService);
  beforeEach(() => jest.clearAllMocks());

  it('logs an expected refusal once, below error level, with its code and reason', () => {
    expect(() => filter.catch(new UnauthorizedException(), graphqlHost())).toThrow();
    expect(() => filter.catch(conflict('QUOTE_CHANGED', 'The quote changed'), graphqlHost())).toThrow();
    filter.catch(new NotFoundException('Order not found'), httpHost());

    expect(logger.error).not.toHaveBeenCalled();
    expect(logger.log.mock.calls).toEqual([
      [expect.stringMatching(/^GraphQL refusal: .* \| Code: UNAUTHENTICATED \| Path: order$/), 'ExceptionFilter'],
      [expect.stringContaining('Code: CONFLICT | Reason: QUOTE_CHANGED'), 'ExceptionFilter'],
      [expect.stringMatching(/^Refusal: Order not found \| Status: 404/), 'ExceptionFilter'],
    ]);
  });

  it('logs a server failure at error level', () => {
    expect(() => filter.catch(new Error('database connection exploded'), graphqlHost())).toThrow();
    filter.catch(new Error('database connection exploded'), httpHost());

    expect(logger.log).not.toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalledTimes(2);
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringMatching(/^GraphQL error: database connection exploded \| Code: INTERNAL_SERVER_ERROR/),
      undefined,
      'ExceptionFilter',
    );
  });
});
