import { Prisma } from '../generated/prisma/client';

/** Rows that keep a variant from being deleted: its sales, stock, purchasing and cost history, and open carts. */
export interface VariantHistory {
  orderLines: number;
  cartLines: number;
  stockLevels: number;
  stockReservations: number;
  stockMovements: number;
  transferLines: number;
  stockTakeLines: number;
  lots: number;
  serialUnits: number;
  purchaseOrderLines: number;
  costChanges: number;
}

const LABELS: Record<keyof VariantHistory, string> = {
  orderLines: 'order line',
  cartLines: 'cart line',
  stockLevels: 'stock level',
  stockReservations: 'stock reservation',
  stockMovements: 'stock movement',
  transferLines: 'stock transfer line',
  stockTakeLines: 'stock-take line',
  lots: 'lot',
  serialUnits: 'serial unit',
  purchaseOrderLines: 'purchase order line',
  costChanges: 'cost change',
};

/** "3 stock movement(s), 1 order line(s)" for the non-zero counts; empty when nothing refers to the variant(s). */
export function describeVariantHistory(history: VariantHistory): string {
  return (Object.keys(LABELS) as (keyof VariantHistory)[])
    .filter((key) => history[key] > 0)
    .map((key) => `${history[key]} ${LABELS[key]}(s)`)
    .join(', ');
}

/** Counts the history of one variant (`{ id }`) or of every variant of a product (`{ productId }`). */
export async function countVariantHistory(
  db: Prisma.TransactionClient,
  variants: Prisma.VariantWhereInput,
): Promise<VariantHistory> {
  const where = { variant: variants };
  const [
    orderLines,
    cartLines,
    stockLevels,
    stockReservations,
    stockMovements,
    transferLines,
    stockTakeLines,
    lots,
    serialUnits,
    purchaseOrderLines,
    costChanges,
  ] = await Promise.all([
    db.orderItem.count({ where }),
    db.cartItem.count({ where }),
    db.stockLevel.count({ where }),
    db.stockReservation.count({ where }),
    db.stockMovement.count({ where }),
    db.stockTransferLine.count({ where }),
    db.stockTakeLine.count({ where }),
    db.lot.count({ where }),
    db.serialUnit.count({ where }),
    db.purchaseOrderLine.count({ where }),
    db.costChange.count({ where }),
  ]);
  return {
    orderLines,
    cartLines,
    stockLevels,
    stockReservations,
    stockMovements,
    transferLines,
    stockTakeLines,
    lots,
    serialUnits,
    purchaseOrderLines,
    costChanges,
  };
}
