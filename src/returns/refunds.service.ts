import { Injectable, NotFoundException } from '@nestjs/common';
import { badRequest, conflict, Refusal } from '../commons/refusals';
import {
  Prisma,
  Refund,
  RefundLine,
  RefundMethod,
  RefundReason,
  RefundStatus,
  ReturnRequest,
  ReturnStatus,
} from '../generated/prisma/client';
import { AuditService } from '../commons/audit.service';
import { LoggerService } from '../commons/logger.service';
import { assertRefundable, assertWithinCaptured, RefundLedger } from './refund-cap';
import { PaymentProviderRegistry } from '../payment/providers/payment-provider.registry';
import { ProviderCredentialsRejected, ProviderRequestRejected } from '../payment/providers/payment-provider.port';
import {
  RecordedRefund,
  RefundOfOrder,
  RefundRepository,
  RefundWithOrderLines,
  staffRefundKey,
} from './refund.repository';
import { staffRefundNote } from './refund-reason';
import { ProviderRefund, ProviderRefundState, RefundNotice } from '../payment/refund-notice';
import { describeErrorForLog } from '../commons/filters/error-classification';

export interface RefundOrderParams {
  orderId: string;
  idempotencyKey: string;
  lines: { orderItemId: string; quantity: number }[];
  shipping: boolean;
  amount: Prisma.Decimal | null;
  reason: RefundReason;
  note?: string | null;
  /** CASH refunds: who hands the cash back (default the caller). */
  paidOutById?: string;
}
import { DisputesService } from '../payment/disputes/disputes.service';

/** The sweep asks the provider about an in-flight refund at most this often (webhooks normally settle it first). */
export const REFUND_RECHECK_MS = 30 * 60 * 1000;
export const REFUND_SWEEP_BATCH = 20;
/** A send whose answer was lost is reported to staff once it has been SENDING this long. */
export const UNKNOWN_OUTCOME_ALERT_MS = 15 * 60 * 1000;

export interface RefundSweepSummary {
  checked: number;
  processed: number;
  failed: number;
  inFlight: number;
  errors: number;
  /** SENDING refunds without a provider id: staff must check the provider and settle them. */
  unknown: number;
}

export interface SettleRefundParams {
  refundId: string;
  outcome: 'PROCESSED' | 'FAILED';
  providerRefundId?: string | null;
  reason: string;
}

type SettlementSource = 'SEND' | 'WEBHOOK' | 'SWEEP' | 'STAFF';

function refundStatusFor(state: ProviderRefundState): RefundStatus {
  if (state === ProviderRefundState.PROCESSED) return RefundStatus.PROCESSED;
  return state === ProviderRefundState.FAILED ? RefundStatus.FAILED : RefundStatus.SENDING;
}

/**
 * Sends refunds through the attempt's payment provider. A refund is claimed (PENDING/FAILED -> SENDING) in a committed
 * transaction before the provider is called, so a repeated or concurrent request finds it SENDING and never calls the
 * provider again.
 */
@Injectable()
export class RefundsService {
  constructor(
    private readonly refundRepository: RefundRepository,
    private readonly providers: PaymentProviderRegistry,
    private readonly auditService: AuditService,
    private readonly logger: LoggerService,
    private readonly disputes: DisputesService,
  ) {}

  async findAll(status?: RefundStatus): Promise<Refund[]> {
    return this.refundRepository.findAll(status);
  }

  async findLines(refundId: string): Promise<RefundLine[]> {
    return this.refundRepository.findLines(refundId);
  }

  async findForOrder(orderId: string): Promise<RefundWithOrderLines[]> {
    return this.refundRepository.findForOrder(orderId);
  }

  async findForAttempt(attemptId: string): Promise<RefundWithOrderLines[]> {
    return this.refundRepository.findForAttempt(attemptId);
  }

  async findForReturn(returnRequestId: string): Promise<RefundWithOrderLines | null> {
    return this.refundRepository.findForReturnWithLines(returnRequestId);
  }

  async findOrderIdOfAttempt(attemptId: string): Promise<string> {
    return this.refundRepository.findOrderIdOfAttempt(attemptId);
  }

