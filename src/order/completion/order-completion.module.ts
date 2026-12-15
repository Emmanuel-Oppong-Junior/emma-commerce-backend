import { Module } from '@nestjs/common';
import { CommonsModule } from '../../commons/commons.module';
import { InventoryModule } from '../../inventory/inventory.module';
import { LoyaltyLedgerModule } from '../../loyalty/loyalty-ledger.module';
import { OutboxModule } from '../../outbox/outbox.module';
import { OrderAllocationRepository } from './order-allocation.repository';
import { OrderCompletion } from './order-completion.service';

@Module({
  imports: [CommonsModule, InventoryModule, LoyaltyLedgerModule, OutboxModule],
  providers: [OrderAllocationRepository, OrderCompletion],
  exports: [OrderAllocationRepository, OrderCompletion],
})
export class OrderCompletionModule {}
