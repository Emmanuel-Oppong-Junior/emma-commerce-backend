import { Module } from '@nestjs/common';
import { CommonsModule } from '../commons/commons.module';
import { StoreRepository } from './store.repository';
import { StoreService } from './store.service';
import { StoreResolver } from './store.resolver';
import { MoneyResolver } from './money.resolver';
import { StoreLogoController } from './store-logo.controller';

@Module({
  imports: [CommonsModule],
  controllers: [StoreLogoController],
  providers: [StoreRepository, StoreService, StoreResolver, MoneyResolver],
  exports: [StoreRepository, StoreService],
})
export class StoreModule {}
