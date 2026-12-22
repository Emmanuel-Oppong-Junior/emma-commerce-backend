import { Reflector } from '@nestjs/core';
import { ThrottlerStorageService } from '@nestjs/throttler';
import { GqlThrottlerGuard } from '../commons/guards/gql-throttler.guard';
import { graphqlContext, httpContext } from '../../test/helpers/execution-context.helper';
import { GuestCheckoutResolver } from './guest-checkout.resolver';
import { GuestPaymentController } from './guest-payment.controller';

const RATE_LIMITED = { status: 429, response: { extensions: { reason: 'RATE_LIMITED' } } };
const OFFICE = '41.66.200.1';

describe('guest checkout rate limits (UAT-116)', () => {
  let storage: ThrottlerStorageService;
  let guard: GqlThrottlerGuard;

  const call = (handler: (...args: never[]) => unknown, args: object, ip = OFFICE) =>
    guard.canActivate(graphqlContext({ ip, headers: {} }, handler, GuestCheckoutResolver, args));
  const { prototype: resolver } = GuestCheckoutResolver;
  const repeat = async (times: number, run: (i: number) => Promise<boolean>) => {
    for (let i = 0; i < times; i++) await expect(run(i)).resolves.toBe(true);
  };

  beforeEach(async () => {
    storage = new ThrottlerStorageService();
    guard = new GqlThrottlerGuard(
      [
        { name: 'global', ttl: 60000, limit: 1000 },
        { name: 'auth', ttl: 60000, limit: 5 },
        { name: 'payment', ttl: 60000, limit: 5 },
        { name: 'guestCheckout', ttl: 60000, limit: 5 },
      ],
      storage,
      new Reflector(),
    );
    await guard.onModuleInit();
  });

  afterEach(() => storage.onApplicationShutdown());

  it('lets 60 shoppers behind one address start a cart in a minute, not more', async () => {
    await repeat(60, () => call(resolver.createGuestCart, {}));

    await expect(call(resolver.createGuestCart, {})).rejects.toMatchObject(RATE_LIMITED);
    await expect(call(resolver.createGuestCart, {}, '41.66.200.2')).resolves.toBe(true);
  });

  it('counts phone codes and orders per guest cart, so one shopper never uses up the network', async () => {
    await repeat(5, () => call(resolver.requestGuestPhoneVerification, { guestCartToken: 'gct_a' }));
    await expect(call(resolver.requestGuestPhoneVerification, { guestCartToken: 'gct_a' })).rejects.toMatchObject(
      RATE_LIMITED,
    );

    await repeat(20, (i) => call(resolver.requestGuestPhoneVerification, { guestCartToken: `gct_${i}` }));
    await repeat(20, (i) => call(resolver.createGuestOrder, { guestCartToken: `gct_${i}` }));
  });

  it('counts verifyGuestPayment per guest order', async () => {
    await repeat(10, () => call(resolver.verifyGuestPayment, { orderAccessToken: 'o1.sig' }));

    await expect(call(resolver.verifyGuestPayment, { orderAccessToken: 'o1.sig' })).rejects.toMatchObject(RATE_LIMITED);
    await expect(call(resolver.verifyGuestPayment, { orderAccessToken: 'o2.sig' })).resolves.toBe(true);
  });

  it('counts requestGuestOrderLink per phone, whatever way the number is written', async () => {
    const link = (phone: string) => call(resolver.requestGuestOrderLink, { input: { orderNumber: 10001, phone } });
    for (const phone of ['0244123456', '+233244123456', '233 24 412 3456', '024-412-3456', '+233 244123456']) {
      await expect(link(phone)).resolves.toBe(true);
    }

    await expect(link('0244123456')).rejects.toMatchObject(RATE_LIMITED);
    await expect(link('0201111111')).resolves.toBe(true);
  });

  it('counts POST /payment/guest/initialize per guest order', async () => {
    const initialize = (orderAccessToken: string) =>
      guard.canActivate(
        httpContext(
          { ip: OFFICE, headers: {}, body: { orderAccessToken }, header: () => undefined },
          GuestPaymentController.prototype.initializeGuestTransaction,
          GuestPaymentController,
        ),
      );
    await repeat(5, () => initialize('o1.sig'));

    await expect(initialize('o1.sig')).rejects.toMatchObject(RATE_LIMITED);
    await expect(initialize('o2.sig')).resolves.toBe(true);
  });
});