  /**
   * The staff work queue (P10-P.3): refunds waiting on staff, oldest first: PENDING (send with processPendingRefund),
   * FAILED (send again) and SENDING ones whose send lost its answer for longer than UNKNOWN_OUTCOME_ALERT_MS (check
   * the provider, then settleRefund).
   */
  async findAwaitingStaff(first: number, now: Date = new Date()): Promise<RefundOfOrder[]> {
    return this.refundRepository.findAwaitingStaff(new Date(now.getTime() - UNKNOWN_OUTCOME_ALERT_MS), first);
  }

  /**
   * Refunds a paid order outside the returns flow: chosen line units, the shipping fee and/or a free amount, priced
   * from what the order stored (planRefund). Money only: nothing is restocked. A repeated idempotency key returns the
   * refund it recorded without sending anything (a PENDING one left by a crash is sent with processPendingRefund).
   * Online payments go back through their provider at once; a cash-on-delivery payment is recorded as cash handed
   * back by staff.
   */
  async refundOrder(params: RefundOrderParams, adminUserId: string): Promise<Refund> {
    const note = staffRefundNote(params.reason, params.note);
    const { refund, replayed } = await this.refundRepository.openForOrder(
      {
        orderId: params.orderId,
        idempotencyKey: staffRefundKey(params.idempotencyKey),
        reason: params.reason,
        note,
        createdById: adminUserId,
        paidOutById: params.paidOutById,
        parts: { lines: params.lines, shipping: params.shipping, amount: params.amount },
      },
      (tx, ledger, plan, method) => this.assertNewRefund(tx, ledger, plan.amount, method),
      (tx, opened) =>
        this.auditService.log(
          {
            entity: 'Refund',
            entityId: opened.id,
            action: opened.method === RefundMethod.CASH ? 'REFUND' : 'CREATE',
            userId: adminUserId,
            details: {
              orderId: params.orderId,
              attemptId: opened.attemptId,
              status: opened.status,
              method: opened.method,
              reason: opened.reason,
              amount: String(opened.amount),
              shippingAmount: String(opened.shippingAmount),
              currency: opened.currency,
              lines: params.lines.map((line) => ({ orderItemId: line.orderItemId, quantity: line.quantity })),
              ...(opened.method === RefundMethod.CASH && { paidOutById: params.paidOutById ?? adminUserId }),
            },
          },
          tx,
        ),
    );
    if (replayed || refund.method === RefundMethod.CASH) return refund;
    const { refund: sent } = await this.send(refund.id, adminUserId);
    return sent;
  }

  /** Sends a PENDING refund (such as an auto-refund queued by payment verification) or resends a FAILED one. */
  async processPendingRefund(refundId: string, adminUserId: string): Promise<Refund> {
    const { refund } = await this.send(refundId, adminUserId);
    return refund;
  }

  /** Opens the refund for an APPROVED return request: the return moves to REFUND_PENDING and a PENDING refund is recorded. */
  async openForReturn(
    returnRequest: ReturnRequest & { refundAmount: Prisma.Decimal },
    attemptId: string,
    adminUserId: string,
  ): Promise<Refund> {
    return this.refundRepository.openForReturn(
      returnRequest,
      attemptId,
      adminUserId,
      (tx, ledger) => this.assertNewRefund(tx, ledger, returnRequest.refundAmount, RefundMethod.PROVIDER),
      (tx, refund) =>
        this.auditService.log(
          {
            entity: 'ReturnRequest',
            entityId: returnRequest.id,
            action: 'STATUS_CHANGE',
            userId: adminUserId,
            details: {
              orderId: returnRequest.orderId,
              from: returnRequest.status,
              to: 'REFUND_PENDING',
              refundId: refund.id,
              amount: String(refund.amount),
            },
          },
          tx,
        ),
    );
  }

