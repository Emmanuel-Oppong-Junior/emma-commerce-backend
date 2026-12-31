import { SETUP_FAILED, SETUP_IN_PROGRESS, setupAnswer, setupMessage, SetupState } from './first-start-state';

const NOW = new Date('2027-01-01T12:00:00.000Z');
const migrating: SetupState = {
  kind: 'in-progress',
  step: 'migrate',
  detail: 'applying a migration',
  migration: '20270101000000_new',
};
const failed: SetupState = {
  kind: 'failed',
  step: 'settings',
  error: 'settings are missing: DATABASE_URL, FRONTEND_URL',
  action: 'Fill in the missing values in .env',
  missing: ['DATABASE_URL', 'FRONTEND_URL'],
};

describe('cPanel first start: answers while not ready', () => {
  it('keeps /health/live answering 200, so the keep-alive and Passenger see the process up', () => {
    const answer = setupAnswer(migrating, '/health/live', NOW);
    expect(answer.status).toBe(200);
    expect(answer.body).toEqual({ status: 'ok', timestamp: NOW.toISOString(), setup: 'in-progress' });
    expect(setupAnswer(failed, '/health/live?x=1', NOW).body).toMatchObject({ setup: 'failed' });
  });

  it('answers /graphql 503 in the API error shape: SERVICE_UNAVAILABLE with SETUP_IN_PROGRESS and the step', () => {
    const answer = setupAnswer(migrating, '/graphql', NOW);
    expect(answer.status).toBe(503);
    expect(answer.headers['Retry-After']).toBe('10');
    expect(answer.body).toEqual({
      errors: [
        {
          message: 'The store is being set up (applying a migration); try again in a moment',
          extensions: {
            code: 'SERVICE_UNAVAILABLE',
            reason: SETUP_IN_PROGRESS,
            step: 'migrate',
            migration: '20270101000000_new',
            retryAfterSeconds: 10,
          },
        },
      ],
    });
  });

  it('names a failed step, what is missing (by name) and what to do, with no Retry-After to wait for', () => {
    const answer = setupAnswer(failed, '/graphql/', NOW);
    expect(answer.status).toBe(503);
    expect(answer.headers['Retry-After']).toBeUndefined();
    expect(answer.body).toEqual({
      errors: [
        {
          message:
            'Setup failed at settings: settings are missing: DATABASE_URL, FRONTEND_URL. Fill in the missing values in .env',
          extensions: {
            code: 'SERVICE_UNAVAILABLE',
            reason: SETUP_FAILED,
            step: 'settings',
            missing: ['DATABASE_URL', 'FRONTEND_URL'],
          },
        },
      ],
    });
  });

  it('answers every other path, /health/ready included, 503 in the REST error shape', () => {
    const answer = setupAnswer(failed, '/health/ready', NOW);
    expect(answer.status).toBe(503);
    expect(answer.headers['Cache-Control']).toBe('no-store');
    expect(answer.body).toEqual({
      statusCode: 503,
      timestamp: NOW.toISOString(),
      path: '/health/ready',
      message: setupMessage(failed),
      reason: SETUP_FAILED,
      step: 'settings',
      missing: ['DATABASE_URL', 'FRONTEND_URL'],
    });
  });

  it('tells when a failure that clears by itself is tried again', () => {
    const unreachable: SetupState = {
      kind: 'failed',
      step: 'database',
      error: 'the database is unreachable: connect ECONNREFUSED',
      action: 'Setup tries again by itself',
      retryAt: new Date(NOW.getTime() + 14_200),
    };
    const answer = setupAnswer(unreachable, '/payment/webhook', NOW);
    expect(answer.headers['Retry-After']).toBe('15');
    expect(answer.body).toMatchObject({ reason: SETUP_FAILED, step: 'database', retryAfterSeconds: 15 });
  });
});
