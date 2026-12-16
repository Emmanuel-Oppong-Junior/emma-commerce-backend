import { Test } from '@nestjs/testing';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { AuditService } from '../commons/audit.service';
import { OutboxService } from '../outbox/outbox.service';
import { SupportThreadRow, SupportThreadsRepository } from './support-threads.repository';
import { SupportThreadsService } from './support-threads.service';

describe('SupportThreadsService', () => {
  let service: SupportThreadsService;
  const tx = { tx: true };
  const repo = {
    transaction: jest.fn(),
    isCustomersOrder: jest.fn(),
    storeName: jest.fn(),
    staffName: jest.fn(),
    createThread: jest.fn(),
    addMessage: jest.fn(),
    findById: jest.fn(),
    lock: jest.fn(),
    update: jest.fn(),
    markRead: jest.fn(),
    findByCustomer: jest.fn(),
    findQueue: jest.fn(),
    findMessages: jest.fn(),
  };
  const audit = { log: jest.fn() };
  const outbox = { record: jest.fn() };

  const thread = (overrides: Partial<SupportThreadRow> = {}): SupportThreadRow => ({
    id: 't1',
    customerId: 'customer',
    orderId: 'o1',
    order: { orderNumber: 10170 },
    subject: 'Where is my order?',
    status: 'OPEN',
    lastCustomerMessageAt: new Date('2026-12-15T10:00:00Z'),
    lastStaffMessageAt: null,
    customerReadAt: null,
    closedAt: null,
    createdAt: new Date('2026-12-15T10:00:00Z'),
    updatedAt: new Date('2026-12-15T10:00:00Z'),
    ...overrides,
  });

  beforeEach(async () => {
    jest.resetAllMocks();
    repo.transaction.mockImplementation((work: (client: unknown) => unknown) => work(tx));
    repo.update.mockImplementation((_tx: unknown, id: string, data: Partial<SupportThreadRow>) =>
      Promise.resolve(thread({ id, ...data })),
    );
    const module = await Test.createTestingModule({
      providers: [
        SupportThreadsService,
        { provide: SupportThreadsRepository, useValue: repo },
        { provide: AuditService, useValue: audit },
        { provide: OutboxService, useValue: outbox },
      ],
    }).compile();
    service = module.get(SupportThreadsService);
  });

  it("opens a thread about the customer's own order with its first message", async () => {
    repo.isCustomersOrder.mockResolvedValue(true);
    repo.createThread.mockResolvedValue(thread());

    const opened = await service.open('customer', { orderId: 'o1', subject: 'Where is my order?', body: 'Hello' });

    expect(repo.isCustomersOrder).toHaveBeenCalledWith('o1', 'customer');
    expect(repo.addMessage).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ threadId: 't1', authorType: 'CUSTOMER' }),
    );
    expect(opened).toMatchObject({ id: 't1', orderNumber: 10170, hasUnreadReply: false });
  });

  it("refuses another customer's order as NOT_FOUND", async () => {
    repo.isCustomersOrder.mockResolvedValue(false);

    await expect(service.open('customer', { orderId: 'other', subject: 'Hi there', body: 'Hello' })).rejects.toThrow(
      NotFoundException,
    );
    expect(repo.createThread).not.toHaveBeenCalled();
  });

  it("answers another customer's thread as NOT_FOUND and writes nothing", async () => {
    repo.lock.mockResolvedValue(thread({ customerId: 'someone-else' }));

    await expect(service.sendCustomerMessage('customer', { threadId: 't1', body: 'Hi' })).rejects.toThrow(
      NotFoundException,
    );
    await expect(service.closeByCustomer('customer', 't1')).rejects.toThrow(NotFoundException);
    expect(repo.addMessage).not.toHaveBeenCalled();
  });

  it('reopens a closed thread when the customer writes again', async () => {
    repo.lock.mockResolvedValue(thread({ status: 'CLOSED', closedAt: new Date() }));

    const result = await service.sendCustomerMessage('customer', { threadId: 't1', body: 'Still broken' });

    expect(repo.update).toHaveBeenCalledWith(
      tx,
      't1',
      expect.objectContaining({ status: 'OPEN', closedAt: null, lastCustomerMessageAt: expect.any(Date) }),
    );
    expect(result.status).toBe('OPEN');
  });

  it('records a staff reply with its audit row and outbox event in the same transaction, never the text', async () => {
    repo.lock.mockResolvedValue(thread());
    repo.staffName.mockResolvedValue('Ama Serwaa Mensah');
    repo.storeName.mockResolvedValue('Emma Electronics');
    repo.addMessage.mockResolvedValue({ id: 'm2' });

    const result = await service.reply('staff1', { threadId: 't1', body: 'It ships today.' });

    expect(repo.addMessage).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ authorType: 'STAFF', staffId: 'staff1', staffDisplayName: 'Ama' }),
    );
    expect(repo.update).toHaveBeenCalledWith(
      tx,
      't1',
      expect.objectContaining({ status: 'AWAITING_CUSTOMER', lastStaffMessageAt: expect.any(Date) }),
    );
    expect(audit.log).toHaveBeenCalledWith(
      {
        entity: 'SupportThread',
        entityId: 't1',
        action: 'UPDATE',
        userId: 'staff1',
        details: { reply: 'm2', status: { from: 'OPEN', to: 'AWAITING_CUSTOMER' } },
      },
      tx,
    );
    expect(JSON.stringify(audit.log.mock.calls)).not.toContain('It ships today.');
    expect(outbox.record).toHaveBeenCalledWith(tx, {
      type: 'support.thread_replied.v1',
      aggregateId: 't1',
      payload: { threadId: 't1', messageId: 'm2' },
    });
    expect(result.status).toBe('AWAITING_CUSTOMER');
  });

  it('refuses a staff reply on a closed thread with SUPPORT_THREAD_CLOSED', async () => {
    repo.lock.mockResolvedValue(thread({ status: 'CLOSED', closedAt: new Date() }));

    await expect(service.reply('staff1', { threadId: 't1', body: 'Hi' })).rejects.toMatchObject({
      response: { extensions: { reason: 'SUPPORT_THREAD_CLOSED' } },
    });
    expect(repo.addMessage).not.toHaveBeenCalled();
    expect(outbox.record).not.toHaveBeenCalled();
  });

  it('closes and reopens with a STATUS_CHANGE audit row each', async () => {
    repo.lock.mockResolvedValueOnce(thread({ status: 'AWAITING_CUSTOMER' }));
    const closed = await service.close('staff1', 't1');
    repo.lock.mockResolvedValueOnce(thread({ status: 'CLOSED', closedAt: new Date() }));
    const reopened = await service.reopen('staff1', 't1');

    expect(closed).toMatchObject({ status: 'CLOSED', closedAt: expect.any(Date) });
    expect(reopened).toMatchObject({ status: 'OPEN', closedAt: null });
    expect(audit.log.mock.calls.map(([entry, client]) => [entry.action, entry.details, client])).toEqual([
      ['STATUS_CHANGE', { from: 'AWAITING_CUSTOMER', to: 'CLOSED' }, tx],
      ['STATUS_CHANGE', { from: 'CLOSED', to: 'OPEN' }, tx],
    ]);
  });

  it('refuses reopening a thread that is not closed', async () => {
    repo.lock.mockResolvedValue(thread());

    await expect(service.reopen('staff1', 't1')).rejects.toThrow(ConflictException);
    expect(audit.log).not.toHaveBeenCalled();
  });

  it("marks only the customer's own thread read", async () => {
    repo.markRead.mockResolvedValue(0);

    await expect(service.markRead('customer', 't1')).rejects.toThrow(NotFoundException);
  });
});
