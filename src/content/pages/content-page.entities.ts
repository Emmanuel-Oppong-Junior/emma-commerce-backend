import { Field, ID, InputType, ObjectType, PartialType } from '@nestjs/graphql';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { ScheduledContent } from '../entities/scheduled.entity';
import { ScheduleInput } from '../dto/schedule.input';
import { META_DESCRIPTION_MAX_LENGTH, META_TITLE_MAX_LENGTH } from '../../seo/slug';
import { MAX_PAGE_BODY_LENGTH, MAX_PAGE_TITLE_LENGTH } from './content-page-rules';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

@ObjectType({
  description: 'A storefront content page (P10-K.6): terms, privacy, returns, delivery, FAQ, about, read by its path',
})
export class ContentPage extends ScheduledContent {
  @Field(() => ID)
  id: string;

  @Field(() => String, { description: 'Storefront path, e.g. /terms (no query, no trailing "/"); unique' })
  path: string;

  @Field(() => String)
  title: string;

  @Field(() => String, {
    description: 'Markdown: render with HTML off. No HTML or images; links go to an internal path or an https URL',
  })
  body: string;

  @Field(() => String, { nullable: true, description: 'Page title for search engines' })
  metaTitle: string | null;

  @Field(() => String, { nullable: true, description: 'Page description for search engines' })
  metaDescription: string | null;
}

@InputType()
export class CreateContentPageInput extends ScheduleInput {
  @Field(() => String, {
    description:
      'Storefront path: an internal path starting with one "/", no query or fragment, max 500 characters, not "/"; ' +
      'a trailing "/" is dropped. Unique',
  })
  @IsString()
  path: string;

  @Field(() => String, { description: `Max ${MAX_PAGE_TITLE_LENGTH} characters` })
  @Transform(trim)
  @IsNotEmpty()
  @MaxLength(MAX_PAGE_TITLE_LENGTH)
  title: string;

  @Field(() => String, {
    description:
      `Markdown, 1-${MAX_PAGE_BODY_LENGTH} characters, under the homepage RICH_TEXT rules: headings, emphasis, ` +
      'lists and links to an internal path or an https URL; no HTML, images or control characters',
  })
  @Transform(trim)
  @IsString()
  body: string;

  @Field(() => String, { nullable: true, description: `Max ${META_TITLE_MAX_LENGTH} characters` })
  @Transform(trim)
  @IsOptional()
  @IsString()
  @MaxLength(META_TITLE_MAX_LENGTH)
  metaTitle?: string | null;

  @Field(() => String, { nullable: true, description: `Max ${META_DESCRIPTION_MAX_LENGTH} characters` })
  @Transform(trim)
  @IsOptional()
  @IsString()
  @MaxLength(META_DESCRIPTION_MAX_LENGTH)
  metaDescription?: string | null;
}

@InputType()
export class UpdateContentPageInput extends PartialType(CreateContentPageInput) {}
