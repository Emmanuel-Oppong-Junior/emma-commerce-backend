import { Injectable, OnApplicationBootstrap } from '@nestjs/common';
import { LoggerService } from '../commons/logger.service';
import { JobQueue } from '../jobs/job-queues';
import { BackgroundJobs } from '../jobs/background-jobs';
import { MAINTENANCE_SCHEDULES, MaintenanceJob } from './maintenance-jobs';

/**
 * Worker-only. Registers the maintenance schedules at startup (BullMQ job schedulers in Redis, or JobSchedule rows) and
 * removes those of jobs that no longer exist (they would keep producing ticks no processor knows). Both are idempotent,
 * so every worker instance can do it and the cluster still gets one job per tick.
 */
@Injectable()
export class MaintenanceScheduler implements OnApplicationBootstrap {
  constructor(
    private readonly jobs: BackgroundJobs,
    private readonly logger: LoggerService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const removed = await this.jobs.replaceSchedules(JobQueue.MAINTENANCE, MAINTENANCE_SCHEDULES);
    for (const name of removed) {
      this.logger.log(`Removed the schedule of retired maintenance job "${name}"`, 'Maintenance');
    }
    this.logger.log(`Maintenance schedules registered: ${Object.values(MaintenanceJob).join(', ')}`, 'Maintenance');
  }
}
