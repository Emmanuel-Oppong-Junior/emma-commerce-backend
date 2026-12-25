import { FulfillmentType, OrderStatus, PaymentMethod, Prisma, ShipmentStatus } from '../generated/prisma/client';
import { normaliseGhanaPhone } from '../commons/phone/ghana-phone';
import { caseInsensitive } from '../prisma/dialects/case-insensitive';

/** The staff order search (P10-O.2): every criterion given must match. */
export interface OrderSearch {
  status?: OrderStatus;
  orderNumber?: number;
  /** Any of the order's phones (contact, guest, cash on delivery) or the account's; Ghana numbers in any format. */
  phone?: string;
  /** The order's contact email or the account's, ignoring case. */
  email?: string;
  /** Part of the order's contact name or the account's name, ignoring case. */
  name?: string;
  /** Placed at or after. */
  placedFrom?: Date;
  /** Placed before. */
  placedTo?: Date;
  fulfillmentType?: FulfillmentType;
  paymentMethod?: PaymentMethod;
  /** At least one of the order's shipments is in this status (P11-O.2), e.g. FAILED_DELIVERY to call customers back. */
  shipmentStatus?: ShipmentStatus;
}

export const MIN_NAME_SEARCH_LENGTH = 3;

const PHONE_SEPARATORS = /[\s\-.()]/g;

/** What is wrong with the search, or null. */
export function orderSearchProblem(search: OrderSearch): string | null {
  if (search.placedFrom && search.placedTo && search.placedFrom >= search.placedTo) {
    return 'placedFrom must be before placedTo';
  }
  if (search.name !== undefined && search.name.trim().length < MIN_NAME_SEARCH_LENGTH) {
    return `name must have at least ${MIN_NAME_SEARCH_LENGTH} characters`;
  }
  if (search.phone !== undefined && search.phone.replace(PHONE_SEPARATORS, '') === '') {
    return 'phone must not be empty';
  }
  if (search.email !== undefined && search.email.trim() === '') return 'email must not be empty';
  return null;
}

/**
 * The ways a phone may be stored: accounts, guests and cash-on-delivery orders keep E.164, while an order's contact
 * phone is stored as the customer typed it (any valid format), so a Ghana number is matched in each common form.
 */
export function phoneForms(phone: string): string[] {
  const typed = phone.replace(PHONE_SEPARATORS, '');
  const e164 = normaliseGhanaPhone(typed);
  if (!e164) return [typed];
  const national = e164.slice('+233'.length);
  return [e164, `0${national}`, `233${national}`, `00233${national}`];
}

export function orderSearchWhere(search: OrderSearch): Prisma.OrderWhereInput {
  const conditions: Prisma.OrderWhereInput[] = [{ deleted: false }];
  if (search.status) conditions.push({ status: search.status });
  if (search.orderNumber !== undefined) conditions.push({ orderNumber: search.orderNumber });
  if (search.fulfillmentType) conditions.push({ fulfillmentType: search.fulfillmentType });
  if (search.paymentMethod) conditions.push({ paymentMethod: search.paymentMethod });
  if (search.shipmentStatus) conditions.push({ shipments: { some: { status: search.shipmentStatus } } });
  if (search.placedFrom || search.placedTo) {
    conditions.push({ createdAt: { gte: search.placedFrom, lt: search.placedTo } });
  }
  if (search.phone !== undefined) {
    const forms = phoneForms(search.phone);
    conditions.push({
      OR: [
        { contactPhone: { in: forms } },
        { guestPhone: { in: forms } },
        { codPhone: { in: forms } },
        { user: { is: { phoneNumber: { in: forms } } } },
      ],
    });
  }
  if (search.email !== undefined) {
    const email = search.email.trim().toLowerCase();
    conditions.push({
      OR: [
        { contactEmail: caseInsensitive({ equals: email }) },
        // Account emails are stored lower case.
        { user: { is: { email } } },
      ],
    });
  }
  if (search.name !== undefined) {
    // Prisma passes `contains` to ILIKE unescaped, so % and _ would match anything.
    const name = search.name.trim().replace(/[\\%_]/g, '\\$&');
    conditions.push({
      OR: [
        { contactName: caseInsensitive({ contains: name }) },
        { user: { is: { name: caseInsensitive({ contains: name }) } } },
      ],
    });
  }
  return { AND: conditions };
}