  /**
   * Refunds an INSPECTED item-level return: the units received on its lines, priced from what the order stored
   * (planRefund), plus the delivery fee only when staff choose `shipping`. An online payment's refund is recorded
   * (return REFUND_PENDING) and sent through its provider at once; a cash-on-delivery payment's is recorded as cash
   * handed back (return REFUNDED). A return already REFUND_PENDING resends its refund if it was never sent or was
   * refused. Returns the refund.
   */
  async refundReturnLines(
    returnRequest: ReturnRequest,
    params: { shipping: boolean; note: string | null; paidOutById?: string },
    adminUserId: string,
  ): Promise<Refund> {
    if (returnRequest.status === ReturnStatus.REFUND_PENDING) {
      const existing = await this.refundRepository.findByReturnRequest(returnRequest.id);
      if (!existing) {
        throw conflict('REFUND_MISSING', `Return request "${returnRequest.id}" is REFUND_PENDING but has no refund`);
      }
      return (await this.send(existing.id, adminUserId)).refund;
    }
    const refund = await this.openReturnRefund(returnRequest.id, params, adminUserId);
    if (refund.method === RefundMethod.CASH) return refund;
    return (await this.send(refund.id, adminUserId)).refund;
  }

  /**
   * Refunds an INSPECTED return of a counter sale (P11-O.1) on the caller's transaction: an in-person payment, so
   * cash handed back by `paidOutById` (default the actor), PROCESSED at once with the return REFUNDED.
   */
  async refundCounterReturn(
    tx: Prisma.TransactionClient,
    returnRequestId: string,
    params: { note: string | null; paidOutById?: string },
    actorId: string,
  ): Promise<Refund> {
    return this.openReturnRefund(returnRequestId, { ...params, shipping: false }, actorId, tx);
  }

  private async openReturnRefund(
    returnRequestId: string,
    params: { shipping: boolean; note: string | null; paidOutById?: string },
    adminUserId: string,
    inTx?: Prisma.TransactionClient,
  ): Promise<Refund> {
    return this.refundRepository.openForReturnLines(
      {
        returnRequestId,
        shipping: params.shipping,
        actorId: adminUserId,
        note: params.note,
        paidOutById: params.paidOutById,
        tx: inTx,
      },
      (tx, ledger, plan, method) => this.assertNewRefund(tx, ledger, plan.amount, method),
      async (tx, opened, request) => {
        const cash = opened.method === RefundMethod.CASH;
        await this.auditService.log(
          {
            entity: 'ReturnRequest',
            entityId: request.id,
            action: cash ? 'REFUND' : 'STATUS_CHANGE',
            userId: adminUserId,
            details: {
              orderId: request.orderId,
              from: ReturnStatus.INSPECTED,
              to: cash ? ReturnStatus.REFUNDED : ReturnStatus.REFUND_PENDING,
              refundId: opened.id,
              amount: String(opened.amount),
              shippingAmount: String(opened.shippingAmount),
              method: opened.method,
            },
          },
          tx,
        );
        await this.auditService.log(
          {
            entity: 'Refund',
            entityId: opened.id,
            action: cash ? 'REFUND' : 'CREATE',
            userId: adminUserId,
            details: {
              orderId: request.orderId,
              returnRequestId: request.id,
              attemptId: opened.attemptId,
              status: opened.status,
              method: opened.method,
              reason: opened.reason,
              amount: String(opened.amount),
              shippingAmount: String(opened.shippingAmount),
              currency: opened.currency,
              ...(cash && { paidOutById: params.paidOutById ?? adminUserId }),
            },
          },
          tx,
        );
      },
    );
  }

  /**
   * On a paid online order's cancel transaction: records a PENDING refund of what its payment still holds (reason
   * ORDER_CANCELLED) for staff to send with processPendingRefund, audited. Nothing for an order without an accepted
   * capture.
   */
  async openCancellationRefund(tx: Prisma.TransactionClient, orderId: string, actorId?: string): Promise<void> {
    await this.refundRepository.openForCancelledOrder(tx, orderId, (inTx, refund) =>
      this.auditService.log(
        {
          entity: 'Refund',
          entityId: refund.id,
          action: 'CREATE',
          userId: actorId,
          details: {
            orderId,
            attemptId: refund.attemptId,
            status: refund.status,
            reason: refund.reason,
            amount: String(refund.amount),
            currency: refund.currency,
          },
        },
        inTx,
      ),
    );
  }

