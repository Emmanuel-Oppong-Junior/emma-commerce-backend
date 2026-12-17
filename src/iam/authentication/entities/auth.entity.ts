import { Field, ObjectType } from '@nestjs/graphql';
import { GuestCartMerge } from '../../../cart/entities/guest-cart-merge.entity';

@ObjectType()
export class AuthEntity {
  @Field({ nullable: false, description: 'authentication access token' })
  accessToken: string;
  @Field({ nullable: false, description: 'authentication refresh token' })
  refreshToken: string;
  @Field(() => GuestCartMerge, {
    nullable: true,
    description: 'The guest cart merged into the account cart; null when no guestCartToken was sent',
  })
  guestCartMerge?: GuestCartMerge | null;
}
