import { PaymentStatus, Prisma, RefundStatus } from '../../generated/prisma/client';
import { BUILD_DIALECT } from '../../prisma/dialects/build-dialect';
import { DatabaseDialect } from '../../prisma/dialects/database-dialect';

type Db = Prisma.TransactionClient;

/**
 * Invoice and credit note numbers (P10-O.5, P11-O.1), taken without gaps from the store's sequences in the
 * transaction that writes the payment or refund. On PostgreSQL the triggers PaymentAttempt_invoice_number and
 * Refund_credit_note_number take them, so these do nothing; on MySQL (ADR-0018 §6) they do the triggers' work, on the
 * caller's transaction (nested in it, or their own when `db` is the client).
 */
export interface InvoiceNumbering {
  /**
   * Call after writing the attempt (its status, review reason or deleted flag): when it is accepted (CAPTURED, not
   * under review, not deleted), the order it pays gets the store's next invoice number unless it has one.
   */
  numberInvoice(db: Db, attemptId: string): Promise<void>;
  /** Runs `write`, a change to the attempt, and numberInvoice in one transaction on MySQL; `write` alone otherwise. */
  writeAttempt<T>(db: Db, attemptId: string, write: (db: Db) => Promise<T>): Promise<T>;
  /**
   * Call after a refund became PROCESSED: when it refunds an accepted attempt of an invoiced order, it gets the store's
   * next credit note number, issued at `issuedAt`, unless it has one.
   */
  issueCreditNote(db: Db, refundId: string, issuedAt: Date): Promise<void>;
}

const postgresNumbering: InvoiceNumbering = {
  numberInvoice: async () => undefined,
  writeAttempt: (db, _attemptId, write) => write(db),
  issueCreditNote: async () => undefined,
};

const mysqlNumbering: InvoiceNumbering = {
  numberInvoice: (db, attemptId) => db.$transaction((tx) => numberInvoice(tx, attemptId)),
  writeAttempt: (db, attemptId, write) =>
    db.$transaction(async (tx) => {
      const written = await write(tx);
      await numberInvoice(tx, attemptId);
      return written;
    }),
  issueCreditNote: (db, refundId, issuedAt) =>
    db.$transaction(async (tx) => {
      const refund = await tx.refund.findUnique({
        where: { id: refundId },
        select: {
          status: true,
          creditNoteNumber: true,
          attempt: {
            select: {
              reviewReason: true,
              deleted: true,
              intent: { select: { order: { select: { invoiceNumber: true } } } },
            },
          },
        },
      });
      if (!refund || refund.status !== RefundStatus.PROCESSED || refund.creditNoteNumber !== null) return;
      const { attempt } = refund;
      if (attempt.reviewReason !== null || attempt.deleted || attempt.intent.order.invoiceNumber === null) return;
      const taken = await takeNumber(tx, 'nextCreditNoteNumber');
      // Raw like the trigger's update, so the refund's updatedAt stays its own.
      await tx.$executeRaw(
        Prisma.sql`UPDATE "Refund" SET "creditNoteNumber" = ${taken}, "creditNoteIssuedAt" = ${issuedAt}
          WHERE "id" = ${refundId} AND "creditNoteNumber" IS NULL`,
      );
    }),
};

async function numberInvoice(tx: Db, attemptId: string): Promise<void> {
  const attempt = await tx.paymentAttempt.findUnique({
    where: { id: attemptId },
    select: { status: true, reviewReason: true, deleted: true, intent: { select: { orderId: true } } },
  });
  if (!attempt || attempt.status !== PaymentStatus.CAPTURED || attempt.reviewReason !== null || attempt.deleted) return;
  const { orderId } = attempt.intent;
  // The order row first, so a second accepted attempt of the order waits and sees the number; then the store row.
  const [order] = await tx.$queryRaw<{ invoiceNumber: number | null }[]>(
    Prisma.sql`SELECT "invoiceNumber" FROM "Order" WHERE "id" = ${orderId} FOR UPDATE`,
  );
  if (!order || order.invoiceNumber !== null) return;
  const taken = await takeNumber(tx, 'nextInvoiceNumber');
  await tx.$executeRaw(Prisma.sql`UPDATE "Order" SET "invoiceNumber" = ${taken} WHERE "id" = ${orderId}`);
}

/** Takes the store's next number of the sequence; the store row stays locked until the transaction ends. */
async function takeNumber(tx: Db, sequence: 'nextInvoiceNumber' | 'nextCreditNoteNumber'): Promise<number> {
  const column = Prisma.raw(`"${sequence}"`);
  await tx.$executeRaw(Prisma.sql`UPDATE "Store" SET ${column} = ${column} + 1 WHERE "singleton"`);
  const [store] = await tx.$queryRaw<{ nextNumber: number }[]>(
    Prisma.sql`SELECT ${column} AS "nextNumber" FROM "Store" WHERE "singleton"`,
  );
  return store.nextNumber - 1;
}

export function invoiceNumberingFor(dialect: DatabaseDialect): InvoiceNumbering {
  return dialect === 'postgresql' ? postgresNumbering : mysqlNumbering;
}

export const InvoiceNumbers = invoiceNumberingFor(BUILD_DIALECT);
