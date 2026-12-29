import { Module } from '@nestjs/common';
import { ProductsService } from './products.service';
import { ProductsResolver } from './products.resolver';
import { TagModule } from '../tag/tag.module';
import { PromotionsModule } from '../promotions/promotions.module';
import { PromotionLoader } from './loaders/promotion.loader';
import { VariantsLoader } from './loaders/variants.loader';
import { VariantSummaryLoader } from './loaders/variant-summary.loader';
import { VariantFieldsResolver } from './variant-fields.resolver';
import { ReviewsLoader } from './loaders/reviews.loader';
import { ProductsLoader } from './loaders/products.loader';
import { PrismaModule } from '../prisma/prisma.module';
import { ProductsRepository } from './products.repository';
import { TaxModule } from '../tax/tax.module';
import { PriceListsModule } from '../price-lists/price-lists.module';
import { StoreModule } from '../store/store.module';
import { CommonsModule } from '../commons/commons.module';
import { ProductTypesModule } from '../product-types/product-types.module';
import { VariantModule } from '../variant/variant.module';
import { InventoryModule } from '../inventory/inventory.module';
import {
  BrandProductsResolver,
  CategoryProductsResolver,
  SubCategoryProductsResolver,
} from './nested-products.resolver';
import { ProductSearch } from './search/product-search.port';
import { PostgresProductSearch } from './search/postgres/postgres-product-search';
import { MysqlProductSearch } from './search/mysql/mysql-product-search';
import { BUILD_DIALECT } from '../prisma/dialects/build-dialect';
import { SearchSynonymsRepository } from './search/synonyms/search-synonyms.repository';
import { SearchSynonymsService } from './search/synonyms/search-synonyms.service';
import { SearchSynonymsResolver } from './search/synonyms/search-synonyms.resolver';
import { SeoModule } from '../seo/seo.module';
import { RelatedProductsService } from './related/related-products.service';
import { RelatedProductsLoader, RelatedProductsResolver } from './related/related-products.resolver';

@Module({
  providers: [
    ProductsResolver,
    CategoryProductsResolver,
    SubCategoryProductsResolver,
    BrandProductsResolver,
    ProductsService,
    ProductsRepository,
    PromotionLoader,
    VariantsLoader,
    VariantSummaryLoader,
    VariantFieldsResolver,
    ReviewsLoader,
    ProductsLoader,
    { provide: ProductSearch, useClass: BUILD_DIALECT === 'mysql' ? MysqlProductSearch : PostgresProductSearch },
    SearchSynonymsRepository,
    SearchSynonymsService,
    SearchSynonymsResolver,
    RelatedProductsService,
    RelatedProductsLoader,
    RelatedProductsResolver,
  ],
  imports: [
    TagModule,
    PromotionsModule,
    PriceListsModule,
    StoreModule,
    PrismaModule,
    TaxModule,
    CommonsModule,
    ProductTypesModule,
    VariantModule,
    InventoryModule,
    SeoModule,
  ],
  exports: [ProductsLoader, ProductsService],
})
export class ProductsModule {}
