import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MysqlSchemaError, toMysqlSchema } from './mysql-schema';

const HEAD = `generator client {
  provider        = "prisma-client"
  output          = "../src/generated/prisma"
  moduleFormat    = "cjs"
  previewFeatures = ["fullTextSearchPostgres", "partialIndexes"]
}

datasource db {
  provider = "postgresql"
}
`;

const schemaWith = (models: string) => `${HEAD}\n${models}`;

/** The transformed lines of one model, whitespace collapsed. */
function modelLines(schema: string, model: string): string[] {
  const body = new RegExp(`\\nmodel ${model} \\{\\n([\\s\\S]*?)\\n\\}`).exec(schema);
  if (!body) throw new Error(`model ${model} not in the output`);
  return body[1]
    .split('\n')
    .map((line) => line.trim().replace(/\s+/g, ' '))
    .filter(Boolean);
}

function problemsOf(schema: string): readonly string[] {
  try {
    toMysqlSchema(schema);
  } catch (error) {
    if (error instanceof MysqlSchemaError) return error.problems;
    throw error;
  }
  throw new Error('the schema was accepted');
}

describe('toMysqlSchema', () => {
  describe('generator and datasource', () => {
    const output = toMysqlSchema(schemaWith('model Tag {\n  id String @id @default(cuid())\n}\n'));

    it('switches the provider to mysql', () => {
      expect(output).toMatch(/datasource db \{\n\s+provider = "mysql"\n\}/);
    });

    it('drops the PostgreSQL-only preview features and keeps the others', () => {
      expect(output).not.toContain('previewFeatures');
      const kept = toMysqlSchema(
        schemaWith('model Tag {\n  id String @id\n}\n').replace(
          '["fullTextSearchPostgres", "partialIndexes"]',
          '["partialIndexes", "relationJoins"]',
        ),
      );
      expect(kept).toContain('previewFeatures = ["relationJoins"]');
    });

    it('writes the client to the same folder from prisma/mysql/', () => {
      expect(output).toContain('output          = "../../src/generated/prisma"');
    });

    it('starts with the generated-file header and ends with the TransactionLock model', () => {
      expect(output.startsWith('// Generated from prisma/schema.prisma by `npm run schema:mysql`')).toBe(true);
      expect(output).toContain('Do not edit.');
      expect(modelLines(output, 'TransactionLock')).toEqual(['id Int @id']);
    });
  });

  describe('list columns', () => {
    const output = toMysqlSchema(
      schemaWith(`model Product {
  id              String            @id
  images          String[]
  photoPublicIds  String[]          @default([])
  deliveryOptions DeliveryOptions[] @default([LOCAL_DELIVERY])
  tags            Tag[]
}

model Tag {
  id       String    @id
  products Product[]
}

enum DeliveryOptions {
  LOCAL_DELIVERY
  SELECTED_REGIONS
}
`),
    );

    it('turns scalar and enum lists into optional JSON without their defaults', () => {
      expect(modelLines(output, 'Product')).toEqual(
        expect.arrayContaining(['images Json?', 'photoPublicIds Json?', 'deliveryOptions Json?']),
      );
    });

    it('keeps relation lists', () => {
      expect(modelLines(output, 'Product')).toContain('tags Tag[]');
      expect(modelLines(output, 'Tag')).toContain('products Product[]');
    });
  });

  describe('the search vector', () => {
    const output = toMysqlSchema(
      schemaWith(`model Product {
  id           String                   @id
  name         String                   @db.VarChar(255)
  /// Full-text document, kept by database triggers
  searchVector Unsupported("tsvector")?

  @@index([searchVector], type: Gin)
}
`),
    );

    it('is replaced by an application-kept search text with its own comment', () => {
      const lines = modelLines(output, 'Product');
      expect(lines).toContain('searchText String? @db.MediumText');
      expect(lines.join('\n')).not.toMatch(/searchVector|kept by database triggers/);
    });

    it('takes its GIN index with it', () => {
      expect(output).not.toContain('@@index([searchVector]');
      expect(output).toContain('//   Product_searchVector_idx');
    });

    it('refuses any other Unsupported column', () => {
      expect(problemsOf(schemaWith('model Shape {\n  id String @id\n  area Unsupported("polygon")\n}\n'))).toEqual([
        'Shape.area: no MySQL type for Unsupported("polygon")',
      ]);
    });
  });

  describe('indexes MySQL cannot have', () => {
    const output = toMysqlSchema(
      schemaWith(`model Address {
  id        String  @id
  userId    String
  isDefault Boolean @default(false)

  @@unique([userId], map: "Address_one_default_per_user", where: raw("\\"isDefault\\""))
  @@index([userId])
}

model Variant {
  id         String  @id
  productId  String
  optionsKey String  @default("")
  isActive   Boolean @default(true)
  sku        String  @unique
  attributes Json    @default("{}")

  @@unique([productId, optionsKey], where: raw("\\"isActive\\""))
  /// Staff lookup by SKU ignoring case: ILIKE
  @@index([sku(ops: raw("gin_trgm_ops"))], type: Gin, map: "Variant_sku_trgm_idx")
  @@index([attributes(ops: JsonbPathOps)], type: Gin)
}
`),
    );

    it('removes the partial unique indexes and lists them, by map or default name', () => {
      expect(output).not.toContain('where:');
      expect(output).toMatch(
        /to emulate \(ADR-0018 §5\):\n\/\/ {3}Address_one_default_per_user\n\/\/ {3}Variant_productId_optionsKey_key\n/,
      );
    });

    it('removes GIN indexes with their comment and lists them', () => {
      expect(output).not.toMatch(/type: Gin|gin_trgm_ops|ILIKE/);
      expect(output).toMatch(/full text\):\n\/\/ {3}Variant_attributes_idx\n\/\/ {3}Variant_sku_trgm_idx\n/);
    });

    it('keeps the other indexes', () => {
      expect(modelLines(output, 'Address')).toContain('@@index([userId])');
    });
  });

  describe('string sizes', () => {
    const output = toMysqlSchema(
      schemaWith(`model User {
  id          String   @id @default(cuid())
  email       String   @unique
  name        String?
  bio         String?  @db.Text
  nickname    String?  @db.VarChar(40)
  locale      String   @default("en")
  phone       String?
  addresses   Address[]

  @@index([phone])
}

model Address {
  id     String @id @default(cuid())
  userId String
  user   User   @relation(fields: [userId], references: [id], onDelete: Cascade)
  street String
}

model ContentPage {
  id   String @id
  body String
}
`),
    );

    it('keeps ids, unique and indexed columns, relation keys and literal defaults at VARCHAR(191)', () => {
      expect(modelLines(output, 'User')).toEqual(
        expect.arrayContaining(['id String @id @default(cuid())', 'locale String @default("en")', 'phone String?']),
      );
      expect(modelLines(output, 'Address')).toContain('userId String');
    });

    it('gives keys the length their validated input needs', () => {
      expect(modelLines(output, 'User')).toContain('email String @unique @db.VarChar(254)');
    });

    it('keeps an explicit VARCHAR', () => {
      expect(modelLines(output, 'User')).toContain('nickname String? @db.VarChar(40)');
    });

    it('makes other strings TEXT, explicit TEXT and long text MEDIUMTEXT', () => {
      expect(modelLines(output, 'User')).toEqual(
        expect.arrayContaining(['name String? @db.Text', 'bio String? @db.MediumText']),
      );
      expect(modelLines(output, 'Address')).toContain('street String @db.Text');
      expect(modelLines(output, 'ContentPage')).toContain('body String @db.MediumText');
    });

    it('refuses an indexed TEXT column', () => {
      expect(
        problemsOf(schemaWith('model Note {\n  id String @id\n  body String @db.Text\n\n  @@index([body])\n}\n')),
      ).toEqual(['Note.body: an indexed column cannot be TEXT on MySQL', 'Note(body): MySQL cannot index body']);
    });

    it('refuses a native type it has no mapping for', () => {
      expect(problemsOf(schemaWith('model Device {\n  id String @id @db.Uuid\n}\n'))).toEqual([
        'Device.id: no MySQL mapping chosen for @db.Uuid',
      ]);
    });
  });

  describe('InnoDB limits', () => {
    it('refuses an index key over 3,072 bytes', () => {
      const columns = ['a', 'b', 'c', 'd', 'e'];
      const model = `model Wide {\n  id String @id\n${columns.map((name) => `  ${name} String`).join('\n')}\n\n  @@index([${columns.join(', ')}])\n}\n`;
      expect(problemsOf(schemaWith(model))).toEqual([
        "Wide(a, b, c, d, e): index key of 3820 bytes, over InnoDB's 3072",
      ]);
    });

    it('names constraints past 64 characters deterministically, within the limit', () => {
      const model = `model PickupLocationStockLocationPriorityAssignment {
  pickupLocationIdentifier String
  stockLocationIdentifierValue String @unique
  location StockLocationWithAVeryLongName @relation(fields: [pickupLocationIdentifier], references: [id])

  @@id([pickupLocationIdentifier])
  @@index([pickupLocationIdentifier, stockLocationIdentifierValue])
}

model StockLocationWithAVeryLongName {
  id String @id
  assignments PickupLocationStockLocationPriorityAssignment[]
}
`;
      const output = toMysqlSchema(schemaWith(model));
      const names = [...output.matchAll(/map: "([^"]+)"/g)].map((match) => match[1]);
      expect(names).toEqual([
        expect.stringMatching(/^PickupLocationStockLocationPriorityAssignment_stock_[0-9a-f]{8}_key$/),
        expect.stringMatching(/^PickupLocationStockLocationPriorityAssignment_pick_[0-9a-f]{8}_fkey$/),
        expect.stringMatching(/^PickupLocationStockLocationPriorityAssignment_picku_[0-9a-f]{8}_idx$/),
      ]);
      for (const name of names) expect(name).toHaveLength(64);
      expect(toMysqlSchema(schemaWith(model))).toBe(output);
    });
  });

  it('refuses an explicit name MySQL cannot hold', () => {
    const name = `Tag_${'x'.repeat(61)}`;
    expect(
      problemsOf(schemaWith(`model Tag {\n  id String @id\n  name String\n\n  @@index([name], map: "${name}")\n}\n`)),
    ).toEqual([`Tag: "${name}" is longer than MySQL's 64 characters`]);
  });

  describe('relations', () => {
    const output = toMysqlSchema(
      schemaWith(`model Address {
  id     String  @id
  userId String
  user   User    @relation(fields: [userId], references: [id], onDelete: Cascade)
  zoneId String?
  zone   Zone?   @relation("AddressZone", fields: [zoneId], references: [id], onUpdate: Cascade)
}

model User {
  id        String    @id
  addresses Address[]
}

model Zone {
  id        String    @id
  addresses Address[] @relation("AddressZone")
}
`),
    );

    it('stop keys cascading on update, which MySQL refuses next to a CHECK on the column', () => {
      expect(modelLines(output, 'Address')).toContain(
        'user User @relation(fields: [userId], references: [id], onDelete: Cascade, onUpdate: Restrict)',
      );
    });

    it('keep an explicit onUpdate and leave the other side alone', () => {
      expect(modelLines(output, 'Address')).toContain(
        'zone Zone? @relation("AddressZone", fields: [zoneId], references: [id], onUpdate: Cascade)',
      );
      expect(modelLines(output, 'User')).toContain('addresses Address[]');
      expect(modelLines(output, 'Zone')).toContain('addresses Address[] @relation("AddressZone")');
    });
  });

  it('reports a referential action InnoDB cannot do', () => {
    const schema = schemaWith(`model Order {
  id     String  @id
  zoneId String? @default("zone_default")
  zone   Zone?   @relation(fields: [zoneId], references: [id], onDelete: SetDefault)
}

model Zone {
  id     String  @id
  orders Order[]
}
`);
    expect(problemsOf(schema)).toEqual(['Order.zone: MySQL (InnoDB) cannot do onDelete: SetDefault']);
  });

  it('transforms the reference schema without a problem', () => {
    const output = toMysqlSchema(readFileSync(join(__dirname, '../../../prisma/schema.prisma'), 'utf8'));
    expect(output).toContain('provider = "mysql"');
    expect(output).not.toMatch(/String\[\]|Unsupported\(|type: Gin|where: raw|previewFeatures/);
    expect(output).toContain('model TransactionLock {');
  });
});
