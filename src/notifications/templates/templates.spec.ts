import { NotificationCategory, NotificationChannel } from '../../generated/prisma/client';
import { clip, escapeHtml, formatMoney, markup, SMS_MAX_LENGTH, SMS_SEGMENT_LENGTH } from './render';
import {
  renderEmail as renderStoreEmail,
  renderInApp,
  renderSms as renderStoreSms,
  templateChannels,
  templateDefinition,
  TemplateData,
  TemplateKey,
  templateKeys,
} from './templates';

const STORE = 'Ama Shop';
const renderEmail = <K extends TemplateKey>(key: K, data: TemplateData[K]) => renderStoreEmail(key, data, STORE);
const renderSms = <K extends TemplateKey>(key: K, data: TemplateData[K]) => renderStoreSms(key, data, STORE);

const SCRIPT = '<script>alert("x")</script>';
const ESCAPED_SCRIPT = '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;';
const PHISHING_LINK = `<a href='https://evil.example'>Verify</a>`;

const PLACED: TemplateData['order.placed'] = {
  orderNumber: 10042,
  currency: 'GHS',
  lines: [{ productName: 'Kente scarf', quantity: 2, lineTotal: '240' }],
  shippingTotal: '15.00',
  discountTotal: '0.00',
  grandTotal: '1255.5',
  cashOnDelivery: false,
};

const REFUND: TemplateData['refund.processed'] = {
  orderNumber: 10042,
  amount: '108.33',
  currency: 'GHS',
  reasonLabel: 'Item arrived damaged',
  lines: [{ productName: 'Kente scarf', quantity: 2 }],
  includesShipping: true,
};

const PICKUP: TemplateData['shipment.ready_for_pickup'] = {
  orderNumber: 10042,
  pickupName: 'Osu Store',
  address: '12 Oxford St, Accra',
  hours: 'Mon-Fri 08:00-17:00',
  contactPhone: '+233302000000',
  instructions: 'Ask at the front desk',
};

describe('render helpers', () => {
  it('escapes the HTML-significant characters', () => {
    expect(escapeHtml(`&<>"'`)).toBe('&amp;&lt;&gt;&quot;&#39;');
    expect(escapeHtml(120.5)).toBe('120.5');
  });

  it('escapes every interpolated value of `markup` but keeps nested `markup` markup', () => {
    const inner = markup`<b>${SCRIPT}</b>`;
    expect(markup`<p>${SCRIPT}${inner}${null}${false}${[1, markup`<i>2</i>`]}</p>`.value).toBe(
      `<p>${ESCAPED_SCRIPT}<b>${ESCAPED_SCRIPT}</b>1<i>2</i></p>`,
    );
  });

  it('formats money as GHS with two decimals and thousands separators', () => {
    expect(formatMoney('1255.5')).toBe('GHS 1,255.50');
    expect(formatMoney(0)).toBe('GHS 0.00');
    expect(formatMoney('1234567.899', 'GHS')).toBe('GHS 1,234,567.90');
  });

  it('clips free text with an ellipsis and flattens whitespace', () => {
    expect(clip('Osu  Store\n', 20)).toBe('Osu Store');
    expect(clip('a'.repeat(30), 10)).toBe('aaaaaaa...');
  });
});

