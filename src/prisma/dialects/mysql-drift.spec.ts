import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MysqlCatalog, MysqlEmulation, mysqlDrift, parseEmulation } from './mysql-drift';

const EMULATION: MysqlEmulation = {
  binaryCollation: 'utf8mb4_bin',
  caseInsensitiveCollation: 'utf8mb4_unicode_520_ci',
  caseInsensitiveColumns: { User: ['email'] },
  generatedColumns: { Address: ['isDefaultUnique'], Variant: ['activeOptionsKeyHash', 'otherHash'] },
  uniqueIndexes: { Address: ['Address_one_default_per_user'] },
  fulltextIndexes: { Product: ['Product_searchText_idx'] },
  checkConstraints: { Store: ['Store_singleton_true'], Variant: ['Variant_optionValues_object'] },
  transactionLockRows: 4096,
};

const PRISMA_DIFF = `
-- DropIndex
DROP INDEX \`Address_one_default_per_user\` ON \`Address\`;

-- DropIndex
DROP INDEX \`Product_searchText_idx\` ON \`Product\`;

-- AlterTable
ALTER TABLE \`Address\` DROP COLUMN \`isDefaultUnique\`;

-- AlterTable
ALTER TABLE \`Variant\` DROP COLUMN \`activeOptionsKeyHash\`,
    DROP COLUMN \`otherHash\`;
`;

function catalog(overrides: Partial<MysqlCatalog> = {}): MysqlCatalog {
  return {
    databaseCollation: 'utf8mb4_bin',
    tables: [
      { table: 'Address', collation: 'utf8mb4_bin' },
      { table: '_prisma_migrations', collation: 'utf8mb4_unicode_ci' },
    ],
    columns: [
      { table: 'User', column: 'email', collation: 'utf8mb4_unicode_520_ci', generated: false },
      { table: 'User', column: 'password', collation: 'utf8mb4_bin', generated: false },
      { table: 'User', column: 'createdAt', collation: null, generated: false },
      { table: 'Address', column: 'isDefaultUnique', collation: null, generated: true },
      { table: 'Variant', column: 'activeOptionsKeyHash', collation: 'utf8mb4_bin', generated: true },
      { table: 'Variant', column: 'otherHash', collation: 'utf8mb4_bin', generated: true },
      { table: '_prisma_migrations', column: 'id', collation: 'utf8mb4_unicode_ci', generated: false },
    ],
    indexes: [
      { table: 'Address', name: 'Address_one_default_per_user', unique: true, type: 'BTREE' },
      { table: 'Product', name: 'Product_searchText_idx', unique: false, type: 'FULLTEXT' },
    ],
    checks: [
      { table: 'Store', name: 'Store_singleton_true', clause: '`singleton` = true' },
      { table: 'Variant', name: 'Variant_optionValues_object', clause: "json_type(`optionValues`) = 'OBJECT'" },
    ],
    transactionLocks: { rows: 4096, minId: 0, maxId: 4095 },
    ...overrides,
  };
}

