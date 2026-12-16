import { Module } from '@nestjs/common';
import { CommonsModule } from '../../commons/commons.module';
import { InventoryModule } from '../../inventory/inventory.module';
import { LoyaltyLedgerModule } from '../../loyalty/loyalty-ledger.module';
import { OutboxModule } from '../../outbox/outbox.module';
import { OrderModule } from '../order.module';
import { CounterSalesRepository } from './counter-sales.repository';
import { CounterSalesResolver } from './counter-sales.resolver';
import { CounterSalesService } from './counter-sales.service';

/** Walk-in sales at the shop counter (P10-W.1). */
@Module({
  imports: [OrderModule, InventoryModule, LoyaltyLedgerModule, OutboxModule, CommonsModule],
  providers: [CounterSalesService, CounterSalesRepository, CounterSalesResolver],
})
export class CounterSalesModule {}
