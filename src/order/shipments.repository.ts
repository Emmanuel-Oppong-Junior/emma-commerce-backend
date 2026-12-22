import { Injectable } from '@nestjs/common';
import { Prisma, ShipmentStatus } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ShipmentLine } from './shipment-allocation';
import { ORDER_INCLUDE, ShipmentWithItems } from './order.repository';

type Tx = Prisma.TransactionClient;

/** Data access for shipments and their items (P5-B.1); writes run on the caller's transaction. */
@Injectable()
export class ShipmentsRepository {
  constructor(private readonly prisma: PrismaService) {}

  runTransaction<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(work);
  }

  /** The order a shipment belongs to (never changes), or null for an unknown shipment. */
  async findOrderId(tx: Tx, shipmentId: string): Promise<string | null> {
    const shipment = await tx.shipment.findUnique({ where: { id: shipmentId }, select: { orderId: true } });
    return shipment?.orderId ?? null;
  }

  /** The shipment's rider, read without a lock (callers re-check it under the order lock); null when none or unknown. */
  async findRiderId(shipmentId: string): Promise<string | null> {
    const shipment = await this.prisma.shipment.findUnique({ where: { id: shipmentId }, select: { riderId: true } });
    return shipment?.riderId ?? null;
  }

  /** What decides a shipment's next steps (P11-O.2): the order's status, payment and every shipment's status. */
  async findNextStepFacts(orderId: string) {
    return this.prisma.order.findUnique({
      where: { id: orderId },
      select: {
        status: true,
        fulfillmentType: true,
        paymentIntent: { select: { status: true } },
        shipments: { select: { status: true } },
      },
    });
  }

  async exists(shipmentId: string): Promise<boolean> {
    return (await this.prisma.shipment.count({ where: { id: shipmentId } })) > 0;
  }

  /** The shipment line, with its shipment's order and status, or null for an unknown line. */
  async findItem(tx: Tx, shipmentItemId: string) {
    return tx.shipmentItem.findUnique({
      where: { id: shipmentItemId },
      select: { id: true, shipmentId: true, orderItemId: true, shipment: { select: { orderId: true } } },
    });
  }

  async findShipment(tx: Tx, shipmentId: string): Promise<ShipmentWithItems> {
    return tx.shipment.findUniqueOrThrow({ where: { id: shipmentId }, include: { items: { orderBy: { id: 'asc' } } } });
  }

  /** A PENDING shipment with its items and first history event. Call with the order row locked. */
  async create(tx: Tx, orderId: string, lines: ShipmentLine[], actorId: string) {
    return tx.shipment.create({
      data: {
        orderId,
        items: { create: lines.map(({ orderItemId, quantity }) => ({ orderItemId, quantity })) },
        events: { create: { from: null, to: ShipmentStatus.PENDING, actorId } },
      },
      include: ORDER_INCLUDE.shipments.include,
    });
  }

  async findWithHistory(shipmentId: string) {
    return this.prisma.shipment.findUniqueOrThrow({
      where: { id: shipmentId },
      include: ORDER_INCLUDE.shipments.include,
    });
  }
}
