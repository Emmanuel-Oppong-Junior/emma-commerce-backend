import { Quote, QuoteAdjustment, QuoteLine, QuoteOrderAdjustment } from '../pricing/price';

/** An adjustment with the name customers see for its promotion (P10-O.4); null when the promotion is unknown. */
export type NamedAdjustment<T extends QuoteAdjustment = QuoteAdjustment> = T & { promotionName: string | null };

export interface NamedQuoteLine extends Omit<QuoteLine, 'adjustments'> {
  adjustments: NamedAdjustment[];
}

/** A quote whose adjustments carry their promotion's name. Names are labels only: never priced nor hashed. */
export interface NamedQuote extends Omit<Quote, 'lines' | 'adjustments' | 'shippingAdjustments'> {
  lines: NamedQuoteLine[];
  adjustments: NamedAdjustment<QuoteOrderAdjustment>[];
  shippingAdjustments: NamedAdjustment[];
}

export function withPromotionNames(names: ReadonlyMap<string, string>, quote: Quote): NamedQuote {
  const named = <T extends QuoteAdjustment>(adjustment: T): NamedAdjustment<T> => ({
    ...adjustment,
    promotionName: names.get(adjustment.sourceId) ?? null,
  });
  return {
    ...quote,
    lines: quote.lines.map((line) => ({ ...line, adjustments: line.adjustments.map(named) })),
    adjustments: quote.adjustments.map(named),
    shippingAdjustments: quote.shippingAdjustments.map(named),
  };
}
