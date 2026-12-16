import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, SupportMessage, SupportMessageAuthor, SupportThreadStatus } from '../generated/prisma/client';
import { AuditService } from '../commons/audit.service';
import { OutboxService } from '../outbox/outbox.service';
import { ContentPageArgs } from '../review/dto/review-list.args';
import {
  hasUnreadReply,
  nextSupportThreadStatus,
  staffDisplayName,
  SUPPORT_THREAD_CLOSED,
  SupportThreadAction,
  SupportThreadRefusal,
} from './support-thread-status';
import { SupportThread } from './support-thread.entity';
import {
  OpenSupportThreadInput,
  SupportMessageInput,
  SupportMessagesArgs,
  SupportThreadsArgs,
} from './support-threads.inputs';
import { SupportThreadRow, SupportThreadsRepository } from './support-threads.repository';

type Tx = Prisma.TransactionClient;

/** A thread as the resolvers return it; the customer profile and the messages are resolved per field. */
export type SupportThreadView = Omit<SupportThread, 'customer' | 'messages'>;

function toView({ order, ...thread }: SupportThreadRow): SupportThreadView {
  return { ...thread, orderNumber: order?.orderNumber ?? null, hasUnreadReply: hasUnreadReply(thread) };
}

function notFound(threadId: string): NotFoundException {
  return new NotFoundException(`Support thread "${threadId}" not found`);
}

function refused(threadId: string, refusal: SupportThreadRefusal): ConflictException {
  return new ConflictException({
    message: `Support thread "${threadId}" ${refusal === SUPPORT_THREAD_CLOSED ? 'is closed' : 'is not closed'}`,
    extensions: { reason: refusal },
  });
}

