import { NotificationCategory, NotificationChannel } from '../../generated/prisma/client';
import { withDeliveryCode } from '../../delivery/code/delivery-code';
import { clip, formatDate, formatMoney, markup, SafeHtml, SMS_MAX_LENGTH } from './render';

export type Locale = 'en';
export const DEFAULT_LOCALE: Locale = 'en';

export interface EmailContent {
  subject: string;
  html: string;
  text: string;
}

export interface InAppContent {
  title: string;
  body: string;
}

export interface ReadyForPickupNotice {
  orderNumber: number;
  pickupName: string;
  address: string;
  hours: string;
  contactPhone: string | null;
  instructions: string | null;
}

export interface LowStockDigestSection {
  locationName: string;
  items: { productName: string; sku: string; available: number }[];
}

export interface OrderReceiptLine {
  productName: string;
  quantity: number;
  /** What the line cost, as a decimal string. */
  lineTotal: string;
}

export type SecurityChange =
  | 'PASSWORD_CHANGED'
  | 'PASSWORD_RESET'
  | 'MFA_ENABLED'
  | 'MFA_RESET'
  | 'MFA_RECOVERY_CODES_REGENERATED'
  | 'EMAIL_CHANGED'
  | 'ACCOUNT_CLOSED'
  | 'SIGN_IN_LOCKED'
  | 'SECOND_FACTOR_LOCKED';

/** The return statuses the customer is told about (a refund is told by refund.processed). */
export type ReturnDecision = 'APPROVED' | 'REJECTED' | 'RECEIVED' | 'EXCHANGED';

/** The data each template renders. Amounts are decimal strings in `currency`; orders go by their order number. */
export interface TemplateData {
  'account.welcome': { name: string | null };
  'account.email_verification': { verifyUrl: string; expiresInHours: number };
  'account.email_change_requested': { maskedNewEmail: string };
  'account.password_reset': { resetUrl: string; expiresInMinutes: number };
  'account.phone_otp': { code: string; expiresInMinutes: number };
  'order.placed': {
    orderNumber: number;
    currency: string;
    lines: OrderReceiptLine[];
    shippingTotal: string | null;
    discountTotal: string | null;
    grandTotal: string;
    cashOnDelivery: boolean;
  };
  /** A guest order (P6-G.1): the receipt plus the link to view, pay and track it without an account. */
  'order.guest_placed': TemplateData['order.placed'] & { orderUrl: string };
  /** A guest order's access link, re-sent by SMS at the guest's or staff's request (P10-K.2). */
  'order.guest_link': { orderNumber: number; orderUrl: string };
  /** Events recorded before P1-O.2 (order.status_changed.v1), with the old status names. */
  'order.updated': { orderNumber: number; status: string; trackingNumber: string | null };
  'order.completed': { orderNumber: number };
  'shipment.dispatched': { orderNumber: number; trackingNumber: string };
  'shipment.out_for_delivery': {
    orderNumber: number;
    carrier: string | null;
    trackingNumber: string | null;
    /** A rider's shipment: the code the customer gives the rider (P5-C.2); SMS only. */
    deliveryCode: string | null;
  };
  'shipment.delivered': { orderNumber: number };
  /** A pickup order handed over at the counter (UAT-101): "collected", never "delivered". */
  'shipment.collected': { orderNumber: number };
  'shipment.ready_for_pickup': ReadyForPickupNotice;
  'payment.received': { orderNumber: number; amount: string; currency: string };
  'refund.processed': {
    orderNumber: number;
    amount: string;
    currency: string;
    reasonLabel: string;
    lines: { productName: string; quantity: number }[];
    includesShipping: boolean;
  };
  'inventory.low_stock_digest': { sections: LowStockDigestSection[] };
  /** Staff (order.refund, P10-P.3): a refund the system recorded waits for someone to send it. */
  'staff.refund_awaiting': {
    orderNumber: number;
    refundId: string;
    amount: string;
    currency: string;
    reasonLabel: string;
  };
  /** P10-K.3 below. A cancelled order; `refundAmount` when its payment is (to be) refunded. */
  'order.cancelled': { orderNumber: number; refundAmount: string | null; currency: string };
  /** An unpaid online order that expired. */
  'order.expired': { orderNumber: number };
  /** A rider could not deliver (the rider's own reason is staff-only and never sent). */
  'shipment.delivery_failed': { orderNumber: number };
  'return.status_changed': {
    orderNumber: number;
    status: ReturnDecision;
    /** REJECTED: the reason staff gave the customer. */
    rejectionReason: string | null;
    /** EXCHANGED: the replacement order. */
    replacementOrderNumber: number | null;
  };
  'product_question.answered': { productName: string; question: string; answer: string };
  'review.replied': { productName: string; reply: string };
  /** P10-K.4: staff replied in a support conversation; `staffName` is the first name or store name the customer sees. */
  'support.replied': { subject: string; orderNumber: number | null; staffName: string; reply: string };
  /** Sent to the account's address; for EMAIL_CHANGED to the previous one, naming the new one masked. */
  'account.security_changed': { change: SecurityChange; maskedNewEmail: string | null };
  /** `expiresOn`: an ISO date, the earliest expiry of the points reminded. */
  'loyalty.points_expiring': { points: number; expiresOn: string };
  /** Staff alerts (payment.alerts). `reason` is the provider's text, if any. */
  'staff.dispute_opened': {
    orderNumber: number;
    amount: string;
    currency: string;
    reason: string | null;
    evidenceDueOn: string | null;
  };
  'staff.remittance_short': { riderName: string; shortBy: string; currency: string; receivedOn: string };
  /** UAT-135: a payment that arrived after the order was cancelled or expired; it is refunded in full. */
  'payment.late_received': {
    orderNumber: number;
    amount: string;
    currency: string;
    closedAs: 'CANCELLED' | 'EXPIRED';
  };
  /** UAT-135: the refund of that late payment was sent. */
  'payment.late_refunded': { orderNumber: number; amount: string; currency: string };
  /** P11-O.2: a delivery attempt failed; staff call the customer to arrange another. */
  'staff.delivery_failed': { orderNumber: number; reason: string | null; riderName: string | null };
  /** P11-A.2: a background job spent its attempts; at most one per queue an hour. */
  'staff.jobs_failed': { queue: string; jobName: string };
  /** Marketing (P6-G.2): only with the customer's consent for the channel. */
  'cart.abandoned': {
    items: { productName: string; variantLabel: string; quantity: number }[];
    cartUrl: string;
    /** One-click withdrawal of email marketing consent (email only). */
    unsubscribeUrl: string;
  };
}