describe('email templates', () => {
  it('escapes a <script> in the welcome name and renders a link-shaped name as text', () => {
    const script = renderEmail('account.welcome', { name: SCRIPT });
    expect(script.html).toContain(ESCAPED_SCRIPT);
    expect(script.html).not.toContain('<script>');

    const link = renderEmail('account.welcome', { name: PHISHING_LINK }).html;
    expect(link).not.toContain('<a ');
    expect(link).toContain('&lt;a href=&#39;https://evil.example&#39;&gt;Verify&lt;/a&gt;');
  });

  it.each([
    [
      'order placed (product)',
      () => renderEmail('order.placed', { ...PLACED, lines: [{ ...PLACED.lines[0], productName: SCRIPT }] }),
    ],
    [
      'order update (status)',
      () => renderEmail('order.updated', { orderNumber: 1, status: SCRIPT, trackingNumber: null }),
    ],
    [
      'order update (tracking)',
      () => renderEmail('order.updated', { orderNumber: 1, status: 'SHIPPED', trackingNumber: SCRIPT }),
    ],
    ['shipment dispatched', () => renderEmail('shipment.dispatched', { orderNumber: 1, trackingNumber: SCRIPT })],
    [
      'out for delivery',
      () =>
        renderEmail('shipment.out_for_delivery', {
          orderNumber: 1,
          carrier: SCRIPT,
          trackingNumber: SCRIPT,
          deliveryCode: null,
        }),
    ],
    ['ready for pickup', () => renderEmail('shipment.ready_for_pickup', { ...PICKUP, instructions: SCRIPT })],
    [
      'refund (line)',
      () => renderEmail('refund.processed', { ...REFUND, lines: [{ productName: SCRIPT, quantity: 1 }] }),
    ],
    ['refund (reason)', () => renderEmail('refund.processed', { ...REFUND, reasonLabel: SCRIPT })],
    ['password reset', () => renderEmail('account.password_reset', { resetUrl: SCRIPT, expiresInMinutes: 15 })],
    ['email verification', () => renderEmail('account.email_verification', { verifyUrl: SCRIPT, expiresInHours: 24 })],
    ['email change notice', () => renderEmail('account.email_change_requested', { maskedNewEmail: SCRIPT })],
    [
      'low-stock digest',
      () =>
        renderEmail('inventory.low_stock_digest', {
          sections: [{ locationName: SCRIPT, items: [{ productName: PHISHING_LINK, sku: SCRIPT, available: 1 }] }],
        }),
    ],
  ])('escapes interpolated values in the %s template', (_name, render) => {
    const { html: body } = render();
    expect(body).toContain(ESCAPED_SCRIPT);
    expect(body).not.toContain('<script>');
    expect(body).not.toContain("<a href='https://evil");
  });

  it('shows orders by order number and money in GHS with two decimals, never the order id or a raw number', () => {
    const placed = renderEmail('order.placed', PLACED);
    expect(placed.subject).toBe('Order #10042 received');
    expect(placed.html).toContain('GHS 1,255.50');
    expect(placed.html).toContain('2 × Kente scarf');
    expect(placed.html).toContain('GHS 240.00');
    expect(placed.html).toContain('Delivery');
    expect(placed.html).not.toContain('Discount');
    expect(placed.text).toContain('Total: GHS 1,255.50');

    const paid = renderEmail('payment.received', { orderNumber: 10042, amount: '99.9', currency: 'GHS' });
    expect(paid.subject).toBe('Payment received for order #10042');
    expect(paid.text).toContain('GHS 99.90');
  });

  it('lists the refunded amount, reason, units and delivery fee', () => {
    const { html: body, text } = renderEmail('refund.processed', REFUND);
    expect(body).toContain('GHS 108.33');
    expect(body).toContain('Reason: Item arrived damaged');
    expect(body).toContain('<li>2 × Kente scarf</li><li>Delivery fee</li>');
    expect(text).toContain('- Delivery fee');
  });

  it('lists the low-stock digest by location, one row per variant with its available stock', () => {
    const { subject, html: body } = renderEmail('inventory.low_stock_digest', {
      sections: [
        { locationName: 'Kumasi', items: [{ productName: 'Kente scarf', sku: 'KS-1', available: 0 }] },
        { locationName: 'Main store', items: [{ productName: 'Shea butter', sku: 'SB-2', available: 3 }] },
      ],
    });
    expect(subject).toBe('Low stock: 2 variants');
    expect(body).toContain('<h2>Kumasi</h2>');
    expect(body).toContain('<tr><td>Kente scarf</td><td>KS-1</td><td>0</td></tr>');
    expect(body.indexOf('Kumasi')).toBeLessThan(body.indexOf('Main store'));
    expect(body).toContain('<tr><td>Shea butter</td><td>SB-2</td><td>3</td></tr>');
  });

  it('sends a reset link (not a bare token) with a do-nothing-if-not-you line', () => {
    const { html: body, text } = renderEmail('account.password_reset', {
      resetUrl: 'https://shop.example.com/reset-password#token=abc',
      expiresInMinutes: 15,
    });
    expect(body).toContain('<a href="https://shop.example.com/reset-password#token=abc">');
    expect(text).toContain('https://shop.example.com/reset-password#token=abc');
    expect(text).toContain('If you did not ask for this');
  });

  it('links the verification email to the storefront page, like the reset email (UAT-115)', () => {
    const verifyUrl = 'https://shop.example.com/verify-email#token=abc';
    const { html: body, text } = renderEmail('account.email_verification', { verifyUrl, expiresInHours: 24 });
    expect(body).toContain(`<a href="${verifyUrl}">`);
    expect(text).toContain(verifyUrl);
    expect(text).not.toContain('token below');
  });

  it("signs every email with the store's name, never the platform's (UAT-102)", () => {
    for (const content of [
      renderEmail('order.completed', { orderNumber: 7 }),
      renderEmail('account.welcome', { name: 'Ama' }),
      renderEmail('support.replied', { subject: 'Size', orderNumber: null, staffName: 'Kofi', reply: 'Yes' }),
    ]) {
      expect(content.text.endsWith(`\n\n${STORE}`)).toBe(true);
      expect(content.html.endsWith(`>${STORE}</p>`)).toBe(true);
      expect(`${content.subject}${content.html}${content.text}`).not.toContain('Emma Commerce');
    }
    expect(renderEmail('account.welcome', { name: null }).subject).toBe(`Welcome to ${STORE}!`);
  });

  it("escapes the store's name in the signature", () => {
    expect(renderStoreEmail('order.completed', { orderNumber: 7 }, SCRIPT).html).toContain(ESCAPED_SCRIPT);
  });

  it('gives every email a plain-text part', () => {
    expect(renderEmail('order.completed', { orderNumber: 7 }).text).toContain('Your order #7 is complete');
  });
});

