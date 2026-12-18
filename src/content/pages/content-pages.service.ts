import { Injectable, NotFoundException } from '@nestjs/common';
import { ContentPage, Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService, fieldChanges, fieldValues } from '../../commons/audit.service';
import { liveWhere, scheduleProblem } from '../schedule';
import { contentPageBodyProblem, contentPagePath } from './content-page-rules';
import { CreateContentPageInput, UpdateContentPageInput } from './content-page.entities';
import { badRequest, conflict, Refusal } from '../../commons/refusals';

// The body is audited by length only: a policy page can be 50,000 characters, the audit row is no archive.
const AUDITED_FIELDS = [
  'path',
  'title',
  'metaTitle',
  'metaDescription',
  'isActive',
  'startsAt',
  'endsAt',
] as const satisfies readonly (keyof ContentPage)[];
const REQUIRED_FIELDS = ['path', 'title', 'body', 'isActive'] as const;

function audited(page: ContentPage) {
  return { ...fieldValues(page, AUDITED_FIELDS), bodyLength: page.body.length };
}

@Injectable()
export class ContentPagesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** The live page at `path` (trailing "/" ignored), or null. */
  async findLive(path: string, now: Date = new Date()): Promise<ContentPage | null> {
    const checked = contentPagePath(path);
    if (checked.problem !== undefined) return null;
    return this.prisma.contentPage.findFirst({ where: { path: checked.path, ...liveWhere(now) } });
  }

  /** Every live page, by path (for footer links). */
  findAllLive(now: Date = new Date()): Promise<ContentPage[]> {
    return this.prisma.contentPage.findMany({ where: liveWhere(now), orderBy: { path: 'asc' } });
  }

  findAll(): Promise<ContentPage[]> {
    return this.prisma.contentPage.findMany({ orderBy: { path: 'asc' } });
  }

  async create(input: CreateContentPageInput, actorId: string): Promise<ContentPage> {
    const data = { ...input, path: this.checkedPath(input.path) };
    this.assertBody(data.body);
    this.assertSchedule(data.startsAt ?? null, data.endsAt ?? null);
    await this.assertPathFree(data.path);
    return this.audit.record(
      (tx) => tx.contentPage.create({ data }),
      (page) => ({
        entity: 'ContentPage',
        entityId: page.id,
        action: 'CREATE',
        userId: actorId,
        details: { after: audited(page) },
      }),
    );
  }

  async update(id: string, input: UpdateContentPageInput, actorId: string): Promise<ContentPage> {
    const existing = await this.findOrThrow(id);
    const nulled = REQUIRED_FIELDS.find((field) => input[field] === null);
    if (nulled) throw badRequest('FIELD_NOT_NULLABLE', `${nulled} cannot be null`, { fields: [nulled] });
    const data: Prisma.ContentPageUpdateInput = { ...input };
    if (input.path !== undefined) {
      data.path = this.checkedPath(input.path);
      if (data.path !== existing.path) await this.assertPathFree(data.path);
    }
    if (input.body !== undefined) this.assertBody(input.body);
    this.assertSchedule(
      input.startsAt !== undefined ? input.startsAt : existing.startsAt,
      input.endsAt !== undefined ? input.endsAt : existing.endsAt,
    );
    return this.audit.record(
      (tx) => tx.contentPage.update({ where: { id }, data }),
      (page) => ({
        entity: 'ContentPage',
        entityId: id,
        action: 'UPDATE',
        userId: actorId,
        details: {
          changes: fieldChanges(existing, page, AUDITED_FIELDS),
          ...(page.body !== existing.body && { bodyLength: { from: existing.body.length, to: page.body.length } }),
        },
      }),
    );
  }

  async remove(id: string, actorId: string): Promise<ContentPage> {
    await this.findOrThrow(id);
    return this.audit.record(
      (tx) => tx.contentPage.delete({ where: { id } }),
      (page) => ({
        entity: 'ContentPage',
        entityId: id,
        action: 'DELETE',
        userId: actorId,
        details: { before: audited(page) },
      }),
    );
  }

  private async findOrThrow(id: string): Promise<ContentPage> {
    const page = await this.prisma.contentPage.findUnique({ where: { id } });
    if (!page) throw new NotFoundException(`Content page "${id}" not found`);
    return page;
  }

  private checkedPath(path: string): string {
    const checked = contentPagePath(path);
    if (checked.problem !== undefined) throw badRequest('INVALID_PATH', `path: ${checked.problem}`, { field: 'path' });
    return checked.path;
  }

  private async assertPathFree(path: string): Promise<void> {
    if (await this.prisma.contentPage.findUnique({ where: { path } })) {
      throw conflict(Refusal.ALREADY_EXISTS, `A content page already uses "${path}"`, { fields: ['path'] });
    }
  }

  private assertBody(body: string): void {
    const problem = contentPageBodyProblem(body);
    if (problem) throw badRequest('INVALID_CONTENT_BODY', `body: ${problem}`);
  }

  private assertSchedule(startsAt: Date | null, endsAt: Date | null): void {
    const problem = scheduleProblem(startsAt, endsAt);
    if (problem) throw badRequest('INVALID_DATE_RANGE', problem);
  }
}
