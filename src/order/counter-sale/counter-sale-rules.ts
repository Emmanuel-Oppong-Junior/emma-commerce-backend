import { BadRequestException } from '@nestjs/common';
import { badRequest } from '../../commons/refusals';
import { Prisma } from '../../generated/prisma/client';

/** How the customer at the counter pays (P10-W.1): cash into the till, or mobile money to the shop's merchant number. */
export enum CounterPaymentMethod {
  CASH = 'CASH',
  MOBILE_MONEY = 'MOBILE_MONEY',
}

/** The same cap as a cart. */
export const COUNTER_SALE_MAX_LINES = 50;

/** `extensions.reason` when the cash handed over is less than the total. */
export const CASH_TENDERED_TOO_LOW = 'CASH_TENDERED_TOO_LOW';
/** `extensions.reason` when a mobile money sale has no transaction reference. */
export const MOBILE_MONEY_REFERENCE_REQUIRED = 'MOBILE_MONEY_REFERENCE_REQUIRED';
/** `extensions.reason` when that mobile money transaction is already recorded for another sale. */
export const MOBILE_MONEY_REFERENCE_USED = 'MOBILE_MONEY_REFERENCE_USED';

export interface CounterSaleLine {
  variantId: string;
  quantity: number;
  /** Serial-tracked variants: one serial per unit sold. */
  serials?: string[];
}

export interface CounterSaleBuyer {
  customerId?: string;
  walkInName?: string;
  walkInPhone?: string;
}

/** What is wrong with the lines of a counter sale, or null. Each variant goes on one line, as in a cart. */
export function counterSaleLinesProblem(lines: readonly CounterSaleLine[]): string | null {
  if (lines.length === 0) return 'A counter sale needs at least one line';
  if (lines.length > COUNTER_SALE_MAX_LINES) {
    return `A counter sale has at most ${COUNTER_SALE_MAX_LINES} lines, got ${lines.length}`;
  }
  const seen = new Set<string>();
  for (const line of lines) {
    if (seen.has(line.variantId)) {
      return `Variant "${line.variantId}" is on two lines: put its whole quantity on one line`;
    }
    seen.add(line.variantId);
    if (line.serials && line.serials.length > 0 && line.serials.length !== line.quantity) {
      return `The line of variant "${line.variantId}" names ${line.serials.length} serials for ${line.quantity} units`;
    }
  }
  return null;
}

/** A sale is for an account (customerId) or a walk-in (an optional name and phone), never both. */
export function counterSaleBuyerProblem(buyer: CounterSaleBuyer): string | null {
  if (buyer.customerId && (buyer.walkInName || buyer.walkInPhone)) {
    return 'Give either customerId or the walk-in name and phone, not both: an account sale uses the account details';
  }
  return null;
}

export type CounterPayment =
  | { method: CounterPaymentMethod.CASH; amountTendered: Prisma.Decimal; change: Prisma.Decimal }
  | { method: CounterPaymentMethod.MOBILE_MONEY; reference: string };

/**
 * The payment taken for `grandTotal`. Cash: the amount handed over (default exactly the total) must cover it, and the
 * change is the difference. Mobile money: the payer's transaction reference from the shop's merchant wallet is
 * required; there is nothing tendered and no change. BAD_REQUEST otherwise.
 */
export function counterPayment(
  input: { method: CounterPaymentMethod; amountTendered?: Prisma.Decimal; mobileMoneyReference?: string },
  grandTotal: Prisma.Decimal,
): CounterPayment {
  if (input.method === CounterPaymentMethod.CASH) {
    if (input.mobileMoneyReference !== undefined) {
      throw badRequest('PAYMENT_FIELD_NOT_ALLOWED', 'mobileMoneyReference is only for MOBILE_MONEY sales', {
        fields: ['mobileMoneyReference'],
      });
    }
    const amountTendered = input.amountTendered ?? grandTotal;
    if (amountTendered.lt(grandTotal)) {
      throw new BadRequestException({
        message: `The cash tendered (${amountTendered.toFixed(2)}) is less than the total (${grandTotal.toFixed(2)})`,
        extensions: { reason: CASH_TENDERED_TOO_LOW },
      });
    }
    return { method: input.method, amountTendered, change: amountTendered.sub(grandTotal) };
  }
  if (input.amountTendered !== undefined) {
    throw badRequest('PAYMENT_FIELD_NOT_ALLOWED', 'amountTendered is only for CASH sales', {
      fields: ['amountTendered'],
    });
  }
  const reference = normaliseMobileMoneyReference(input.mobileMoneyReference ?? '');
  if (reference === '') {
    throw new BadRequestException({
      message: "A MOBILE_MONEY sale needs the payer's transaction reference (mobileMoneyReference)",
      extensions: { reason: MOBILE_MONEY_REFERENCE_REQUIRED },
    });
  }
  return { method: input.method, reference };
}

/** Whitespace removed, upper case: one wallet transaction has one form however it is typed (UAT-091). */
export function normaliseMobileMoneyReference(reference: string): string {
  return reference.replace(/\s+/g, '').toUpperCase();
}

/** How a counter sale's mobile money reference is stored on its payment attempt (attempt references are unique). */
export function mobileMoneyAttemptReference(reference: string): string {
  return `momo:${reference}`;
}
