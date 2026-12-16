import { BadRequestException } from '@nestjs/common';
import {
  isPaystackRefundEvent,
  parsePaystackRefundEvent,
  paystackRefundState,
  toProviderRefund,
} from './paystack-refund';
import { ProviderRefundState } from './refund-notice';

// The shape of the refund.processed webhook this integration received (customer and notes left out).
const processed = {
  id: '19642845',
  amount: 5900,
  domain: 'test',
  status: 'processed',
  currency: 'GHS',
  reference: '01a278df-ffff-76fe-b089-9bd81f371c62',
  integration: 2158636,
  refund_reference: null,
  transaction_reference: 'order1-1797324060431-e5001da7',
};

describe('paystackRefundState', () => {
  it.each([
    ['processed', ProviderRefundState.PROCESSED],
    ['failed', ProviderRefundState.FAILED],
    ['pending', ProviderRefundState.PENDING],
    ['processing', ProviderRefundState.PENDING],
    ['needs-attention', ProviderRefundState.PENDING],
    ['unknown', ProviderRefundState.PENDING],
  ])('maps "%s" to %s', (status, state) => {
    expect(paystackRefundState(status)).toBe(state);
  });
});

describe('parsePaystackRefundEvent', () => {
  it('reads the refund id, our transaction reference, the amount in cedis and the status', () => {
    expect(parsePaystackRefundEvent('refund.processed', processed)).toEqual({
      providerRefundId: '19642845',
      state: ProviderRefundState.PROCESSED,
      providerStatus: 'processed',
      reference: 'order1-1797324060431-e5001da7',
      amount: '59.00',
      currency: 'GHS',
    });
  });

  it('accepts a numeric id and an amount sent as a numeric string, and falls back to the event for the status', () => {
    const withoutStatus: Record<string, unknown> = { ...processed };
    delete withoutStatus.status;
    const notice = parsePaystackRefundEvent('refund.failed', { ...withoutStatus, id: 42, amount: '10050' });
    expect(notice).toMatchObject({
      providerRefundId: '42',
      amount: '100.50',
      state: ProviderRefundState.FAILED,
      providerStatus: 'failed',
    });
  });

  it.each([
    ['id', { id: '' }],
    ['transaction_reference', { transaction_reference: undefined }],
    ['amount', { amount: -1 }],
    ['currency', { currency: 'cedi' }],
  ])('refuses a webhook without a valid %s', (_field, override) => {
    expect(() => parsePaystackRefundEvent('refund.processed', { ...processed, ...override })).toThrow(
      BadRequestException,
    );
  });
});

describe('isPaystackRefundEvent', () => {
  it.each([
    ['refund.processed', true],
    ['refund.pending', true],
    ['charge.success', false],
    ['charge.dispute.create', false],
  ])('%s -> %s', (event, expected) => {
    expect(isPaystackRefundEvent(event)).toBe(expected);
  });
});

describe('toProviderRefund', () => {
  it('keeps the id and the status word and maps the state', () => {
    expect(toProviderRefund({ id: '7', status: 'pending' })).toEqual({
      providerRefundId: '7',
      state: ProviderRefundState.PENDING,
      providerStatus: 'pending',
    });
  });
});
