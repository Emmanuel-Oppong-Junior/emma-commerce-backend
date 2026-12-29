import { orderPaymentStatus } from './order-payment-status';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Decimal } from '@prisma/client/runtime/client';
import { assertTransition, CUSTOMER_CANCELLABLE, DELETABLE_STATUSES, STAFF_CANCELLABLE } from './order-status';
import { CANCELLABLE_SHIPMENT_STATUSES } from './shipment-status';
import { CartService } from '../cart/cart.service';
import {
  Cart,
  CartItem,
  Currency,
  FulfillmentType,
  Order,
  OrderItem,
  OrderStatus,
  DeliveryServiceLevel,
  PaymentMethod,
  Prisma,
  User,
} from '../generated/prisma/client';
import { AuditService } from '../commons/audit.service';
import { abandonedOrderWhere, OrderSnapshot, OrderSnapshotLine, OrdersRepository } from './order.repository';
import { VariantForSale } from '../cart/cart.repository';
import { notSellableReason } from '../variant/sellable';
import { StockLedgerService } from '../inventory/stock-ledger.service';
import { chooseFulfilmentLocation, sellableQuantity } from '../inventory/fulfilment-location';
import { StockLocationsService } from '../inventory/locations/stock-locations.service';
import { OutboxService } from '../outbox/outbox.service';
import { DeliveryZone, ShippingZonesService } from '../shipping-zones/shipping-zones.service';
import { DELIVERY_LEVEL_UNAVAILABLE, deliveryFee, DeliveryFee, offeredLevels } from '../shipping-zones/delivery-fee';
import { LoggerService } from '../commons/logger.service';
import { formatOpeningHours } from '../pickup-locations/opening-hours';
import { DeliverySlotsService, toAvailableDeliverySlot } from '../shipping-zones/slots/delivery-slots.service';
import { AvailableDeliverySlot } from '../shipping-zones/slots/delivery-slots.types';
import {
  AvailableSlot,
  bookableSlot,
  DELIVERY_SLOT_REQUIRED,
  DELIVERY_SLOT_UNAVAILABLE,
  SLOT_FULL,
  upcomingSlots,
} from '../shipping-zones/slots/delivery-slots';
import { PickupLocationsService } from '../pickup-locations/pickup-locations.service';
import { RefundsService } from '../returns/refunds.service';
import { PromotionsService } from '../promotions/promotions.service';
import { PriceListsService } from '../price-lists/price-lists.service';
import { CouponNotApplicableError, price, PRICING_VERSION, Quote, QuoteAdjustment } from '../pricing/price';
import { StoreService } from '../store/store.service';
import { TaxService } from '../tax/tax.service';
import { assertDeliverableAddress } from '../addresses/deliverable-address';
import { EnteredAddress, toAddressSnapshot, toEnteredAddressSnapshot } from '../addresses/address-snapshot';
import { PaymentSettingsService } from '../payment/settings/payment-settings.service';
import { VelocityService } from '../fraud/velocity.service';
import { VelocityCheckpoint, VelocityEvent, velocitySubjects } from '../fraud/velocity-rules';
import { CodAvailability, CodRiskService } from '../cod/cod-risk.service';
import { CodUnavailableReason } from '../cod/cod-risk';
import {
  assertGuestPaymentMethod,
  assertGuestPhoneVerified,
  guestPricingFacts,
} from '../guest-checkout/guest-checkout-rules';
import { DeliveryAddressFacts } from '../cod/cod-blacklist';
import { ExpiredLotUnits, sellableLevels } from '../inventory/lots/lots';
import { SerialUnitsService } from '../inventory/serials/serial-units.service';
import { LOYALTY_BALANCE_CHANGED, LoyaltyLedger } from '../loyalty/loyalty-ledger.service';
import { PointsNotRedeemableError, PointsRefusal, PricingLoyalty } from '../pricing/points-redemption';
import { featureDisabled } from '../store-features/require-feature';
import { badRequest, conflict, notFound, Refusal } from '../commons/refusals';
import { OrderSearch, orderSearchProblem, orderSearchWhere } from './order-search';
import { withPromotionNames } from './promotion-names';
import { placeOrBusy } from './placement-transaction';

export const ORDER_EXPIRY_LOCK_KEY = 70_412_001;
/** An unpaid online order, and the stock reserved for it, expires after this long without payment activity. */
export const UNPAID_ORDER_EXPIRY_HOURS = 1;
const ORDER_EXPIRY_MAX_RUN_MS = 10 * 60 * 1000;

/** `extensions.reason` of the CONFLICT createOrder fails with when the cart no longer prices to the client's quote. */
export const QUOTE_CHANGED = 'QUOTE_CHANGED';
/** `extensions.reason` when a line's stock went (another order took the last units) between quote and placement. */
export const OUT_OF_STOCK = 'OUT_OF_STOCK';

/** A line to price and sell: a cart item, or a line of a counter sale (P10-W.1). */
export type SaleLine = Pick<CartItem, 'variantId' | 'quantity'>;

/** Who checks out: a signed-in customer, or a guest cart (P6-G.1) whose verified phone places the order. */
export type Buyer = { userId: string } | { guestCartId: string };

export interface CheckoutParams {
  fulfillmentType: FulfillmentType;
  /** A customer's DELIVERY: one of their saved addresses. */
  shippingAddressId?: string;
  /** A guest's DELIVERY: the address itself, copied onto the order. */
  shippingAddress?: EnteredAddress;
  pickupLocationId?: string;
  couponCode?: string;
  /** Defaults to ONLINE; refused when the store does not offer it. */
  paymentMethod?: PaymentMethod;
  /** DELIVERY only; defaults to STANDARD. Refused when the address's zone does not offer it. */
  serviceLevel?: DeliveryServiceLevel;
  /** STANDARD delivery to a zone with slots: the slot booked (one of checkoutQuote.deliverySlots). */
  deliverySlot?: { slotId: string; date: string };
  /** Customers only (P6-L.1): loyalty points to redeem; refused with BAD_REQUEST and a PointsRefusal reason. */
  redeemPoints?: number;
}

export interface CreateOrderParams extends CheckoutParams {
  /** Required for customers; optional for guests (receipts by email only when given). */
  contactEmail: string | null;
  /** A guest's: the verified phone of the cart, checked again in the order transaction. */
  contactPhone: string;
  /** Guests only: who the order is for. */
  contactName?: string;
  /** quoteHash of the checkoutQuote the customer confirmed. */
  quoteHash: string;
  /** The client's IP address, for velocity checks. */
  clientIp?: string;
  /** Chosen by the client per placement attempt: a repeat with the same key returns the order it placed. */
  idempotencyKey?: string;
}

/** The cart priced for checkout, with each line's cart item and each order adjustment's share per cart item. */
export interface CheckoutQuote extends Omit<Quote, 'lines' | 'adjustments' | 'delivery'> {
  lines: (OrderSnapshotLine & { cartItemId: string; fromPriceList: boolean })[];
  adjustments: (QuoteAdjustment & { allocations: { cartItemId: string; amount: Decimal }[] })[];
  /** Whether this checkout could be paid on delivery (P3-B), whatever payment method was asked for. */
  cashOnDelivery: CodAvailability;
  /** DELIVERY: the zone, rule and fee priced, with the booked slot's window; null for pickup. */
  delivery: (Omit<DeliveryQuote, 'slot'> & { slot: AvailableDeliverySlot | null }) | null;
  /** DELIVERY: every service level the zone offers with its fee for this cart; empty for pickup. */
  deliveryOptions: DeliveryFee[];
  /** STANDARD delivery: the zone's slots of the next days (full ones with 0 remaining); empty otherwise. */
  deliverySlots: AvailableDeliverySlot[];
  /** createOrder needs a deliverySlot: STANDARD delivery to a zone with active slots. */
  deliverySlotRequired: boolean;
  /** A customer's loyalty points for this checkout (P6-L.1); null for a guest. */
  loyalty: CheckoutLoyalty | null;
}

