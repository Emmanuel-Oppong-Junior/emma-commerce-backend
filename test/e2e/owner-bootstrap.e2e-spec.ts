import { INestApplication } from '@nestjs/common';
import { PrismaService } from '../../src/prisma/prisma.service';
import { BcryptService } from '../../src/iam/hashing/bcrypt.service';
import {
  bootstrapOwner,
  OwnerBootstrapRefused,
  parseOwnerBootstrapInput,
} from '../../src/owner-bootstrap/owner-bootstrap';
import { createTestApp } from '../helpers/app.helper';
import { gqlRequest } from '../helpers/graphql.helper';
import { resetDb } from '../helpers/db.helper';

describe('Bootstrapping the first Owner of a new store (e2e, UAT-069)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const hashing = new BcryptService();
  const hash = (password: string) => hashing.hash(password);
  const owner = { email: ' Founder@Example.com ', password: 'Founder@2026', name: ' Ama Mensah ' };

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp());
    await resetDb(prisma);
  });

  afterAll(() => app.close());

  it('creates only the Owner (no catalogue), audited, who can then sign in', async () => {
    const counts = () =>
      Promise.all([prisma.product.count(), prisma.category.count(), prisma.brand.count(), prisma.variant.count()]);
    const before = await counts();

    const { userId } = await bootstrapOwner(prisma, await parseOwnerBootstrapInput(owner), hash);

    const user = await prisma.user.findUniqueOrThrow({
      where: { id: userId },
      include: { storeMemberships: { include: { role: true } } },
    });
    expect(user).toMatchObject({
      email: 'founder@example.com',
      name: 'Ama Mensah',
      role: 'SUPER_ADMIN',
      isActive: true,
      emailVerifiedAt: expect.any(Date),
    });
    expect(user.password).not.toBe(owner.password);
    expect(user.storeMemberships.map((membership) => membership.role.key)).toEqual(['OWNER']);
    expect(await counts()).toEqual(before);
    expect(await prisma.auditLog.findMany({ where: { entity: 'User', entityId: userId } })).toEqual([
      expect.objectContaining({
        action: 'BOOTSTRAP_OWNER',
        userId: null,
        details: { email: 'founder@example.com', role: 'OWNER' },
      }),
    ]);

    const signIn = await gqlRequest(
      app,
      'mutation { signIn(input: { email: "founder@example.com", password: "Founder@2026" }) { accessToken } }',
    ).expect(200);
    expect(signIn.body.errors).toBeUndefined();
  });

  it('refuses a second Owner and never takes over an existing account', async () => {
    const second = await parseOwnerBootstrapInput({ ...owner, email: 'second@example.com' });

    await expect(bootstrapOwner(prisma, second, hash)).rejects.toThrow('The store already has an Owner');
    await prisma.storeMembership.deleteMany();
    await expect(bootstrapOwner(prisma, await parseOwnerBootstrapInput(owner), hash)).rejects.toThrow(
      'An account with the email founder@example.com already exists',
    );
    expect(await prisma.user.count({ where: { email: 'second@example.com' } })).toBe(0);
  });

  it('refuses a weak password, a bad email or a missing name without echoing the password', async () => {
    const error = await parseOwnerBootstrapInput({ email: 'nope', password: 'weakpass', name: undefined }).catch(
      (e: unknown) => e,
    );

    expect(error).toBeInstanceOf(OwnerBootstrapRefused);
    expect((error as Error).message).toMatch(/OWNER_EMAIL must be a valid email address/);
    expect((error as Error).message).toMatch(/OWNER_NAME must be 2-50 characters/);
    expect((error as Error).message).toMatch(/Password must contain/);
    expect((error as Error).message).not.toContain('weakpass');
  });
});