export type TemplateKey = keyof TemplateData;

/** `storeName`: the store's trading name, which signs every email and brands some texts (UAT-102). */
interface ChannelVariants<D> {
  email?: (data: D, storeName: string) => EmailContent;
  sms?: (data: D, storeName: string) => string;
  inApp?: (data: D) => InAppContent;
}

export interface TemplateDefinition<D> {
  /** Bumped whenever the wording changes meaningfully; each Notification row records the version it was sent with. */
  version: number;
  category: NotificationCategory;
  locales: Record<Locale, ChannelVariants<D>>;
}

// Unsigned: renderEmail adds the store's name below every email.
function email(subject: string, title: string, body: SafeHtml, text: string[]): EmailContent {
  return { subject, html: markup`<h1>${title}</h1>${body}`.value, text: [title, '', ...text].join('\n') };
}

function signed(content: EmailContent, storeName: string): EmailContent {
  return {
    subject: content.subject,
    html: content.html + markup`<p style="color:#666;font-size:12px">${storeName}</p>`.value,
    text: [content.text, '', storeName].join('\n'),
  };
}

const order = (orderNumber: number) => `#${orderNumber}`;

function outForDeliveryText({ orderNumber, carrier, trackingNumber }: TemplateData['shipment.out_for_delivery']) {
  const via = carrier ? ` with ${clip(carrier, 40)}` : '';
  const tracking = trackingNumber ? ` Tracking number: ${clip(trackingNumber, 60)}.` : '';
  return `Your order ${order(orderNumber)} is out for delivery${via}.${tracking}`;
}

function placedEmail(data: TemplateData['order.placed'], orderUrl: string | null = null): EmailContent {
  const money = (amount: string) => formatMoney(amount, data.currency);
  const discount = data.discountTotal && data.discountTotal !== '0.00' ? money(data.discountTotal) : null;
  const shipping = data.shippingTotal !== null ? money(data.shippingTotal) : null;
  const total = money(data.grandTotal);
  const payment = data.cashOnDelivery
    ? 'You pay in cash when your order is delivered or collected.'
    : 'We will email you once your payment is confirmed.';
  const rows = data.lines.map(
    (line) => markup`<tr><td>${line.quantity} × ${line.productName}</td><td>${money(line.lineTotal)}</td></tr>`,
  );
  const discountRow = discount && markup`<tr><td>Discount</td><td>-${discount}</td></tr>`;
  const shippingRow = shipping && markup`<tr><td>Delivery</td><td>${shipping}</td></tr>`;
  const totalRow = markup`<tr><td><strong>Total</strong></td><td><strong>${total}</strong></td></tr>`;
  const link = orderUrl && markup`<p><a href="${orderUrl}">View, pay and track your order</a></p>`;
  return email(
    `Order ${order(data.orderNumber)} received`,
    'Thank you for your order',
    markup`<p>Your order <strong>${order(data.orderNumber)}</strong> has been placed.</p><table>${rows}${discountRow}${shippingRow}${totalRow}</table><p>${payment}</p>${link}`,
    [
      `Your order ${order(data.orderNumber)} has been placed.`,
      ...data.lines.map((line) => `${line.quantity} x ${line.productName}: ${money(line.lineTotal)}`),
      ...(discount ? [`Discount: -${discount}`] : []),
      ...(shipping ? [`Delivery: ${shipping}`] : []),
      `Total: ${total}`,
      payment,
      ...(orderUrl ? [`View, pay and track your order: ${orderUrl}`] : []),
    ],
  );
}