  /**
   * Claims the refund, calls the provider once and records the outcome. An accepted refund stays SENDING with the
   * provider's refund id until the provider reports it processed or failed (webhook, payment sweep), unless the
   * provider already says so. A refusal (4xx) marks it FAILED so it can be sent again. Any other failure (timeout,
   * 5xx, unreadable answer) leaves it SENDING without an id: the provider may have created the refund, so staff check
   * there and settle it (settleRefund) instead of sending money again.
   */
  async send(refundId: string, adminUserId: string): Promise<RecordedRefund> {
    await this.disputes.assertRefundAllowed(refundId);
    const { refund, ledger } = await this.refundRepository.claimForSending(
      refundId,
      (locked, claimed) => assertRefundable(locked, claimed),
      (tx, claimed) =>
        this.auditService.log(
          {
            entity: 'Refund',
            entityId: claimed.id,
            action: 'STATUS_CHANGE',
            userId: adminUserId,
            details: {
              from: claimed.status,
              to: RefundStatus.SENDING,
              attemptId: claimed.attemptId,
              returnRequestId: claimed.returnRequestId,
              amount: String(claimed.amount),
              currency: claimed.currency,
            },
          },
          tx,
        ),
    );
    const reference = ledger.attempt.reference as string;
    const provider = this.providers.get(ledger.attempt.provider);

    let accepted: ProviderRefund;
    try {
      accepted = await provider.refund({ reference, amount: refund.amount });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      // Nothing was refunded, so it can be sent again once the keys are fixed; the 503 is reported, unlike a refusal.
      if (error instanceof ProviderCredentialsRejected) {
        this.logger.error(
          `${provider.label} rejected the store's credentials; refund marked FAILED, send it again once the payment settings are fixed | refundId: ${refund.id} | reference: ${reference}`,
          undefined,
          'RefundsService',
        );
        await this.recordRejected(
          refund,
          `${provider.label} rejected the store's credentials; nothing was refunded`,
          adminUserId,
        );
        throw error;
      }
      if (error instanceof ProviderRequestRejected) {
        this.logger.warn(
          `${provider.label} refused refund; marked FAILED, it can be sent again | refundId: ${refund.id} | reference: ${reference}`,
          'RefundsService',
        );
        await this.recordRejected(refund, reason, adminUserId);
        throw badRequest(
          'PROVIDER_REFUSED_REFUND',
          `${provider.label} refused refund "${refund.id}": ${reason}. Nothing was refunded; it can be sent again.`,
        );
      }
      this.logger.error(
        `${provider.label} refund outcome unknown; left SENDING, check ${provider.label} and settle it with settleRefund | refundId: ${refund.id} | reference: ${reference}`,
        reason,
        'RefundsService',
      );
      await this.refundRepository.noteUnknownOutcome(refund.id, `Outcome unknown: ${reason}`);
      throw error;
    }

    this.logger.log(
      `${provider.label} refund accepted | refundId: ${refund.id} | providerRefundId: ${accepted.providerRefundId} | status: ${accepted.providerStatus} | reference: ${reference}`,
      'RefundsService',
    );
    const now = new Date();
    if (accepted.state === ProviderRefundState.PENDING) {
      const inFlight = await this.refundRepository.recordAccepted(
        refund.id,
        accepted.providerRefundId,
        accepted.providerStatus,
        now,
      );
      return { refund: inFlight, returnRequest: null };
    }
    return this.settle(refund.id, accepted, { actorId: adminUserId, source: 'SEND', reference, at: now });
  }

  /**
   * Applies a provider's refund webhook (refund.processed, refund.failed): the SENDING refund it names (by provider
   * refund id, else the only SENDING refund of that payment and amount whose send lost its answer) becomes PROCESSED
   * or FAILED. A notice for a refund already settled, or one this store never sent, changes nothing.
   */
  async applyProviderNotice(notice: RefundNotice): Promise<void> {
    const refund = await this.findNoticed(notice);
    if (!refund) {
      this.logger.warn(
        `Refund notice matches no refund sent from here; nothing changed | providerRefundId: ${notice.providerRefundId} | reference: ${notice.reference} | status: ${notice.providerStatus}`,
        'RefundsService',
      );
      return;
    }
    if (refund.status !== RefundStatus.SENDING) {
      const agrees = refundStatusFor(notice.state) === refund.status || notice.state === ProviderRefundState.PENDING;
      const line = `Refund notice for a refund already ${refund.status}; nothing changed | refundId: ${refund.id} | providerRefundId: ${notice.providerRefundId} | status: ${notice.providerStatus}`;
      if (agrees) this.logger.log(line, 'RefundsService');
      else this.logger.error(line, undefined, 'RefundsService');
      return;
    }
    if (notice.state === ProviderRefundState.PENDING) {
      await this.refundRepository.noteProviderStatus(refund.id, notice.providerStatus, new Date());
      return;
    }
    await this.settle(refund.id, notice, { actorId: null, source: 'WEBHOOK', reference: notice.reference });
  }