describe('mysqlDrift', () => {
  it('finds none when Prisma drops exactly the listed objects and the catalogue matches the list', () => {
    expect(mysqlDrift(PRISMA_DIFF, catalog(), EMULATION)).toEqual([]);
  });

  describe("Prisma's diff", () => {
    it('reports any other statement', () => {
      const diff = `${PRISMA_DIFF}\n-- CreateTable\nCREATE TABLE \`Thing\` (\n    \`id\` VARCHAR(191) NOT NULL\n);\n`;
      expect(mysqlDrift(diff, catalog(), EMULATION)).toEqual([
        'Prisma reports a difference the emulation list does not explain: CREATE TABLE `Thing` ( `id` VARCHAR(191) NOT NULL )',
      ]);
    });

    it('reports dropping an index or column that is not listed, even next to listed ones', () => {
      const diff = PRISMA_DIFF.replace('DROP COLUMN `otherHash`', 'DROP COLUMN `stray`').concat(
        'DROP INDEX `Address_userId_idx` ON `Address`;\n',
      );
      expect(mysqlDrift(diff, catalog(), EMULATION)).toEqual([
        'Prisma reports a difference the emulation list does not explain: ALTER TABLE `Variant` DROP COLUMN `activeOptionsKeyHash`, DROP COLUMN `stray`',
        'Prisma reports a difference the emulation list does not explain: DROP INDEX `Address_userId_idx` ON `Address`',
        'column Variant.activeOptionsKeyHash is in the emulation list, not in the database',
        'column Variant.otherHash is in the emulation list, not in the database',
      ]);
    });

    it('reports a listed index or column Prisma does not drop: the database lacks it', () => {
      const diff = PRISMA_DIFF.replace('DROP INDEX `Product_searchText_idx` ON `Product`;', '').replace(
        'ALTER TABLE `Address` DROP COLUMN `isDefaultUnique`;',
        '',
      );
      expect(mysqlDrift(diff, catalog(), EMULATION)).toEqual([
        'index Product.Product_searchText_idx is in the emulation list, not in the database',
        'column Address.isDefaultUnique is in the emulation list, not in the database',
      ]);
    });
  });

  describe('collations', () => {
    it("reports the database's and a table's default other than binary, but not Prisma's own table", () => {
      const drift = mysqlDrift(
        PRISMA_DIFF,
        catalog({
          databaseCollation: 'utf8mb4_general_ci',
          tables: [
            { table: 'Address', collation: 'utf8mb4_unicode_ci' },
            { table: '_prisma_migrations', collation: 'utf8mb4_unicode_ci' },
          ],
        }),
        EMULATION,
      );
      expect(drift).toEqual([
        "the database's default collation is utf8mb4_general_ci, expected utf8mb4_bin",
        'table Address has collation utf8mb4_unicode_ci, expected utf8mb4_bin',
      ]);
    });

    it('reports a column that is not binary unless listed, and a listed one that is not case-insensitive', () => {
      const columns = catalog().columns.map((column) =>
        column.column === 'email'
          ? { ...column, collation: 'utf8mb4_bin' }
          : column.column === 'password'
            ? { ...column, collation: 'utf8mb4_general_ci' }
            : column,
      );
      expect(mysqlDrift(PRISMA_DIFF, catalog({ columns }), EMULATION)).toEqual([
        'column User.email has collation utf8mb4_bin, expected utf8mb4_unicode_520_ci',
        'column User.password has collation utf8mb4_general_ci, expected utf8mb4_bin',
      ]);
    });

    it('reports a listed case-insensitive column the database has no text column for', () => {
      const columns = catalog().columns.filter((column) => column.column !== 'email');
      expect(mysqlDrift(PRISMA_DIFF, catalog({ columns }), EMULATION)).toEqual([
        'column User.email is listed as case-insensitive, not a text column in the database',
      ]);
    });
  });

  it('reports a listed unique index that is not unique and a FULLTEXT one of another type', () => {
    const indexes = [
      { table: 'Address', name: 'Address_one_default_per_user', unique: false, type: 'BTREE' },
      { table: 'Product', name: 'Product_searchText_idx', unique: false, type: 'BTREE' },
    ];
    expect(mysqlDrift(PRISMA_DIFF, catalog({ indexes }), EMULATION)).toEqual([
      "index Address.Address_one_default_per_user is listed as unique, the database's is not",
      "index Product.Product_searchText_idx is listed as FULLTEXT, the database's is BTREE",
    ]);
  });

  it('reports a listed column that is not generated and a generated one that is not listed', () => {
    const columns = [
      ...catalog().columns.map((column) => (column.column === 'otherHash' ? { ...column, generated: false } : column)),
      { table: 'Order', column: 'searchKey', collation: 'utf8mb4_bin', generated: true },
    ];
    expect(mysqlDrift(PRISMA_DIFF, catalog({ columns }), EMULATION)).toEqual([
      "column Variant.otherHash is listed as generated, the database's is not",
      'column Order.searchKey is generated but not in the emulation list',
    ]);
  });

  describe('CHECK constraints', () => {
    it('reports one the database has and the list lacks, and the reverse', () => {
      const checks = [
        { table: 'Store', name: 'Store_singleton_true', clause: '`singleton` = true' },
        { table: 'Store', name: 'Store_extra', clause: '`nextOrderNumber` > 0' },
      ];
      expect(mysqlDrift(PRISMA_DIFF, catalog({ checks }), EMULATION)).toEqual([
        'CHECK constraint Store.Store_extra is in the database, not in the emulation list',
        'CHECK constraint Variant.Variant_optionValues_object is in the emulation list, not in the database',
      ]);
    });

    it('ignores the json_valid CHECK MariaDB names after each JSON column, but not a look-alike under another name', () => {
      const checks = [
        ...catalog().checks,
        { table: 'StaffRole', name: 'permissions', clause: 'json_valid(`permissions`)' },
        // as MariaDB prints it to a session with ANSI_QUOTES, like the application's
        { table: 'Product', name: 'images', clause: 'json_valid("images")' },
        { table: 'StaffRole', name: 'permissions_check', clause: 'json_valid(`permissions`)' },
      ];
      expect(mysqlDrift(PRISMA_DIFF, catalog({ checks }), EMULATION)).toEqual([
        'CHECK constraint StaffRole.permissions_check is in the database, not in the emulation list',
      ]);
    });
  });

  it.each([
    [{ rows: 4095, minId: 1, maxId: 4095 }, 'TransactionLock has 4095 rows with ids 1 to 4095'],
    [{ rows: 0, minId: null, maxId: null }, 'TransactionLock has 0 rows with ids - to -'],
  ])('reports TransactionLock rows other than 0 to 4095: %j', (transactionLocks, start) => {
    expect(mysqlDrift(PRISMA_DIFF, catalog({ transactionLocks }), EMULATION)).toEqual([
      `${start}, expected 4096 rows with ids 0 to 4095`,
    ]);
  });
});

