import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { CreateBrandInput } from './dto/create-brand.input';
import { UpdateBrandInput } from './dto/update-brand.input';
import { Brand, Prisma } from '../generated/prisma/client';
import { BrandRepository } from './brand.repository';
import { SlugsService } from '../seo/slugs.service';

@Injectable()
export class BrandService {
  constructor(
    private readonly brandRepository: BrandRepository,
    private readonly slugs: SlugsService,
  ) {}

  /**
   * Creates a new brand in the database.
   * @returns The created brand.
   * @param createBrandInput
   */
  async createBrand(createBrandInput: CreateBrandInput): Promise<Brand> {
    await this.slugs.assertAvailable('BRAND', createBrandInput.slug);
    return this.brandRepository.create(createBrandInput);
  }

  /**
   * Updates an existing brand by ID.
   * @param id
   * @param updateBrandInput
   * @returns The updated brand.
   * @throws NotFoundException if the brand is not found.
   */
  async updateBrand(id: string, updateBrandInput: UpdateBrandInput): Promise<Brand> {
    await this.ensureBrandExists(id);
    await this.slugs.assertAvailable('BRAND', updateBrandInput.slug, id);
    return this.brandRepository.update(id, updateBrandInput);
  }

  /**
   * Retrieves a brand by its ID.
   * @param id - The ID of the brand.
   * @returns The brand if found.
   * @throws NotFoundException if the brand is not found.
   */
  async getBrandById(id: string): Promise<Brand | null> {
    return this.brandRepository.findById(id);
  }

  /** The brand whose current slug this is; an old slug finds nothing (resolveSlug follows it). */
  async getBrandBySlug(slug: string): Promise<Brand | null> {
    return this.brandRepository.findBySlug(slug);
  }

  /**
   * Retrieves all brands with optional pagination.
   * @returns A list of brands.
   * @param requestedField
   */
  async getAllBrands(requestedField: Prisma.BrandSelect = {}): Promise<Brand[]> {
    const queryOptions: Prisma.BrandFindManyArgs = {
      orderBy: { createdAt: 'desc' },
    };
    if (Object.keys(requestedField).length) queryOptions.select = { ...requestedField, id: true };
    return this.brandRepository.findMany(queryOptions);
  }

  /**
   * Deletes a brand no product uses (UAT-050: deleting one in use silently unbranded its products); the foreign key
   * refuses it too.
   */
  async deleteBrand(id: string): Promise<Brand> {
    await this.ensureBrandExists(id);
    const products = await this.brandRepository.countProducts(id);
    if (products > 0) {
      throw new ConflictException({
        message: `Brand "${id}" is used by ${products} product(s); move them to another brand first`,
        extensions: { reason: 'BRAND_IN_USE' },
      });
    }
    return this.brandRepository.delete(id);
  }

  /**
   * Checks if a brand exists by ID.
   * @param id - The ID of the brand.
   * @throws NotFoundException if the brand is not found.
   */
  private async ensureBrandExists(id: string): Promise<void> {
    const brand = await this.brandRepository.findById(id);
    if (!brand) throw new NotFoundException(`Brand with ID ${id} not found`);
  }
}
