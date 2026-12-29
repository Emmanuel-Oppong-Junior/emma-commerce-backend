import { INestApplication } from '@nestjs/common';
import { PrismaService } from '../../src/prisma/prisma.service';
import { createTestApp } from '../helpers/app.helper';
import { gqlRequest } from '../helpers/graphql.helper';
import { resetDb, seedMinimal } from '../helpers/db.helper';
import { signInAdmin, signInUser } from '../helpers/auth.helper';
import { insertProduct } from '../helpers/catalogue.helper';

type Body = {
  data?: Record<string, any>;
  errors?: { message: string; extensions?: { code?: string; reason?: string } }[];
};

const YESTERDAY = new Date(Date.now() - 24 * 60 * 60 * 1000);

// P10-C.5 on real Postgres: staff curate related products and accessories, customers see the published ones in
// order; the product page lists the BXGY and volume offers a variant takes part in, by the display rules.
describe('Related products and quantity offers (P10-C.5, e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let adminToken: string;
  let customerToken: string;
  let seq = 0;

  const gql = async (query: string, token?: string, variables?: Record<string, unknown>): Promise<Body> =>
    (await gqlRequest(app, query, variables, token).expect(200)).body as Body;
  const codeOf = (body: Body) => body.errors?.[0]?.extensions?.code;

  const newProduct = async (status: 'PUBLISHED' | 'DRAFT' = 'PUBLISHED'): Promise<string> => {
    seq += 1;
    await insertProduct(prisma, {
      id: `rel_prod_${seq}`,
      name: `Related item ${seq}`,
      images: [],
      status,
      variants: { create: { id: `rel_var_${seq}`, sku: `REL-${seq}`, price: 50, basePrice: 50 } },
    });
    return `rel_prod_${seq}`;
  };

  const setRelated = (productId: string, kind: string, ids: string[], token = adminToken) =>
    gql(
      `mutation($ids: [ID!]!) { setRelatedProducts(productId: "${productId}", kind: ${kind}, relatedProductIds: $ids) { id } }`,
      token,
      { ids },
    );

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp());
    await resetDb(prisma);
    await seedMinimal(prisma);
    adminToken = await signInAdmin(app);
    customerToken = await signInUser(app);
  });

  afterAll(() => app.close());

  describe('related products (UAT-016)', () => {
    it('shows customers the published related products and accessories in the staff order', async () => {
      const phone = await newProduct();
      const [case1, charger, draft, similar] = [
        await newProduct(),
        await newProduct(),
        await newProduct('DRAFT'),
        await newProduct(),
      ];

      const accessories = await setRelated(phone, 'ACCESSORY', [charger, draft, case1]);
      const related = await setRelated(phone, 'RELATED', [similar]);
      const page = await gql(
        `{ product(productId: "${phone}") {
            accessories: relatedProducts(kind: ACCESSORY) { id }
            related: relatedProducts { id }
            firstOnly: relatedProducts(kind: ACCESSORY, first: 1) { id }
          } }`,
      );
      const staffView = await gql(
        `{ adminRelatedProducts(productId: "${phone}", kind: ACCESSORY) { id status } }`,
        adminToken,
      );

      expect(accessories.data!.setRelatedProducts).toEqual([{ id: charger }, { id: draft }, { id: case1 }]);
      expect(related.data!.setRelatedProducts).toEqual([{ id: similar }]);
      expect(page.errors).toBeUndefined();
      expect(page.data!.product).toEqual({
        accessories: [{ id: charger }, { id: case1 }],
        related: [{ id: similar }],
        firstOnly: [{ id: charger }],
      });
      expect(staffView.data!.adminRelatedProducts).toEqual([
        { id: charger, status: 'PUBLISHED' },
        { id: draft, status: 'DRAFT' },
        { id: case1, status: 'PUBLISHED' },
      ]);
    });

    it('refuses a page over the limit with its reason, not a bare code (UAT-107)', async () => {
      const product = await newProduct();

      const tooMany = await gql(`{ product(productId: "${product}") { relatedProducts(first: 100) { id } } }`);

      expect(tooMany.errors![0].extensions).toMatchObject({ code: 'BAD_REQUEST', reason: 'INVALID_PAGE_SIZE' });
      expect(tooMany.errors![0].message).toContain('got 100');
    });

    it('replaces the whole list, audits it and clears it with an empty list', async () => {
      const product = await newProduct();
      const [a, b] = [await newProduct(), await newProduct()];

      await setRelated(product, 'RELATED', [a, b]);
      const reordered = await setRelated(product, 'RELATED', [b, a]);
      const cleared = await setRelated(product, 'RELATED', []);
      const audits = await prisma.auditLog.findMany({
        where: { entity: 'Product', entityId: product, action: 'UPDATE' },
        orderBy: { createdAt: 'asc' },
      });

      expect(reordered.data!.setRelatedProducts).toEqual([{ id: b }, { id: a }]);
      expect(cleared.data!.setRelatedProducts).toEqual([]);
      expect(audits.map((audit) => audit.details)).toEqual([
        { relatedProducts: { kind: 'RELATED', from: [], to: [a, b] } },
        { relatedProducts: { kind: 'RELATED', from: [a, b], to: [b, a] } },
        { relatedProducts: { kind: 'RELATED', from: [b, a], to: [] } },
      ]);
    });

    it('refuses the product itself, unknown products, and anyone without catalog.product.write', async () => {
      const product = await newProduct();

      const self = await setRelated(product, 'RELATED', [product]);
      const unknown = await setRelated(product, 'RELATED', ['nope']);
      const unknownProduct = await setRelated('nope', 'RELATED', []);
      const asCustomer = await setRelated(product, 'RELATED', [], customerToken);
      const anonymous = await gql(`{ adminRelatedProducts(productId: "${product}", kind: RELATED) { id } }`);

      expect(codeOf(self)).toBe('BAD_REQUEST');
      expect(codeOf(unknown)).toBe('NOT_FOUND');
      expect(codeOf(unknownProduct)).toBe('NOT_FOUND');
      expect(codeOf(asCustomer)).toBe('FORBIDDEN');
      expect(codeOf(anonymous)).toBe('UNAUTHENTICATED');
    });
  });

  describe('BXGY and volume offers on the product page (UAT-053)', () => {
    const offersQuery = (productId: string) =>
      `{ product(productId: "${productId}") { variants { discountedPrice { amount } offers {
          promotion { name } type buyQuantity getQuantity rewardPercentOff maxApplications rewardsThisVariant
          tiers { minQuantity percentOff amountOff { amount } unitPrice { amount } }
        } } } }`;

    it('lists the automatic BXGY and tier offers by priority, hides coupon ones, and shows group ones to members', async () => {
      const kettle = await newProduct();
      const common = {
        scope: 'PRODUCT' as const,
        isActive: true,
        startsAt: YESTERDAY,
        products: { connect: { id: kettle } },
      };
      await prisma.promotion.create({
        data: {
          ...common,
          name: 'Buy 2 get 1 free',
          type: 'BXGY',
          value: 100,
          buyQuantity: 2,
          getQuantity: 1,
          priority: 1,
        },
      });
      await prisma.promotion.create({
        data: {
          ...common,
          name: 'Buy 5, save 10%',
          type: 'TIERED',
          tierValueType: 'PERCENT',
          priority: 2,
          tiers: {
            create: [
              { minimumQuantity: 10, value: 15 },
              { minimumQuantity: 5, value: 10 },
            ],
          },
        },
      });
      await prisma.promotion.create({
        data: {
          ...common,
          name: 'Coupon BXGY',
          type: 'BXGY',
          value: 50,
          buyQuantity: 1,
          getQuantity: 1,
          requiresCoupon: true,
        },
      });
      const user = await prisma.user.findUniqueOrThrow({ where: { email: 'user@example.com' } });
      await prisma.promotion.create({
        data: {
          ...common,
          name: 'Members 3 for 2',
          type: 'BXGY',
          value: 100,
          buyQuantity: 2,
          getQuantity: 1,
          maxApplications: 1,
          priority: 3,
          customerGroups: { create: { name: 'Kettle club', members: { create: { userId: user.id } } } },
        },
      });

      const visitor = await gql(offersQuery(kettle));
      const member = await gql(offersQuery(kettle), customerToken);

      expect(visitor.errors).toBeUndefined();
      expect(visitor.data!.product.variants).toEqual([
        {
          discountedPrice: null,
          offers: [
            {
              promotion: { name: 'Buy 2 get 1 free' },
              type: 'BXGY',
              buyQuantity: 2,
              getQuantity: 1,
              rewardPercentOff: '100',
              maxApplications: null,
              rewardsThisVariant: true,
              tiers: [],
            },
            {
              promotion: { name: 'Buy 5, save 10%' },
              type: 'TIERED',
              buyQuantity: null,
              getQuantity: null,
              rewardPercentOff: null,
              maxApplications: null,
              rewardsThisVariant: false,
              tiers: [
                { minQuantity: 5, percentOff: '10', amountOff: null, unitPrice: null },
                { minQuantity: 10, percentOff: '15', amountOff: null, unitPrice: null },
              ],
            },
          ],
        },
      ]);
      expect(
        (member.data!.product.variants[0].offers as { promotion: { name: string } }[]).map((o) => o.promotion.name),
      ).toEqual(['Buy 2 get 1 free', 'Buy 5, save 10%', 'Members 3 for 2']);

      const top = await gql(
        `{ product(productId: "${kettle}") { variants { offers(first: 1) { promotion { name } } } } }`,
      );
      const tooMany = (
        await gqlRequest(app, `{ product(productId: "${kettle}") { variants { offers(first: 11) { type } } } }`)
      ).body as Body;
      expect(top.data!.product.variants[0].offers).toEqual([{ promotion: { name: 'Buy 2 get 1 free' } }]);
      expect(tooMany.errors![0].extensions).toMatchObject({ code: 'BAD_REQUEST', reason: 'INVALID_PAGE_SIZE' });
    });
  });
});
