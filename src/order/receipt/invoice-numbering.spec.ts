import { Prisma } from '../../generated/prisma/client';
import { invoiceNumberingFor } from './invoice-numbering';

type Attempt = { status: string; reviewReason: string | null; deleted: boolean; intent: { orderId: string } };
type Refund = {
  status: string;
  creditNoteNumber: number | null;
  attempt: { reviewReason: string | null; deleted: boolean; intent: { order: { invoiceNumber: number | null } } };
};

/** A MySQL transaction holding one attempt or refund, an order with `invoiceNumber` and the store's next number 7. */
function fakeDb(rows: { attempt?: Attempt; refund?: Refund; invoiceNumber?: number | null }) {
  const statements: string[] = [];
  const values: unknown[][] = [];
  const record = (sql: Prisma.Sql) => {
    statements.push(sql.sql.replace(/\s+/g, ' ').trim());
    values.push(sql.values);
  };
  const db: Record<string, unknown> = {
    paymentAttempt: { findUnique: jest.fn(async () => rows.attempt ?? null) },
    refund: { findUnique: jest.fn(async () => rows.refund ?? null) },
    $queryRaw: jest.fn(async (sql: Prisma.Sql) => {
      record(sql);
      if (sql.sql.includes('FROM "Order"')) return [{ invoiceNumber: rows.invoiceNumber ?? null }];
      return [{ nextNumber: 8 }];
    }),
    $executeRaw: jest.fn(async (sql: Prisma.Sql) => {
      record(sql);
      return 1;
    }),
  };
  db.$transaction = jest.fn(async (work: (tx: unknown) => unknown) => work(db));
  return { db: db as never as Prisma.TransactionClient, statements, values, fake: db as Record<string, any> };
}

const accepted: Attempt = { status: 'CAPTURED', reviewReason: null, deleted: false, intent: { orderId: 'o1' } };

describe('InvoiceNumbers on PostgreSQL', () => {
  const numbering = invoiceNumberingFor('postgresql');
  // Any query would fail: the triggers take the numbers.
  const db = {} as Prisma.TransactionClient;

  it('leaves the numbers to the triggers', async () => {
    await expect(numbering.numberInvoice(db, 'a1')).resolves.toBeUndefined();
    await expect(numbering.issueCreditNote(db, 'r1', new Date())).resolves.toBeUndefined();
    const write = jest.fn(async () => 'written');
    await expect(numbering.writeAttempt(db, 'a1', write)).resolves.toBe('written');
    expect(write).toHaveBeenCalledWith(db);
  });
});

describe('InvoiceNumbers on MySQL', () => {
  const numbering = invoiceNumberingFor('mysql');

  it("gives an accepted attempt's order the store's next invoice number, the order row locked first", async () => {
    const { db, statements, values } = fakeDb({ attempt: accepted });

    await numbering.numberInvoice(db, 'a1');

    expect(statements).toEqual([
      'SELECT "invoiceNumber" FROM "Order" WHERE "id" = ? FOR UPDATE',
      'UPDATE "Store" SET "nextInvoiceNumber" = "nextInvoiceNumber" + 1 WHERE "singleton"',
      'SELECT "nextInvoiceNumber" AS "nextNumber" FROM "Store" WHERE "singleton"',
      'UPDATE "Order" SET "invoiceNumber" = ? WHERE "id" = ?',
    ]);
    expect(values[3]).toEqual([7, 'o1']);
  });

  it.each([
    ['not captured', { ...accepted, status: 'PENDING' }],
    ['under review', { ...accepted, reviewReason: 'AMOUNT_MISMATCH' }],
    ['deleted', { ...accepted, deleted: true }],
  ])('numbers nothing for an attempt %s', async (_case, attempt) => {
    const { db, statements } = fakeDb({ attempt });

    await numbering.numberInvoice(db, 'a1');

    expect(statements).toEqual([]);
  });

  it('keeps the number of an order that has one', async () => {
    const { db, statements } = fakeDb({ attempt: accepted, invoiceNumber: 3 });

    await numbering.numberInvoice(db, 'a1');

    expect(statements).toEqual(['SELECT "invoiceNumber" FROM "Order" WHERE "id" = ? FOR UPDATE']);
  });

  it('numbers after the write, in its transaction', async () => {
    const { db, fake } = fakeDb({ attempt: accepted });
    const write = jest.fn(async () => 'restored');

    await expect(numbering.writeAttempt(db, 'a1', write)).resolves.toBe('restored');

    expect(fake.$transaction).toHaveBeenCalledTimes(1);
    expect(write.mock.invocationCallOrder[0]).toBeLessThan(fake.paymentAttempt.findUnique.mock.invocationCallOrder[0]);
  });

  const processed: Refund = {
    status: 'PROCESSED',
    creditNoteNumber: null,
    attempt: { reviewReason: null, deleted: false, intent: { order: { invoiceNumber: 12 } } },
  };

  it("issues the store's next credit note for a processed refund of an invoiced order", async () => {
    const { db, statements, values } = fakeDb({ refund: processed });
    const issuedAt = new Date('2026-12-29T10:00:00Z');

    await numbering.issueCreditNote(db, 'r1', issuedAt);

    expect(statements).toEqual([
      'UPDATE "Store" SET "nextCreditNoteNumber" = "nextCreditNoteNumber" + 1 WHERE "singleton"',
      'SELECT "nextCreditNoteNumber" AS "nextNumber" FROM "Store" WHERE "singleton"',
      'UPDATE "Refund" SET "creditNoteNumber" = ?, "creditNoteIssuedAt" = ? WHERE "id" = ? AND "creditNoteNumber" IS NULL',
    ]);
    expect(values[2]).toEqual([7, issuedAt, 'r1']);
  });

  it.each([
    ['not processed', { ...processed, status: 'SENDING' }],
    ['numbered already', { ...processed, creditNoteNumber: 4 }],
    [
      'of an order without an invoice',
      { ...processed, attempt: { ...processed.attempt, intent: { order: { invoiceNumber: null } } } },
    ],
    [
      'of an attempt under review',
      { ...processed, attempt: { ...processed.attempt, reviewReason: 'ORDER_NOT_PAYABLE' } },
    ],
  ])('issues no credit note for a refund %s', async (_case, refund) => {
    const { db, statements } = fakeDb({ refund });

    await numbering.issueCreditNote(db, 'r1', new Date());

    expect(statements).toEqual([]);
  });
});
