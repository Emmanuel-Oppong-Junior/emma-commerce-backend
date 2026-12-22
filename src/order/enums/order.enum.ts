import { registerEnumType } from '@nestjs/graphql';

export enum OrderStatusEnum {
  PLACED = 'PLACED',
  CONFIRMED = 'CONFIRMED',
  IN_FULFILMENT = 'IN_FULFILMENT',
  COMPLETED = 'COMPLETED',
  CANCELLED = 'CANCELLED',
  EXPIRED = 'EXPIRED',
  PAYMENT_REVIEW = 'PAYMENT_REVIEW',
}

registerEnumType(OrderStatusEnum, { name: 'OrderStatus' });

export enum ShipmentStatusEnum {
  PENDING = 'PENDING',
  PICKING = 'PICKING',
  PACKED = 'PACKED',
  READY_FOR_PICKUP = 'READY_FOR_PICKUP',
  OUT_FOR_DELIVERY = 'OUT_FOR_DELIVERY',
  DELIVERED = 'DELIVERED',
  FAILED_DELIVERY = 'FAILED_DELIVERY',
  RETURNED = 'RETURNED',
  CANCELLED = 'CANCELLED',
}

registerEnumType(ShipmentStatusEnum, { name: 'ShipmentStatus' });

export enum PaymentIntentStatusEnum {
  PENDING = 'PENDING',
  CAPTURED = 'CAPTURED',
  PARTIALLY_REFUNDED = 'PARTIALLY_REFUNDED',
  REFUNDED = 'REFUNDED',
  FAILED = 'FAILED',
  CANCELLED = 'CANCELLED',
  AWAITING_REFUND = 'AWAITING_REFUND',
}

registerEnumType(PaymentIntentStatusEnum, {
  name: 'OrderPaymentStatus',
  valuesMap: {
    CANCELLED: { description: 'The order closed before it was paid; nothing was charged' },
    AWAITING_REFUND: {
      description:
        'A payment arrived after the order was cancelled or expired: the money was taken and is being refunded ' +
        '(REFUNDED once it is sent)',
    },
  },
});

export enum OrderPaymentMethodEnum {
  ONLINE = 'ONLINE',
  CASH_ON_DELIVERY = 'CASH_ON_DELIVERY',
  IN_STORE = 'IN_STORE',
}

registerEnumType(OrderPaymentMethodEnum, {
  name: 'OrderPaymentMethod',
  valuesMap: { IN_STORE: { description: 'A walk-in sale at the shop counter (recordCounterSale); never at checkout' } },
});

export enum FulfillmentTypeEnum {
  DELIVERY = 'DELIVERY',
  PICKUP = 'PICKUP',
}

registerEnumType(FulfillmentTypeEnum, { name: 'FulfillmentType' });

export enum OrderAdjustmentTypeEnum {
  DISCOUNT = 'DISCOUNT',
  COUPON = 'COUPON',
  LOYALTY_POINTS = 'LOYALTY_POINTS',
}

registerEnumType(OrderAdjustmentTypeEnum, {
  name: 'OrderAdjustmentType',
  valuesMap: {
    LOYALTY_POINTS: { description: 'Loyalty points redeemed at checkout (no promotion: sourceId is null)' },
  },
});

export enum OrderAdjustmentTargetEnum {
  MERCHANDISE = 'MERCHANDISE',
  SHIPPING = 'SHIPPING',
}

registerEnumType(OrderAdjustmentTargetEnum, {
  name: 'OrderAdjustmentTarget',
  description: 'What an order adjustment reduces',
  valuesMap: {
    MERCHANDISE: { description: 'A line (orderItemId set) or the cart; counted in discountTotal' },
    SHIPPING: { description: 'The delivery fee (a free-shipping promotion); already taken off shippingTotal' },
  },
});