/** A cart line the summary could not price: the variant is gone, not on sale or priced in another currency. */
export interface UnpricedCartItem {
  cartItemId: string;
  reason: string;
}

/** The cart priced by the engine without delivery, coupon or points (P10-O.4): what the cart page shows. */
export interface CartSummary {
  currency: Currency;
  pricingVersion: number;
  lines: CheckoutQuote['lines'];
  adjustments: CheckoutQuote['adjustments'];
  subtotal: Decimal;
  discountTotal: Decimal;
  taxTotal: Decimal;
  /** subtotal - discountTotal: the goods after promotions, tax included, before delivery. */
  total: Decimal;
  unpricedItems: UnpricedCartItem[];
}

export interface CheckoutLoyalty {
  balance: number;
  redeemablePoints: number;
  pointsRedeemed: number;
  /** What the points redeemed take off (positive; 0 when none). */
  amount: Decimal;
}

export interface DeliveryQuote extends DeliveryFee {
  /** The slot booked; null when none was chosen (or the zone or level has none). */
  slot: AvailableSlot | null;
  zoneId: string;
  zoneName: string;
  /** Sum of variant weight x quantity; a variant without a weight counts 0 g. */
  weightGrams: number;
}

export interface Fulfilment {
  /** The delivery zone and its rate rules; null for pickup. */
  zone: DeliveryZone | null;
  /** The delivery zone; null for pickup. */
  shippingZoneId: string | null;
  /** The delivery address the cash-on-delivery blacklist is matched against; null for pickup. */
  deliveryAddress: DeliveryAddressFacts | null;
  shippingAddressId?: string;
  pickupLocationId?: string;
  shippingAddressSnapshot?: Record<string, unknown>;
  pickupLocationSnapshot?: Record<string, unknown>;
  /** The stock locations that may fulfil the order, in the order they are tried. */
  fulfilmentLocationIds: string[];
}

/** A counter sale priced by priceSale (P10-W.1), as placeSale writes it. */
export interface PricedSale {
  lines: SaleLine[];
  /** The customer it is sold to; null for a walk-in. */
  customer: User | null;
  snapshot: OrderSnapshot;
  couponCode?: { id: string; promotionId: string };
  fulfilment: Fulfilment;
}

interface PricedCheckout {
  cart: Cart & { items: CartItem[] };
  buyer: Buyer;
  /** The account's name; null for a guest or an account without one. */
  customerName: string | null;
  snapshot: OrderSnapshot;
  delivery: { quote: DeliveryQuote; options: DeliveryFee[]; slots: AvailableSlot[]; slotRequired: boolean } | null;
  /** The coupon code entered, when its promotion applied. */
  couponCode?: { id: string; promotionId: string };
  fulfilment: Fulfilment;
  /** The customer's points as priced; null for a guest. */
  loyalty: PricingLoyalty | null;
}

export function quoteChanged(): ConflictException {
  return new ConflictException({
    message: 'The price changed since the quote (prices, promotions, coupon, tax or shipping): get a new checkoutQuote',
    extensions: { reason: QUOTE_CHANGED },
  });
}

/** The promotions the quote takes something off with, at item, cart or shipping level. */
function appliedPromotionIds(quote: Pick<Quote, 'lines' | 'adjustments' | 'shippingAdjustments'>): string[] {
  const adjustments = [
    ...quote.lines.flatMap((line) => line.adjustments),
    ...quote.adjustments,
    ...quote.shippingAdjustments,
  ];
  return [...new Set(adjustments.map((adjustment) => adjustment.sourceId))];
}

/** Each cart item's share of an order adjustment: the shares of its quote lines (a split cart line has several). */
function sharesByCartItem(allocations: Decimal[], cartItemIds: string[]): { cartItemId: string; amount: Decimal }[] {
  const byCartItem = new Map<string, Decimal>();
  allocations.forEach((amount, index) =>
    byCartItem.set(cartItemIds[index], (byCartItem.get(cartItemIds[index]) ?? new Decimal(0)).add(amount)),
  );
  return [...byCartItem].map(([cartItemId, amount]) => ({ cartItemId, amount }));
}

/** The units each item promotion reduced, by promotion id (a quote line's adjustments apply to all its units). */
function discountedUnits(quote: Pick<Quote, 'lines'>): Record<string, number> {
  const units: Record<string, number> = {};
  for (const line of quote.lines) {
    for (const { sourceId } of line.adjustments) units[sourceId] = (units[sourceId] ?? 0) + line.quantity;
  }
  return units;
}

function slotUnavailable(message: string): BadRequestException {
  return new BadRequestException({ message, extensions: { reason: DELIVERY_SLOT_UNAVAILABLE } });
}

function outOfStock(sku: string | null): BadRequestException {
  return new BadRequestException({
    message: `Variant "${sku}" is out of stock or no longer on sale — please review your cart`,
    extensions: { reason: OUT_OF_STOCK },
  });
}

/** An idempotency key is the buyer's own: the same key from another account or guest cart is another placement. */
function placementKey(buyer: Buyer, idempotencyKey: string): string {
  return 'userId' in buyer
    ? `user:${buyer.userId}:${idempotencyKey}`
    : `guest-cart:${buyer.guestCartId}:${idempotencyKey}`;
}

function unpriceableReason(variant: VariantForSale | null, currency: Currency): string | null {
  if (!variant) return 'The variant no longer exists';
  const reason = notSellableReason(variant);
  if (reason) return reason;
  return variant.product.currency === currency ? null : `"${variant.product.name}" is not priced in ${currency}`;
}

function notAllAtOneLocation(): BadRequestException {
  return badRequest(
    'NO_SINGLE_FULFILMENT_LOCATION',
    'The items in your cart are not all in stock at one location that serves this delivery — please review your cart',
  );
}

@Injectable()
export class OrdersService {
  constructor(
    private readonly ordersRepository: OrdersRepository,
    private readonly cartService: CartService,
    private readonly auditService: AuditService,
    private readonly stockLedger: StockLedgerService,
    private readonly outbox: OutboxService,
    private readonly shippingZonesService: ShippingZonesService,
    private readonly pickupLocationsService: PickupLocationsService,
    private readonly refunds: RefundsService,
    private readonly promotionsService: PromotionsService,
    private readonly priceListsService: PriceListsService,
    private readonly storeService: StoreService,
    private readonly taxService: TaxService,
    private readonly paymentSettings: PaymentSettingsService,
    private readonly velocity: VelocityService,
    private readonly codRisk: CodRiskService,
    private readonly stockLocations: StockLocationsService,
    private readonly serialUnits: SerialUnitsService,
    private readonly logger: LoggerService,
    private readonly deliverySlots: DeliverySlotsService,
    private readonly loyalty: LoyaltyLedger,
  ) {}

  /**
   * Prices the user's cart for checkout with the given fulfilment and coupon, exactly as createOrder will charge it.
   * Writes nothing. BAD_REQUEST with reason PAYMENT_METHOD_UNAVAILABLE when the store does not offer the payment method.
   * Reports whether the checkout could be paid on delivery (`cashOnDelivery`) without refusing it.
   */
  async checkoutQuote(userId: string, params: CheckoutParams): Promise<CheckoutQuote> {
    return this.quoteFor({ userId }, params);
  }

  /**
   * checkoutQuote for a guest cart (P6-G.1): the same engine and quoteHash, priced as a visitor (no customer-group,
   * first-order or per-customer-limit promotions, no price lists). Cash on delivery is refused (BAD_REQUEST, reason
   * COD_NOT_AVAILABLE with codReason GUEST_CHECKOUT).
   */
  async guestCheckoutQuote(guestCartId: string, params: CheckoutParams): Promise<CheckoutQuote> {
    return this.quoteFor({ guestCartId }, params);
  }