function readyForPickupEmail(notice: ReadyForPickupNotice): EmailContent {
  const number = order(notice.orderNumber);
  const instructions = notice.instructions && markup`<p>${notice.instructions}</p>`;
  const contact = notice.contactPhone && markup`<p>Questions? Call ${notice.contactPhone}.</p>`;
  return email(
    `Your order ${number} is ready for pickup`,
    'Ready for pickup',
    markup`<p>Your order <strong>${number}</strong> is ready to collect at <strong>${notice.pickupName}</strong>, ${notice.address}.</p><p>Opening hours: ${notice.hours}</p>${instructions}${contact}<p>Bring your order number ${number}.</p>`,
    [
      `Your order ${number} is ready to collect at ${notice.pickupName}, ${notice.address}.`,
      `Opening hours: ${notice.hours}`,
      ...(notice.instructions ? [notice.instructions] : []),
      ...(notice.contactPhone ? [`Questions? Call ${notice.contactPhone}.`] : []),
      `Bring your order number ${number}.`,
    ],
  );
}

function refundEmail(refund: TemplateData['refund.processed']): EmailContent {
  const number = order(refund.orderNumber);
  const items = [
    ...refund.lines.map((line) => `${line.quantity} × ${line.productName}`),
    ...(refund.includesShipping ? ['Delivery fee'] : []),
  ];
  const amount = formatMoney(refund.amount, refund.currency);
  const list = items.length > 0 && markup`<ul>${items.map((item) => markup`<li>${item}</li>`)}</ul>`;
  return email(
    `Refund for order ${number}`,
    'Refund sent',
    markup`<p>We refunded <strong>${amount}</strong> for order <strong>${number}</strong>.</p><p>Reason: ${refund.reasonLabel}</p>${list}`,
    [
      `We refunded ${amount} for order ${number}.`,
      `Reason: ${refund.reasonLabel}`,
      ...items.map((item) => `- ${item}`),
    ],
  );
}

function refundAwaitingEmail({
  orderNumber,
  refundId,
  amount,
  currency,
  reasonLabel,
}: TemplateData['staff.refund_awaiting']): EmailContent {
  const number = order(orderNumber);
  const money = formatMoney(amount, currency);
  const intro = `A refund of ${money} for order ${number} is waiting to be sent. The customer's money stays held until it is.`;
  const action = `Send it from the refund queue (refundQueue, then processPendingRefund). Refund id: ${refundId}`;
  return email(
    `Refund waiting: ${money} for order ${number}`,
    'Refund waiting to be sent',
    markup`<p>${intro}</p><p>Reason: ${reasonLabel}</p><p>${action}</p>`,
    [intro, `Reason: ${reasonLabel}`, action],
  );
}

function abandonedCartEmail({ items, cartUrl, unsubscribeUrl }: TemplateData['cart.abandoned']): EmailContent {
  const lines = items.map(
    (item) => `${item.quantity} × ${item.productName}${item.variantLabel ? ` (${item.variantLabel})` : ''}`,
  );
  const intro = 'You left these in your cart. They are waiting for you:';
  const why = 'You get this email because you agreed to marketing emails from us.';
  return email(
    'You left something in your cart',
    'Still thinking it over?',
    markup`<p>${intro}</p><ul>${lines.map((line) => markup`<li>${line}</li>`)}</ul><p><a href="${cartUrl}">Go to your cart</a></p><p style="color:#666;font-size:12px">${why} <a href="${unsubscribeUrl}">Unsubscribe</a></p>`,
    [
      intro,
      ...lines.map((line) => `- ${line}`),
      '',
      `Go to your cart: ${cartUrl}`,
      '',
      `${why} Unsubscribe: ${unsubscribeUrl}`,
    ],
  );
}

function lowStockDigestEmail({ sections }: TemplateData['inventory.low_stock_digest']): EmailContent {
  const count = sections.reduce((total, section) => total + section.items.length, 0);
  const intro = 'These variants went low since the last digest and are still at or below their low-stock level.';
  const tables = sections.map((section) => {
    const rows = section.items.map(
      (item) => markup`<tr><td>${item.productName}</td><td>${item.sku}</td><td>${item.available}</td></tr>`,
    );
    return markup`<h2>${section.locationName}</h2><table><tr><th>Product</th><th>SKU</th><th>Available</th></tr>${rows}</table>`;
  });
  return email(`Low stock: ${count} variant${count === 1 ? '' : 's'}`, 'Low stock', markup`<p>${intro}</p>${tables}`, [
    intro,
    ...sections.flatMap((section) => [
      '',
      section.locationName,
      ...section.items.map((item) => `- ${item.productName} (${item.sku}): ${item.available} available`),
    ]),
  ]);
}

/** A one-paragraph email whose text part is the same sentences. */
function plainEmail(subject: string, title: string, paragraphs: string[]): EmailContent {
  return email(subject, title, markup`${paragraphs.map((paragraph) => markup`<p>${paragraph}</p>`)}`, paragraphs);
}

function cancelledText({ orderNumber, refundAmount, currency }: TemplateData['order.cancelled']): string[] {
  return [
    `Your order ${order(orderNumber)} has been cancelled.`,
    refundAmount
      ? `We will refund ${formatMoney(refundAmount, currency)} to the account you paid with and tell you once it is sent.`
      : 'You have not been charged for it.',
  ];
}

function lateReceivedText({
  orderNumber,
  amount,
  currency,
  closedAs,
}: TemplateData['payment.late_received']): string[] {
  const closed = closedAs === 'EXPIRED' ? 'had expired' : 'was cancelled';
  return [
    `Your payment of ${formatMoney(amount, currency)} for order ${order(orderNumber)} arrived after the order ${closed}, so we could not accept it.`,
    'We will refund it in full to the account you paid with and tell you once it is sent.',
  ];
}

