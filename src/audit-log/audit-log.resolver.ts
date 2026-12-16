import { Args, Query, Resolver } from '@nestjs/graphql';
import { RequirePermission } from '../iam/authorization/policy.decorators';
import { AuditLogArgs, AuditLogEntry, AuditLogPage } from './audit-log.entities';
import { AuditLogService } from './audit-log.service';

@Resolver(() => AuditLogEntry)
export class AuditLogResolver {
  constructor(private readonly auditLogService: AuditLogService) {}

  @RequirePermission('audit.view')
  @Query(() => AuditLogPage, {
    description:
      'Audited changes, newest first, filtered by record, action, actor and time [from, to) (audit.view: Owner)',
  })
  auditLog(@Args() args: AuditLogArgs) {
    return this.auditLogService.list(args);
  }
}
