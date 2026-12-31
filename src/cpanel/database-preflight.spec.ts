import { DatabaseFacts, databasePreflight, effectiveConnectionLimit, grantedPrivileges } from './database-preflight';

// What cPanel's MySQL Databases gives: ALL PRIVILEGES on one database, its underscores escaped in the grant.
const CPANEL_GRANTS = [
  'GRANT USAGE ON *.* TO `shop_api`@`localhost`',
  'GRANT ALL PRIVILEGES ON `shop\\_store`.* TO `shop_api`@`localhost`',
];

const facts = (overrides: Partial<DatabaseFacts> = {}): DatabaseFacts => ({
  version: '8.4.3',
  versionComment: 'MySQL Community Server - GPL',
  database: 'shop_store',
  grants: CPANEL_GRANTS,
  logBin: false,
  trustFunctionCreators: false,
  maxAllowedPacket: 64 * 1024 * 1024,
  maxConnections: 151,
  maxUserConnections: 0,
  userConnectionLimit: null,
  lowerCaseTableNames: 0,
  ...overrides,
});

describe('cPanel first start: database pre-flight', () => {
  it('lets a cPanel database through, guard triggers possible', () => {
    expect(databasePreflight(facts(), 5)).toEqual({ blocking: [], warnings: [], guards: 'possible' });
  });

  it('refuses servers older than MySQL 8.0 or MariaDB 10.6', () => {
    expect(databasePreflight(facts({ version: '5.7.44' }), 5).blocking).toEqual([
      'MySQL 5.7.44 is too old: the store needs MySQL 8.0 or MariaDB 10.6 or later',
    ]);
    const mariadb = (version: string) =>
      databasePreflight(facts({ version, versionComment: 'MariaDB Server' }), 5).blocking;
    expect(mariadb('10.5.27-MariaDB')).toHaveLength(1);
    expect(mariadb('10.6.20-MariaDB')).toEqual([]);
    expect(mariadb('11.4.4-MariaDB-log')).toEqual([]);
  });

  it('refuses a user that cannot change the tables, naming what it lacks', () => {
    const grants = ['GRANT SELECT, INSERT, UPDATE, DELETE, TRIGGER ON `shop\\_store`.* TO `shop_api`@`localhost`'];
    expect(databasePreflight(facts({ grants }), 5).blocking).toEqual([
      "the database user lacks CREATE, DROP, ALTER, INDEX, REFERENCES on shop_store: give it ALL PRIVILEGES on the database in cPanel's MySQL Databases",
    ]);
  });

  it('reads grants per database, with wildcards and global grants, and ignores other databases', () => {
    expect([...grantedPrivileges(['GRANT ALL PRIVILEGES ON `other`.* TO `u`@`%`'], 'shop_store')]).toEqual([]);
    expect(grantedPrivileges(['GRANT ALL ON `shop%`.* TO `u`@`%`'], 'shop_store').has('ALTER')).toBe(true);
    expect(grantedPrivileges(['GRANT ALL PRIVILEGES ON *.* TO `root`@`%`'], 'shop_store').has('SUPER')).toBe(true);
    expect(grantedPrivileges(['GRANT ALL ON `shop\\_store`.* TO `u`@`%`'], 'shopXstore').size).toBe(0);
  });

  it("reads grants quoted as the app's own connection shows them (ANSI_QUOTES)", () => {
    const listed = grantedPrivileges(
      [
        'GRANT USAGE ON *.* TO "shop_api"@"%" WITH MAX_USER_CONNECTIONS 20',
        'GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, DROP, REFERENCES, INDEX, ALTER, EVENT ON "shop_store".* TO "shop_api"@"%"',
      ],
      'shop_store',
    );
    expect(['SELECT', 'CREATE', 'ALTER', 'REFERENCES'].every((privilege) => listed.has(privilege))).toBe(true);
    expect(listed.has('TRIGGER')).toBe(false);
    expect(
      grantedPrivileges(['GRANT ALL PRIVILEGES ON "shop\\_store".* TO "u"@"%"'], 'shop_store').has('TRIGGER'),
    ).toBe(true);
  });

  it('predicts a refusal of the guard triggers, as a warning only', () => {
    const noTrigger = [
      'GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, DROP, ALTER, INDEX, REFERENCES ON `shop\\_store`.* TO `u`@`%`',
    ];
    const withoutTrigger = databasePreflight(facts({ grants: noTrigger }), 5);
    expect(withoutTrigger.blocking).toEqual([]);
    expect(withoutTrigger.guards).toBe('no-trigger-privilege');
    const binaryLog = databasePreflight(facts({ logBin: true }), 5);
    expect(binaryLog.guards).toBe('binary-log');
    expect(binaryLog.warnings[0]).toMatch(/binary logging is on without log_bin_trust_function_creators/);
    expect(databasePreflight(facts({ logBin: true, trustFunctionCreators: true }), 5).guards).toBe('possible');
  });

  it('refuses a pool the user cannot open, and warns when two processes might not fit', () => {
    expect(effectiveConnectionLimit(facts({ maxUserConnections: 25, userConnectionLimit: 20 }))).toBe(20);
    expect(effectiveConnectionLimit(facts({ maxUserConnections: 25 }))).toBe(25);
    expect(databasePreflight(facts({ userConnectionLimit: 10 }), 10).blocking).toEqual([
      'the database user may open 10 connections, too few for a pool of 10 and setup: set connectionLimit=4 in DATABASE_URL',
    ]);
    expect(databasePreflight(facts({ userConnectionLimit: 20 }), 10).warnings).toEqual([
      'the database user may open 20 connections: two Passenger processes with connectionLimit=10 each could run out (lower connectionLimit in DATABASE_URL)',
    ]);
    expect(databasePreflight(facts({ userConnectionLimit: 20 }), 5)).toMatchObject({ blocking: [], warnings: [] });
  });

  it('warns about a packet too small for an import and an unusual table-name setting', () => {
    expect(databasePreflight(facts({ maxAllowedPacket: 4 * 1024 * 1024, lowerCaseTableNames: 1 }), 5).warnings).toEqual(
      [
        'max_allowed_packet is 4 MB: product imports above that size will be refused',
        'lower_case_table_names is 1: the store is drilled with 0',
      ],
    );
  });
});
