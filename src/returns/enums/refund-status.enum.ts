import { registerEnumType } from '@nestjs/graphql';

export enum RefundStatusEnum {
  PENDING = 'PENDING',
  SENDING = 'SENDING',
  PROCESSED = 'PROCESSED',
  FAILED = 'FAILED',
}

registerEnumType(RefundStatusEnum, {
  name: 'RefundStatusEnum',
  valuesMap: {
    PENDING: { description: 'Recorded, not yet sent to the provider' },
    SENDING: {
      description:
        'Sent; the provider has not reported the money back yet (providerStatus says where it stands). With a ' +
        'providerRef it settles by webhook or the payment sweep; without one the send lost its answer: check Paystack ' +
        'and settle it with settleRefund, never resend',
    },
    PROCESSED: { description: 'The provider reported the money back with the customer (or cash was handed back)' },
    FAILED: { description: 'Refused or failed at the provider; nothing was refunded and it can be sent again' },
  },
});
