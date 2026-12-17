import { INestApplication } from '@nestjs/common';
import { PrismaService } from '../../src/prisma/prisma.service';
import { createTestApp } from '../helpers/app.helper';
import { gqlRequest } from '../helpers/graphql.helper';
import { resetDb, seedMinimal } from '../helpers/db.helper';
import { signInAdmin, signInUser } from '../helpers/auth.helper';

// P10-C.2 (UAT-051): one product state. Only PUBLISHED products are on the shop; setProductStatus moves them.

type GqlBody = {
  data: Record<string, any> | null;
  errors?: { message: string; extensions: { code: string; reason?: string } }[];
};

describe('Product status (P10-C.2, e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let adminToken: string;
  let customerToken: string;

  const gql = async (query: string, token?: string): Promise<GqlBody> =>
    (await gqlRequest(app, query, undefined, token).expect(200)).body as GqlBody;
  const ok = async (query: string, token?: string) => {
    const body = await gql(query, token);
    expect(body.errors).toBeUndefined();
    return body.data!;
  };
  const setStatus = (productId: string, status: string) =>
    gql(
      `mutation { setProductStatus(productId: "${productId}", status: ${status}) { id status publishedAt } }`,
      adminToken,
    );
  const publicNames = async () =>
    (await ok('{ products(paginationArgs: { first: 50 }) { edges { node { name } } } }')).products.edges
      .map((edge: { node: { name: string } }) => edge.node.name)
      .sort();
  const adminNames = async (status: string) =>
    (
      await ok(
        `{ adminProducts(paginationArgs: { first: 50 }, filterArgs: { status: ${status} }) { edges { node { name } } } }`,
        adminToken,
      )
    ).adminProducts.edges
      .map((edge: { node: { name: string } }) => edge.node.name)
      .sort();

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp());
    await resetDb(prisma);
    await seedMinimal(prisma);
    adminToken = await signInAdmin(app);
    customerToken = await signInUser(app);
  });

  afterAll(async () => {
    await app.close();
  });

  it('keeps drafts and archived products off the shop and lets staff filter by status', async () => {
    expect(await publicNames()).toEqual(['Laptop', 'Phone']);
    expect((await ok('{ product(productId: "seed_prod_draft") { id } }')).product).toBeNull();
    expect((await ok('{ productBySlug(slug: "unreleased-tablet") { id } }')).productBySlug).toBeNull();
    expect(await adminNames('DRAFT')).toEqual(['Unreleased Tablet']);
    expect(await adminNames('ARCHIVED')).toEqual(['Discontinued Watch']);
    expect(await adminNames('PUBLISHED')).toEqual(['Laptop', 'Phone']);
  });

  it('publishes a draft: on the shop at once, with publishedAt and a STATUS_CHANGE audit row', async () => {
    const body = await setStatus('seed_prod_draft', 'PUBLISHED');

    expect(body.errors).toBeUndefined();
    expect(body.data!.setProductStatus).toMatchObject({ id: 'seed_prod_draft', status: 'PUBLISHED' });
    expect(body.data!.setProductStatus.publishedAt).not.toBeNull();
    expect(await publicNames()).toEqual(['Laptop', 'Phone', 'Unreleased Tablet']);
    expect((await ok('{ productBySlug(slug: "unreleased-tablet") { id } }')).productBySlug).toEqual({
      id: 'seed_prod_draft',
    });
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { entity: 'Product', entityId: 'seed_prod_draft', action: 'STATUS_CHANGE' },
    });
    expect(audit).toMatchObject({
      userId: 'seed_admin',
      details: { changes: { status: { from: 'DRAFT', to: 'PUBLISHED' } } },
    });
  });

  it('archives a published product: gone from the shop, search, slugs, collections and carts; publishedAt kept', async () => {
    const before = await prisma.product.findUniqueOrThrow({ where: { id: 'seed_prod_draft' } });
    const collection = await ok(
      'mutation { createCollection(input: { name: "Status Picks", type: MANUAL, productIds: ["seed_prod_draft", "seed_prod2"] }) { slug } }',
      adminToken,
    );

    const body = await setStatus('seed_prod_draft', 'ARCHIVED');

    expect(body.errors).toBeUndefined();
    expect(body.data!.setProductStatus.status).toBe('ARCHIVED');
    const after = await prisma.product.findUniqueOrThrow({ where: { id: 'seed_prod_draft' } });
    expect(after.publishedAt).toEqual(before.publishedAt);
    expect(await publicNames()).toEqual(['Laptop', 'Phone']);
    expect((await ok('{ product(productId: "seed_prod_draft") { id } }')).product).toBeNull();
    expect((await ok('{ resolveSlug(type: PRODUCT, slug: "unreleased-tablet") { id } }')).resolveSlug).toBeNull();
    const searched = await ok(
      '{ products(paginationArgs: { first: 10 }, filterArgs: { search: "tablet" }) { edges { node { id } } } }',
    );
    expect(searched.products.edges).toEqual([]);
    expect((await ok('{ searchSuggestions(prefix: "Unrel") { products { id } } }')).searchSuggestions.products).toEqual(
      [],
    );
    const picks = await ok(
      `{ collection(slug: "${collection.createCollection.slug}") { products { edges { node { id } } } } }`,
    );
    expect(picks.collection.products.edges).toEqual([{ node: { id: 'seed_prod2' } }]);
    const cart = await gql(
      'mutation { addToCart(input: { variantId: "seed_var_draft", quantity: 1 }) { id } }',
      customerToken,
    );
    expect(cart.errors?.[0].extensions.code).toBe('BAD_REQUEST');
    expect(cart.errors?.[0].message).toContain('is not on sale');
  });

  it('refuses a move the machine does not allow, and brings an archived product back only as a draft', async () => {
    const refused = await setStatus('seed_prod_draft', 'PUBLISHED');
    expect(refused.errors?.[0]).toMatchObject({
      message: 'A product cannot move from ARCHIVED to PUBLISHED; from ARCHIVED it can become DRAFT',
      extensions: { code: 'CONFLICT', reason: 'PRODUCT_STATUS_TRANSITION_REFUSED' },
    });

    const draft = await setStatus('seed_prod_draft', 'DRAFT');
    expect(draft.errors).toBeUndefined();
    expect(draft.data!.setProductStatus.status).toBe('DRAFT');
    expect(await publicNames()).toEqual(['Laptop', 'Phone']);

    const same = await setStatus('seed_prod_draft', 'DRAFT');
    expect(same.errors?.[0].extensions).toMatchObject({ reason: 'PRODUCT_STATUS_TRANSITION_REFUSED' });
  });

  it('creates a product published at once, or refuses one that starts archived', async () => {
    const create = (status: string) =>
      gql(
        `mutation { createProduct(createProductInput: { name: "Status ${status}", status: ${status},
          variants: [{ basePrice: "10.00", quantity: 1 }] }) { id status publishedAt } }`,
        adminToken,
      );

    const published = await create('PUBLISHED');
    expect(published.errors).toBeUndefined();
    expect(published.data!.createProduct.status).toBe('PUBLISHED');
    expect(published.data!.createProduct.publishedAt).not.toBeNull();
    expect(await publicNames()).toContain('Status PUBLISHED');

    const archived = await create('ARCHIVED');
    expect(archived.errors?.[0]).toMatchObject({
      message: 'A new product starts as DRAFT or PUBLISHED, not ARCHIVED',
      extensions: { code: 'BAD_REQUEST' },
    });
  });

  it('refuses setProductStatus to a customer', async () => {
    const body = await gql(
      'mutation { setProductStatus(productId: "seed_prod1", status: ARCHIVED) { id } }',
      customerToken,
    );
    expect(body.errors?.[0].extensions.code).toBe('FORBIDDEN');
  });
});
