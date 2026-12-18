import { Reflector } from '@nestjs/core';
import { ThrottlerStorage } from '@nestjs/throttler';
import { GqlThrottlerGuard } from './gql-throttler.guard';
import { graphqlContext, httpContext } from '../../../test/helpers/execution-context.helper';

describe('GqlThrottlerGuard', () => {
  const guard = new GqlThrottlerGuard([], {} as ThrottlerStorage, new Reflector());
  const request = { ip: '127.0.0.1', headers: {} };

  it('reads the request of an HTTP call', () => {
    expect(guard.getRequestResponse(httpContext(request)).req).toBe(request);
  });

  it('reads the request of a GraphQL call', () => {
    expect(guard.getRequestResponse(graphqlContext(request)).req).toBe(request);
  });

  it('refuses with 429, RATE_LIMITED and the seconds until the block ends', () => {
    const refuse = () =>
      guard['throwThrottlingException'](httpContext(request), {
        limit: 5,
        ttl: 60_000,
        key: 'k',
        tracker: '127.0.0.1',
        totalHits: 6,
        timeToExpire: 30,
        isBlocked: true,
        timeToBlockExpire: 42,
      });

    expect(refuse).toThrow(
      expect.objectContaining({
        status: 429,
        response: {
          message: 'Too many requests: try again in 42 seconds',
          extensions: { reason: 'RATE_LIMITED', retryAfterSeconds: 42 },
        },
      }),
    );
  });
});
