import { ApolloServerPlugin } from '@apollo/server';
import { BREAK, DocumentNode, GraphQLError, visit } from 'graphql';

const TAB = 0x09;
const LINE_FEED = 0x0a;
const CARRIAGE_RETURN = 0x0d;
const DELETE = 0x7f;

export const CONTROL_CHARACTER_MESSAGE =
  'Text input must not contain control characters such as NUL (tab, line feed and carriage return are allowed)';

function isForbiddenCharacter(code: number): boolean {
  return (code < 0x20 && code !== TAB && code !== LINE_FEED && code !== CARRIAGE_RETURN) || code === DELETE;
}

export function hasControlCharacter(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    if (isForbiddenCharacter(text.charCodeAt(i))) return true;
  }
  return false;
}

/** Any string in a variables value (nested inputs, lists, JSON scalars and their keys) with a control character. */
export function valueHasControlCharacter(value: unknown): boolean {
  if (typeof value === 'string') return hasControlCharacter(value);
  if (Array.isArray(value)) return value.some(valueHasControlCharacter);
  if (typeof value === 'object' && value !== null) {
    return Object.entries(value).some(([key, item]) => hasControlCharacter(key) || valueHasControlCharacter(item));
  }
  return false;
}

/** A string literal written in the operation itself (arguments, defaults) with a control character. */
export function documentHasControlCharacter(document: DocumentNode): boolean {
  let found = false;
  visit(document, {
    StringValue(node) {
      if (!hasControlCharacter(node.value)) return undefined;
      found = true;
      return BREAK;
    },
  });
  return found;
}

/**
 * Refuses text input with control characters before any resolver runs, as BAD_USER_INPUT: PostgreSQL rejects NUL in
 * text, so it would otherwise surface as a server error (and an error report) wherever the text reaches the database.
 */
export function controlCharacterPlugin(): ApolloServerPlugin {
  return {
    async requestDidStart() {
      return {
        async didResolveOperation({ request, document }) {
          if (valueHasControlCharacter(request.variables ?? {}) || documentHasControlCharacter(document)) {
            throw new GraphQLError(CONTROL_CHARACTER_MESSAGE, {
              extensions: { code: 'BAD_USER_INPUT', http: { status: 400 } },
            });
          }
        },
      };
    },
  };
}
