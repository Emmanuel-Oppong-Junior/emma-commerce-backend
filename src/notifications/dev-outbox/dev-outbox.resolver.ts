import { Args, ArgsType, Field, GraphQLISODateTime, ID, Int, ObjectType, Query, Resolver } from '@nestjs/graphql';
import { IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { RequirePermission } from '../../iam/authorization/policy.decorators';
import { DEV_OUTBOX_CAPACITY, DevOutbox, DevOutboxMessage } from './dev-outbox';

@ObjectType({
  description: 'An SMS or email kept in the dev outbox because no provider is configured (never production)',
})
export class DevOutboxEntry {
  @Field(() => ID)
  id: string;

  @Field(() => ID, { description: 'The Notification row (SKIPPED, NOT_CONFIGURED)' })
  notificationId: string;

  @Field({ description: 'SMS or EMAIL' })
  channel: string;

  @Field({ description: 'Template key, e.g. account.phone_otp, shipment.out_for_delivery, account.password_reset' })
  template: string;

  @Field({ description: 'E.164 phone or email address' })
  to: string;

  @Field(() => String, { nullable: true, description: 'Email subject; null for SMS' })
  subject: string | null;

  @Field({ description: 'The SMS text or the email plain-text part, with its codes and links' })
  text: string;

  @Field(() => GraphQLISODateTime)
  capturedAt: Date;
}

@ArgsType()
export class DevOutboxArgs {
  @Field(() => String, { nullable: true, description: 'Only messages to this exact E.164 phone or email address' })
  @IsOptional()
  @IsString()
  to?: string | null;

  @Field(() => Int, { defaultValue: 20, description: `How many to return, newest first, 1 to ${DEV_OUTBOX_CAPACITY}` })
  @IsInt()
  @Min(1)
  @Max(DEV_OUTBOX_CAPACITY)
  first: number = 20;
}

@Resolver(() => DevOutboxEntry)
export class DevOutboxResolver {
  constructor(private readonly outbox: DevOutbox) {}

  @RequirePermission('jobs.manage')
  @Query(() => [DevOutboxEntry], {
    description:
      'Development and test only: SMS and emails not sent because no SMS/email provider is configured, newest first ' +
      '(the latest 200, kept 7 days). FORBIDDEN + reason DEV_OUTBOX_DISABLED in production.',
  })
  async devOutbox(@Args() { to, first }: DevOutboxArgs): Promise<DevOutboxEntry[]> {
    return (await this.outbox.list({ to, first })).map(toEntry);
  }
}

function toEntry(message: DevOutboxMessage): DevOutboxEntry {
  return { ...message, capturedAt: new Date(message.capturedAt) };
}
