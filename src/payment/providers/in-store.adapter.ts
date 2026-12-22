import { Injectable } from '@nestjs/common';
import { badRequest } from '../../commons/refusals';
import { PaymentProvider as ProviderName } from '../../generated/prisma/client';
import { PaymentProvider } from './payment-provider.port';

/**
 * Paid at the shop counter (P10-W.1): cash, or mobile money sent to the shop's own merchant number, recorded by the
 * cashier with the sale (`recordCounterSale`). No provider takes part, so there is nothing to open, verify, refund
 * through, receive webhooks from or list; refunds are handed back in person (RefundMethod CASH).
 */
@Injectable()
export class InStoreAdapter implements PaymentProvider {
  readonly name = ProviderName.IN_STORE;
  readonly label = 'Paid in store';
  readonly capabilities = { onlineCheckout: false, refunds: false, webhooks: false, transactionList: false };

  initialize(): Promise<never> {
    return this.unsupported('online checkout');
  }

  verify(): Promise<never> {
    return this.unsupported('provider verification');
  }

  refund(): Promise<never> {
    return this.unsupported('refunds through a provider');
  }

  fetchRefund(): Promise<never> {
    return this.unsupported('refunds through a provider');
  }

  parseWebhook(): Promise<never> {
    return this.unsupported('webhooks');
  }

  settlesPayment(): boolean {
    return false;
  }

  listTransactions(): Promise<never> {
    return this.unsupported('a transaction list');
  }

  checkCredentials(): Promise<never> {
    return this.unsupported('provider credentials');
  }

  private unsupported(operation: string): Promise<never> {
    return Promise.reject(
      badRequest(
        'PROVIDER_OPERATION_UNSUPPORTED',
        `In-store payments are recorded at the counter; ${operation} is not available for them`,
      ),
    );
  }
}
