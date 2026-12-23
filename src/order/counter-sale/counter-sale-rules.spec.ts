import { BadRequestException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import {
  CASH_TENDERED_TOO_LOW,
  COUNTER_SALE_MAX_LINES,
  counterPayment,
  CounterPaymentMethod,
  counterSaleBuyerProblem,
  counterSaleLinesProblem,
  counterSaleSerialsProblem,
  COUNTER_SALE_SERIALS_NOT_TRACKED,
  COUNTER_SALE_SERIALS_REQUIRED,
  MOBILE_MONEY_REFERENCE_REQUIRED,
  mobileMoneyAttemptReference,
} from './counter-sale-rules';

const d = (value: string) => new Prisma.Decimal(value);

function refusal(call: () => unknown): { status: number; reason?: unknown } {
  try {
    call();
  } catch (error) {
    if (!(error instanceof BadRequestException)) throw error;
    const body = error.getResponse() as { extensions?: { reason?: unknown } };
    return { status: error.getStatus(), reason: body.extensions?.reason };
  }
  throw new Error('expected a refusal');
}

describe('counterSaleLinesProblem', () => {
  it('accepts distinct variants, with or without one serial per unit', () => {
    expect(
      counterSaleLinesProblem([
        { variantId: 'v1', quantity: 2 },
        { variantId: 'v2', quantity: 2, serials: ['A', 'B'] },
      ]),
    ).toBeNull();
  });

  it('refuses no lines, too many lines and a variant on two lines', () => {
    expect(counterSaleLinesProblem([])).toMatch(/at least one line/);
    const many = Array.from({ length: COUNTER_SALE_MAX_LINES + 1 }, (_, i) => ({ variantId: `v${i}`, quantity: 1 }));
    expect(counterSaleLinesProblem(many)).toMatch(/at most 50 lines/);
    expect(
      counterSaleLinesProblem([
        { variantId: 'v1', quantity: 1 },
        { variantId: 'v1', quantity: 2 },
      ]),
    ).toMatch(/on two lines/);
  });

  it('refuses serials that do not name every unit', () => {
    expect(counterSaleLinesProblem([{ variantId: 'v1', quantity: 2, serials: ['A'] }])).toMatch(
      /names 1 serials for 2 units/,
    );
  });
});

describe('counterSaleBuyerProblem', () => {
  it('takes an account or walk-in details, not both', () => {
    expect(counterSaleBuyerProblem({ customerId: 'u1' })).toBeNull();
    expect(counterSaleBuyerProblem({ walkInName: 'Ama', walkInPhone: '+233241234567' })).toBeNull();
    expect(counterSaleBuyerProblem({})).toBeNull();
    expect(counterSaleBuyerProblem({ customerId: 'u1', walkInName: 'Ama' })).toMatch(/not both/);
  });
});

describe('counterPayment', () => {
  const total = d('104.50');

  it('gives change on the cash handed over', () => {
    expect(counterPayment({ method: CounterPaymentMethod.CASH, amountTendered: d('200.00') }, total)).toEqual({
      method: CounterPaymentMethod.CASH,
      amountTendered: d('200.00'),
      change: d('95.50'),
    });
  });

  it('takes exactly the total when no cash amount is given', () => {
    const payment = counterPayment({ method: CounterPaymentMethod.CASH }, total);

    expect(payment).toMatchObject({ amountTendered: total });
    expect(payment.method === CounterPaymentMethod.CASH && payment.change.toFixed(2)).toBe('0.00');
  });

  it('refuses cash that does not cover the total', () => {
    expect(
      refusal(() => counterPayment({ method: CounterPaymentMethod.CASH, amountTendered: d('104.49') }, total)),
    ).toEqual({ status: 400, reason: CASH_TENDERED_TOO_LOW });
  });

  it('keeps the trimmed mobile money reference and requires one', () => {
    expect(
      counterPayment({ method: CounterPaymentMethod.MOBILE_MONEY, mobileMoneyReference: ' 51234567890 ' }, total),
    ).toEqual({ method: CounterPaymentMethod.MOBILE_MONEY, reference: '51234567890' });
    expect(
      refusal(() => counterPayment({ method: CounterPaymentMethod.MOBILE_MONEY, mobileMoneyReference: ' ' }, total)),
    ).toEqual({ status: 400, reason: MOBILE_MONEY_REFERENCE_REQUIRED });
  });

  it('normalises the mobile money reference: no spaces, upper case (UAT-091)', () => {
    const typed = (mobileMoneyReference: string) =>
      counterPayment({ method: CounterPaymentMethod.MOBILE_MONEY, mobileMoneyReference }, total);

    expect(typed(' uat3momo mxtpaf99 ')).toEqual({
      method: CounterPaymentMethod.MOBILE_MONEY,
      reference: 'UAT3MOMOMXTPAF99',
    });
    expect(typed('UAT3MOMOMXTPAF99')).toEqual(typed('\tuat3MOMOmxtpaf99\n'));
  });

  it("refuses the other method's fields", () => {
    expect(() => counterPayment({ method: CounterPaymentMethod.CASH, mobileMoneyReference: 'x' }, total)).toThrow(
      /only for MOBILE_MONEY/,
    );
    expect(() =>
      counterPayment(
        { method: CounterPaymentMethod.MOBILE_MONEY, mobileMoneyReference: 'x', amountTendered: total },
        total,
      ),
    ).toThrow(/only for CASH/);
  });

  it('namespaces the reference stored on the payment attempt', () => {
    expect(mobileMoneyAttemptReference('51234567890')).toBe('momo:51234567890');
  });
});

describe('counterSaleSerialsProblem (UAT-096)', () => {
  const products = new Map([
    ['phone', { productName: 'itel A70', trackSerials: true }],
    ['cable', { productName: 'USB-C cable', trackSerials: false }],
  ]);

  it('names the line and product of a serial-tracked line without serials, in sale terms', () => {
    expect(
      counterSaleSerialsProblem(
        [
          { variantId: 'cable', quantity: 2 },
          { variantId: 'phone', quantity: 1 },
        ],
        products,
      ),
    ).toEqual({
      reason: COUNTER_SALE_SERIALS_REQUIRED,
      message: 'Line 2 (itel A70) needs 1 serial: scan them before the sale',
    });
    expect(counterSaleSerialsProblem([{ variantId: 'phone', quantity: 3, serials: [] }], products)?.message).toBe(
      'Line 1 (itel A70) needs 3 serials, one per unit: scan them before the sale',
    );
  });

  it('refuses serials on a line that is not serial-tracked', () => {
    expect(counterSaleSerialsProblem([{ variantId: 'cable', quantity: 1, serials: ['X1'] }], products)).toEqual({
      reason: COUNTER_SALE_SERIALS_NOT_TRACKED,
      message: 'Line 1 (USB-C cable) is not serial-tracked: sell it without serials',
    });
  });

  it('passes lines that are right and leaves unknown variants to pricing', () => {
    expect(
      counterSaleSerialsProblem(
        [
          { variantId: 'phone', quantity: 1, serials: ['356938035643809'] },
          { variantId: 'cable', quantity: 2 },
          { variantId: 'unknown', quantity: 1 },
        ],
        products,
      ),
    ).toBeNull();
  });
});
