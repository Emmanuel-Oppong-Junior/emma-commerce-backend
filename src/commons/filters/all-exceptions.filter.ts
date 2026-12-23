import { ArgumentsHost, Catch, ExceptionFilter, HttpStatus } from '@nestjs/common';
import { GqlArgumentsHost } from '@nestjs/graphql';
import { Request, Response } from 'express';
import { GraphQLError } from 'graphql';
import { LoggerService } from '../logger.service';
import { classifyError, describeErrorForLog, stackForLog } from './error-classification';
import { reportError } from '../../observability/error-reporting';

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  constructor(private readonly logger: LoggerService) {}

  catch(exception: unknown, host: ArgumentsHost) {
    const { status, code, message, extensions } = classifyError(exception);
    const stack = stackForLog(exception);
    // Client errors (4xx: validation, auth, not found, conflict) are expected; only server failures are tracked.
    if (status >= HttpStatus.INTERNAL_SERVER_ERROR) reportError(exception);

    if (host.getType<'graphql' | 'http'>() === 'graphql') {
      const gqlHost = GqlArgumentsHost.create(host);
      const info = gqlHost.getInfo();
      this.logOnce(
        status,
        `GraphQL ${status < HttpStatus.INTERNAL_SERVER_ERROR ? 'refusal' : 'error'}: ${describeErrorForLog(exception)} | Code: ${code}${reasonForLog(extensions)} | Path: ${info?.path?.key}`,
        stack,
      );
      throw new GraphQLError(message, {
        extensions: { ...extensions, code, status },
      });
    }

    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    this.logOnce(
      status,
      `${status < HttpStatus.INTERNAL_SERVER_ERROR ? 'Refusal' : 'Error'}: ${describeErrorForLog(exception)} | Status: ${status}${reasonForLog(extensions)} | Path: ${request?.path}`,
      stack,
    );

    if (status === HttpStatus.TOO_MANY_REQUESTS && typeof extensions?.retryAfterSeconds === 'number') {
      response.setHeader('Retry-After', String(extensions.retryAfterSeconds));
    }
    response.status(status).json({
      statusCode: status,
      timestamp: new Date().toISOString(),
      path: request.url,
      message,
      ...extensions,
    });
  }

  /**
   * The one log line of a failed request (formatError skips what this filter saw, UAT-134): an expected refusal (4xx:
   * validation, auth, not found, conflict, rate limit) at info level, a server failure at error level with its stack.
   */
  private logOnce(status: number, line: string, stack: string | undefined): void {
    if (status < HttpStatus.INTERNAL_SERVER_ERROR) this.logger.log(line, 'ExceptionFilter');
    else this.logger.error(line, stack, 'ExceptionFilter');
  }
}

function reasonForLog(extensions: Record<string, unknown> | undefined): string {
  return typeof extensions?.reason === 'string' ? ` | Reason: ${extensions.reason}` : '';
}