function lateRefundedText({ orderNumber, amount, currency }: TemplateData['payment.late_refunded']): string {
  return `We refunded your payment of ${formatMoney(amount, currency)} for order ${order(orderNumber)}, which arrived after the order closed. Banks and mobile money can take a few days to show it.`;
}

function expiredText({ orderNumber }: TemplateData['order.expired']): string {
  return `Your order ${order(orderNumber)} was not paid in time, so it has expired and its items were released. You have not been charged; you can order again at any time.`;
}

const DELIVERY_FAILED_TEXT = (orderNumber: number) =>
  `Our rider could not deliver your order ${order(orderNumber)}. We will contact you to arrange another delivery; you can also call the store.`;

function returnDecisionText(data: TemplateData['return.status_changed']): { title: string; lines: string[] } {
  const number = order(data.orderNumber);
  switch (data.status) {
    case 'APPROVED':
      return {
        title: 'Return approved',
        lines: [`Your return for order ${number} was approved. Please send or bring the items back as agreed.`],
      };
    case 'REJECTED':
      return {
        title: 'Return not accepted',
        lines: [
          `Your return request for order ${number} was not accepted.`,
          ...(data.rejectionReason ? [`Reason: ${data.rejectionReason}`] : []),
        ],
      };
    case 'RECEIVED':
      return {
        title: 'Return received',
        lines: [`We received the items you returned from order ${number}. We will inspect them and let you know.`],
      };
    case 'EXCHANGED': {
      const replacement = data.replacementOrderNumber ? ` ${order(data.replacementOrderNumber)}` : '';
      return {
        title: 'Exchange placed',
        lines: [
          `We placed replacement order${replacement} for the items you returned from order ${number}, at no charge. We will send it to you as usual.`,
        ],
      };
    }
  }
}

const SECURITY_CHANGES: Record<SecurityChange, { subject: string; what: string }> = {
  PASSWORD_CHANGED: { subject: 'Your password was changed', what: 'The password of your account was changed.' },
  PASSWORD_RESET: { subject: 'Your password was reset', what: 'The password of your account was reset.' },
  MFA_ENABLED: {
    subject: 'Two-factor authentication turned on',
    what: 'Two-factor authentication was turned on for your account.',
  },
  MFA_RESET: {
    subject: 'Two-factor authentication reset',
    what: 'The store owner turned two-factor authentication off for your account and signed you out everywhere. Set it up again when you next sign in.',
  },
  MFA_RECOVERY_CODES_REGENERATED: {
    subject: 'New recovery codes created',
    what: 'New two-factor recovery codes were created for your account; the old ones no longer work.',
  },
  EMAIL_CHANGED: { subject: 'Your email address was changed', what: 'The email address of your account was changed' },
  ACCOUNT_CLOSED: {
    subject: 'Your account was closed',
    what: 'Your account was closed and your personal details were removed. We keep your orders and payments for our tax records.',
  },
  SIGN_IN_LOCKED: {
    subject: 'Wrong passwords were tried on your account',
    what: 'Several wrong passwords were entered for your account, so sign-in attempts from where they came from are paused for a while. You can still sign in from where you usually do.',
  },
  SECOND_FACTOR_LOCKED: {
    subject: 'Wrong two-factor codes were tried on your account',
    what: 'Several wrong two-factor codes were entered for your account, so two-factor codes are refused for an hour. Whoever entered them had your password.',
  },
};

function securityEmail(
  { change, maskedNewEmail }: TemplateData['account.security_changed'],
  storeName: string,
): EmailContent {
  const { subject, what } = SECURITY_CHANGES[change];
  const statement = change === 'EMAIL_CHANGED' ? `${what} to ${maskedNewEmail ?? 'a new address'}.` : what;
  const signedOut = change === 'MFA_ENABLED' ? 'Signing in now also needs a code from your authenticator app.' : null;
  const warning =
    change === 'ACCOUNT_CLOSED'
      ? 'If this was not you, contact us at once.'
      : change === 'SIGN_IN_LOCKED'
        ? 'If this was not you, nothing has changed on your account; if your password is weak or used elsewhere, reset it now.'
        : 'If this was not you, reset your password now and contact us.';
  return plainEmail(`${storeName}: ${subject.toLowerCase()}`, subject, [
    statement,
    ...(signedOut ? [signedOut] : []),
    warning,
  ]);
}

