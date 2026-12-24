/** A database the code runs on (ADR-0018): PostgreSQL, or MySQL/MariaDB. */
export type DatabaseDialect = 'postgresql' | 'mysql';

const DIALECT_OF_SCHEME: Readonly<Record<string, DatabaseDialect>> = {
  postgresql: 'postgresql',
  postgres: 'postgresql',
  mysql: 'mysql',
  mariadb: 'mysql',
};

export const DATABASE_URL_SCHEMES = Object.keys(DIALECT_OF_SCHEME);

/** The dialect a DATABASE_URL names by its scheme. Errors name the scheme only: the URL holds the password. */
export function dialectOfUrl(url: string): DatabaseDialect {
  const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(url)?.[1].toLowerCase();
  const dialect = scheme === undefined ? undefined : DIALECT_OF_SCHEME[scheme];
  if (!dialect) {
    const expected = DATABASE_URL_SCHEMES.map((name) => `${name}://`).join(', ');
    throw new Error(`DATABASE_URL must start with ${expected}; got ${scheme ? `${scheme}://` : 'no scheme'}`);
  }
  return dialect;
}
