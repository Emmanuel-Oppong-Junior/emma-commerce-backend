import { Prisma } from '../../generated/prisma/client';
import { BUILD_DIALECT } from './build-dialect';
import { DatabaseDialect } from './database-dialect';

/**
 * The locking clause ending a SELECT whose row-lock strength or `OF <alias>` only PostgreSQL has (ADR-0018 §7); a plain
 * FOR UPDATE is the same everywhere and needs none. The aliases name the tables whose rows are locked.
 */
export interface RowLockClauses {
  /**
   * FOR NO KEY UPDATE: blocks other writers but not the foreign key checks of rows inserted meanwhile. InnoDB has no such
   * strength, so MySQL takes FOR UPDATE, and an insert referring to the locked row waits for the transaction to end.
   */
  noKeyUpdate(...aliases: string[]): Prisma.Sql;
  /** FOR SHARE; LOCK IN SHARE MODE on MySQL, the form MariaDB knows too. */
  share(...aliases: string[]): Prisma.Sql;
}

const ALIAS = /^[A-Za-z_][A-Za-z0-9_]*$/;

function checkedAliases(aliases: readonly string[]): readonly string[] {
  const invalid = aliases.find((alias) => !ALIAS.test(alias));
  if (invalid !== undefined) throw new Error(`Not a table alias for a lock clause: ${JSON.stringify(invalid)}`);
  return aliases;
}

function postgresClause(strength: string, aliases: readonly string[]): Prisma.Sql {
  const of = checkedAliases(aliases);
  return Prisma.raw(of.length === 0 ? strength : `${strength} OF ${of.join(', ')}`);
}

// MariaDB has no OF, so on MySQL the rows of every table the SELECT reads are locked.
function mysqlClause(clause: string, aliases: readonly string[]): Prisma.Sql {
  checkedAliases(aliases);
  return Prisma.raw(clause);
}

const postgresClauses: RowLockClauses = {
  noKeyUpdate: (...aliases) => postgresClause('FOR NO KEY UPDATE', aliases),
  share: (...aliases) => postgresClause('FOR SHARE', aliases),
};

const mysqlClauses: RowLockClauses = {
  noKeyUpdate: (...aliases) => mysqlClause('FOR UPDATE', aliases),
  share: (...aliases) => mysqlClause('LOCK IN SHARE MODE', aliases),
};

export function rowLockClausesFor(dialect: DatabaseDialect): RowLockClauses {
  return dialect === 'postgresql' ? postgresClauses : mysqlClauses;
}

export const RowLocks = rowLockClausesFor(BUILD_DIALECT);