describe('parseEmulation', () => {
  const file = JSON.parse(readFileSync(join(__dirname, '../../../prisma/mysql/emulation.json'), 'utf8')) as Record<
    string,
    unknown
  >;

  it('reads the committed emulation list', () => {
    const emulation = parseEmulation(file);
    expect(emulation.binaryCollation).toBe('utf8mb4_bin');
    expect(emulation.transactionLockRows).toBe(4096);
  });

  it('names what is wrong in a malformed list', () => {
    expect(() => parseEmulation([])).toThrow('the emulation list is not an object');
    expect(() => parseEmulation({ ...file, binaryCollation: '' })).toThrow(
      'binaryCollation must be a non-empty string',
    );
    expect(() => parseEmulation({ ...file, uniqueIndexes: { Address: 'one' } })).toThrow(
      'uniqueIndexes.Address must be a list of names',
    );
    expect(() => parseEmulation({ ...file, transactionLockRows: 0 })).toThrow(
      'transactionLockRows must be a positive integer, got 0',
    );
  });

  it('lists only objects the MySQL migrations create', () => {
    const migrations = join(__dirname, '../../../prisma/mysql/migrations');
    const sql = readdirSync(migrations, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => readFileSync(join(migrations, entry.name, 'migration.sql'), 'utf8'))
      .join('\n');
    const emulation = parseEmulation(file);
    const missing = (names: Record<string, readonly string[]>, pattern: (name: string) => RegExp) =>
      Object.values(names)
        .flat()
        .filter((name) => !pattern(name).test(sql));
    expect(missing(emulation.generatedColumns, (name) => new RegExp(`ADD COLUMN \`${name}\` .* AS \\(`))).toEqual([]);
    expect(missing(emulation.uniqueIndexes, (name) => new RegExp(`ADD UNIQUE INDEX \`${name}\``))).toEqual([]);
    expect(missing(emulation.fulltextIndexes, (name) => new RegExp(`ADD FULLTEXT INDEX \`${name}\``))).toEqual([]);
    expect(missing(emulation.checkConstraints, (name) => new RegExp(`ADD CONSTRAINT \`${name}\` CHECK`))).toEqual([]);
    const collation = emulation.caseInsensitiveCollation;
    expect(
      missing(emulation.caseInsensitiveColumns, (name) => new RegExp(`\`${name}\` \\S+ COLLATE ${collation}`)),
    ).toEqual([]);
  });
});