  /**
   * The payment sweep's pass over refunds: asks the provider about SENDING refunds it accepted and has not been asked
   * about for REFUND_RECHECK_MS (least recently checked first, at most REFUND_SWEEP_BATCH) and settles those it
   * reports processed or failed; logs an error for each SENDING refund whose send lost its answer (no provider id),
   * which only staff can settle.
   */
  async reconcileSending(now: Date): Promise<RefundSweepSummary> {
    const summary: RefundSweepSummary = { checked: 0, processed: 0, failed: 0, inFlight: 0, errors: 0, unknown: 0 };
    const inFlight = await this.refundRepository.findInFlight(
      new Date(now.getTime() - REFUND_RECHECK_MS),
      REFUND_SWEEP_BATCH,
    );
    for (const refund of inFlight) {
      summary.checked += 1;
      try {
        const attempt = await this.refundRepository.findPaidAttempt(refund.attemptId);
        const current = await this.providers.get(attempt.provider).fetchRefund(refund.providerRef as string);
        if (current.providerRefundId !== refund.providerRef) {
          throw new Error(`the provider answered for refund "${current.providerRefundId}"`);
        }
        if (current.state === ProviderRefundState.PENDING) {
          summary.inFlight += 1;
          await this.refundRepository.noteProviderStatus(refund.id, current.providerStatus, now);
          continue;
        }
        await this.settle(refund.id, current, {
          actorId: null,
          source: 'SWEEP',
          reference: attempt.reference ?? undefined,
          at: now,
        });
        summary[current.state === ProviderRefundState.PROCESSED ? 'processed' : 'failed'] += 1;
      } catch (error) {
        summary.errors += 1;
        this.logger.warn(
          `Refund could not be checked with the provider | refundId: ${refund.id} | ${describeErrorForLog(error)}`,
          'RefundsService',
        );
      }
    }
    const unknown = await this.refundRepository.findUnknownOutcome(
      new Date(now.getTime() - UNKNOWN_OUTCOME_ALERT_MS),
      REFUND_SWEEP_BATCH,
    );
    summary.unknown = unknown.length;
    for (const refund of unknown) {
      this.logger.error(
        `Refund outcome unknown since ${refund.updatedAt.toISOString()}; check the provider and settle it with settleRefund | refundId: ${refund.id}`,
        undefined,
        'RefundsService',
      );
    }
    return summary;
  }

  /**
   * Staff settle a SENDING refund by hand after checking the provider's dashboard (its send lost its answer, or the
   * provider never reported it): PROCESSED (the money went back; the payment, return and loyalty points follow and
   * the customer is told) or FAILED (nothing was refunded; it can be sent again). Audited with the reason. CONFLICT
   * unless it is SENDING.
   */
  async settleManually(params: SettleRefundParams, adminUserId: string): Promise<Refund> {
    const refund = await this.refundRepository.findById(params.refundId);
    if (!refund) throw new NotFoundException(`Refund "${params.refundId}" not found`);
    if (refund.status !== RefundStatus.SENDING) {
      throw conflict(
        Refusal.INVALID_STATUS_TRANSITION,
        `Refund "${refund.id}" is ${refund.status}; only a SENDING refund can be settled`,
        { status: refund.status },
      );
    }
    const state = params.outcome === 'PROCESSED' ? ProviderRefundState.PROCESSED : ProviderRefundState.FAILED;
    const { refund: settled } = await this.settle(
      refund.id,
      { providerRefundId: params.providerRefundId ?? refund.providerRef, state, providerStatus: null },
      { actorId: adminUserId, source: 'STAFF', reason: params.reason },
    );
    return settled;
  }

