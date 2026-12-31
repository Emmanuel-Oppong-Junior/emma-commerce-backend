import { Module } from '@nestjs/common';
import { PlatformModule } from '../platform.module';
import { CommonsModule } from '../commons/commons.module';
import { OrderModule } from '../order/order.module';
import { InventoryModule } from '../inventory/inventory.module';
import { PaymentModule } from '../payment/payment.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { CartModule } from '../cart/cart.module';
import { LoyaltyModule } from '../loyalty/loyalty.module';
import { AnalyticsModule } from '../analytics/analytics.module';
import { OutboxRelay } from '../outbox/outbox.relay';
import { ExpiredOrdersTask } from '../order/tasks/expired-orders.task';
import { PaymentReconciliationTask } from '../payment/tasks/payment-reconciliation.task';
import { StockReconciliationTask } from '../inventory/tasks/stock-reconciliation.task';
import { LowStockDigestTask } from '../inventory/tasks/low-stock-digest.task';
import { LotExpiryTask } from '../inventory/tasks/lot-expiry.task';
import { NotificationRetentionTask } from '../notifications/notification-retention.task';
import { MaintenanceScheduler } from './maintenance.scheduler';
import { MaintenanceProcessor } from './maintenance.processor';
import { QueueMetrics } from './queue-metrics';
import { NotificationsProcessor } from '../notifications/notifications.processor';
import { PaymentWebhookProcessor } from '../payment/payment-webhook.processor';
import { ImportsModule } from '../imports/imports.module';
import { ImportsProcessor } from '../imports/imports.processor';
import { CdnModule } from '../cdn/cdn.module';
import { FailedJobAlerts } from '../jobs/failed-job-alerts';
import { DatabaseJobRunner } from './database-job-runner';
import { StatePurgeTask } from '../shared-state/state-purge.task';

/**
 * The background work: the outbox relay, the repeatable-job schedules and the queue processors (run by BullMQ, or with
 * STATE_BACKEND=database by the DatabaseJobRunner). Imported by the root modules of the worker (ROLE=worker) and of the
 * one process (ROLE=all) and nowhere else, so the API (ROLE=api) never consumes jobs.
 *
 * The root module imports the global StoreFeaturesModule as well: in ROLE=all AppModule already does, and a second
 * forRoot() here would build a second module (Nest tells dynamic modules apart by reference), with its own switch cache
 * and guard.
 */
@Module({
  imports: [
    PlatformModule,
    CommonsModule,
    OrderModule,
    InventoryModule,
    PaymentModule,
    NotificationsModule,
    CartModule,
    LoyaltyModule,
    ImportsModule,
    AnalyticsModule,
    CdnModule.forRoot(),
  ],
  providers: [
    OutboxRelay,
    ExpiredOrdersTask,
    PaymentReconciliationTask,
    StockReconciliationTask,
    LowStockDigestTask,
    LotExpiryTask,
    NotificationRetentionTask,
    StatePurgeTask,
    MaintenanceScheduler,
    MaintenanceProcessor,
    NotificationsProcessor,
    PaymentWebhookProcessor,
    ImportsProcessor,
    QueueMetrics,
    FailedJobAlerts,
    DatabaseJobRunner,
  ],
})
export class BackgroundWorkModule {}
