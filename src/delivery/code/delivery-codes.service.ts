import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { parseMfaKey } from '../../iam/mfa/mfa-crypto';
import {
  deliveryCode,
  DeliveryCodeKeys,
  deliveryCodeKeys,
  hashDeliveryCode,
  normaliseDeliveryCode,
} from './delivery-code';
import { DeliveryCodeCheck, DeliveryCodeStore } from './delivery-code-store';

/**
 * Delivery codes (P5-C.2): six digits texted to the customer when a rider takes the shipment out, given to the rider
 * at the door. The store holds only the code's keyed hash per shipment and dispatch, with its wrong-entry count; after
 * DELIVERY_CODE_MAX_ATTEMPTS wrong entries the code locks until the next dispatch.
 */
@Injectable()
export class DeliveryCodes {
  private readonly keys: DeliveryCodeKeys;

  constructor(
    private readonly store: DeliveryCodeStore,
    config: ConfigService,
  ) {
    this.keys = deliveryCodeKeys(parseMfaKey(config.getOrThrow<string>('MFA_ENCRYPTION_KEY')));
  }

  /** The code of this dispatch, stored (once per dispatch) so it can be checked. */
  async issue(shipmentId: string, dispatchedAt: Date): Promise<string> {
    const code = deliveryCode(this.keys.codeKey, shipmentId, dispatchedAt);
    const hash = hashDeliveryCode(this.keys.hashKey, shipmentId, dispatchedAt, code);
    await this.store.issue(shipmentId, String(dispatchedAt.getTime()), hash);
    return code;
  }

  check(shipmentId: string, dispatchedAt: Date, entered: string): Promise<DeliveryCodeCheck> {
    const hash = hashDeliveryCode(this.keys.hashKey, shipmentId, dispatchedAt, normaliseDeliveryCode(entered));
    return this.store.check(shipmentId, String(dispatchedAt.getTime()), hash);
  }
}