describe('SMS templates', () => {
  it('keep the existing texts', () => {
    expect(renderSms('account.phone_otp', { code: '123456', expiresInMinutes: 10 })).toBe(
      '123456 is your verification code. It expires in 10 minutes. Never share it with anyone.',
    );
    expect(
      renderSms('shipment.out_for_delivery', {
        orderNumber: 1042,
        carrier: 'DHL',
        trackingNumber: 'T1',
        deliveryCode: null,
      }),
    ).toBe('Your order #1042 is out for delivery with DHL. Tracking number: T1.');
    expect(
      renderSms('shipment.out_for_delivery', {
        orderNumber: 1042,
        carrier: null,
        trackingNumber: null,
        deliveryCode: null,
      }),
    ).toBe('Your order #1042 is out for delivery.');
    expect(
      renderSms('shipment.out_for_delivery', {
        orderNumber: 5,
        carrier: null,
        trackingNumber: null,
        deliveryCode: '004211',
      }),
    ).toBe('Your order #5 is out for delivery. Give the rider this code when you receive it: 004211.');
    expect(renderSms('shipment.delivered', { orderNumber: 1042 })).toBe(
      'Your order #1042 has been delivered. Thank you for shopping with us.',
    );
    expect(renderSms('shipment.collected', { orderNumber: 1042 })).toBe(
      'You collected your order #1042. Thank you for shopping with us.',
    );
    expect(renderSms('shipment.ready_for_pickup', PICKUP)).toBe(
      'Order #10042 is ready for pickup at Osu Store, 12 Oxford St, Accra. Open: Mon-Fri 08:00-17:00.',
    );
  });

  it('fit one segment for typical values and never exceed two, even with the longest free text', () => {
    const long = 'x'.repeat(500);
    const typical = [
      renderSms('account.phone_otp', { code: '123456', expiresInMinutes: 10 }),
      renderSms('shipment.delivered', { orderNumber: 1234567 }),
      renderSms('shipment.out_for_delivery', {
        orderNumber: 1234567,
        carrier: 'DHL',
        trackingNumber: 'TRK123',
        deliveryCode: '123456',
      }),
    ];
    for (const text of typical) expect(text.length).toBeLessThanOrEqual(SMS_SEGMENT_LENGTH);

    const worst = [
      renderSms('shipment.ready_for_pickup', {
        ...PICKUP,
        orderNumber: 99999999,
        pickupName: long,
        address: long,
        hours: long,
      }),
      renderSms('shipment.out_for_delivery', {
        orderNumber: 99999999,
        carrier: long,
        trackingNumber: long,
        deliveryCode: '123456',
      }),
    ];
    for (const text of worst) expect(text.length).toBeLessThanOrEqual(SMS_MAX_LENGTH);
  });

  it('render plain text: no HTML escaping', () => {
    expect(renderSms('shipment.delivered', { orderNumber: 1 })).not.toContain('&');
    expect(renderSms('shipment.ready_for_pickup', { ...PICKUP, pickupName: 'Tom & Jerry' })).toContain('Tom & Jerry');
  });

  it('refuse a channel the template has no variant for', () => {
    expect(() => renderSms('order.completed', { orderNumber: 1 })).toThrow('has no SMS variant');
    expect(() => renderEmail('account.phone_otp', { code: '1', expiresInMinutes: 1 })).toThrow('has no EMAIL variant');
  });
});

describe('in-app templates', () => {
  it('give a short plain title and body', () => {
    expect(renderInApp('refund.processed', REFUND)).toEqual({
      title: 'Refund sent',
      body: 'We refunded GHS 108.33 for order #10042.',
    });
    expect(renderInApp('shipment.ready_for_pickup', { ...PICKUP, pickupName: '<b>Osu</b>' }).body).toContain(
      '<b>Osu</b>',
    );
  });
});

