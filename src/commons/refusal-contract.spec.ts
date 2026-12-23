import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import * as ts from 'typescript';
import { GraphQLError, GraphQLResolveInfo } from 'graphql';
import { MiddlewareContext } from '@nestjs/graphql';
import { formatError } from './error-formatters/grapqhl-error.formatter';
import { LoggerService } from './logger.service';
import { staffWith } from '../iam/authorization/staff-permission.field-middleware';
import { ownerOrAdmin } from '../iam/authorization/owner-or-admin.field-middleware';

const SRC_DIR = join(__dirname, '..');

// A client branches on extensions.reason, so every refusal it can get must carry one (P10-E.2, UAT-082).
const REFUSALS = new Set(['BadRequestException', 'ConflictException', 'ForbiddenException']);

function sourceFiles(): string[] {
  return readdirSync(SRC_DIR, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts') && !file.endsWith('.spec.ts') && !file.startsWith('generated'))
    .map((file) => join(SRC_DIR, file));
}

function hasExtensionsWithReason(argument: ts.Expression | undefined): boolean {
  if (!argument || !ts.isObjectLiteralExpression(argument)) return false;
  const extensions = argument.properties.find(
    (property) => property.name && ts.isIdentifier(property.name) && property.name.text === 'extensions',
  );
  if (!extensions) return false;
  if (!ts.isPropertyAssignment(extensions)) return true;
  const value = extensions.initializer;
  if (!ts.isObjectLiteralExpression(value)) return true;
  return value.properties.some(
    (property) =>
      ts.isSpreadAssignment(property) ||
      (property.name !== undefined && ts.isIdentifier(property.name) && property.name.text === 'reason'),
  );
}

/** `new XException(...)` calls whose first argument is not `{ ..., extensions: { reason, ... } }`. */
function refusalsWithoutReason(file: string): string[] {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && REFUSALS.has(node.expression.text)) {
      const argument = node.arguments?.[0];
      // By convention a body built elsewhere is named `body` and carries its reason where it is built.
      const builtElsewhere =
        argument !== undefined &&
        ((ts.isIdentifier(argument) && argument.text === 'body') ||
          (ts.isCallExpression(argument) &&
            ts.isIdentifier(argument.expression) &&
            argument.expression.text === 'body'));
      if (!builtElsewhere && !hasExtensionsWithReason(argument)) {
        const { line } = source.getLineAndCharacterOfPosition(node.getStart());
        found.push(`${relative(SRC_DIR, file).replaceAll('\\', '/')}:${line + 1} ${node.expression.text}`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

describe('refusal contract', () => {
  it('gives every BAD_REQUEST, CONFLICT and FORBIDDEN refusal an extensions.reason', () => {
    const missing = sourceFiles().flatMap(refusalsWithoutReason);
    expect(missing).toEqual([]);
  });

  // Exception filters never see a field middleware's refusal; production drops `originalError` (UAT-099).
  describe('field middleware refusals in production', () => {
    const env = process.env.NODE_ENV;
    afterEach(() => {
      process.env.NODE_ENV = env;
    });

    const refusalOf = (run: () => unknown): unknown => {
      try {
        run();
      } catch (error) {
        return error;
      }
      throw new Error('expected a refusal');
    };

    const asProduction = (refusal: unknown, fieldName: string) => {
      process.env.NODE_ENV = 'production';
      const logger = { log: jest.fn(), error: jest.fn() } as unknown as LoggerService;
      const wrapped = new GraphQLError((refusal as Error).message, { originalError: refusal as Error });
      return formatError(logger)(
        { message: wrapped.message, path: ['x', fieldName], extensions: { code: 'FORBIDDEN' } },
        wrapped,
      );
    };

    const middlewareContext = (fieldName: string, req: unknown) =>
      ({
        source: { userId: 'someone-else' },
        args: {},
        context: { req },
        info: { parentType: { name: 'Product' }, fieldName } as unknown as GraphQLResolveInfo,
      }) as MiddlewareContext;

    it('staffWith carries reason and permissions at the top level of extensions', () => {
      const refusal = refusalOf(() => staffWith('inventory.view')(middlewareContext('totalStock', {}), jest.fn()));

      expect(asProduction(refusal, 'totalStock').extensions).toMatchObject({
        code: 'FORBIDDEN',
        reason: 'MISSING_PERMISSION',
        permissions: ['inventory.view'],
      });
    });

    it('ownerOrAdmin carries reason and permissions at the top level of extensions', () => {
      const middleware = ownerOrAdmin<{ userId: string }>((source) => source.userId);
      const refusal = refusalOf(() => middleware(middlewareContext('email', { user: { id: 'viewer' } }), jest.fn()));

      expect(asProduction(refusal, 'email').extensions).toMatchObject({
        code: 'FORBIDDEN',
        reason: 'MISSING_PERMISSION',
        permissions: ['user.view'],
      });
    });
  });
});
