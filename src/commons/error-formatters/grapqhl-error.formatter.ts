import { LoggerService } from '../logger.service';
import { HttpException } from '@nestjs/common';
import { GraphQLError, GraphQLFormattedError } from 'graphql';
import { httpExtensions, stackForLog } from '../filters/error-classification';
import { reportError } from '../../observability/error-reporting';

const INTERNAL_ERROR_CODE = 'INTERNAL_SERVER_ERROR';
// Extensions returned to the client but kept out of logs: the MFA challenge is half of a sign-in.
const UNLOGGED_EXTENSIONS = ['mfaChallenge'];

function loggableExtensions(extensions: GraphQLFormattedError['extensions']) {
  if (!extensions) return extensions;
  return Object.fromEntries(
    Object.entries(extensions).map(([key, value]) => [key, UNLOGGED_EXTENSIONS.includes(key) ? '[redacted]' : value]),
  );
}

const isSafeToExpose = (extensions: GraphQLFormattedError['extensions']): boolean => {
  const code = extensions?.code as string | undefined;
  // Expose validation, auth, and business logic errors to clients
  const safeCode = [
    'BAD_USER_INPUT',
    'UNAUTHENTICATED',
    'FORBIDDEN',
    'NOT_FOUND',
    'CONFLICT',
    'BAD_REQUEST',
    'TOO_MANY_REQUESTS',
    'GRAPHQL_VALIDATION_FAILED',
    'GRAPHQL_PARSE_FAILED',
    'SERVICE_UNAVAILABLE',
  ];
  return !!code && safeCode.includes(code);
};

/**
 * Exception filters do not run on field resolvers (no fieldResolverEnhancers), so Nest turns a field resolver's
 * HttpException into a bare code: its `extensions` (the refusal's `reason` and details) are added back here (UAT-107).
 */
function withRefusalExtensions(formattedError: GraphQLFormattedError, error: unknown): GraphQLFormattedError {
  const original = error instanceof GraphQLError ? error.originalError : error;
  if (!(original instanceof HttpException) || formattedError.extensions?.status !== undefined) return formattedError;
  const extensions = httpExtensions(original);
  if (!extensions || formattedError.extensions?.reason !== undefined) return formattedError;
  return { ...formattedError, extensions: { ...extensions, ...formattedError.extensions } };
}

// Safe to show but a server-side failure (503): still an error in the log.
const isClientError = (extensions: GraphQLFormattedError['extensions']): boolean =>
  isSafeToExpose(extensions) && extensions?.code !== 'SERVICE_UNAVAILABLE';

export const formatError =
  (logger: LoggerService) =>
  (graphqlError: GraphQLFormattedError, error: unknown): GraphQLFormattedError => {
    const formattedError = withRefusalExtensions(graphqlError, error);
    const { message, locations, path, extensions } = formattedError;
    // Errors from resolvers were classified, logged and reported by AllExceptionsFilter, which sets `status`, so they
    // are logged once (UAT-134). Anything else is logged here: a client error (validation, parse, variable coercion)
    // at info level; the rest (a field resolver failure, an Apollo internal error) at error level, and reported.
    if (extensions?.status === undefined) {
      const line = `GraphQL ${isClientError(extensions) ? 'refusal' : 'error'}: ${message} | Path: ${path?.join(' > ')} | Locations: ${JSON.stringify(locations)} | Extensions: ${JSON.stringify(loggableExtensions(extensions))}`;
      if (isClientError(extensions)) {
        logger.log(line, 'GraphQL');
      } else {
        logger.error(line, error instanceof GraphQLError ? stackForLog(error) : undefined, 'GraphQL');
        if (!isSafeToExpose(extensions)) {
          reportError(error instanceof GraphQLError && error.originalError ? error.originalError : error);
        }
      }
    }

    // In production, mask internal errors so DB details never reach the client
    if (process.env.NODE_ENV === 'production' && !isSafeToExpose(extensions)) {
      return { message: 'Internal server error', extensions: { code: INTERNAL_ERROR_CODE } };
    }

    return formattedError;
  };