describe('abandoned-cart reminder (marketing)', () => {
  const longUrl = `https://${'a'.repeat(80)}.example.com`;
  const reminder = {
    items: [
      { productName: 'Kente scarf', variantLabel: 'M, Red', quantity: 2 },
      { productName: SCRIPT, variantLabel: '', quantity: 1 },
    ],
    cartUrl: 'https://shop.example.com/cart',
    unsubscribeUrl: 'https://shop.example.com/unsubscribe?token=abc.def',
  };

  it('is marketing, by email and SMS', () => {
    expect(templateDefinition('cart.abandoned').category).toBe(NotificationCategory.MARKETING);
    expect(templateChannels('cart.abandoned')).toEqual([NotificationChannel.EMAIL, NotificationChannel.SMS]);
  });

  it('lists the items by name and variant, links the cart and carries the one-click unsubscribe link', () => {
    const { subject, html: body, text } = renderEmail('cart.abandoned', reminder);
    expect(subject).toBe('You left something in your cart');
    expect(body).toContain('<li>2 × Kente scarf (M, Red)</li>');
    expect(body).toContain(ESCAPED_SCRIPT);
    expect(body).not.toContain('<script>');
    expect(body).toContain('<a href="https://shop.example.com/cart">');
    expect(body).toContain('<a href="https://shop.example.com/unsubscribe?token=abc.def">Unsubscribe</a>');
    expect(text).toContain('Unsubscribe: https://shop.example.com/unsubscribe?token=abc.def');
  });

  it('keeps the SMS within two segments even with the longest frontend URL', () => {
    expect(renderSms('cart.abandoned', reminder)).toBe(
      'Ama Shop: you left 3 items in your cart. Complete your order: https://shop.example.com/cart (stop these in your account settings)',
    );
    expect(renderSms('cart.abandoned', { ...reminder, cartUrl: `${longUrl}/cart` }).length).toBeLessThanOrEqual(
      SMS_MAX_LENGTH,
    );
  });
});

describe('registry', () => {
  it('versions every template, gives it a category and at least one channel in English', () => {
    for (const key of templateKeys()) {
      const definition = templateDefinition(key);
      expect(definition.version).toBeGreaterThanOrEqual(1);
      expect(Object.values(NotificationCategory)).toContain(definition.category);
      expect(templateChannels(key).length).toBeGreaterThan(0);
    }
  });

  it('keeps account codes and order updates transactional', () => {
    for (const key of ['account.phone_otp', 'account.password_reset', 'order.placed', 'refund.processed'] as const) {
      expect(templateDefinition(key).category).toBe(NotificationCategory.TRANSACTIONAL);
    }
    expect(templateChannels('order.placed')).toEqual([NotificationChannel.EMAIL, NotificationChannel.IN_APP]);
  });
});