  private async quoteFor(buyer: Buyer, params: CheckoutParams): Promise<CheckoutQuote> {
    if ('guestCartId' in buyer) assertGuestPaymentMethod(params.paymentMethod);
    await this.paymentSettings.assertOrderPaymentMethod(params.paymentMethod ?? PaymentMethod.ONLINE);
    const { cart, snapshot, fulfilment, delivery, loyalty } = await this.priceCheckout(buyer, params);
    const cashOnDelivery: CodAvailability =
      'userId' in buyer
        ? await this.codRisk.availability(buyer.userId, {
            grandTotal: snapshot.grandTotal,
            shippingZoneId: fulfilment.shippingZoneId,
            address: fulfilment.deliveryAddress,
          })
        : {
            available: false,
            reason: CodUnavailableReason.GUEST_CHECKOUT,
            phoneVerified: cart.guestPhoneVerifiedAt !== null,
          };
    const cartItemIds = snapshot.lines.map((line) => cart.items[line.cartLineIndex].id);
    return {
      ...snapshot,
      lines: snapshot.lines.map((line, index) => ({
        ...line,
        cartItemId: cartItemIds[index],
        fromPriceList: line.priceList !== null,
      })),
      adjustments: snapshot.adjustments.map(({ allocations, ...adjustment }) => ({
        ...adjustment,
        allocations: sharesByCartItem(allocations, cartItemIds),
      })),
      cashOnDelivery,
      delivery: delivery && {
        ...delivery.quote,
        slot: delivery.quote.slot && toAvailableDeliverySlot(delivery.quote.slot),
      },
      deliveryOptions: delivery?.options ?? [],
      deliverySlots: (delivery?.slots ?? []).map(toAvailableDeliverySlot),
      deliverySlotRequired: delivery?.slotRequired ?? false,
      loyalty: loyalty && {
        balance: loyalty.balance,
        redeemablePoints: snapshot.redeemablePoints,
        pointsRedeemed: snapshot.loyaltyRedemption?.points ?? 0,
        amount: snapshot.loyaltyRedemption?.amount.neg() ?? new Decimal(0),
      },
    };
  }

  /**
   * The cart priced by the engine as checkout would before a delivery is chosen (P10-O.4): price lists, item and cart
   * promotions (named) and the tax included, without a coupon, loyalty points or delivery fee. Writes nothing and
   * checks no stock (checkout does); a line that cannot be sold is left out and listed in `unpricedItems`.
   */
  async cartSummary(buyer: Buyer, items: (SaleLine & { id: string })[]): Promise<CartSummary> {
    const now = new Date();
    const currency = await this.storeService.getCurrency();
    const priced: (SaleLine & { id: string })[] = [];
    const variants: VariantForSale[] = [];
    const unpricedItems: UnpricedCartItem[] = [];
    for (const item of items) {
      const variant = await this.ordersRepository.findVariant(item.variantId);
      const reason = unpriceableReason(variant, currency);
      if (reason !== null || !variant) {
        unpricedItems.push({ cartItemId: item.id, reason: reason! });
        continue;
      }
      priced.push(item);
      variants.push(variant);
    }
    if (priced.length === 0) {
      const zero = new Decimal(0);
      return {
        currency,
        pricingVersion: PRICING_VERSION,
        lines: [],
        adjustments: [],
        subtotal: zero,
        discountTotal: zero,
        taxTotal: zero,
        total: zero,
        unpricedItems,
      };
    }
    const customerId = 'userId' in buyer ? buyer.userId : null;
    const { priceWith } = await this.pricingFor(
      { variants, lines: priced, customerId, shippingZoneId: null },
      { withLoyalty: false },
      currency,
      now,
      undefined,
    );
    const quote = priceWith(new Decimal(0), null, 0);
    const cartItemIds = quote.lines.map((line) => priced[line.cartLineIndex].id);
    return {
      currency: quote.currency,
      pricingVersion: quote.pricingVersion,
      lines: quote.lines.map((line, index) => {
        const variant = variants[line.cartLineIndex];
        return {
          ...line,
          productName: variant.product.name,
          sku: variant.sku,
          optionValues: variant.optionValues,
          cartItemId: cartItemIds[index],
          fromPriceList: line.priceList !== null,
        };
      }),
      adjustments: quote.adjustments.map(({ allocations, ...adjustment }) => ({
        ...adjustment,
        allocations: sharesByCartItem(allocations, cartItemIds),
      })),
      subtotal: quote.subtotal,
      discountTotal: quote.discountTotal,
      taxTotal: quote.taxTotal,
      total: quote.subtotal.sub(quote.discountTotal),
      unpricedItems,
    };
  }

  /**
   * Creates an order from the user's cart, in one transaction: the cart, prices, promotions, coupon, tax rates and
   * shipping are read and priced inside it (the cart row and its variants locked), and the order is placed only if
   * that quote's hash is the `quoteHash` the customer confirmed; otherwise CONFLICT with reason QUOTE_CHANGED and
   * nothing is reserved, charged or recorded. The order stores the quote as its snapshot, so it charges the quote's
   * grand total. DELIVERY needs shippingAddressId (fee from the address's zone and the service level); PICKUP needs
   * pickupLocationId (no fee). A
   * payment method the store does not offer is refused first (BAD_REQUEST, reason PAYMENT_METHOD_UNAVAILABLE). Cash on
   * delivery also has to pass the risk gates (CodRiskService.assertCodAllowed: PHONE_NOT_VERIFIED, COD_NOT_AVAILABLE).
   */
  async createOrderFromCart(userId: string, params: CreateOrderParams): Promise<Order & { items: OrderItem[] }> {
    return this.placeFor({ userId }, params);
  }

  /**
   * createOrder for a guest cart (P6-G.1): the cart's phone must be verified and still be `contactPhone` when the
   * cart is locked in the order transaction (BAD_REQUEST, reason GUEST_PHONE_NOT_VERIFIED); paid online only. The
   * order has no account: it keeps the verified phone, the name and the optional email, and attaches to the account
   * that later verifies that phone. Velocity is screened per phone and network.
   */
  async createGuestOrder(guestCartId: string, params: CreateOrderParams): Promise<Order & { items: OrderItem[] }> {
    return this.placeFor({ guestCartId }, params);
  }

  private async placeFor(buyer: Buyer, params: CreateOrderParams): Promise<Order & { items: OrderItem[] }> {
    if ('guestCartId' in buyer) assertGuestPaymentMethod(params.paymentMethod);
    await this.paymentSettings.assertOrderPaymentMethod(params.paymentMethod ?? PaymentMethod.ONLINE);
    const userId = 'userId' in buyer ? buyer.userId : null;
    const subjects = velocitySubjects({
      customerId: userId ?? undefined,
      phone: params.contactPhone,
      ip: params.clientIp,
    });
    const softHits = await this.velocity.screenOrRefuse(VelocityCheckpoint.ORDER_PLACEMENT, subjects);
    const key = params.idempotencyKey ? placementKey(buyer, params.idempotencyKey) : undefined;
    const placement = await placeOrBusy(() =>
      this.ordersRepository.runPlacementTransaction(async (tx) => {
        await ('userId' in buyer
          ? this.ordersRepository.lockCart(tx, buyer.userId)
          : this.ordersRepository.lockGuestCart(tx, buyer.guestCartId));
        // Placements of one cart queue on its row lock, so a repeat sees the order the first one committed.
        const placed = key ? await this.ordersRepository.findByPlacementKey(key, tx) : null;
        if (placed) return { order: placed, repeated: true };
        const checkout = await this.priceCheckout(buyer, params, tx);
        if ('guestCartId' in buyer) assertGuestPhoneVerified(checkout.cart, params.contactPhone);
        if (checkout.delivery?.slotRequired && !checkout.delivery.quote.slot) {
          throw new BadRequestException({
            message: 'Choose a delivery slot (checkoutQuote.deliverySlots) for STANDARD delivery to this address',
            extensions: { reason: DELIVERY_SLOT_REQUIRED },
          });
        }
        if (checkout.snapshot.quoteHash !== params.quoteHash) throw quoteChanged();
        const codPhone =
          userId && params.paymentMethod === PaymentMethod.CASH_ON_DELIVERY
            ? await this.codRisk.assertCodAllowed(tx, userId, {
                grandTotal: checkout.snapshot.grandTotal,
                shippingZoneId: checkout.fulfilment.shippingZoneId,
                address: checkout.fulfilment.deliveryAddress,
                contactPhone: params.contactPhone,
              })
            : undefined;
        const order = await this.placeOrder(tx, checkout, params, codPhone, key);
        await this.velocity.flagOrder(order.id, softHits, tx);
        return { order, repeated: false };
      }),
    );
    if (!placement.repeated) await this.velocity.record(VelocityEvent.ORDER_PLACED, subjects);
    return placement.order;
  }

