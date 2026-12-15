import { parse } from 'graphql';
import {
  controlCharacterPlugin,
  documentHasControlCharacter,
  hasControlCharacter,
  valueHasControlCharacter,
} from './control-characters';

describe('control characters in text input', () => {
  it('finds NUL, the other C0 controls and DEL, but allows tab, line feed and carriage return', () => {
    expect(hasControlCharacter('a\u0000b')).toBe(true);
    expect(hasControlCharacter('\u0001')).toBe(true);
    expect(hasControlCharacter('\u001f')).toBe(true);
    expect(hasControlCharacter('\u007f')).toBe(true);
    expect(hasControlCharacter('line one\r\n\tline two')).toBe(false);
    expect(hasControlCharacter('Kɔkɔɔ 🍫 é')).toBe(false);
  });

  it('looks through nested inputs, lists and JSON keys of the variables', () => {
    expect(valueHasControlCharacter({ input: { lines: [{ note: 'ok' }, { note: 'x\u0000' }] } })).toBe(true);
    expect(valueHasControlCharacter({ attributes: { 'col\u0000our': 'red' } })).toBe(true);
    expect(valueHasControlCharacter({ input: { first: 10, active: true, name: null, tags: ['a', 'b'] } })).toBe(false);
  });

  it('looks at string literals written in the operation', () => {
    expect(documentHasControlCharacter(parse('{ productBySlug(slug: "a\\u0000") { id } }'))).toBe(true);
    expect(documentHasControlCharacter(parse('{ productBySlug(slug: "a-b") { id } }'))).toBe(false);
  });

  it('refuses the operation as 400 BAD_USER_INPUT', async () => {
    const listener = await controlCharacterPlugin().requestDidStart!({} as never);
    const resolve = (variables: Record<string, unknown>) =>
      listener!.didResolveOperation!({
        request: { variables },
        document: parse('query ($slug: String!) { productBySlug(slug: $slug) { id } }'),
      } as never);

    await expect(resolve({ slug: 'ok' })).resolves.toBeUndefined();
    await expect(resolve({ slug: 'a\u0000' })).rejects.toMatchObject({
      extensions: { code: 'BAD_USER_INPUT', http: { status: 400 } },
    });
  });
});
