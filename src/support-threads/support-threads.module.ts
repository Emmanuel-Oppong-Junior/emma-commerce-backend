import { Module } from '@nestjs/common';
import { CommonsModule } from '../commons/commons.module';
import { OutboxModule } from '../outbox/outbox.module';
import { PrismaModule } from '../prisma/prisma.module';
import { UsersLoader } from '../users/loaders/users.loader';
import { SupportThreadsRepository } from './support-threads.repository';
import { SupportThreadsResolver } from './support-threads.resolver';
import { SupportThreadsService } from './support-threads.service';

/** Customers' conversations with the store and staff replies (P10-K.4). */
@Module({
  imports: [PrismaModule, CommonsModule, OutboxModule],
  providers: [SupportThreadsResolver, SupportThreadsService, SupportThreadsRepository, UsersLoader],
})
export class SupportThreadsModule {}
