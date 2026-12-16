import { Module } from '@nestjs/common';
import { CommonsModule } from '../commons/commons.module';
import { CartModule } from '../cart/cart.module';
import { OrderModule } from '../order/order.module';
import { PaymentModule } from '../payment/payment.module';
import { PhoneVerificationModule } from '../phone-verification/phone-verification.module';
import { GuestOrderAccessModule } from './guest-order-access';
import { GuestCheckoutService } from './guest-checkout.service';
import { GuestCheckoutResolver } from './guest-checkout.resolver';
import { GuestPaymentController } from './guest-payment.controller';
import { NotificationsModule } from '../notifications/notifications.module';
import { GuestOrderLinksService } from './guest-order-links.service';
import { GuestOrderLinksResolver } from './guest-order-links.resolver';

@Module({
  imports: [
    CommonsModule,
    CartModule,
    OrderModule,
    PaymentModule,
    PhoneVerificationModule,
    GuestOrderAccessModule,
    NotificationsModule,
  ],
  providers: [GuestCheckoutService, GuestCheckoutResolver, GuestOrderLinksService, GuestOrderLinksResolver],
  controllers: [GuestPaymentController],
})
export class GuestCheckoutModule {}
