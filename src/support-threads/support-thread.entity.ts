import { Field, GraphQLISODateTime, ID, Int, ObjectType, registerEnumType } from '@nestjs/graphql';
import { SupportMessageAuthor, SupportThreadStatus } from '../generated/prisma/client';
import { staffWith } from '../iam/authorization/staff-permission.field-middleware';
import { PublicProfile } from '../users/entities/public-profile.entity';

registerEnumType(SupportThreadStatus, {
  name: 'SupportThreadStatus',
  description:
    'OPEN: waiting for the store; AWAITING_CUSTOMER: the store replied; CLOSED: done (a customer message reopens it)',
});

registerEnumType(SupportMessageAuthor, { name: 'SupportMessageAuthor' });

@ObjectType({ description: 'One message of a support conversation' })
export class SupportMessage {
  @Field(() => ID)
  id: string;

  /** Not a GraphQL field: messages are read through their thread. */
  threadId: string;

  @Field(() => SupportMessageAuthor)
  authorType: SupportMessageAuthor;

  @Field(() => String, {
    nullable: true,
    description:
      "A store message's author as the customer sees it: a first name or the store's name; null for the customer",
  })
  staffDisplayName: string | null;

  @Field(() => ID, {
    nullable: true,
    description: 'The staff member who wrote it (staff with support.message only)',
    middleware: [staffWith('support.message')],
  })
  staffId: string | null;

  @Field()
  body: string;

  @Field(() => GraphQLISODateTime)
  createdAt: Date;
}

@ObjectType({ description: "A customer's conversation with the store, about one of their orders or in general" })
export class SupportThread {
  @Field(() => ID)
  id: string;

  @Field(() => ID, {
    description: 'The customer (staff with support.message only; look them up with user(id))',
    middleware: [staffWith('support.message')],
  })
  customerId: string;

  @Field(() => PublicProfile, { description: 'Public profile of the customer' })
  customer: PublicProfile;

  @Field(() => ID, { nullable: true, description: 'The order it is about; null for a general question' })
  orderId: string | null;

  @Field(() => Int, { nullable: true })
  orderNumber: number | null;

  @Field()
  subject: string;

  @Field(() => SupportThreadStatus)
  status: SupportThreadStatus;

  @Field(() => GraphQLISODateTime)
  lastCustomerMessageAt: Date;

  @Field(() => GraphQLISODateTime, { nullable: true })
  lastStaffMessageAt: Date | null;

  @Field(() => GraphQLISODateTime, { nullable: true, description: 'When the customer last marked it read' })
  customerReadAt: Date | null;

  @Field({ description: 'The store wrote after the customer last marked the thread read' })
  hasUnreadReply: boolean;

  @Field(() => GraphQLISODateTime, { nullable: true })
  closedAt: Date | null;

  @Field(() => [SupportMessage], { description: 'Oldest first, a page at a time' })
  messages: SupportMessage[];

  @Field(() => GraphQLISODateTime)
  createdAt: Date;
}