/** Customers' conversations with the store (P10-K.4): customers write about their orders or in general, staff reply. */
@Injectable()
export class SupportThreadsService {
  constructor(
    private readonly repository: SupportThreadsRepository,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  /** Opens a thread with its first message; an order must be the customer's own (else NOT_FOUND). */
  async open(customerId: string, input: OpenSupportThreadInput): Promise<SupportThreadView> {
    const orderId = input.orderId ?? null;
    if (orderId && !(await this.repository.isCustomersOrder(orderId, customerId))) {
      throw new NotFoundException(`Order "${orderId}" not found`);
    }
    return this.repository.transaction(async (tx) => {
      const now = new Date();
      const thread = await this.repository.createThread(tx, { customerId, orderId, subject: input.subject, at: now });
      await this.repository.addMessage(tx, {
        threadId: thread.id,
        authorType: SupportMessageAuthor.CUSTOMER,
        body: input.body,
        createdAt: now,
      });
      return toView(thread);
    });
  }

  /** The customer writes again; this (re)opens the thread for staff. */
  sendCustomerMessage(customerId: string, input: SupportMessageInput): Promise<SupportThreadView> {
    return this.repository.transaction(async (tx) => {
      const current = await this.lockOwn(tx, customerId, input.threadId);
      const status = this.next(current.id, current.status, 'CUSTOMER_MESSAGE');
      const now = new Date();
      await this.repository.addMessage(tx, {
        threadId: current.id,
        authorType: SupportMessageAuthor.CUSTOMER,
        body: input.body,
        createdAt: now,
      });
      return toView(
        await this.repository.update(tx, current.id, {
          status,
          closedAt: null,
          lastCustomerMessageAt: now,
          customerReadAt: now,
        }),
      );
    });
  }

  closeByCustomer(customerId: string, threadId: string): Promise<SupportThreadView> {
    return this.repository.transaction(async (tx) => {
      const current = await this.lockOwn(tx, customerId, threadId);
      const status = this.next(current.id, current.status, 'CLOSE');
      return toView(await this.repository.update(tx, current.id, { status, closedAt: new Date() }));
    });
  }

  async markRead(customerId: string, threadId: string): Promise<SupportThreadView> {
    if ((await this.repository.markRead(customerId, threadId, new Date())) === 0) throw notFound(threadId);
    return this.getCustomerThread(customerId, threadId);
  }

  async getCustomerThread(customerId: string, threadId: string): Promise<SupportThreadView> {
    const thread = await this.repository.findById(threadId);
    if (thread?.customerId !== customerId) throw notFound(threadId);
    return toView(thread);
  }

  async getCustomerThreads(customerId: string, page: ContentPageArgs): Promise<SupportThreadView[]> {
    return (await this.repository.findByCustomer(customerId, page.first, page.after)).map(toView);
  }

  async getQueue(args: SupportThreadsArgs): Promise<SupportThreadView[]> {
    return (await this.repository.findQueue(args.status, args.orderId, args.first, args.after)).map(toView);
  }

  async getThread(threadId: string): Promise<SupportThreadView> {
    const thread = await this.repository.findById(threadId);
    if (!thread) throw notFound(threadId);
    return toView(thread);
  }

  getMessages(threadId: string, args: SupportMessagesArgs): Promise<SupportMessage[]> {
    return this.repository.findMessages(threadId, args.first, args.after);
  }

  /**
   * A staff reply (audited without its text): the thread waits for the customer, who is emailed and gets a feed entry
   * (support.thread_replied.v1). The customer sees the staff member's first name only.
   */
  reply(staffId: string, input: SupportMessageInput): Promise<SupportThreadView> {
    return this.repository.transaction(async (tx) => {
      const current = await this.lockAny(tx, input.threadId);
      const status = this.next(current.id, current.status, 'STAFF_REPLY');
      const now = new Date();
      const displayName = staffDisplayName(
        await this.repository.staffName(tx, staffId),
        await this.repository.storeName(tx),
      );
      const message = await this.repository.addMessage(tx, {
        threadId: current.id,
        authorType: SupportMessageAuthor.STAFF,
        staffId,
        staffDisplayName: displayName,
        body: input.body,
        createdAt: now,
      });
      const thread = await this.repository.update(tx, current.id, { status, lastStaffMessageAt: now });
      await this.audit.log(
        {
          entity: 'SupportThread',
          entityId: current.id,
          action: 'UPDATE',
          userId: staffId,
          details: { reply: message.id, status: { from: current.status, to: status } },
        },
        tx,
      );
      await this.outbox.record(tx, {
        type: 'support.thread_replied.v1',
        aggregateId: current.id,
        payload: { threadId: current.id, messageId: message.id },
      });
      return toView(thread);
    });
  }

  close(staffId: string, threadId: string): Promise<SupportThreadView> {
    return this.moveByStaff(staffId, threadId, 'CLOSE');
  }

  reopen(staffId: string, threadId: string): Promise<SupportThreadView> {
    return this.moveByStaff(staffId, threadId, 'REOPEN');
  }

  private moveByStaff(staffId: string, threadId: string, action: 'CLOSE' | 'REOPEN'): Promise<SupportThreadView> {
    return this.repository.transaction(async (tx) => {
      const current = await this.lockAny(tx, threadId);
      const status = this.next(current.id, current.status, action);
      const thread = await this.repository.update(tx, current.id, {
        status,
        closedAt: status === SupportThreadStatus.CLOSED ? new Date() : null,
      });
      await this.audit.log(
        {
          entity: 'SupportThread',
          entityId: current.id,
          action: 'STATUS_CHANGE',
          userId: staffId,
          details: { from: current.status, to: status },
        },
        tx,
      );
      return toView(thread);
    });
  }

  private next(threadId: string, status: SupportThreadStatus, action: SupportThreadAction): SupportThreadStatus {
    const next = nextSupportThreadStatus(status, action);
    if ('refusal' in next) throw refused(threadId, next.refusal);
    return next.status;
  }

  private async lockAny(tx: Tx, threadId: string): Promise<SupportThreadRow> {
    const thread = await this.repository.lock(tx, threadId);
    if (!thread) throw notFound(threadId);
    return thread;
  }

  /** Another customer's thread is NOT_FOUND, never FORBIDDEN, so ids reveal nothing. */
  private async lockOwn(tx: Tx, customerId: string, threadId: string): Promise<SupportThreadRow> {
    const thread = await this.repository.lock(tx, threadId);
    if (thread?.customerId !== customerId) throw notFound(threadId);
    return thread;
  }
}
