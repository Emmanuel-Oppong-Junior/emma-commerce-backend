import { INestApplication } from '@nestjs/common';
import { StockAdjustmentReason, StockMovementReason } from '../../src/generated/prisma/client';
import { PrismaService } from '../../src/prisma/prisma.service';
import { StockLedgerService } from '../../src/inventory/stock-ledger.service';
import { StockLedgerRepository } from '../../src/inventory/stock-ledger.repository';
import { StockLocationsService } from '../../src/inventory/locations/stock-locations.service';
import { LotsService } from '../../src/inventory/lots/lots.service';
import { createTestApp } from '../helpers/app.helper';
import { resetDb, seedMinimal, takeOrderNumber } from '../helpers/db.helper';
import { insertProduct } from '../helpers/catalogue.helper';

const DAY_MS = 24 * 60 * 60 * 1000;

// The stock ledger's guarantees under concurrent transactions, on every database (ADR-0008, P12-D.4): MySQL's InnoDB
// locks differently from PostgreSQL (locking reads lock every table in FROM, duplicate keys leave locks behind), so the
// races run against the ledger itself: conditional updates, levels locked before lots, one movement per change.
describe('Stock ledger under concurrency (P12-D.4, e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let ledger: StockLedgerService;
  let locations: StockLocationsService;
  let lots: LotsService;
  let branchId: string;
  let seq = 0;

  const newVariant = async (trackLots = false): Promise<string> => {
    seq += 1;
    const id = `race_var_${seq}`;
    await insertProduct(prisma, {
      id: `race_prod_${seq}`,
      name: `Race item ${seq}`,
      images: [],
      status: 'PUBLISHED',
      trackLots,
      variants: { create: { id, sku: `RACE-${seq}`, price: 10, basePrice: 10, lowStockThreshold: 0 } },
    });
    return id;
  };

  const receive = (variantId: string, quantity: number) =>
    prisma.$transaction((tx) =>
      ledger.receive(tx, variantId, quantity, StockMovementReason.RECEIPT, { note: 'Race fixture' }, branchId),
    );

  /** An order with one line of the variant, as placement writes it before reserving. */
  const orderLine = async (variantId: string) => {
    const order = await prisma.order.create({
      data: {
        orderNumber: await takeOrderNumber(prisma),
        userId: 'seed_user',
        grandTotal: 10,
        currency: 'GHS',
        pricingVersion: 0,
        paymentMethod: 'ONLINE',
        contactEmail: 'race@example.com',
        contactPhone: '+233244000000',
        items: {
          create: {
            productId: variantId.replace('var', 'prod'),
            variantId,
            productName: 'Race item',
            quantity: 1,
            unitListPrice: 10,
            unitDiscount: 0,
            lineTotal: 10,
          },
        },
      },
      include: { items: true },
    });
    return { orderId: order.id, orderItemId: order.items[0].id };
  };

  const levelAt = (variantId: string) =>
    prisma.stockLevel.findMany({
      where: { variantId, locationId: branchId },
      select: { onHand: true, reserved: true },
    });
  const movementsOf = (variantId: string) =>
    prisma.stockMovement.findMany({ where: { variantId }, select: { reason: true, onHandDelta: true, lotId: true } });

  const expectReconciled = async () => {
    const repository = app.get(StockLedgerRepository);
    expect(await repository.findLedgerDisagreements()).toEqual([]);
    expect(await repository.findLotDisagreements()).toEqual([]);
  };

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp());
    ledger = app.get(StockLedgerService);
    locations = app.get(StockLocationsService);
    lots = app.get(LotsService);
    await resetDb(prisma);
    await seedMinimal(prisma);
    branchId = (await locations.create({ name: 'Race branch', type: 'BRANCH' }, 'seed_admin')).id;
  });

  afterAll(() => app.close());

  it('reserves the last unit at a location once when two placements race for it', async () => {
    const variantId = await newVariant();
    await receive(variantId, 1);
    const lines = [await orderLine(variantId), await orderLine(variantId)];

    const place = (line: { orderId: string; orderItemId: string }) =>
      prisma.$transaction(async (tx) => {
        const chosen = await locations.lockFulfilmentLocation(tx, [branchId], [{ variantId, quantity: 1 }]);
        if (!chosen.locationId) return chosen;
        const reserved = await ledger.reserve(tx, { variantId, quantity: 1, expiresAt: null, ...line, ...chosen });
        return { ...chosen, reserved };
      });
    const results = await Promise.all(lines.map(place));

    expect(results).toEqual(
      expect.arrayContaining([
        { locationId: branchId, reserved: true },
        { locationId: null, shortVariantId: variantId },
      ]),
    );
    expect(await levelAt(variantId)).toEqual([{ onHand: 1, reserved: 1 }]);
    expect((await movementsOf(variantId)).filter((m) => m.reason === 'RESERVE')).toHaveLength(1);
    expect(await prisma.stockReservation.count({ where: { variantId, status: 'ACTIVE' } })).toBe(1);
    await expectReconciled();
  });

  it('creates a level once when two receipts reach a location that has none, adding both', async () => {
    const variantId = await newVariant();

    await Promise.all([receive(variantId, 3), receive(variantId, 4)]);

    expect(await levelAt(variantId)).toEqual([{ onHand: 7, reserved: 0 }]);
    expect(await movementsOf(variantId)).toHaveLength(2);
    await expectReconciled();
  });

  it('takes the last units once when two adjustments race for them', async () => {
    const variantId = await newVariant();
    await receive(variantId, 2);

    const takeTwo = () =>
      prisma.$transaction((tx) =>
        ledger.adjustAt(tx, variantId, branchId, -2, { adjustmentReason: StockAdjustmentReason.DAMAGED }),
      );
    const results = await Promise.all([takeTwo(), takeTwo()]);

    expect(results.filter((movement) => movement === null)).toHaveLength(1);
    expect(await levelAt(variantId)).toEqual([{ onHand: 0, reserved: 0 }]);
    expect(await movementsOf(variantId)).toHaveLength(2);
    await expectReconciled();
  });

  it('draws a lot-tracked unit once when two removals race, and receives into a lot while one runs', async () => {
    const variantId = await newVariant(true);
    const now = new Date();
    await prisma.$transaction((tx) =>
      lots.receiveIntoLot(
        tx,
        {
          variantId,
          quantity: 1,
          lot: { lotNumber: 'R-1', expiresAt: new Date(now.getTime() + 30 * DAY_MS) },
          locationId: branchId,
          source: {},
        },
        now,
      ),
    );

    const removeOne = () =>
      prisma.$transaction((tx) =>
        ledger.adjustLots(tx, variantId, branchId, -1, { adjustmentReason: StockAdjustmentReason.DAMAGED }),
      );
    const receiveTwo = () =>
      prisma.$transaction((tx) =>
        lots.receiveIntoLot(
          tx,
          {
            variantId,
            quantity: 2,
            lot: { lotNumber: 'R-2', expiresAt: new Date(now.getTime() + 60 * DAY_MS) },
            locationId: branchId,
            source: {},
          },
          now,
        ),
      );
    const [first, second] = await Promise.all([removeOne(), removeOne(), receiveTwo()]);

    // The removal that waited may find the newly received lot: both then succeed, each drawing one unit.
    const removed = [first, second].filter((movements) => movements !== null).length;
    expect(removed).toBeGreaterThanOrEqual(1);
    expect(await levelAt(variantId)).toEqual([{ onHand: 3 - removed, reserved: 0 }]);
    const lotUnits = await prisma.lotStock.aggregate({
      where: { locationId: branchId, lot: { variantId } },
      _sum: { onHand: true },
    });
    expect(lotUnits._sum.onHand).toBe(3 - removed);
    await expectReconciled();
  });
});
