import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import * as ts from 'typescript';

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
});
