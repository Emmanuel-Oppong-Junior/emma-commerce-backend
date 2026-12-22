import { shipmentNextSteps, NextStepFacts, ShipmentNextAction as A } from './shipment-next-steps';

const facts = (overrides: Partial<NextStepFacts>): NextStepFacts => ({
  status: 'RETURNED',
  fulfillmentType: 'DELIVERY',
  orderStatus: 'IN_FULFILMENT',
  paymentStatus: 'CAPTURED',
  shipmentStatuses: ['RETURNED'],
  ...overrides,
});
const actions = (overrides: Partial<NextStepFacts>) => shipmentNextSteps(facts(overrides)).map((step) => step.action);

describe('shipmentNextSteps', () => {
  it('offers another attempt or taking the goods back after a failed delivery (UAT-097)', () => {
    const steps = shipmentNextSteps(facts({ status: 'FAILED_DELIVERY', shipmentStatuses: ['FAILED_DELIVERY'] }));

    expect(steps.map((step) => [step.action, step.operation])).toEqual([
      [A.SEND_AGAIN, 'updateShipmentStatus(OUT_FOR_DELIVERY)'],
      [A.MARK_RETURNED, 'updateShipmentStatus(RETURNED)'],
    ]);
  });

  it('names the next steps of a returned shipment of a paid order (UAT-106)', () => {
    expect(actions({})).toEqual([A.SHIP_AGAIN, A.REFUND_UNITS, A.CANCEL_ORDER]);
  });

  it('offers no refund for an unpaid cash-on-delivery order, only shipping again or cancelling', () => {
    expect(actions({ paymentStatus: null })).toEqual([A.SHIP_AGAIN, A.CANCEL_ORDER]);
  });

  it('offers no cancel once another shipment has left the shop', () => {
    expect(actions({ shipmentStatuses: ['RETURNED', 'DELIVERED'] })).toEqual([A.SHIP_AGAIN, A.REFUND_UNITS]);
  });

  it('has nothing for other shipments or closed orders', () => {
    expect(actions({ status: 'DELIVERED' })).toEqual([]);
    expect(actions({ orderStatus: 'COMPLETED' })).toEqual([]);
  });
});
