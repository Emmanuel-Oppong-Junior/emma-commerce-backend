import { Injectable } from '@nestjs/common';
import { Prisma, SupportMessage, SupportThreadStatus } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

type Tx = Prisma.TransactionClient;

const WITH_ORDER_NUMBER = { order: { select: { orderNumber: true } } } satisfies Prisma.SupportThreadInclude;

export type SupportThreadRow = Prisma.SupportThreadGetPayload<{ include: typeof WITH_ORDER_NUMBER }>;

const page = (first: number, after?: string | null): { take: number; skip?: number; cursor?: { id: string } } =>
  after ? { take: first, skip: 1, cursor: { id: after } } : { take: first };

/** The staff queue order per status: who has waited longest comes first; closed threads latest first. */
const QUEUE_ORDER: Record<SupportThreadStatus, Prisma.SupportThreadOrderByWithRelationInput[]> = {
  OPEN: [{ lastCustomerMessageAt: 'asc' }, { id: 'asc' }],
  AWAITING_CUSTOMER: [{ lastStaffMessageAt: 'asc' }, { id: 'asc' }],
  CLOSED: [{ closedAt: 'desc' }, { id: 'desc' }],
};

@Injectable()
export class SupportThreadsRepository {
  constructor(private readonly prisma: PrismaService) {}

  transaction<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(work);
  }

  async isCustomersOrder(orderId: string, customerId: string): Promise<boolean> {
    return (await this.prisma.order.count({ where: { id: orderId, userId: customerId } })) > 0;
  }

  async storeName(tx: Tx): Promise<string> {
    return (await tx.store.findFirst({ select: { tradingName: true } }))?.tradingName ?? '';
  }

  async staffName(tx: Tx, staffId: string): Promise<string | null> {
    return (await tx.user.findUnique({ where: { id: staffId }, select: { name: true } }))?.name ?? null;
  }

  createThread(
    tx: Tx,
    data: { customerId: string; orderId: string | null; subject: string; at: Date },
  ): Promise<SupportThreadRow> {
    return tx.supportThread.create({
      data: {
        customerId: data.customerId,
        orderId: data.orderId,
        subject: data.subject,
        lastCustomerMessageAt: data.at,
      },
      include: WITH_ORDER_NUMBER,
    });
  }

  addMessage(tx: Tx, data: Prisma.SupportMessageUncheckedCreateInput): Promise<SupportMessage> {
    return tx.supportMessage.create({ data });
  }

  findById(threadId: string, tx: Tx = this.prisma): Promise<SupportThreadRow | null> {
    return tx.supportThread.findUnique({ where: { id: threadId }, include: WITH_ORDER_NUMBER });
  }

  /** Locks the thread row and returns it. */
  async lock(tx: Tx, threadId: string): Promise<SupportThreadRow | null> {
    await tx.$queryRaw`SELECT 1 FROM "SupportThread" WHERE "id" = ${threadId} FOR UPDATE`;
    return this.findById(threadId, tx);
  }

  update(tx: Tx, threadId: string, data: Prisma.SupportThreadUncheckedUpdateInput): Promise<SupportThreadRow> {
    return tx.supportThread.update({ where: { id: threadId }, data, include: WITH_ORDER_NUMBER });
  }

  markRead(customerId: string, threadId: string, at: Date): Promise<number> {
    return this.prisma.supportThread
      .updateMany({ where: { id: threadId, customerId }, data: { customerReadAt: at } })
      .then((result) => result.count);
  }

  findByCustomer(customerId: string, first: number, after?: string | null): Promise<SupportThreadRow[]> {
    return this.prisma.supportThread.findMany({
      where: { customerId },
      include: WITH_ORDER_NUMBER,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      ...page(first, after),
    });
  }

  findQueue(
    status: SupportThreadStatus,
    orderId: string | undefined,
    first: number,
    after?: string | null,
  ): Promise<SupportThreadRow[]> {
    return this.prisma.supportThread.findMany({
      where: { status, ...(orderId && { orderId }) },
      include: WITH_ORDER_NUMBER,
      orderBy: QUEUE_ORDER[status],
      ...page(first, after),
    });
  }

  findMessages(threadId: string, first: number, after?: string | null): Promise<SupportMessage[]> {
    return this.prisma.supportMessage.findMany({
      where: { threadId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      ...page(first, after),
    });
  }
}
