import { INestApplication } from '@nestjs/common';
import { PrismaService } from '../../src/prisma/prisma.service';
import { createTestApp } from '../helpers/app.helper';
import { gqlRequest } from '../helpers/graphql.helper';
import { resetDb, seedMinimal, setStock } from '../helpers/db.helper';
import { signUpUser } from '../helpers/auth.helper';

// P10-K.1: names kept as typed (UAT-025), a default address (UAT-033), clearCart without a cart (UAT-035) and the
// guest cart merged at sign-in (UAT-034).

type GqlBody = {
  data: Record<string, any> | null;
  errors?: { message: string; extensions: { code: string; reason?: string } }[];
};

const PASSWORD = 'Password@1';
const ADDRESS = {
  recipientName: 'Kofi Boateng',
  phone: '024 412 3456',
  region: 'ASHANTI',
  street: '7 Prempeh II St',
  city: 'Kumasi',
};

describe('Customer account basics (P10-K.1, e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let accounts = 0;

  const gql = async (query: string, variables?: Record<string, unknown>, token?: string): Promise<GqlBody> =>
    (await gqlRequest(app, query, variables, token).expect(200)).body as GqlBody;
  const ok = async (query: string, variables?: Record<string, unknown>, token?: string) => {
    const body = await gql(query, variables, token);
    expect(body.errors).toBeUndefined();
    return body.data!;
  };
  const newCustomer = async (name = 'Ama Mensah') => {
    accounts += 1;
    const email = `basics${accounts}@example.com`;
    const { accessToken } = await signUpUser(app, { name, email, password: PASSWORD });
    return { email, token: accessToken };
  };

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp());
    await resetDb(prisma);
    await seedMinimal(prisma);
  });

  afterAll(() => app.close());

  it('keeps names as typed at sign-up and on profile changes (UAT-025)', async () => {
    const { token } = await newCustomer('  Kwame McDonald-Mensah ');
    expect((await ok(`{ userProfile { name } }`, undefined, token)).userProfile.name).toBe('Kwame McDonald-Mensah');

    const update = await ok(
      `mutation { updateMyProfile(updateMyProfileInput: { name: "UAT Customer Renamed" }) { name } }`,
      undefined,
      token,
    );
    expect(update.updateMyProfile.name).toBe('UAT Customer Renamed');
  });

  describe('default address (UAT-033)', () => {
    const CREATE = `mutation ($input: CreateAddressInput!) { createAddress(input: $input) { id isDefault } }`;
    const LIST = `{ userAddresses { id isDefault } }`;

    it('makes the first address the default, moves it on request and hands it on when the default is deleted', async () => {
      const { token } = await newCustomer();
      const first = (await ok(CREATE, { input: ADDRESS }, token)).createAddress;
      const second = (await ok(CREATE, { input: { ...ADDRESS, street: '9 Harper Rd' } }, token)).createAddress;
      expect(first.isDefault).toBe(true);
      expect(second.isDefault).toBe(false);

      const chosen = await ok(
        `mutation ($id: String!) { setDefaultAddress(addressId: $id) { id isDefault } }`,
        { id: second.id },
        token,
      );
      expect(chosen.setDefaultAddress).toEqual({ id: second.id, isDefault: true });
      expect((await ok(LIST, undefined, token)).userAddresses).toEqual([
        { id: second.id, isDefault: true },
        { id: first.id, isDefault: false },
      ]);

      const third = (await ok(CREATE, { input: { ...ADDRESS, street: '1 Ring Rd', isDefault: true } }, token))
        .createAddress;
      expect(third.isDefault).toBe(true);
      await ok(`mutation ($id: String!) { deleteAddress(addressId: $id) { id } }`, { id: third.id }, token);
      const after = (await ok(LIST, undefined, token)).userAddresses as { id: string; isDefault: boolean }[];
      expect(after.filter((address) => address.isDefault)).toEqual([{ id: second.id, isDefault: true }]);
    });

    it("refuses another customer's address as not found", async () => {
      const owner = await newCustomer();
      const other = await newCustomer();
      const address = (await ok(CREATE, { input: ADDRESS }, owner.token)).createAddress;

      const res = await gql(
        `mutation ($id: String!) { setDefaultAddress(addressId: $id) { id } }`,
        { id: address.id },
        other.token,
      );
      expect(res.errors![0].extensions.code).toBe('NOT_FOUND');
    });
  });

  it('clears the cart of a customer who never had one (UAT-035)', async () => {
    const { token } = await newCustomer();

    const res = await ok(`mutation { clearCart { id items { id } } }`, undefined, token);

    expect(res.clearCart.items).toEqual([]);
  });

  describe('guest cart at sign-in (UAT-034)', () => {
    const guestCartWith = async (lines: { variantId: string; quantity: number }[]) => {
      const created = await ok('mutation { createGuestCart { guestCartToken } }');
      const token = created.createGuestCart.guestCartToken as string;
      for (const line of lines) {
        await ok(
          `mutation ($t: String!, $input: AddToCartInput!) { addToGuestCart(guestCartToken: $t, input: $input) { id } }`,
          { t: token, input: line },
        );
      }
      return token;
    };
    const SIGN_IN = `mutation ($input: SignInInput!) {
      signIn(input: $input) {
        accessToken
        guestCartMerge { cartFound lines { variantId requestedQuantity addedQuantity reason } }
      }
    }`;
    const cartLines = async (token: string) =>
      ((await ok(`{ cart { items { variantId quantity } } }`, undefined, token)).cart?.items ?? []) as {
        variantId: string;
        quantity: number;
      }[];

    it('adds the guest lines to the account cart, capped at the stock, and deletes the guest cart', async () => {
      await setStock(prisma, 'seed_var1', 3);
      await setStock(prisma, 'seed_var2', 50);
      const { email, token: accountToken } = await newCustomer();
      await ok(
        `mutation { addToCart(input: { variantId: "seed_var1", quantity: 1 }) { id } }`,
        undefined,
        accountToken,
      );
      const guestCartToken = await guestCartWith([
        { variantId: 'seed_var1', quantity: 3 },
        { variantId: 'seed_var2', quantity: 2 },
      ]);

      const signIn = (await ok(SIGN_IN, { input: { email, password: PASSWORD, guestCartToken } })).signIn;

      expect(signIn.guestCartMerge).toEqual({
        cartFound: true,
        lines: [
          { variantId: 'seed_var1', requestedQuantity: 3, addedQuantity: 2, reason: 'Only 3 in stock' },
          { variantId: 'seed_var2', requestedQuantity: 2, addedQuantity: 2, reason: null },
        ],
      });
      expect(await cartLines(signIn.accessToken)).toEqual([
        { variantId: 'seed_var1', quantity: 3 },
        { variantId: 'seed_var2', quantity: 2 },
      ]);

      const again = (await ok(SIGN_IN, { input: { email, password: PASSWORD, guestCartToken } })).signIn;
      expect(again.guestCartMerge).toEqual({ cartFound: false, lines: [] });
      const guest = await gql(`query ($t: String!) { guestCart(guestCartToken: $t) { id } }`, { t: guestCartToken });
      expect(guest.errors![0].extensions.code).toBe('NOT_FOUND');
    });

    it('merges at sign-up too, and a sign-in without a token leaves guestCartMerge null', async () => {
      await setStock(prisma, 'seed_var2', 50);
      const guestCartToken = await guestCartWith([{ variantId: 'seed_var2', quantity: 1 }]);
      const email = 'basics-signup@example.com';

      const signUp = await ok(
        `mutation ($input: SignUpInput!) {
          signUp(input: $input) { accessToken guestCartMerge { cartFound lines { addedQuantity } } }
        }`,
        { input: { name: 'New Shopper', email, password: PASSWORD, guestCartToken } },
      );
      expect(signUp.signUp.guestCartMerge).toEqual({ cartFound: true, lines: [{ addedQuantity: 1 }] });
      expect(await cartLines(signUp.signUp.accessToken)).toEqual([{ variantId: 'seed_var2', quantity: 1 }]);

      const plain = (await ok(SIGN_IN, { input: { email, password: PASSWORD } })).signIn;
      expect(plain.guestCartMerge).toBeNull();
    });
  });
});
