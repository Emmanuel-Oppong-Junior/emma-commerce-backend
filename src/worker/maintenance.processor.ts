import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { LoggerService } from '../commons/logger.service';
import { JobQueue } from '../jobs/job-queues';
import { logFailedJob } from '../jobs/failed-job-log';
import { FailedJobAlerts } from '../jobs/failed-job-alerts';
import { runJobInContext } from '../jobs/job-context';
import { QueueJob } from '../jobs/background-jobs';
import { retryTransientDatabaseErrors } from '../jobs/transient-retry';
import { reportFailedJob } from '../observability/error-reporting';
import { AppMetrics } from '../observability/metrics';
import { ExpiredOrdersTask } from '../order/tasks/expired-orders.task';
import { PaymentReconciliationTask } from '../payment/tasks/payment-reconciliation.task';
import { StockReconciliationTask } from '../inventory/tasks/stock-reconciliation.task';
import { LowStockDigestTask } from '../inventory/tasks/low-stock-digest.task';
import { LotExpiryTask } from '../inventory/tasks/lot-expiry.task';
import { NotificationRetentionTask } from '../notifications/notification-retention.task';
import { AbandonedCartTask } from '../cart/abandoned/abandoned-cart.task';
import { GuestCartPurgeTask } from '../cart/guest-cart-purge.task';
import { LoyaltyExpiryTask } from '../loyalty/loyalty-expiry.task';
import { ImportRetentionTask } from '../imports/import-retention.task';
import { StatePurgeTask } from '../shared-state/state-purge.task';
import { MaintenanceJob } from './maintenance-jobs';
import {
  ANALYTICS_REBUILD_JOB,
  AnalyticsRollupService,
  RebuildJobData,
} from '../analytics/rollup/analytics-rollup.service';
import { CDN_FLUSH_JOB, CdnPurges } from '../cdn/cdn-purges';
import { DomainEventJobData } from '../outbox/domain-events';

const CONTEXT = 'MaintenanceProcessor';

/**
 * A run that cannot get a database connection (pool busy, database restarting) waits and runs again inside the same
 * job, before it counts as failed: the next tick can be a day away (payments.diff-previous-day).
 */
export const TRANSIENT_RETRY_DELAYS_MS: readonly number[] = [10_000, 30_000];

/**
 * Runs the repeatable maintenance jobs. Each tick is one job, taken by one worker. The tasks keep their Postgres
 * advisory locks as a second guard, so an overlapping run (a slow tick, a retried job) still skips.
 */
@Processor(JobQueue.MAINTENANCE)
export class MaintenanceProcessor extends WorkerHost {
  constructor(
    private readonly expiredOrders: ExpiredOrdersTask,
    private readonly payments: PaymentReconciliationTask,
    private readonly stock: StockReconciliationTask,
    private readonly logger: LoggerService,
    private readonly metrics: AppMetrics,
    private readonly lowStockDigest: LowStockDigestTask,
    private readonly lotExpiry: LotExpiryTask,
    private readonly notificationRetention: NotificationRetentionTask,
    private readonly abandonedCarts: AbandonedCartTask,
    private readonly guestCarts: GuestCartPurgeTask,
    private readonly loyaltyExpiry: LoyaltyExpiryTask,
    private readonly importRetention: ImportRetentionTask,
    private readonly analyticsRollup: AnalyticsRollupService,
    private readonly cdnPurges: CdnPurges,
    private readonly failedJobAlerts: FailedJobAlerts,
    private readonly statePurge: StatePurgeTask,
  ) {
    super();
  }

  retryDelaysMs = TRANSIENT_RETRY_DELAYS_MS;

  process(job: QueueJob): Promise<void> {
    return runJobInContext(job, () =>
      this.metrics.observeJob(job, () =>
        retryTransientDatabaseErrors(() => this.run(job), {
          delaysMs: this.retryDelaysMs,
          onRetry: (error, retry) =>
            this.logger.warn(
              `Maintenance job ${job.name} (${job.id}) could not reach the database; retry ${retry}/${this.retryDelaysMs.length} | ${error.message.slice(0, 200)}`,
              CONTEXT,
            ),
        }),
      ),
    );
  }

  private async run(job: QueueJob): Promise<void> {
    // A one-off job (rebuildAnalytics), not a schedule.
    if (job.name === ANALYTICS_REBUILD_JOB) return this.analyticsRollup.rebuildJob(job.data as RebuildJobData);
    // CDN invalidation (P9-C): an outbox event, then the flush it schedules.
    if (job.name === 'catalogue.changed.v1') return this.cdnPurges.enqueue((job.data as DomainEventJobData).payload);
    if (job.name === CDN_FLUSH_JOB) return this.cdnPurges.flush();
    switch (job.name as MaintenanceJob) {
      case MaintenanceJob.ExpireAbandonedOrders:
        return this.expiredOrders.cancelAbandonedOrders();
      case MaintenanceJob.SweepPayments:
        return this.payments.sweep();
      case MaintenanceJob.DiffPreviousDayPayments:
        return this.payments.diffPreviousDay();
      case MaintenanceJob.ReconcileStock:
        await this.stock.reconcile();
        return;
      case MaintenanceJob.SendLowStockDigest:
        await this.lowStockDigest.send();
        return;
      case MaintenanceJob.WriteOffExpiredLots:
        await this.lotExpiry.writeOffExpired();
        return;
      case MaintenanceJob.PurgeNotifications:
        await this.notificationRetention.purge();
        return;
      case MaintenanceJob.RemindAbandonedCarts:
        await this.abandonedCarts.run();
        return;
      case MaintenanceJob.PurgeGuestCarts:
        await this.guestCarts.purge();
        return;
      case MaintenanceJob.ExpireLoyaltyPoints:
        await this.loyaltyExpiry.expire();
        return;
      case MaintenanceJob.PurgeImports:
        await this.importRetention.purge();
        return;
      case MaintenanceJob.RollupAnalytics:
        return this.analyticsRollup.rebuildRecent();
      case MaintenanceJob.PurgeExpiredState:
        await this.statePurge.purge();
        return;
      default:
        throw new Error(`Unknown maintenance job "${job.name}"`);
    }
  }

  @OnWorkerEvent('failed')
  onFailed(job: QueueJob | undefined, error: Error): void {
    logFailedJob(this.logger, CONTEXT, job, error);
    reportFailedJob(job, error);
    this.failedJobAlerts.onFailed(job);
  }
}
