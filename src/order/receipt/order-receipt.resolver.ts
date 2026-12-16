import { Context, Parent, ResolveField, Resolver } from '@nestjs/graphql';
import { AuthenticatedRequest } from '../../commons/request-context';
import { hasPermission } from '../../iam/authorization/staff-access';
import { Order } from '../entities/order.entity';
import { buildReceipt } from './order-receipt';
import { OrderReceipt } from './order-receipt.entities';
import { OrderReceiptRepository } from './order-receipt.repository';
import { renderReceiptHtml } from './receipt-html';

// Order queries already limit customers to their own orders; the cashier is read only for staff with order.view.
@Resolver(() => Order)
export class OrderReceiptResolver {
  constructor(private readonly repository: OrderReceiptRepository) {}

  @ResolveField(() => OrderReceipt, {
    nullable: true,
    description:
      'The receipt (P10-W.1, UAT-038): store name, address and TIN, lines with VAT, totals and payment, plus a ' +
      'printable html. Null until the order is paid',
  })
  async receipt(@Parent() order: Order, @Context('req') req: AuthenticatedRequest): Promise<OrderReceipt | null> {
    const facts = await this.repository.findFacts(order.id, hasPermission(req?.access, 'order.view'));
    if (!facts) return null;
    const receipt = buildReceipt(facts);
    return { ...receipt, html: renderReceiptHtml(receipt) };
  }
}