  /**
   * Reads everything the price depends on and prices the cart. With `tx` (createOrder, which has locked the cart row
   * first), the reads happen in that transaction and the cart's variants are share-locked before their prices are
   * read, so they cannot change until it commits.
   */
  private async priceCheckout(
    buyer: Buyer,
    params: CheckoutParams,
    tx?: Prisma.TransactionClient,
  ): Promise<PricedCheckout> {
    const cart = await this.ensureValidCart(buyer, tx);
    const customer = 'userId' in buyer ? await this.ensureUserCanOrder(buyer.userId, tx) : null;
    if (cart.items.length > 50) {
      throw badRequest('TOO_MANY_ITEMS', 'Order exceeds maximum item limit of 50', { maximum: 50 });
    }
    const fulfilment =
      params.fulfillmentType === FulfillmentType.DELIVERY
        ? await this.deliveryTo(buyer, params, tx)
        : await this.pickupAt(params.pickupLocationId, tx);
    if (tx) await this.ordersRepository.lockVariants(tx, [...new Set(cart.items.map((item) => item.variantId))]);
    const { snapshot, couponCode, delivery, loyalty } = await this.buildOrderDetails(
      cart.items,
      'userId' in buyer ? buyer.userId : null,
      fulfilment,
      params,
      tx,
    );
    return { cart, buyer, customerName: customer?.name ?? null, snapshot, couponCode, fulfilment, delivery, loyalty };
  }

  private async deliveryTo(
    buyer: Buyer,
    params: Pick<CheckoutParams, 'shippingAddressId' | 'shippingAddress'>,
    tx?: Prisma.TransactionClient,
  ): Promise<Fulfilment> {
    if ('guestCartId' in buyer) {
      const entered = params.shippingAddress;
      if (!entered) {
        throw badRequest('SHIPPING_ADDRESS_REQUIRED', 'shippingAddress is required for DELIVERY orders', {
          fields: ['shippingAddress'],
        });
      }
      const zone = await this.shippingZonesService.deliveryZoneFor(
        { country: entered.country, region: entered.region, city: entered.city, area: entered.area ?? null },
        tx,
      );
      return {
        zone,
        shippingZoneId: zone.id,
        fulfilmentLocationIds: await this.stockLocations.candidatesFor({ shippingZoneId: zone.id }, tx),
        deliveryAddress: entered,
        shippingAddressSnapshot: toEnteredAddressSnapshot(entered),
      };
    }
    const { shippingAddressId } = params;
    if (!shippingAddressId) {
      throw badRequest('SHIPPING_ADDRESS_REQUIRED', 'shippingAddressId is required for DELIVERY orders', {
        fields: ['shippingAddressId'],
      });
    }
    const address = await this.ensureValidShippingAddress(buyer.userId, shippingAddressId, tx);
    assertDeliverableAddress(address);
    const zone = await this.shippingZonesService.deliveryZoneFor(address, tx);
    return {
      zone,
      shippingZoneId: zone.id,
      fulfilmentLocationIds: await this.stockLocations.candidatesFor({ shippingZoneId: zone.id }, tx),
      deliveryAddress: address,
      shippingAddressId,
      shippingAddressSnapshot: toAddressSnapshot(address),
    };
  }

  private async pickupAt(pickupLocationId: string | undefined, tx?: Prisma.TransactionClient): Promise<Fulfilment> {
    if (!pickupLocationId) {
      throw badRequest('PICKUP_LOCATION_REQUIRED', 'pickupLocationId is required for PICKUP orders', {
        fields: ['pickupLocationId'],
      });
    }
    const location = await this.pickupLocationsService.findActiveById(pickupLocationId, tx);
    return {
      zone: null,
      shippingZoneId: null,
      deliveryAddress: null,
      fulfilmentLocationIds: await this.stockLocations.candidatesFor({ pickupLocationId }, tx),
      pickupLocationId,
      pickupLocationSnapshot: {
        name: location.name,
        address: location.address,
        city: location.city,
        region: location.region,
        country: location.country,
        contactPhone: location.contactPhone,
        instructions: location.instructions,
        openingHours: formatOpeningHours(location.openingHours),
      },
    };
  }

  /**
   * Retrieves a specific order owned by the given user.
   */
  async getOrder(userId: string, orderId: string): Promise<Order & { items: OrderItem[] }> {
    return this.retrieveUserOrder(userId, orderId);
  }

  /**
   * Retrieves an order by ID without any ownership check (admin use).
   */
  async viewOrder(orderId: string) {
    const order = await this.ordersRepository.findById(orderId);
    if (!order) throw notFound('ORDER_NOT_FOUND', 'Order not found');
    return order;
  }

  /** The user's orders newest first; `after` is the id of the last order of the previous page. */
  async getUserOrders(userId: string, first: number, after?: string): Promise<Order[]> {
    return this.ordersRepository.findPage({ deleted: false, userId }, { take: first, after });
  }

  async getTimeline(orderId: string) {
    return this.ordersRepository.findTimeline(orderId);
  }

  async getShipments(orderId: string) {
    return this.ordersRepository.findShipments(orderId);
  }

  async getPaymentStatus(orderId: string) {
    const facts = await this.ordersRepository.findPaymentFacts(orderId);
    return facts && orderPaymentStatus(facts);
  }

  /** Staff order search (P10-O.2): BAD_REQUEST for a search orderSearchProblem refuses. */
  async getOrders(search: OrderSearch, first: number, after?: string): Promise<Order[]> {
    const problem = orderSearchProblem(search);
    if (problem) throw badRequest('INVALID_ORDER_SEARCH', problem);
    return this.ordersRepository.findPage(orderSearchWhere(search), { take: first, after });
  }

  /**
   * Expires PLACED online orders older than the window that have no payment attempt, or only pending, failed or
   * cancelled ones untouched for the window. Returns null when another instance is already running the job.
   */
  async expireAbandonedOrders(expiryHours: number): Promise<number | null> {
    return this.ordersRepository.runWithAdvisoryLock(ORDER_EXPIRY_LOCK_KEY, ORDER_EXPIRY_MAX_RUN_MS, async () => {
      const cutoff = new Date(Date.now() - expiryHours * 60 * 60 * 1000);
      const orders = await this.ordersRepository.findExpiredPendingOrders(cutoff);
      let expired = 0;
      for (const order of orders) {
        try {
          await this.closeOrderAndRestoreStock(order, {
            to: OrderStatus.EXPIRED,
            from: [OrderStatus.PLACED],
            guard: abandonedOrderWhere(cutoff),
            reason: 'Unpaid order expired',
          });
          expired += 1;
        } catch (error) {
          // Paid, payment restarted or cancelled since it was selected: leave it alone and expire the rest.
          if (!(error instanceof ConflictException)) throw error;
        }
      }
      return expired;
    });
  }