const NOTIFICATION_TEMPLATES: { [K in TemplateKey]: TemplateDefinition<TemplateData[K]> } = {
  'account.welcome': {
    version: 2,
    category: NotificationCategory.TRANSACTIONAL,
    locales: {
      en: {
        email: ({ name }, storeName) => {
          const intro = `Thanks for joining ${storeName}. Start shopping today.`;
          return email(`Welcome to ${storeName}!`, name ? `Welcome, ${name}!` : 'Welcome!', markup`<p>${intro}</p>`, [
            intro,
          ]);
        },
      },
    },
  },
  'account.email_verification': {
    version: 3,
    category: NotificationCategory.TRANSACTIONAL,
    locales: {
      en: {
        email: ({ verifyUrl, expiresInHours }, storeName) => {
          const intro = `Confirm this email address for your ${storeName} account. The link expires in ${expiresInHours} hours.`;
          const ignore = 'If you did not request this, you can ignore this email.';
          return email(
            `Confirm your ${storeName} email address`,
            'Confirm your email address',
            markup`<p>${intro}</p><p><a href="${verifyUrl}">Confirm your email address</a></p><p>${ignore}</p>`,
            [intro, '', verifyUrl, '', ignore],
          );
        },
      },
    },
  },
  'account.email_change_requested': {
    version: 2,
    category: NotificationCategory.TRANSACTIONAL,
    locales: {
      en: {
        email: ({ maskedNewEmail }, storeName) => {
          const notice = `Someone asked to change the email address of your ${storeName} account to`;
          const effect = 'The change takes effect only once the new address is confirmed.';
          const warning = 'If this was not you, reset your password now and contact support.';
          return email(
            `Your ${storeName} email address is changing`,
            'Email change requested',
            markup`<p>${notice} <strong>${maskedNewEmail}</strong>. ${effect}</p><p>${warning}</p>`,
            [`${notice} ${maskedNewEmail}. ${effect}`, warning],
          );
        },
      },
    },
  },
  'account.password_reset': {
    version: 2,
    category: NotificationCategory.TRANSACTIONAL,
    locales: {
      en: {
        email: ({ resetUrl, expiresInMinutes }, storeName) => {
          const intro = `We received a request to reset your password. The link expires in ${expiresInMinutes} minutes.`;
          const ignore = 'If you did not ask for this, ignore this email: your password stays the same.';
          return email(
            `Reset your ${storeName} password`,
            'Reset your password',
            markup`<p>${intro}</p><p><a href="${resetUrl}">Reset your password</a></p><p>${ignore}</p>`,
            [intro, '', resetUrl, '', ignore],
          );
        },
      },
    },
  },
  'account.phone_otp': {
    version: 1,
    category: NotificationCategory.TRANSACTIONAL,
    locales: {
      en: {
        sms: ({ code, expiresInMinutes }) =>
          `${code} is your verification code. It expires in ${expiresInMinutes} minutes. Never share it with anyone.`,
      },
    },
  },
  'order.placed': {
    version: 2,
    category: NotificationCategory.TRANSACTIONAL,
    locales: {
      en: {
        email: placedEmail,
        inApp: ({ orderNumber, grandTotal, currency }) => ({
          title: 'Order placed',
          body: `Your order ${order(orderNumber)} (${formatMoney(grandTotal, currency)}) has been placed.`,
        }),
      },
    },
  },
  'order.guest_placed': {
    version: 1,
    category: NotificationCategory.TRANSACTIONAL,
    locales: {
      en: {
        email: (data) => placedEmail(data, data.orderUrl),
        sms: ({ orderNumber, grandTotal, currency, orderUrl }) =>
          `Order ${order(orderNumber)} placed: ${formatMoney(grandTotal, currency)}. Pay and track it at ${orderUrl}`,
      },
    },
  },
  'order.guest_link': {
    version: 1,
    category: NotificationCategory.TRANSACTIONAL,
    locales: {
      en: {
        sms: ({ orderNumber, orderUrl }) =>
          `Your link for order ${order(orderNumber)}: ${orderUrl} (view, pay and track it; do not share it)`,
      },
    },
  },
  'order.updated': {
    version: 1,
    category: NotificationCategory.TRANSACTIONAL,
    locales: {
      en: {
        email: ({ orderNumber, status, trackingNumber }) => {
          const tracking = trackingNumber && markup`<p>Tracking number: <strong>${trackingNumber}</strong></p>`;
          return email(
            `Your order ${order(orderNumber)} is ${status}`,
            'Order update',
            markup`<p>Your order <strong>${order(orderNumber)}</strong> is now <strong>${status}</strong>.</p>${tracking}`,
            [
              `Your order ${order(orderNumber)} is now ${status}.`,
              ...(trackingNumber ? [`Tracking number: ${trackingNumber}`] : []),
            ],
          );
        },
      },
    },
  },
  'order.completed': {
    version: 1,
    category: NotificationCategory.TRANSACTIONAL,
    locales: {
      en: {
        email: ({ orderNumber }) => {
          const text = 'is complete. Thank you for shopping with us.';
          return email(
            `Your order ${order(orderNumber)} is complete`,
            'Order complete',
            markup`<p>Your order <strong>${order(orderNumber)}</strong> ${text}</p>`,
            [`Your order ${order(orderNumber)} ${text}`],
          );
        },
      },
    },
  },
  'shipment.dispatched': {
    version: 1,
    category: NotificationCategory.TRANSACTIONAL,
    locales: {
      en: {
        email: ({ orderNumber, trackingNumber }) =>
          email(
            `Your order ${order(orderNumber)} has shipped`,
            'Your order has shipped',
            markup`<p>Your order <strong>${order(orderNumber)}</strong> is on its way.</p><p>Tracking number: <strong>${trackingNumber}</strong></p>`,
            [`Your order ${order(orderNumber)} is on its way.`, `Tracking number: ${trackingNumber}`],
          ),
      },
    },
  },
  'shipment.out_for_delivery': {
    version: 1,
    category: NotificationCategory.TRANSACTIONAL,
    locales: {
      en: {
        email: ({ orderNumber, carrier, trackingNumber }) => {
          const via = carrier ? ` with ${carrier}` : '';
          const tracking = trackingNumber && markup`<p>Tracking number: <strong>${trackingNumber}</strong></p>`;
          return email(
            `Your order ${order(orderNumber)} is out for delivery`,
            'Out for delivery',
            markup`<p>Your order <strong>${order(orderNumber)}</strong> is out for delivery${via}.</p>${tracking}`,
            [outForDeliveryText({ orderNumber, carrier, trackingNumber, deliveryCode: null })],
          );
        },
        sms: (data) => {
          const text = outForDeliveryText(data);
          return data.deliveryCode ? withDeliveryCode(text, data.deliveryCode) : text;
        },
        inApp: ({ orderNumber }) => ({
          title: 'Out for delivery',
          body: `Your order ${order(orderNumber)} is out for delivery.`,
        }),
      },
    },
  },
  'shipment.delivered': {
    version: 1,
    category: NotificationCategory.TRANSACTIONAL,
    locales: {
      en: {
        sms: ({ orderNumber }) =>
          `Your order ${order(orderNumber)} has been delivered. Thank you for shopping with us.`,
        inApp: ({ orderNumber }) => ({
          title: 'Delivered',
          body: `Your order ${order(orderNumber)} has been delivered.`,
        }),
      },
    },
  },
  'shipment.collected': {
    version: 1,
    category: NotificationCategory.TRANSACTIONAL,
    locales: {
      en: {
        sms: ({ orderNumber }) => `You collected your order ${order(orderNumber)}. Thank you for shopping with us.`,
        inApp: ({ orderNumber }) => ({ title: 'Collected', body: `You collected your order ${order(orderNumber)}.` }),
      },
    },
  },
  'shipment.ready_for_pickup': {
    version: 1,
    category: NotificationCategory.TRANSACTIONAL,
    locales: {
      en: {
        email: readyForPickupEmail,
        sms: (notice) => {
          const where = `${clip(notice.pickupName, 40)}, ${clip(notice.address, 70)}`;
          return `Order ${order(notice.orderNumber)} is ready for pickup at ${where}. Open: ${clip(notice.hours, 120)}.`;
        },
        inApp: ({ orderNumber, pickupName }) => ({
          title: 'Ready for pickup',
          body: `Your order ${order(orderNumber)} is ready to collect at ${pickupName}.`,
        }),
      },
    },
  },
  'payment.received': {
    version: 3,
    category: NotificationCategory.TRANSACTIONAL,
    locales: {
      en: {
        email: ({ orderNumber, amount, currency }) => {
          const paid = formatMoney(amount, currency);
          return email(
            `Payment received for order ${order(orderNumber)}`,
            'Payment confirmed',
            markup`<p>We received your payment of <strong>${paid}</strong> for order <strong>${order(orderNumber)}</strong>.</p>`,
            [`We received your payment of ${paid} for order ${order(orderNumber)}.`],
          );
        },
        sms: ({ orderNumber, amount, currency }) =>
          `We received your payment of ${formatMoney(amount, currency)} for order ${order(orderNumber)}. Thank you.`,
        inApp: ({ orderNumber, amount, currency }) => ({
          title: 'Payment received',
          body: `We received your payment of ${formatMoney(amount, currency)} for order ${order(orderNumber)}.`,
        }),
      },
    },
  },
  'refund.processed': {
    version: 2,
    category: NotificationCategory.TRANSACTIONAL,
    locales: {
      en: {
        email: refundEmail,
        inApp: ({ orderNumber, amount, currency }) => ({
          title: 'Refund sent',
          body: `We refunded ${formatMoney(amount, currency)} for order ${order(orderNumber)}.`,
        }),
      },
    },
  },
  'inventory.low_stock_digest': {
    version: 2,
    category: NotificationCategory.TRANSACTIONAL,
    locales: { en: { email: lowStockDigestEmail } },
  },
  'staff.refund_awaiting': {
    version: 1,
    category: NotificationCategory.TRANSACTIONAL,
    locales: { en: { email: refundAwaitingEmail } },
  },
  'order.cancelled': {
    version: 1,
    category: NotificationCategory.TRANSACTIONAL,
    locales: {
      en: {
        email: (data) =>
          plainEmail(`Your order ${order(data.orderNumber)} was cancelled`, 'Order cancelled', cancelledText(data)),
        sms: (data) => cancelledText(data).join(' '),
        inApp: (data) => ({ title: 'Order cancelled', body: cancelledText(data).join(' ') }),
      },
    },
  },
  'payment.late_received': {
    version: 1,
    category: NotificationCategory.TRANSACTIONAL,
    locales: {
      en: {
        email: (data) =>
          plainEmail(
            `Your payment for order ${order(data.orderNumber)} will be refunded`,
            'Payment received after cancellation',
            lateReceivedText(data),
          ),
        sms: (data) => lateReceivedText(data).join(' '),
        inApp: (data) => ({ title: 'Payment to be refunded', body: lateReceivedText(data).join(' ') }),
      },
    },
  },
  'payment.late_refunded': {
    version: 1,
    category: NotificationCategory.TRANSACTIONAL,
    locales: {
      en: {
        email: (data) =>
          plainEmail(`Refund for order ${order(data.orderNumber)}`, 'Refund sent', [lateRefundedText(data)]),
        sms: lateRefundedText,
        inApp: (data) => ({ title: 'Refund sent', body: lateRefundedText(data) }),
      },
    },
  },
  'order.expired': {
    version: 1,
    category: NotificationCategory.TRANSACTIONAL,
    locales: {
      en: {
        email: (data) =>
          plainEmail(`Your order ${order(data.orderNumber)} has expired`, 'Order expired', [expiredText(data)]),
        sms: expiredText,
        inApp: (data) => ({ title: 'Order expired', body: expiredText(data) }),
      },
    },
  },
  'shipment.delivery_failed': {
    version: 1,
    category: NotificationCategory.TRANSACTIONAL,
    locales: {
      en: {
        email: ({ orderNumber }) =>
          plainEmail(`We could not deliver your order ${order(orderNumber)}`, 'Delivery not completed', [
            DELIVERY_FAILED_TEXT(orderNumber),
          ]),
        sms: ({ orderNumber }) => DELIVERY_FAILED_TEXT(orderNumber),
        inApp: ({ orderNumber }) => ({ title: 'Delivery not completed', body: DELIVERY_FAILED_TEXT(orderNumber) }),
      },
    },
  },
  'return.status_changed': {
    version: 1,
    category: NotificationCategory.TRANSACTIONAL,
    locales: {
      en: {
        email: (data) => {
          const { title, lines } = returnDecisionText(data);
          return plainEmail(`${title}: order ${order(data.orderNumber)}`, title, lines);
        },
        inApp: (data) => {
          const { title, lines } = returnDecisionText(data);
          return { title, body: clip(lines.join(' '), 300) };
        },
      },
    },
  },
  'product_question.answered': {
    version: 1,
    category: NotificationCategory.TRANSACTIONAL,
    locales: {
      en: {
        email: ({ productName, question, answer }) =>
          plainEmail(`Your question about ${clip(productName, 60)} was answered`, 'Your question was answered', [
            `You asked about ${productName}: "${question}"`,
            `Our answer: ${answer}`,
          ]),
        inApp: ({ productName, answer }) => ({
          title: 'Your question was answered',
          body: clip(`${productName}: ${answer}`, 300),
        }),
      },
    },
  },
  'review.replied': {
    version: 1,
    category: NotificationCategory.TRANSACTIONAL,
    locales: {
      en: {
        email: ({ productName, reply }) =>
          plainEmail(`We replied to your review of ${clip(productName, 60)}`, 'We replied to your review', [
            `Thank you for reviewing ${productName}. Our reply: ${reply}`,
          ]),
        inApp: ({ productName, reply }) => ({
          title: 'We replied to your review',
          body: clip(`${productName}: ${reply}`, 300),
        }),
      },
    },
  },
  'support.replied': {
    version: 1,
    category: NotificationCategory.TRANSACTIONAL,
    locales: {
      en: {
        email: ({ subject, orderNumber, staffName, reply }) =>
          plainEmail(`Re: ${clip(subject, 80)}`, 'We replied to your message', [
            orderNumber === null ? `About: ${subject}` : `About your order ${order(orderNumber)}: ${subject}`,
            `${staffName} wrote: ${reply}`,
            'You can read the conversation and reply in your account.',
          ]),
        inApp: ({ subject, staffName, reply }) => ({
          title: 'We replied to your message',
          body: clip(`${subject}: ${staffName} wrote: ${reply}`, 300),
        }),
      },
    },
  },
  'account.security_changed': {
    version: 3,
    category: NotificationCategory.TRANSACTIONAL,
    locales: { en: { email: securityEmail } },
  },
  // Transactional: it states the customer's own balance, with no offer (P10-K.3 decision to confirm).
  'loyalty.points_expiring': {
    version: 1,
    category: NotificationCategory.TRANSACTIONAL,
    locales: {
      en: {
        email: ({ points, expiresOn }) =>
          plainEmail(`${points} loyalty points expire on ${formatDate(expiresOn)}`, 'Points expiring soon', [
            `${points} of your loyalty points expire on ${formatDate(expiresOn)}. Points you redeem at checkout before then are not lost.`,
          ]),
        inApp: ({ points, expiresOn }) => ({
          title: 'Points expiring soon',
          body: `${points} of your loyalty points expire on ${formatDate(expiresOn)}.`,
        }),
      },
    },
  },
  'staff.dispute_opened': {
    version: 1,
    category: NotificationCategory.TRANSACTIONAL,
    locales: {
      en: {
        email: ({ orderNumber, amount, currency, reason, evidenceDueOn }) =>
          plainEmail(`Dispute opened on order ${order(orderNumber)}`, 'Payment dispute opened', [
            `A dispute of ${formatMoney(amount, currency)} was opened on the payment of order ${order(orderNumber)}.`,
            ...(reason ? [`Reason given: ${reason}`] : []),
            ...(evidenceDueOn ? [`Evidence is due by ${formatDate(evidenceDueOn)}.`] : []),
            'Refunds of this payment are blocked until it is resolved. Review it in the disputes list.',
          ]),
        inApp: ({ orderNumber, amount, currency }) => ({
          title: 'Payment dispute opened',
          body: `A dispute of ${formatMoney(amount, currency)} was opened on order ${order(orderNumber)}.`,
        }),
      },
    },
  },
  'staff.remittance_short': {
    version: 1,
    category: NotificationCategory.TRANSACTIONAL,
    locales: {
      en: {
        email: ({ riderName, shortBy, currency, receivedOn }) =>
          plainEmail(`Cash short: ${clip(riderName, 40)}`, 'Cash remittance short', [
            `${riderName} handed in ${formatMoney(shortBy, currency)} less cash than they collected (remittance of ${formatDate(receivedOn)}).`,
            'See the note on the remittance and the cash-on-delivery cash report.',
          ]),
        inApp: ({ riderName, shortBy, currency }) => ({
          title: 'Cash remittance short',
          body: clip(`${riderName} handed in ${formatMoney(shortBy, currency)} less than collected.`, 300),
        }),
      },
    },
  },
  'staff.delivery_failed': {
    version: 1,
    category: NotificationCategory.TRANSACTIONAL,
    locales: {
      en: {
        email: ({ orderNumber, reason, riderName }) =>
          plainEmail(`Delivery failed: order ${order(orderNumber)}`, 'Delivery failed', [
            `The delivery of order ${order(orderNumber)}${riderName ? ` by ${clip(riderName, 40)}` : ''} failed${reason ? `: ${clip(reason, 300)}` : '.'}`,
            'The customer was told the shop will contact them. Call them to arrange another delivery, then send the ' +
              'shipment out again, or mark it returned and ship again or refund the units.',
          ]),
        inApp: ({ orderNumber, reason }) => ({
          title: 'Delivery failed',
          body: clip(
            `Order ${order(orderNumber)}${reason ? `: ${reason}` : ''}. Call the customer to arrange another delivery.`,
            300,
          ),
        }),
      },
    },
  },
  'staff.jobs_failed': {
    version: 1,
    category: NotificationCategory.TRANSACTIONAL,
    locales: {
      en: {
        email: ({ queue, jobName }) =>
          plainEmail(`Background job failed: ${clip(queue, 40)}`, 'A background job failed', [
            `A ${clip(jobName, 80)} job on the ${clip(queue, 40)} queue failed every attempt and is kept in the failed set.`,
            `Open the failed jobs of ${clip(queue, 40)} to retry or dismiss them. Further failures on this queue within ` +
              'the hour are not alerted again.',
          ]),
        inApp: ({ queue, jobName }) => ({
          title: 'A background job failed',
          body: clip(`${jobName} on the ${queue} queue failed every attempt. Retry or dismiss it in failed jobs.`, 300),
        }),
      },
    },
  },
  'cart.abandoned': {
    version: 1,
    category: NotificationCategory.MARKETING,
    locales: {
      en: {
        email: abandonedCartEmail,
        sms: ({ items, cartUrl }, storeName) => {
          const units = items.reduce((total, item) => total + item.quantity, 0);
          return `${clip(storeName, 40)}: you left ${units} item${units === 1 ? '' : 's'} in your cart. Complete your order: ${cartUrl} (stop these in your account settings)`;
        },
      },
    },
  },
};

