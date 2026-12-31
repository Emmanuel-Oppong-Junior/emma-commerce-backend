/**
 * What a cPanel process checks in its database before changing anything (P12-C.4): the server's version, the user's
 * grants, whether the guard triggers can be installed, the packet size and the connections the user may open. Pure:
 * src/cpanel/first-start.ts reads the facts.
 */

export interface DatabaseFacts {
  /** VERSION() */
  version: string;
  /** @@version_comment */
  versionComment: string;
  /** The database the URL names. */
  database: string;
  /** SHOW GRANTS for the current user. */
  grants: string[];
  logBin: boolean;
  trustFunctionCreators: boolean;
  maxAllowedPacket: number;
  maxConnections: number;
  /** @@max_user_connections: 0 is no global per-user limit. */
  maxUserConnections: number;
  /** The account's own MAX_USER_CONNECTIONS, when set. */
  userConnectionLimit: number | null;
  lowerCaseTableNames: number;
}

/** How the guard triggers will fare: installable, refused for want of the TRIGGER privilege, or by the binary log. */
export type GuardsOutlook = 'possible' | 'no-trigger-privilege' | 'binary-log';

export interface Preflight {
  /** Problems that stop setup before any change. */
  blocking: string[];
  warnings: string[];
  guards: GuardsOutlook;
}

const MYSQL_MINIMUM = [8, 0];
const MARIADB_MINIMUM = [10, 6];
const IMPORT_PACKET_BYTES = 16 * 1024 * 1024;
/** The mariadb driver's pool size when DATABASE_URL names no connectionLimit. */
export const DEFAULT_CONNECTION_LIMIT = 10;
/** Migrations change tables, keys and foreign keys and add rows. */
const MIGRATION_PRIVILEGES = ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'CREATE', 'DROP', 'ALTER', 'INDEX', 'REFERENCES'];

export function databasePreflight(facts: DatabaseFacts, connectionLimit: number): Preflight {
  const blocking: string[] = [];
  const warnings: string[] = [];

  const mariadb = /mariadb/i.test(`${facts.version} ${facts.versionComment}`);
  const [major, minor] = facts.version.split(/[.-]/).map(Number);
  const [needMajor, needMinor] = mariadb ? MARIADB_MINIMUM : MYSQL_MINIMUM;
  if (major < needMajor || (major === needMajor && minor < needMinor)) {
    blocking.push(
      `${mariadb ? 'MariaDB' : 'MySQL'} ${facts.version} is too old: the store needs MySQL 8.0 or MariaDB 10.6 or later`,
    );
  }

  const privileges = grantedPrivileges(facts.grants, facts.database);
  const lacking = MIGRATION_PRIVILEGES.filter((privilege) => !privileges.has(privilege));
  if (lacking.length > 0) {
    blocking.push(
      `the database user lacks ${lacking.join(', ')} on ${facts.database}: give it ALL PRIVILEGES on the database in ` +
        "cPanel's MySQL Databases",
    );
  }

  const effective = effectiveConnectionLimit(facts);
  if (connectionLimit + 2 > effective) {
    blocking.push(
      `the database user may open ${effective} connections, too few for a pool of ${connectionLimit} and setup: set ` +
        `connectionLimit=${Math.max(1, Math.floor((effective - 2) / 2))} in DATABASE_URL`,
    );
  } else if (2 * connectionLimit + 2 > effective) {
    warnings.push(
      `the database user may open ${effective} connections: two Passenger processes with connectionLimit=` +
        `${connectionLimit} each could run out (lower connectionLimit in DATABASE_URL)`,
    );
  }

  if (facts.maxAllowedPacket < IMPORT_PACKET_BYTES) {
    warnings.push(
      `max_allowed_packet is ${Math.floor(facts.maxAllowedPacket / 1024 / 1024)} MB: product imports above that size ` +
        'will be refused',
    );
  }
  if (facts.lowerCaseTableNames !== 0) {
    warnings.push(`lower_case_table_names is ${facts.lowerCaseTableNames}: the store is drilled with 0`);
  }

  const guards = guardsOutlook(facts, privileges);
  if (guards === 'no-trigger-privilege') {
    warnings.push(
      'no TRIGGER privilege, so the guard triggers will not install; the application still checks every rule',
    );
  } else if (guards === 'binary-log') {
    warnings.push(
      'binary logging is on without log_bin_trust_function_creators, so the host will refuse the guard triggers; the ' +
        'application still checks every rule',
    );
  }
  return { blocking, warnings, guards };
}

/** The connections the user may open: its own limit, else the server's per-user limit, else the server's. */
export function effectiveConnectionLimit(facts: DatabaseFacts): number {
  if (facts.userConnectionLimit !== null && facts.userConnectionLimit > 0) return facts.userConnectionLimit;
  if (facts.maxUserConnections > 0) return facts.maxUserConnections;
  return facts.maxConnections;
}

function guardsOutlook(facts: DatabaseFacts, privileges: Set<string>): GuardsOutlook {
  if (!privileges.has('TRIGGER')) return 'no-trigger-privilege';
  if (facts.logBin && !facts.trustFunctionCreators && !privileges.has('SUPER')) return 'binary-log';
  return 'possible';
}

/**
 * The privileges the grants give on `database`: database-level grants that name it (cPanel escapes its underscores;
 * an unescaped `_` or `%` is a wildcard) and global ones. ALL [PRIVILEGES] stands for every privilege.
 */
export function grantedPrivileges(grants: readonly string[], database: string): Set<string> {
  const privileges = new Set<string>();
  for (const grant of grants) {
    // Backticks, or double quotes under the app's own ANSI_QUOTES sql_mode.
    const match = /^GRANT (.+?) ON (\*|`(?:[^`]|``)+`|"(?:[^"]|"")+")\.\* TO /i.exec(grant.trim());
    if (!match) continue;
    const [, list, target] = match;
    const quote = target[0];
    const name = target
      .slice(1, -1)
      .split(quote + quote)
      .join(quote);
    if (target !== '*' && !databasePattern(name).test(database)) continue;
    for (const privilege of list.split(',').map((item) => item.trim().toUpperCase())) {
      if (privilege === 'ALL' || privilege === 'ALL PRIVILEGES') {
        for (const all of [...MIGRATION_PRIVILEGES, 'TRIGGER']) privileges.add(all);
        if (target === '*') privileges.add('SUPER');
      } else {
        privileges.add(privilege);
      }
    }
  }
  return privileges;
}

function databasePattern(name: string): RegExp {
  let pattern = '';
  for (let i = 0; i < name.length; i++) {
    const char = name[i];
    if (char === '\\' && i + 1 < name.length) {
      pattern += escapeRegExp(name[++i]);
    } else if (char === '%') {
      pattern += '.*';
    } else if (char === '_') {
      pattern += '.';
    } else {
      pattern += escapeRegExp(char);
    }
  }
  return new RegExp(`^${pattern}$`);
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
