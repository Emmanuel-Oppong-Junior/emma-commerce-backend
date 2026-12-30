import { INestApplication } from '@nestjs/common';
import { PrismaService } from '../../src/prisma/prisma.service';
import { brandNameKey } from '../../src/brand/brand.repository';
import { createTestApp } from '../helpers/app.helper';
import { gqlRequest } from '../helpers/graphql.helper';
import { resetDb, seedMinimal } from '../helpers/db.helper';
import { signInAdmin } from '../helpers/auth.helper';

type Body = { data?: Record<string, { id: string; name: string }>; errors?: { extensions: Record<string, unknown> }[] };

// UAT-129: brand names are trimmed and unique ignoring case and spacing, like stock location and staff role names.
describe('Brand names (e2e, UAT-129)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let adminToken: string;

  const gql = async (query: string): Promise<Body> =>
    (await gqlRequest(app, query, undefined, adminToken).expect(200)).body as Body;
  // Counted by name key in code: Brand.name compares case-sensitively on MySQL (only some columns ignore case there).
  const brandsKeyed = async (matches: (key: string) => boolean) =>
    (await prisma.brand.findMany({ select: { name: true } })).filter((brand) => matches(brandNameKey(brand.name)))
      .length;

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp());
    await resetDb(prisma);
    await seedMinimal(prisma);
    adminToken = await signInAdmin(app);
  });

  afterAll(() => app.close());

  it('stores the name trimmed and refuses one another brand has ignoring case and spacing', async () => {
    const created = await gql(`mutation { createBrand(input: { name: "  Kente  Works " }) { id name } }`);
    const sameUpper = await gql(`mutation { createBrand(input: { name: " KENTE WORKS " }) { id } }`);
    const sameSpacing = await gql(`mutation { createBrand(input: { name: "kente   works" }) { id } }`);

    expect(created.errors).toBeUndefined();
    expect(created.data!.createBrand.name).toBe('Kente  Works');
    for (const refused of [sameUpper, sameSpacing]) {
      expect(refused.errors![0].extensions).toMatchObject({
        code: 'CONFLICT',
        reason: 'ALREADY_EXISTS',
        fields: ['name'],
      });
    }
    expect(await brandsKeyed((key) => key.includes('kente'))).toBe(1);
  });

  it("refuses a rename to another brand's name but lets a brand change its own spelling", async () => {
    const other = await gql(`mutation { createBrand(input: { name: "Adinkra" }) { id } }`);
    const id = other.data!.createBrand.id;

    const clash = await gql(`mutation { updateBrand(id: "${id}", input: { name: "test brand" }) { id } }`);
    const respelled = await gql(`mutation { updateBrand(id: "${id}", input: { name: " ADINKRA " }) { name } }`);

    expect(clash.errors![0].extensions).toMatchObject({ code: 'CONFLICT', reason: 'ALREADY_EXISTS' });
    expect(respelled.errors).toBeUndefined();
    expect(respelled.data!.updateBrand.name).toBe('ADINKRA');
  });

  it('lets only one of two requests racing for a free name take it', async () => {
    const results = await Promise.all(
      ['Ashanti Gold', 'ASHANTI GOLD'].map((name) =>
        gql(`mutation { createBrand(input: { name: "${name}" }) { id } }`),
      ),
    );

    expect(results.filter((result) => result.errors === undefined)).toHaveLength(1);
    expect(await brandsKeyed((key) => key === 'ashanti gold')).toBe(1);
  });
});
