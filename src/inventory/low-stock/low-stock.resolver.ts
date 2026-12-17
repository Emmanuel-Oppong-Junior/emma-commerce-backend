import { Args, Query, Resolver } from '@nestjs/graphql';
import { RequirePermission } from '../../iam/authorization/policy.decorators';
import { LowStockArgs } from './dto/low-stock.args';
import { LowStockLine } from './entities/low-stock-line.entity';
import { LowStockAlertsService } from './low-stock-alerts.service';

@Resolver(() => LowStockLine)
export class LowStockResolver {
  constructor(private readonly alerts: LowStockAlertsService) {}

  @RequirePermission('inventory.view')
  @Query(() => [LowStockLine], {
    description:
      'Variants at or below their low-stock threshold, per active location, emptiest first, live (staff); ' +
      'the digest email lists the same between its runs',
  })
  lowStock(@Args() { locationId, first }: LowStockArgs): Promise<LowStockLine[]> {
    return this.alerts.lowStock({ locationId, first });
  }
}