  /**
   * Cancels an order owned by the requesting user before fulfilment starts, and restores the reserved stock. A paid
   * online order gets a PENDING refund of its payment for staff to send.
   */
  async cancelOrder(userId: string, orderId: string, reason?: string): Promise<Order & { items: OrderItem[] }> {
    const order = await this.retrieveUserOrder(userId, orderId);
    this.assertCancellable(order, CUSTOMER_CANCELLABLE);
    const cancelled = await this.closeOrderAndRestoreStock(order, {
      to: OrderStatus.CANCELLED,
      from: CUSTOMER_CANCELLABLE,
      actorId: userId,
      reason: reason ?? 'Cancelled by the customer',
    });
    return cancelled;
  }

  /**
   * Cancels any order without an ownership check (staff), and restores the reserved stock. During fulfilment only
   * while no shipment has left the shop (every shipment pending, picking, packed, returned or cancelled): after a
   * partial dispatch staff cancel the remaining shipments and refund what will not ship instead. Shipments not yet
   * dispatched are cancelled with the order. A paid online order gets a PENDING refund of its payment for staff to send.
   */
  async adminCancelOrder(
    orderId: string,
    adminUserId?: string,
    reason?: string,
  ): Promise<Order & { items: OrderItem[] }> {
    const order = await this.retrieveOrder(orderId);
    this.assertCancellable(order, STAFF_CANCELLABLE);
    const cancelled = await this.closeOrderAndRestoreStock(order, {
      to: OrderStatus.CANCELLED,
      from: STAFF_CANCELLABLE,
      guard: { shipments: { every: { status: { in: CANCELLABLE_SHIPMENT_STATUSES } } } },
      actorId: adminUserId,
      reason,
      audit: true,
    });
    return cancelled;
  }

  /**
   * Confirms a placed online order for its owner without a payment. Not exposed by any resolver.
   */
  async markOrderAsPaid(userId: string, orderId: string): Promise<Order & { items: OrderItem[] }> {
    const order = await this.retrieveUserOrder(userId, orderId);
    if ((order as Order & { paymentMethod: PaymentMethod }).paymentMethod === PaymentMethod.CASH_ON_DELIVERY) {
      throw badRequest(
        'CASH_ON_DELIVERY_ORDER',
        `Order "${orderId}" uses cash on delivery and cannot be marked as paid online`,
      );
    }
    assertTransition(orderId, order.status, OrderStatus.CONFIRMED);
    return this.ordersRepository.runTransaction(async (tx) => {
      const paid = await this.ordersRepository.transitionStatus(tx, orderId, OrderStatus.CONFIRMED, [
        OrderStatus.PLACED,
      ]);
      if (!paid) throw this.changedMeanwhile(orderId);
      await this.stockLedger.consumeOrder(tx, orderId, userId);
      return paid;
    });
  }

  /**
   * Soft-deletes a closed (COMPLETED, CANCELLED or EXPIRED) order (admin only). Never moves stock.
   */
  async deleteOrder(orderId: string, adminUserId?: string): Promise<Order & { items: OrderItem[] }> {
    const order = await this.retrieveOrder(orderId);
    if (!DELETABLE_STATUSES.includes(order.status)) {
      throw conflict(
        Refusal.INVALID_STATUS_TRANSITION,
        `Order "${orderId}" is ${order.status}; only ${DELETABLE_STATUSES.join(', ')} orders can be deleted (cancel it first)`,
        { status: order.status },
      );
    }
    if (order.deleted) throw conflict('ALREADY_DELETED', `Order "${orderId}" is already deleted`);
    return this.ordersRepository.runTransaction(async (tx) => {
      const deleted = await this.ordersRepository.softDelete(tx, orderId, DELETABLE_STATUSES);
      if (!deleted) throw this.changedMeanwhile(orderId);
      await this.auditService.log({ entity: 'Order', entityId: orderId, action: 'DELETE', userId: adminUserId }, tx);
      return deleted;
    });
  }

  private async ensureValidCart(buyer: Buyer, tx?: Prisma.TransactionClient): Promise<Cart & { items: CartItem[] }> {
    if ('guestCartId' in buyer) {
      const cart = await this.cartService.getGuestCartOrThrow(buyer.guestCartId, tx);
      if (cart.items.length === 0) throw notFound('CART_EMPTY', 'The cart is empty');
      return cart;
    }
    const cart = await this.cartService.getCartOrThrow(buyer.userId, tx);
    if (cart.items.length === 0) throw notFound('CART_EMPTY', 'The cart is empty');
    return cart;
  }

  private async ensureValidShippingAddress(userId: string, shippingAddressId: string, tx?: Prisma.TransactionClient) {
    const address = await this.ordersRepository.findAddressForUser(shippingAddressId, userId, tx);
    if (!address) {
      throw notFound('ADDRESS_NOT_FOUND', `Shipping address "${shippingAddressId}" not found`);
    }
    return address;
  }

  private async ensureUserCanOrder(userId: string, tx?: Prisma.TransactionClient): Promise<User> {
    const user = await this.ordersRepository.findUserById(userId, tx);
    if (!user || !user.isActive) {
      throw badRequest('ACCOUNT_INACTIVE', `User "${userId}" is not eligible to place an order`);
    }
    return user;
  }

  /**
   * Prices the cart with the pricing engine: the customer's price lists, item and cart promotions (the coupon code
   * unlocking one), the tax the prices include and shipping. The quote is the order snapshot, so the total charged is
   * the quote's grand total. Delivery is priced in two passes: the merchandise total after promotions (which the fee
   * cannot change) sets the zone's fee for the service level, then the cart is priced with that fee, so free-shipping
   * promotions still apply on top of it.
   */
  private async buildOrderDetails(
    cartItems: SaleLine[],
    customerId: string | null,
    shipping: Pick<Fulfilment, 'zone' | 'shippingZoneId' | 'fulfilmentLocationIds'>,
    params: Pick<CheckoutParams, 'couponCode' | 'serviceLevel' | 'deliverySlot' | 'redeemPoints'>,
    tx: Prisma.TransactionClient | undefined,
  ): Promise<{
    snapshot: OrderSnapshot;
    couponCode?: { id: string; promotionId: string };
    delivery: PricedCheckout['delivery'];
    loyalty: PricingLoyalty | null;
  }> {
    const { couponCode } = params;
    const now = new Date();
    const currency = await this.storeService.getCurrency(tx);
    const variants: VariantForSale[] = [];
    const expired: ExpiredLotUnits[] = [];
    for (const item of cartItems) {
      const checked = await this.checkVariantAvailability(item, currency, shipping.fulfilmentLocationIds, now, tx);
      variants.push(checked.variant);
      expired.push(...checked.expired);
    }
    this.assertOneLocationFills(cartItems, variants, shipping.fulfilmentLocationIds, expired);
    const { priceWith, promotions, loyalty } = await this.pricingFor(
      { variants, lines: cartItems, customerId, shippingZoneId: shipping.shippingZoneId },
      { couponCode, withLoyalty: true },
      currency,
      now,
      tx,
    );
    const redeemPoints = params.redeemPoints ?? 0;
    // The delivery fee depends on the goods after promotions, never on the points that pay part of them.
    const merchandise = priceWith(new Decimal(0), null, 0);
    if (!shipping.zone && params.deliverySlot) throw slotUnavailable('Pickup orders have no delivery slot');
    const fee = shipping.zone && this.priceDelivery(shipping.zone, variants, cartItems, merchandise, params);
    const delivery = fee && { ...fee, ...(await this.chooseSlot(fee.quote, params.deliverySlot, now, tx)) };
    const slot = delivery?.quote.slot;
    const quote = delivery
      ? priceWith(
          delivery.quote.fee,
          {
            rateRuleId: delivery.quote.rateRuleId,
            serviceLevel: delivery.quote.serviceLevel,
            slot: slot
              ? { slotId: slot.slotId, date: slot.date, startMinute: slot.startMinute, endMinute: slot.endMinute }
              : null,
          },
          redeemPoints,
        )
      : redeemPoints > 0
        ? priceWith(new Decimal(0), null, redeemPoints)
        : merchandise;
    const snapshot: OrderSnapshot = {
      ...quote,
      lines: quote.lines.map((line) => ({
        ...line,
        productName: variants[line.cartLineIndex].product.name,
        sku: variants[line.cartLineIndex].sku,
        optionValues: variants[line.cartLineIndex].optionValues,
      })),
    };
    const applied = appliedPromotionIds(quote);
    const code = promotions.couponCode;
    return {
      snapshot,
      couponCode: code && applied.includes(code.promotionId) ? code : undefined,
      delivery,
      loyalty,
    };
  }

