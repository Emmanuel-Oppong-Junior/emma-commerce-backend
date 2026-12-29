import { INestApplication } from '@nestjs/common';
import { genSalt, hash } from 'bcrypt';
import { Role } from '../../src/generated/prisma/client';
import { PrismaService } from '../../src/prisma/prisma.service';
import { createTestApp } from '../helpers/app.helper';
import { gqlRequest } from '../helpers/graphql.helper';
import { prepareStaffAccounts, resetDb } from '../helpers/db.helper';
import { signInSuperAdmin } from '../helpers/auth.helper';

// P12-D.6: what finds a product follows every change to it, its brand, category, sub-category and tags: the
// search-vector triggers on PostgreSQL, the application on MySQL (ProductSearchText). None of the words searched for is
// in the product's name, so only the full-text search can find them (the fallback reads names). The catalogue is seeded
// with explicit slugs, without seedMinimal.

describe('Product search text (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let token: string;
  let productId: string;

  const gql = async (operation: string) => {
    const res = await gqlRequest(app, `mutation { ${operation} }`, undefined, token).expect(200);
    expect(res.body.errors).toBeUndefined();
    return res.body.data as Record<string, { id: string }>;
  };
  const found = async (text: string) => {
    const res = await gqlRequest(
      app,
      'query ($text: String) { products(paginationArgs: { first: 10 }, filterArgs: { search: $text }) { edges { node { id } } } }',
      { text },
    ).expect(200);
    expect(res.body.errors).toBeUndefined();
    return res.body.data.products.edges.map((edge: { node: { id: string } }) => edge.node.id);
  };

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp());
    await resetDb(prisma);
    await prisma.user.create({
      data: {
        id: 'search_text_owner',
        email: 'super_admin@example.com',
        password: await hash('SuperAdmin@123', await genSalt(10)),
        name: 'Super Admin',
        role: Role.SUPER_ADMIN,
      },
    });
    await prepareStaffAccounts(prisma);
    token = await signInSuperAdmin(app);
    await prisma.brand.create({ data: { id: 'st_brand', name: 'Afrowood', slug: 'afrowood' } });
    await prisma.category.create({ data: { id: 'st_cat', name: 'Kitchenware', slug: 'kitchenware' } });
    await prisma.subCategory.create({
      data: { id: 'st_sub', name: 'Steamers', categoryId: 'st_cat', slug: 'steamers' },
    });
    await prisma.tag.create({ data: { id: 'st_tag', name: 'heirloom' } });
    const created = await gql(`createProduct(createProductInput: {
      name: "Kenkey Pot", slug: "kenkey-pot", status: PUBLISHED, description: "Hand carved from mahogany",
      brandId: "st_brand", categoryId: "st_cat", subcategoryId: "st_sub", variants: [{ basePrice: "40.00", quantity: 0 }]
    }) { id }`);
    productId = created.createProduct.id;
  });

  afterAll(() => app.close());

  it('finds a product created through the API by its brand, category, sub-category and description', async () => {
    for (const text of ['afrowood', 'kitchenware', 'steamers', 'mahogany']) {
      expect(await found(text)).toEqual([productId]);
    }
  });

  it('follows an edit of the product: the new description finds it, the old one no longer', async () => {
    await gql(
      `updateProduct(productId: "${productId}", updateProductInput: { description: "Turned from teak" }) { id }`,
    );
    expect(await found('mahogany')).toEqual([]);
    expect(await found('teak')).toEqual([productId]);
  });

  it.each<[string, string, string, (name: string) => string]>([
    [
      'category',
      'kitchenware',
      'cookware',
      (name) => `updateCategory(id: "st_cat", input: { name: "${name}" }) { id }`,
    ],
    [
      'sub-category',
      'steamers',
      'boilers',
      (name) => `updateSubCategory(id: "st_sub", input: { name: "${name}" }) { id }`,
    ],
    ['brand', 'afrowood', 'woodcraft', (name) => `updateBrand(id: "st_brand", input: { name: "${name}" }) { id }`],
  ])('follows a %s rename', async (_kind, before, after, rename) => {
    await gql(rename(after));
    expect(await found(before)).toEqual([]);
    expect(await found(after)).toEqual([productId]);
  });

  it('follows tags linked and unlinked from either side, renamed and deleted', async () => {
    const products = `updateDiscountInput: { productIds: ["${productId}"] }`;
    await gql(`addTagToProduct(productId: "${productId}", tagId: "st_tag") { id }`);
    expect(await found('heirloom')).toEqual([productId]);

    await gql('updateTag(tagId: "st_tag", name: "vintage") { id }');
    expect(await found('heirloom')).toEqual([]);
    expect(await found('vintage')).toEqual([productId]);

    await gql(`removeTagFromProduct(productId: "${productId}", tagId: "st_tag") { id }`);
    expect(await found('vintage')).toEqual([]);

    await gql(`addProductsToTag(tagId: "st_tag", ${products}) { id }`);
    expect(await found('vintage')).toEqual([productId]);
    await gql(`removeProductsFromTag(tagId: "st_tag", ${products}) { id }`);
    expect(await found('vintage')).toEqual([]);

    await gql(`addProductsToTag(tagId: "st_tag", ${products}) { id }`);
    await gql('deleteTag(tagId: "st_tag") { id }');
    expect(await found('vintage')).toEqual([]);
  });
});
