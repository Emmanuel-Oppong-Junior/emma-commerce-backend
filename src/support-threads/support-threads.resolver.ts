import { Args, ID, Mutation, Parent, Query, ResolveField, Resolver } from '@nestjs/graphql';
import { Throttle } from '@nestjs/throttler';
import { ActiveUser } from '../iam/authentication/decorators/active-user.decorator';
import { Auth } from '../iam/authentication/decorators/auth.decorator';
import { AuthType } from '../iam/authentication/enums/auth-type.enum';
import { CustomerOnly, RequirePermission } from '../iam/authorization/policy.decorators';
import { ContentPageArgs } from '../review/dto/review-list.args';
import { CONTENT_WRITE_LIMIT } from '../review/review.resolver';
import { PublicProfile, toPublicProfile } from '../users/entities/public-profile.entity';
import { UsersLoader } from '../users/loaders/users.loader';
import { SupportMessage, SupportThread } from './support-thread.entity';
import {
  OpenSupportThreadInput,
  SupportMessageInput,
  SupportMessagesArgs,
  SupportThreadsArgs,
} from './support-threads.inputs';
import { SupportThreadsService, SupportThreadView } from './support-threads.service';

@Auth(AuthType.Bearer)
@Resolver(() => SupportThread)
export class SupportThreadsResolver {
  constructor(
    private readonly service: SupportThreadsService,
    private readonly usersLoader: UsersLoader,
  ) {}

  @CustomerOnly()
  @Query(() => [SupportThread], {
    name: 'mySupportThreads',
    description: "The caller's conversations with the store, newest first",
  })
  getMySupportThreads(@ActiveUser('id') userId: string, @Args() page: ContentPageArgs) {
    return this.service.getCustomerThreads(userId, page);
  }

  @CustomerOnly()
  @Query(() => SupportThread, { name: 'mySupportThread', description: "One of the caller's conversations" })
  getMySupportThread(@ActiveUser('id') userId: string, @Args('threadId', { type: () => ID }) threadId: string) {
    return this.service.getCustomerThread(userId, threadId);
  }

  @CustomerOnly()
  @Throttle(CONTENT_WRITE_LIMIT)
  @Mutation(() => SupportThread, {
    name: 'openSupportThread',
    description: 'Contacts the store about one of your orders (else NOT_FOUND) or in general, with a first message',
  })
  openSupportThread(@ActiveUser('id') userId: string, @Args('input') input: OpenSupportThreadInput) {
    return this.service.open(userId, input);
  }

  @CustomerOnly()
  @Throttle(CONTENT_WRITE_LIMIT)
  @Mutation(() => SupportThread, {
    name: 'sendSupportMessage',
    description: 'Writes in one of your conversations; it waits for the store again (a closed one reopens)',
  })
  sendSupportMessage(@ActiveUser('id') userId: string, @Args('input') input: SupportMessageInput) {
    return this.service.sendCustomerMessage(userId, input);
  }

  @CustomerOnly()
  @Mutation(() => SupportThread, {
    name: 'markSupportThreadRead',
    description: "Marks the store's messages in one of your conversations read",
  })
  markSupportThreadRead(@ActiveUser('id') userId: string, @Args('threadId', { type: () => ID }) threadId: string) {
    return this.service.markRead(userId, threadId);
  }

  @CustomerOnly()
  @Mutation(() => SupportThread, {
    name: 'closeMySupportThread',
    description: 'Closes one of your conversations (CONFLICT + SUPPORT_THREAD_CLOSED if it already is)',
  })
  closeMySupportThread(@ActiveUser('id') userId: string, @Args('threadId', { type: () => ID }) threadId: string) {
    return this.service.closeByCustomer(userId, threadId);
  }

  @RequirePermission('support.message')
  @Query(() => [SupportThread], {
    name: 'supportThreads',
    description: 'Customer conversations in one status (default OPEN: longest waiting first), a page at a time',
  })
  getSupportThreads(@Args() args: SupportThreadsArgs) {
    return this.service.getQueue(args);
  }

  @RequirePermission('support.message')
  @Query(() => SupportThread, { name: 'supportThread', description: 'Any customer conversation' })
  getSupportThread(@Args('threadId', { type: () => ID }) threadId: string) {
    return this.service.getThread(threadId);
  }

  @RequirePermission('support.message')
  @Mutation(() => SupportThread, {
    name: 'replyToSupportThread',
    description:
      'Replies to a customer, who is emailed and sees it in their feed; refused on a closed thread (SUPPORT_THREAD_CLOSED) (audited)',
  })
  replyToSupportThread(@ActiveUser('id') staffId: string, @Args('input') input: SupportMessageInput) {
    return this.service.reply(staffId, input);
  }

  @RequirePermission('support.message')
  @Mutation(() => SupportThread, { name: 'closeSupportThread', description: 'Closes a conversation (audited)' })
  closeSupportThread(@ActiveUser('id') staffId: string, @Args('threadId', { type: () => ID }) threadId: string) {
    return this.service.close(staffId, threadId);
  }

  @RequirePermission('support.message')
  @Mutation(() => SupportThread, {
    name: 'reopenSupportThread',
    description: 'Reopens a closed conversation (SUPPORT_THREAD_NOT_CLOSED otherwise) (audited)',
  })
  reopenSupportThread(@ActiveUser('id') staffId: string, @Args('threadId', { type: () => ID }) threadId: string) {
    return this.service.reopen(staffId, threadId);
  }

  @ResolveField(() => PublicProfile)
  async customer(@Parent() thread: SupportThreadView): Promise<PublicProfile> {
    return toPublicProfile(await this.usersLoader.loader.load(thread.customerId));
  }

  @ResolveField(() => [SupportMessage])
  messages(@Parent() thread: SupportThreadView, @Args() args: SupportMessagesArgs) {
    return this.service.getMessages(thread.id, args);
  }
}