  /**
   * Loads what the engine needs besides the lines (promotions with the coupon's, price lists, taxes and, when asked,
   * the customer's loyalty facts) and returns the engine bound to them, with each adjustment named after its promotion.
   */
  private async pricingFor(
    cart: { variants: VariantForSale[]; lines: SaleLine[]; customerId: string | null; shippingZoneId: string | null },
    options: { couponCode?: string; withLoyalty: boolean },
    currency: Currency,
    now: Date,
    tx: Prisma.TransactionClient | undefined,
  ) {
    const { variants, lines, customerId, shippingZoneId } = cart;
    const unique = (ids: (string | null)[]) => [...new Set(ids.filter((id): id is string => id !== null))];
    const facts = await this.promotionsService.findForPricing(
      {
        variantIds: unique(variants.map((variant) => variant.id)),
        productIds: unique(variants.map((variant) => variant.productId)),
        categoryIds: unique(variants.map((variant) => variant.product.categoryId)),
        brandIds: unique(variants.map((variant) => variant.product.brandId)),
      },
      customerId,
      options.couponCode,
      now,
      tx,
    );
    const promotions = customerId ? facts : guestPricingFacts(facts);
    const priceLists = await this.priceListsService.findForPricing(
      unique(variants.map((variant) => variant.id)),
      promotions.customer.groupIds,
      now,
      tx,
    );
    const taxes = await this.taxService.findActive(tx);
    // In the order transaction this locks the customer's loyalty account until the order commits.
    const loyalty = customerId && options.withLoyalty ? await this.loyalty.pricingFacts(customerId, now, tx) : null;

    const names = new Map(promotions.promotions.map((promotion) => [promotion.id, promotion.name]));
    const priceWith = (shippingFee: Decimal, delivery: Quote['delivery'], points: number) =>
      this.priceOrThrow(tx !== undefined, () =>
        withPromotionNames(
          names,
          price(
            {
              lines: variants.map((variant, index) => ({
                variantId: variant.id,
                productId: variant.productId,
                categoryId: variant.product.categoryId,
                brandId: variant.product.brandId,
                quantity: lines[index].quantity,
                unitListPrice: variant.price!,
                taxable: variant.product.isTaxable && variant.basePrice !== null,
              })),
              couponCode: promotions.couponCode,
              shippingFee,
              shippingZoneId,
              delivery,
              redeemPoints: points,
            },
            {
              currency,
              now,
              promotions: promotions.promotions,
              taxRates: taxes.map((tax) => ({ id: tax.id, name: tax.name, rate: tax.rate })),
              customer: promotions.customer,
              priceLists,
              loyalty,
            },
          ),
        ),
      );
    return { priceWith, promotions, loyalty };
  }

  /**
   * The zone's fee for each service level it offers, for the cart's weight and its merchandise total after item and
   * cart promotions, and the one asked for (default STANDARD; one the zone does not offer: BAD_REQUEST with reason
   * DELIVERY_LEVEL_UNAVAILABLE). A variant without a weight counts 0 g (logged when the fee depends on weight).
   */
  private priceDelivery(
    zone: DeliveryZone,
    variants: VariantForSale[],
    cartItems: SaleLine[],
    merchandise: Quote,
    params: Pick<CheckoutParams, 'serviceLevel'>,
  ): { quote: Omit<DeliveryQuote, 'slot'>; options: DeliveryFee[] } {
    const weightGrams = variants.reduce(
      (sum, variant, index) => sum + (variant.weightGrams ?? 0) * cartItems[index].quantity,
      0,
    );
    const merchandiseTotal = merchandise.subtotal.sub(merchandise.discountTotal);
    const options = offeredLevels(zone.rules).map((level) =>
      deliveryFee(zone.rules, level, weightGrams, merchandiseTotal)!,
    );
    const level = params.serviceLevel ?? DeliveryServiceLevel.STANDARD;
    const chosen = options.find((option) => option.serviceLevel === level);
    if (!chosen) {
      throw new BadRequestException({
        message: `${level} delivery is not offered in zone "${zone.name}" (offered: ${options.map((option) => option.serviceLevel).join(', ')})`,
        extensions: { reason: DELIVERY_LEVEL_UNAVAILABLE },
      });
    }
    const unweighed = variants.filter((variant) => variant.weightGrams === null).map((variant) => variant.id);
    if (unweighed.length > 0 && zone.rules.some((rule) => rule.weightBands.length > 0)) {
      this.logger.warn(
        `Delivery weight counts 0 g for variants without a weight | zoneId: ${zone.id} | variantIds: ${unweighed.join(',')}`,
        'OrdersService',
      );
    }
    return { quote: { ...chosen, zoneId: zone.id, zoneName: zone.name, weightGrams }, options };
  }

  /**
   * The zone's slots for STANDARD delivery (EXPRESS is as soon as possible, without slots) and the one asked for:
   * BAD_REQUEST with reason DELIVERY_SLOT_UNAVAILABLE when it is not one the zone offers now (unknown, closed date, past
   * its cutoff, EXPRESS or a zone without slots), CONFLICT with reason SLOT_FULL when it has no place left. Placement
   * books it with a conditional increment, so the place shown here can still go to another order meanwhile.
   */
  private async chooseSlot(
    fee: Omit<DeliveryQuote, 'slot'>,
    wanted: CheckoutParams['deliverySlot'],
    now: Date,
    tx: Prisma.TransactionClient | undefined,
  ): Promise<{ quote: DeliveryQuote; slots: AvailableSlot[]; slotRequired: boolean }> {
    if (fee.serviceLevel !== DeliveryServiceLevel.STANDARD) {
      if (wanted) throw slotUnavailable(`${fee.serviceLevel} delivery has no delivery slots`);
      return { quote: { ...fee, slot: null }, slots: [], slotRequired: false };
    }
    const calendar = await this.deliverySlots.calendar(fee.zoneId, now, tx);
    const slotRequired = calendar.templates.some((template) => template.isActive);
    if (!wanted) return { quote: { ...fee, slot: null }, slots: upcomingSlots(calendar, now), slotRequired };
    const slot = bookableSlot(calendar, now, wanted);
    if (!slot) throw slotUnavailable(`Delivery slot "${wanted.slotId}" on ${wanted.date} cannot be booked`);
    if (slot.remaining === 0) {
      throw new ConflictException({
        message: 'That delivery slot is fully booked: choose another one',
        extensions: { reason: SLOT_FULL },
      });
    }
    return { quote: { ...fee, slot }, slots: upcomingSlots(calendar, now), slotRequired };
  }

