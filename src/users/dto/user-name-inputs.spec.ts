import { createValidationPipe } from '../../commons/validation-pipe';
import { CreateUserInput } from './create-user.input';
import { UpdateUserInput } from './update-user.input';
import { SignUpInput } from '../../iam/authentication/dto/sign-up.input';

const pipe = createValidationPipe();
const validate = <T>(metatype: new () => T, value: Record<string, unknown>) =>
  pipe.transform(value, { type: 'body', metatype }) as Promise<T>;

describe('name on user inputs (UAT-025)', () => {
  it.each([
    ['SignUpInput', SignUpInput, { email: 'Kwame@Example.com', password: 'Password@1' }],
    ['CreateUserInput', CreateUserInput, { email: 'Kwame@Example.com', isActive: true, role: 'USER' }],
    ['UpdateUserInput', UpdateUserInput, {}],
  ] as const)('%s keeps the name as typed, trimmed', async (_name, metatype, base) => {
    const input = await validate<{ name?: string; email?: string }>(metatype, {
      ...base,
      name: '  Kwame McDonald-Mensah ',
    });

    expect(input.name).toBe('Kwame McDonald-Mensah');
    if (input.email) expect(input.email).toBe('kwame@example.com');
  });
});
