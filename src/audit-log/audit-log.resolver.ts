import { Args, Query, Resolver } from '@nestjs/graphql';
import { RequirePermission } from '../iam/authorization/policy.decorators';
import { AuditLogArgs, AuditLogEntry, AuditLogNames, AuditLogPage } from './audit-log.entities';
import { AuditLogService } from './audit-log.service';

@Resolver(() => AuditLogEntry)
export class AuditLogResolver {
  constructor(private readonly auditLogService: AuditLogService) {}

  @RequirePermission('audit.view')
  @Query(() => AuditLogPage, {
    description:
      'Audited changes and staff sign-in events, newest first, filtered by record, action, actor (id or email) and time [from, to); names ignore case (audit.view: Owner)',
  })
  auditLog(@Args() args: AuditLogArgs) {
    return this.auditLogService.list(args);
  }

  @RequirePermission('audit.view')
  @Query(() => AuditLogNames, {
    description: 'The record kinds and action names auditLog can be filtered by (audit.view)',
  })
  auditLogNames() {
    return this.auditLogService.names();
  }
}