  /**
   * Runs the engine, turning its refusals into client errors. Points the balance no longer covers are a CONFLICT with
   * reason LOYALTY_BALANCE_CHANGED inside the order transaction (they were there at the quote).
   */
  private priceOrThrow<T>(placing: boolean, pricing: () => T): T {
    try {
      return pricing();
    } catch (error) {
      if (error instanceof CouponNotApplicableError) throw badRequest(error.reason, error.message, error.details);
      if (error instanceof PointsNotRedeemableError) {
        if (error.reason === PointsRefusal.LOYALTY_DISABLED) throw featureDisabled('LOYALTY');
        if (placing && error.reason === PointsRefusal.INSUFFICIENT_POINTS) {
          throw new ConflictException({ message: error.message, extensions: { reason: LOYALTY_BALANCE_CHANGED } });
        }
        throw new BadRequestException({ message: error.message, extensions: { reason: error.reason } });
      }
      throw error;
    }
  }

  private async checkVariantAvailability(
    item: SaleLine,
    currency: Currency,
    locationIds: string[],
    now: Date,
    tx: Prisma.TransactionClient | undefined,
  ): Promise<{ variant: VariantForSale; expired: ExpiredLotUnits[] }> {
    const variant = await this.ordersRepository.findVariant(item.variantId, tx);
    if (!variant) throw new NotFoundException(`Variant "${item.variantId}" not found`);
    const reason = notSellableReason(variant);
    if (reason) throw badRequest('VARIANT_NOT_SELLABLE', `${reason}; remove it from the cart`);
    // Prices are summed and charged in the store currency; a product priced in another one would be mis-charged.
    if (variant.product.currency !== currency) {
      throw badRequest(
        'CURRENCY_MISMATCH',
        `"${variant.product.name}" is priced in ${variant.product.currency ?? 'no currency'}; only ${currency} products can be checked out`,
      );
    }
    // Only lot-tracked variants have expired units. Inside the order transaction the locked levels already leave
    // them out (lockLevels), so the read is skipped there to keep the locked section short.
    const expired =
      variant.product.trackLots && !tx ? await this.ordersRepository.findExpiredLotUnits([variant.id], now) : [];
    const available = sellableQuantity(
      sellableLevels(variant.id, variant.stockLevels, expired).filter((level) =>
        locationIds.includes(level.locationId),
      ),
    );
    if (available < item.quantity) {
      throw badRequest(
        'INSUFFICIENT_STOCK',
        `Insufficient stock for "${variant.product.name}" (${variant.sku}): ${available} available, ${item.quantity} requested`,
        { variantId: variant.id, available, requested: item.quantity },
      );
    }
    return { variant, expired };
  }

  /** Every line passed on its own; the whole order must also come from one location (see placeOrder). */
  private assertOneLocationFills(
    cartItems: SaleLine[],
    variants: VariantForSale[],
    locationIds: string[],
    expired: ExpiredLotUnits[],
  ): void {
    const levels = variants.flatMap((variant) =>
      sellableLevels(variant.id, variant.stockLevels, expired).map((level) => ({ ...level, variantId: variant.id })),
    );
    if (!chooseFulfilmentLocation(locationIds, cartItems, levels)) throw notAllAtOneLocation();
  }

  /**
   * Writes the order from the priced checkout, reserves its stock at one location and the uses of the promotions it
   * applies (see PromotionsService.reserveRedemptions), on the caller's tx. The location is the first of the
   * fulfilment list that can fill every line, chosen with the stock levels locked (StockLocationsService).
   */
  private async placeOrder(
    tx: Prisma.TransactionClient,
    checkout: PricedCheckout,
    params: CreateOrderParams,
    codPhone: string | undefined,
    key: string | undefined,
  ): Promise<Order & { items: OrderItem[] }> {
    const { fulfilment, buyer } = checkout;
    const userId = 'userId' in buyer ? buyer.userId : null;
    const actorId = userId ?? undefined;
    const orderDetails = {
      snapshot: checkout.snapshot,
      paymentMethod: params.paymentMethod ?? PaymentMethod.ONLINE,
      contactEmail: params.contactEmail,
      contactPhone: params.contactPhone,
      codPhone,
      placementKey: key,
      fulfillmentType: params.fulfillmentType,
      shippingAddressId: fulfilment.shippingAddressId,
      shippingAddressSnapshot: fulfilment.shippingAddressSnapshot,
      pickupLocationId: fulfilment.pickupLocationId,
      pickupLocationSnapshot: fulfilment.pickupLocationSnapshot,
      shippingZoneName: fulfilment.zone?.name,
      contactName: userId === null ? params.contactName : (checkout.customerName ?? undefined),
      ...(userId === null && {
        guestPhone: params.contactPhone,
        guestPhoneVerifiedAt: checkout.cart.guestPhoneVerifiedAt,
      }),
    };
    const cartId = checkout.cart.id;
    const isCod = orderDetails.paymentMethod === PaymentMethod.CASH_ON_DELIVERY;
    const stockLocationId = await this.lockStockLocation(tx, fulfilment, checkout.cart.items, checkout.snapshot);
    const newOrder = await this.ordersRepository.create(tx, userId, { ...orderDetails, stockLocationId });
    const slot = checkout.delivery?.quote.slot;
    if (slot) await this.deliverySlots.book(tx, slot);

    // Cash on delivery holds its stock until dispatch; an online order's hold expires with the unpaid order.
    const expiresAt = isCod ? null : new Date(Date.now() + UNPAID_ORDER_EXPIRY_HOURS * 60 * 60 * 1000);
    const placed = await this.holdStockAndPromotions(tx, newOrder, checkout, { stockLocationId, expiresAt, actorId });
    const redemption = checkout.snapshot.loyaltyRedemption;
    if (redemption && userId) await this.loyalty.redeem(tx, userId, newOrder.id, redemption.points, new Date());
    await this.outbox.record(tx, {
      type: 'order.placed.v1',
      aggregateId: newOrder.id,
      payload: { orderId: newOrder.id },
    });

    await this.ordersRepository.clearCartItems(tx, cartId);
    if (!isCod) return placed;
    // Cash on delivery needs no payment before fulfilment: it is confirmed as soon as it is placed.
    const confirmed = await this.ordersRepository.transitionStatus(
      tx,
      newOrder.id,
      OrderStatus.CONFIRMED,
      [OrderStatus.PLACED],
      { actorId, reason: 'Cash on delivery accepted' },
    );
    if (!confirmed) throw this.changedMeanwhile(newOrder.id);
    return confirmed;
  }

  /**
   * Prices a counter sale (P10-W.1) exactly as checkout prices a cart for pickup at `pickupLocationId`: the same
   * availability checks over the pickup point's fulfilment locations, engine and quoteHash. With a customer it is priced
   * as that customer (groups, price lists, first-order and per-customer promotions); a walk-in as a visitor, like a
   * guest. With `tx` the variants are share-locked before their prices are read, as in createOrder.
   */
  async priceSale(
    sale: { lines: SaleLine[]; customerId: string | null; pickupLocationId: string; couponCode?: string },
    tx?: Prisma.TransactionClient,
  ): Promise<PricedSale> {
    const customer = sale.customerId ? await this.ensureUserCanOrder(sale.customerId, tx) : null;
    const fulfilment = await this.pickupAt(sale.pickupLocationId, tx);
    if (tx) await this.ordersRepository.lockVariants(tx, [...new Set(sale.lines.map((line) => line.variantId))]);
    const { snapshot, couponCode } = await this.buildOrderDetails(
      sale.lines,
      sale.customerId,
      fulfilment,
      { couponCode: sale.couponCode },
      tx,
    );
    return { lines: sale.lines, customer, snapshot, couponCode, fulfilment };
  }