describe('customer messages and staff alerts (P10-K)', () => {
  it.each([
    [
      'return rejected (reason)',
      () =>
        renderEmail('return.status_changed', {
          orderNumber: 1,
          status: 'REJECTED',
          rejectionReason: SCRIPT,
          replacementOrderNumber: null,
        }),
    ],
    [
      'question answered',
      () => renderEmail('product_question.answered', { productName: SCRIPT, question: SCRIPT, answer: SCRIPT }),
    ],
    ['review replied', () => renderEmail('review.replied', { productName: SCRIPT, reply: SCRIPT })],
    [
      'support reply',
      () => renderEmail('support.replied', { subject: SCRIPT, orderNumber: 1, staffName: SCRIPT, reply: SCRIPT }),
    ],
    [
      'security notice',
      () => renderEmail('account.security_changed', { change: 'EMAIL_CHANGED', maskedNewEmail: SCRIPT }),
    ],
    [
      'dispute alert',
      () =>
        renderEmail('staff.dispute_opened', {
          orderNumber: 1,
          amount: '10',
          currency: 'GHS',
          reason: SCRIPT,
          evidenceDueOn: null,
        }),
    ],
    [
      'remittance alert',
      () =>
        renderEmail('staff.remittance_short', {
          riderName: SCRIPT,
          shortBy: '20',
          currency: 'GHS',
          receivedOn: '2026-12-16T10:00:00.000Z',
        }),
    ],
    ['failed job alert', () => renderEmail('staff.jobs_failed', { queue: SCRIPT, jobName: SCRIPT })],
  ])('escapes interpolated values in the %s template', (_name, render) => {
    const { html: body } = render();
    expect(body).toContain(ESCAPED_SCRIPT);
    expect(body).not.toContain('<script>');
  });

  it('tells a cancelled order’s refund, or that nothing was charged', () => {
    expect(renderEmail('order.cancelled', { orderNumber: 7, refundAmount: '250.5', currency: 'GHS' }).text).toContain(
      'GHS 250.50',
    );
    expect(renderEmail('order.cancelled', { orderNumber: 7, refundAmount: null, currency: 'GHS' }).text).toContain(
      'You have not been charged',
    );
  });

  it('keeps the guest link, cancellation, expiry and failed-delivery SMS within two segments', () => {
    const orderUrl = `https://${'x'.repeat(100)}/guest-order#token=${'o'.repeat(25)}.${'s'.repeat(43)}`;
    const texts = [
      renderSms('order.guest_link', { orderNumber: 99999999, orderUrl }),
      renderSms('order.cancelled', { orderNumber: 99999999, refundAmount: '1000000', currency: 'GHS' }),
      renderSms('order.expired', { orderNumber: 99999999 }),
      renderSms('shipment.delivery_failed', { orderNumber: 99999999 }),
    ];
    for (const text of texts) expect(text.length).toBeLessThanOrEqual(SMS_MAX_LENGTH);
    expect(texts[0]).toContain(orderUrl);
  });

  it('names the security change in the subject', () => {
    expect(renderEmail('account.security_changed', { change: 'PASSWORD_CHANGED', maskedNewEmail: null }).subject).toBe(
      'Ama Shop: your password was changed',
    );
  });

  it('tells a closed account what was removed and kept, without the reset-password advice', () => {
    const closed = renderEmail('account.security_changed', { change: 'ACCOUNT_CLOSED', maskedNewEmail: null });

    expect(closed.subject).toBe('Ama Shop: your account was closed');
    expect(closed.text).toContain('We keep your orders and payments for our tax records.');
    expect(closed.text).not.toContain('reset your password');
  });

  it('tells the holder a password or second-factor lockout started and what still works (UAT-131)', () => {
    const password = renderEmail('account.security_changed', { change: 'SIGN_IN_LOCKED', maskedNewEmail: null });
    const secondFactor = renderEmail('account.security_changed', {
      change: 'SECOND_FACTOR_LOCKED',
      maskedNewEmail: null,
    });

    expect(password.subject).toBe('Ama Shop: wrong passwords were tried on your account');
    expect(password.text).toContain('You can still sign in from where you usually do.');
    expect(secondFactor.subject).toBe('Ama Shop: wrong two-factor codes were tried on your account');
    expect(secondFactor.text).toContain('Whoever entered them had your password.');
    expect(secondFactor.text).toContain('reset your password now');
  });

  it('dates a points-expiry reminder and keeps it transactional', () => {
    expect(renderEmail('loyalty.points_expiring', { points: 300, expiresOn: '2026-12-30T00:00:00.000Z' }).subject).toBe(
      '300 loyalty points expire on 30 Dec 2026',
    );
    for (const key of ['loyalty.points_expiring', 'order.cancelled', 'account.security_changed'] as const) {
      expect(templateDefinition(key).category).toBe(NotificationCategory.TRANSACTIONAL);
    }
  });
});

describe('a payment that arrived after the order closed (UAT-135)', () => {
  it('says the payment came after the cancellation or expiry and will be refunded in full', () => {
    const cancelled = renderEmail('payment.late_received', {
      orderNumber: 10172,
      amount: '12824.14',
      currency: 'GHS',
      closedAs: 'CANCELLED',
    });
    expect(cancelled.subject).toBe('Your payment for order #10172 will be refunded');
    expect(cancelled.text).toContain('GHS 12,824.14');
    expect(cancelled.text).toContain('arrived after the order was cancelled');
    expect(cancelled.text).toContain('refund it in full');
    expect(
      renderInApp('payment.late_received', { orderNumber: 1, amount: '1', currency: 'GHS', closedAs: 'EXPIRED' }).body,
    ).toContain('after the order had expired');
  });

  it('tells the refund once sent, and keeps both SMS within two segments', () => {
    const late = { orderNumber: 99999999, amount: '1000000', currency: 'GHS' };
    expect(renderEmail('payment.late_refunded', late).text).toContain('We refunded your payment of GHS 1,000,000.00');
    for (const text of [
      renderSms('payment.late_received', { ...late, closedAs: 'EXPIRED' }),
      renderSms('payment.late_refunded', late),
    ]) {
      expect(text.length).toBeLessThanOrEqual(SMS_MAX_LENGTH);
    }
  });
});