  private async findNoticed(notice: RefundNotice): Promise<Refund | null> {
    const known = await this.refundRepository.findByProviderRef(notice.providerRefundId);
    if (known) return known;
    const candidates = await this.refundRepository.findUnidentifiedSending(
      notice.reference,
      new Prisma.Decimal(notice.amount),
    );
    return candidates.length === 1 ? candidates[0] : null;
  }

  /** Moves a SENDING refund to PROCESSED or FAILED, audited (no user unless staff settled it). */
  private async settle(
    refundId: string,
    outcome: { providerRefundId: string | null; state: ProviderRefundState; providerStatus: string | null },
    context: { actorId: string | null; source: SettlementSource; reference?: string; reason?: string; at?: Date },
  ): Promise<RecordedRefund> {
    const { actorId, source, reason } = context;
    const userId = actorId ?? undefined;
    const provider = { providerRefundId: outcome.providerRefundId, providerStatus: outcome.providerStatus, source };
    if (outcome.state === ProviderRefundState.FAILED) {
      const failureReason =
        reason ?? `The provider reported the refund ${outcome.providerStatus ?? 'failed'}; nothing was refunded`;
      if (source !== 'STAFF') {
        this.logger.error(
          `Refund failed at the provider after it was accepted; marked FAILED, send it again | refundId: ${refundId} | providerRefundId: ${outcome.providerRefundId ?? 'none'}`,
          undefined,
          'RefundsService',
        );
      }
      const failed = await this.refundRepository.recordRejected(refundId, failureReason, (tx, rejected) =>
        this.auditService.log(
          {
            entity: 'Refund',
            entityId: rejected.id,
            action: 'STATUS_CHANGE',
            userId,
            details: { from: RefundStatus.SENDING, to: RefundStatus.FAILED, reason: failureReason, ...provider },
          },
          tx,
        ),
      );
      return { refund: failed, returnRequest: null };
    }
    if (outcome.state !== ProviderRefundState.PROCESSED) {
      throw new Error(`Refund "${refundId}" cannot be settled as ${outcome.state}`);
    }
    return this.refundRepository.recordProcessed(
      refundId,
      {
        providerRef: outcome.providerRefundId,
        ...(outcome.providerStatus && { providerStatus: outcome.providerStatus, at: context.at ?? new Date() }),
      },
      actorId,
      async (tx, recorded) => {
        const amount = String(recorded.refund.amount);
        await this.auditService.log(
          {
            entity: 'Refund',
            entityId: recorded.refund.id,
            action: 'REFUND',
            userId,
            details: {
              from: RefundStatus.SENDING,
              to: RefundStatus.PROCESSED,
              amount,
              currency: recorded.refund.currency,
              providerReference: context.reference ?? null,
              ...provider,
              ...(reason !== undefined && { reason }),
            },
          },
          tx,
        );
        if (recorded.returnRequest) {
          await this.auditService.log(
            {
              entity: 'ReturnRequest',
              entityId: recorded.returnRequest.id,
              action: 'REFUND',
              userId,
              details: {
                orderId: recorded.returnRequest.orderId,
                from: 'REFUND_PENDING',
                to: 'REFUNDED',
                amount,
                providerReference: context.reference ?? null,
                providerRefundId: outcome.providerRefundId,
                source,
              },
            },
            tx,
          );
        }
      },
    );
  }

  /** Runs inside the opening transaction, under the ledger lock: a refused refund leaves no row and no audit entry. */
  private async assertNewRefund(
    tx: Prisma.TransactionClient,
    ledger: RefundLedger,
    amount: Prisma.Decimal,
    method: RefundMethod,
  ): Promise<void> {
    if (method === RefundMethod.CASH) assertWithinCaptured(ledger, { amount });
    else assertRefundable(ledger, { amount });
    await this.disputes.assertNewRefundAllowed(tx, ledger, amount);
  }

  private async recordRejected(refund: Refund, reason: string, adminUserId: string): Promise<void> {
    await this.refundRepository.recordRejected(refund.id, reason, (tx, failed) =>
      this.auditService.log(
        {
          entity: 'Refund',
          entityId: failed.id,
          action: 'STATUS_CHANGE',
          userId: adminUserId,
          details: { from: RefundStatus.SENDING, to: RefundStatus.FAILED, reason },
        },
        tx,
      ),
    );
  }
}
