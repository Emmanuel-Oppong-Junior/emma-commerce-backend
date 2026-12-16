import { Module } from '@nestjs/common';
import { DevOutbox } from './dev-outbox';
import { DevOutboxResolver } from './dev-outbox.resolver';

@Module({
  providers: [DevOutbox, DevOutboxResolver],
  exports: [DevOutbox],
})
export class DevOutboxModule {}
