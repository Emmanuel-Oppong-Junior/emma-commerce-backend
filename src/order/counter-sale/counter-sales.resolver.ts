import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import { ActiveUser } from '../../iam/authentication/decorators/active-user.decorator';
import { RequirePermission } from '../../iam/authorization/policy.decorators';
import { Order } from '../entities/order.entity';
import { CounterSaleQuoteInput, RecordCounterSaleInput } from './counter-sale.dto';
import { CounterSaleQuote } from './counter-sale.entities';
import { CounterSalesService } from './counter-sales.service';

@Resolver()
export class CounterSalesResolver {
  constructor(private readonly counterSales: CounterSalesService) {}

  @RequirePermission('order.counter_sale')
  @Query(() => CounterSaleQuote, {
    description:
      "Prices a walk-in sale at the shop's pickup point (P10-W.1) with the checkout engine: lines, promotions, " +
      'coupon and VAT, and the quoteHash recordCounterSale needs. Writes nothing; BAD_REQUEST when the shop cannot ' +
      'sell a line from one of its locations',
  })
  async counterSaleQuote(@Args('input') input: CounterSaleQuoteInput): Promise<CounterSaleQuote> {
    const snapshot = await this.counterSales.quote(input);
    return {
      ...snapshot,
      lines: snapshot.lines.map((line) => ({
        ...line,
        lineIndex: line.cartLineIndex,
        optionValues: line.optionValues as Record<string, unknown> | null,
        fromPriceList: line.priceList !== null,
      })),
      adjustments: snapshot.adjustments.map(({ type, sourceId, code, amount, promotionName }) => ({
        type,
        sourceId,
        code,
        amount,
        promotionName,
      })),
    };
  }

  @RequirePermission('order.counter_sale')
  @Mutation(() => Order, {
    description:
      'Records a walk-in sale paid at the counter in cash or mobile money (P10-W.1): re-prices it (CONFLICT ' +
      'QUOTE_CHANGED on another quoteHash), takes the stock off the shop location at once and returns the COMPLETED ' +
      'order (select receipt for the receipt). Refusals: CASH_TENDERED_TOO_LOW, MOBILE_MONEY_REFERENCE_REQUIRED, ' +
      'MOBILE_MONEY_REFERENCE_USED, COUNTER_SALE_SERIALS_REQUIRED (a serial-tracked line without one serial per ' +
      'unit), COUNTER_SALE_SERIALS_NOT_TRACKED, SERIAL_COUNT_MISMATCH, SERIAL_NOT_AVAILABLE; out of stock is BAD_REQUEST',
  })
  async recordCounterSale(
    @ActiveUser('id') cashierId: string,
    @Args('input') input: RecordCounterSaleInput,
  ): Promise<Order> {
    return this.counterSales.record(input, cashierId) as unknown as Promise<Order>;
  }
}
