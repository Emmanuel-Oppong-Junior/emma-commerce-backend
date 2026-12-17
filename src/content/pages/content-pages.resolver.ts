import { Args, ID, Mutation, Query, Resolver } from '@nestjs/graphql';
import { Auth } from '../../iam/authentication/decorators/auth.decorator';
import { AuthType } from '../../iam/authentication/enums/auth-type.enum';
import { ActiveUser } from '../../iam/authentication/decorators/active-user.decorator';
import { RequirePermission } from '../../iam/authorization/policy.decorators';
import { ContentPagesService } from './content-pages.service';
import { ContentPage, CreateContentPageInput, UpdateContentPageInput } from './content-page.entities';

@Resolver(() => ContentPage)
export class ContentPagesResolver {
  constructor(private readonly contentPagesService: ContentPagesService) {}

  @Auth(AuthType.Optional)
  @Query(() => ContentPage, {
    nullable: true,
    description:
      'The live content page at a storefront path (e.g. /terms, /privacy; trailing "/" ignored); null when there is none',
  })
  contentPage(@Args('path', { type: () => String }) path: string) {
    return this.contentPagesService.findLive(path);
  }

  @Auth(AuthType.Optional)
  @Query(() => [ContentPage], { description: 'Every live content page, by path (for footer links)' })
  contentPages() {
    return this.contentPagesService.findAllLive();
  }

  @RequirePermission('content.view')
  @Query(() => [ContentPage], { description: 'Admin: every content page, live or not, by path' })
  adminContentPages() {
    return this.contentPagesService.findAll();
  }

  @RequirePermission('content.manage')
  @Mutation(() => ContentPage, {
    description:
      'Admin: create a content page (audited). BAD_REQUEST for a path that is not internal or a body that breaks the ' +
      'markdown rules; CONFLICT when the path is taken',
  })
  createContentPage(@ActiveUser('id') actorId: string, @Args('input') input: CreateContentPageInput) {
    return this.contentPagesService.create(input, actorId);
  }

  @RequirePermission('content.manage')
  @Mutation(() => ContentPage, { description: 'Admin: change a content page (audited)' })
  updateContentPage(
    @ActiveUser('id') actorId: string,
    @Args('id', { type: () => ID }) id: string,
    @Args('input') input: UpdateContentPageInput,
  ) {
    return this.contentPagesService.update(id, input, actorId);
  }

  @RequirePermission('content.manage')
  @Mutation(() => ContentPage, { description: 'Admin: delete a content page (audited)' })
  deleteContentPage(@ActiveUser('id') actorId: string, @Args('id', { type: () => ID }) id: string) {
    return this.contentPagesService.remove(id, actorId);
  }
}
