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
import { StoreFeaturesModule } from '../store-features/store-features.module';
import { OutboxRelay } from '../outbox/outbox.relay';
import { ExpiredOrdersTask } from '../order/tasks/expired-orders.task';
import { PaymentReconciliationTask } from '../payment/tasks/payment-reconciliation.task';
import { StockReconciliationTask } from '../inventory/tasks/stock-reconciliation.task';
import { LowStockDigestTask } from '../inventory/tasks/low-stock-digest.task';
import { LotExpiryTask } from '../inventory/tasks/lot-expiry.task';
import { NotificationRetentionTask } from '../notifications/notification-retention.task';
import { WorkerHealthServer } from './worker-health.server';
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
 * Root module of the `ROLE=worker` process: the outbox relay, the repeatable-job schedules and the queue processors
 * (run by BullMQ, or with STATE_BACKEND=database by the DatabaseJobRunner). It has no GraphQL or HTTP API (only the
 * health endpoints). Processors are registered here and nowhere else, so the API never consumes jobs.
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
    StoreFeaturesModule.forRoot(),
    CdnModule.forRoot(),
  ],
  providers: [
    OutboxRelay,
    WorkerHealthServer,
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
export class WorkerModule {}