export function templateDefinition<K extends TemplateKey>(key: K): TemplateDefinition<TemplateData[K]> {
  return NOTIFICATION_TEMPLATES[key] as TemplateDefinition<TemplateData[K]>;
}

export function templateKeys(): TemplateKey[] {
  return Object.keys(NOTIFICATION_TEMPLATES) as TemplateKey[];
}

/** The channels a template has a variant for (in the default locale). */
export function templateChannels(key: TemplateKey): NotificationChannel[] {
  const variants = NOTIFICATION_TEMPLATES[key].locales[DEFAULT_LOCALE];
  return [
    ...(variants.email ? [NotificationChannel.EMAIL] : []),
    ...(variants.sms ? [NotificationChannel.SMS] : []),
    ...(variants.inApp ? [NotificationChannel.IN_APP] : []),
  ];
}

function variantsOf<K extends TemplateKey>(key: K, locale: Locale): ChannelVariants<TemplateData[K]> {
  return templateDefinition(key).locales[locale];
}

function missing(key: TemplateKey, channel: NotificationChannel): Error {
  return new Error(`Template "${key}" has no ${channel} variant`);
}

export function renderEmail<K extends TemplateKey>(
  key: K,
  data: TemplateData[K],
  storeName: string,
  locale = DEFAULT_LOCALE,
): EmailContent {
  const render = variantsOf(key, locale).email;
  if (!render) throw missing(key, NotificationChannel.EMAIL);
  return signed(render(data, storeName), storeName);
}

/** The SMS text, refused above two segments: a template must keep its free-text fields clipped. */
export function renderSms<K extends TemplateKey>(
  key: K,
  data: TemplateData[K],
  storeName: string,
  locale = DEFAULT_LOCALE,
): string {
  const render = variantsOf(key, locale).sms;
  if (!render) throw missing(key, NotificationChannel.SMS);
  const text = render(data, storeName);
  if (text.length > SMS_MAX_LENGTH) {
    throw new Error(`SMS from template "${key}" is ${text.length} characters, over ${SMS_MAX_LENGTH}`);
  }
  return text;
}

export function renderInApp<K extends TemplateKey>(
  key: K,
  data: TemplateData[K],
  locale = DEFAULT_LOCALE,
): InAppContent {
  const render = variantsOf(key, locale).inApp;
  if (!render) throw missing(key, NotificationChannel.IN_APP);
  return render(data);
}