  /**
   * Writes a priced counter sale as a PLACED IN_STORE pickup order on the caller's transaction, placed by `placedById`:
   * the stock locked and reserved at the first of the pickup point's locations that fills every line (held until the
   * caller consumes it; BAD_REQUEST when none can), and the promotion uses reserved. Nothing is announced:
   * the caller takes the payment and completes the sale in the same transaction.
   */
  async placeSale(
    tx: Prisma.TransactionClient,
    sale: PricedSale,
    details: { placedById: string; placementKey?: string; contactName: string | null; contactPhone: string | null },
  ): Promise<Order & { items: OrderItem[] }> {
    const { fulfilment, customer } = sale;
    const stockLocationId = await this.lockStockLocation(tx, fulfilment, sale.lines, sale.snapshot);
    const order = await this.ordersRepository.create(tx, customer?.id ?? null, {
      snapshot: sale.snapshot,
      paymentMethod: PaymentMethod.IN_STORE,
      placedById: details.placedById,
      placementKey: details.placementKey,
      contactEmail: customer?.email ?? null,
      contactPhone: details.contactPhone,
      contactName: details.contactName ?? undefined,
      fulfillmentType: FulfillmentType.PICKUP,
      pickupLocationId: fulfilment.pickupLocationId,
      pickupLocationSnapshot: fulfilment.pickupLocationSnapshot,
      stockLocationId,
    });
    return this.holdStockAndPromotions(tx, order, sale, {
      stockLocationId,
      expiresAt: null,
      actorId: details.placedById,
    });
  }

  /** The first fulfilment location that fills every line, with its stock levels locked; BAD_REQUEST when none does. */
  private async lockStockLocation(
    tx: Prisma.TransactionClient,
    fulfilment: Fulfilment,
    lines: SaleLine[],
    snapshot: OrderSnapshot,
  ): Promise<string> {
    const chosen = await this.stockLocations.lockFulfilmentLocation(tx, fulfilment.fulfilmentLocationIds, lines);
    if (chosen.locationId === null) {
      const { shortVariantId } = chosen;
      const short = snapshot.lines.find((line) => line.variantId === shortVariantId);
      throw short ? outOfStock(short.sku) : notAllAtOneLocation();
    }
    return chosen.locationId;
  }

  /**
   * Reserves every line of the new order at its location and the uses of the promotions its snapshot applies, then
   * names the coupon code it used on the order (recordCouponCode); returns the order.
   */
  private async holdStockAndPromotions(
    tx: Prisma.TransactionClient,
    order: Order & { items: OrderItem[] },
    priced: { snapshot: OrderSnapshot; couponCode?: { id: string; promotionId: string } },
    hold: { stockLocationId: string; expiresAt: Date | null; actorId?: string },
  ): Promise<Order & { items: OrderItem[] }> {
    for (const item of order.items) {
      const reserved =
        (await this.ordersRepository.lockSellableVariant(tx, item.variantId)) &&
        (await this.stockLedger.reserve(
          tx,
          {
            variantId: item.variantId,
            quantity: item.quantity,
            orderId: order.id,
            orderItemId: item.id,
            expiresAt: hold.expiresAt,
            locationId: hold.stockLocationId,
          },
          hold.actorId,
        ));
      if (!reserved) throw outOfStock(item.sku);
    }
    await this.promotionsService.reserveRedemptions(
      tx,
      { orderId: order.id, customerId: order.userId },
      appliedPromotionIds(priced.snapshot),
      priced.couponCode,
      discountedUnits(priced.snapshot),
    );
    return priced.couponCode ? this.ordersRepository.recordCouponCode(tx, order.id, priced.couponCode.id) : order;
  }

  private async retrieveUserOrder(userId: string, orderId: string): Promise<Order & { items: OrderItem[] }> {
    const order = await this.ordersRepository.findById(orderId);
    if (order?.userId !== userId) {
      throw new NotFoundException(`Order "${orderId}" not found`);
    }
    return order;
  }

  private changedMeanwhile(orderId: string): ConflictException {
    return conflict(
      Refusal.INVALID_STATUS_TRANSITION,
      `Order "${orderId}" was changed by another request; reload it and try again`,
    );
  }

  /**
   * Claims the order (conditional status write with its history event, optionally narrowed by `guard`) before
   * releasing its reservations, which are themselves released conditionally, so stock comes back exactly once. The
   * promotion uses are given back (unless the order was paid) and an open payment intent is cancelled in the same
   * transaction.
   */
  private async closeOrderAndRestoreStock(
    order: Order & { items: OrderItem[] },
    close: {
      to: typeof OrderStatus.CANCELLED | typeof OrderStatus.EXPIRED;
      from: readonly OrderStatus[];
      guard?: Prisma.OrderWhereInput;
      actorId?: string;
      reason?: string;
      audit?: boolean;
    },
  ): Promise<Order & { items: OrderItem[] }> {
    return this.ordersRepository.runTransaction(async (tx) => {
      const closed = await this.ordersRepository.transitionStatus(tx, order.id, close.to, close.from, {
        actorId: close.actorId,
        reason: close.reason,
        guard: close.guard,
      });
      if (!closed) throw this.changedMeanwhile(order.id);
      await this.loyalty.settleOrder(tx, order.id, new Date());
      if (close.audit) {
        await this.auditService.log(
          {
            entity: 'Order',
            entityId: order.id,
            action: 'STATUS_CHANGE',
            userId: close.actorId,
            details: { from: order.status, to: close.to, ...(close.reason && { reason: close.reason }) },
          },
          tx,
        );
      }
      // A paid order keeps its promotion uses, even when refunded (Emmanuel, 2026-11-21); only an unpaid one gives
      // them back.
      if (!(await this.ordersRepository.hasCapturedPayment(order.id, tx))) {
        await this.promotionsService.releaseRedemptions(tx, order.id);
      }
      await this.stockLedger.releaseOrder(tx, order.id, {
        actorId: close.actorId,
        note: close.to === OrderStatus.EXPIRED ? 'Unpaid order expired' : 'Order cancelled',
      });
      await this.ordersRepository.cancelOpenShipments(tx, order.id, { actorId: close.actorId, reason: close.reason });
      await this.serialUnits.releaseOrder(tx, order.id, { actorId: close.actorId, refType: 'Order', refId: order.id });
      await this.deliverySlots.releaseForOrder(tx, order.id);
      await this.ordersRepository.cancelOpenPaymentIntent(tx, order.id);
      if (close.to === OrderStatus.CANCELLED && order.paymentMethod === PaymentMethod.ONLINE) {
        await this.refunds.openCancellationRefund(tx, order.id, close.actorId);
      }
      await this.outbox.record(tx, {
        type: 'order.status_changed.v2',
        aggregateId: order.id,
        payload: { orderId: order.id, from: order.status, to: close.to },
      });
      return closed;
    });
  }

  private async moveOrder(
    tx: Prisma.TransactionClient,
    orderId: string,
    from: OrderStatus,
    to: OrderStatus,
    actorId: string,
    reason?: string,
  ): Promise<void> {
    const moved = await this.ordersRepository.transitionStatus(tx, orderId, to, [from], { actorId, reason });
    if (!moved) throw this.changedMeanwhile(orderId);
    await this.auditService.log(
      {
        entity: 'Order',
        entityId: orderId,
        action: 'STATUS_CHANGE',
        userId: actorId,
        details: { from, to, ...(reason && { reason }) },
      },
      tx,
    );
  }

  private assertCancellable(order: Order, allowed: readonly OrderStatus[]): void {
    if (!allowed.includes(order.status)) {
      throw conflict(
        Refusal.INVALID_STATUS_TRANSITION,
        `Order "${order.id}" is ${order.status}; it can be cancelled only while ${allowed.join(', ')}`,
        { status: order.status },
      );
    }
  }

  private async retrieveOrder(orderId: string): Promise<Order & { items: OrderItem[] }> {
    const order = await this.ordersRepository.findById(orderId, { items: true });
    if (!order) throw new NotFoundException(`Order "${orderId}" not found`);
    return order;
  }
}
