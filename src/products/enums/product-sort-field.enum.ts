import { registerEnumType } from '@nestjs/graphql';

export enum ProductSortField {
  RELEVANCE = 'relevance',
  NAME = 'name',
  CREATED_AT = 'createdAt',
  UPDATED_AT = 'updatedAt',
  PRICE = 'price',
  RATING = 'rating',
  POPULARITY = 'popularity',
}

registerEnumType(ProductSortField, {
  name: 'ProductSortField',
  description: 'Fields by which products can be sorted',
  valuesMap: {
    RELEVANCE: { description: 'Best search match first (ignores sortOrder); without search text, newest first' },
    NAME: { description: 'Sort by product name' },
    CREATED_AT: { description: 'Sort by creation date' },
    UPDATED_AT: { description: 'Sort by last update date' },
    PRICE: {
      description:
        'Lowest active variant price (within priceMin/priceMax, and sellable with inStock true; promotions and price ' +
        'lists not applied); products without a price come last in either order',
    },
    RATING: { description: 'Average review rating; products without reviews come last in either order' },
    POPULARITY: {
      description:
        'Units sold in the last 30 days (UTC, today included) net of units refunded, from the analytics rollups ' +
        '(up to 15 minutes behind)',
    },
  },
});
