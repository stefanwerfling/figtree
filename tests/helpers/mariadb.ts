/**
 * MariaDB integration tests run only when `FIGTREE_TEST_MARIADB_URL` is set, e.g.
 *   FIGTREE_TEST_MARIADB_URL=mysql://root:pw@127.0.0.1:3390/figtree_test npx vitest run tests/integration/MariaDb
 * or simply `npm run test:mariadb` (starts a throw-away Docker container).
 *
 * The database is dropped and re-created by the tests — never point it at real data.
 */
export const MARIADB_TEST_URL = process.env.FIGTREE_TEST_MARIADB_URL ?? '';

/**
 * True when MariaDB tests should be skipped.
 */
export const SKIP_MARIADB = MARIADB_TEST_URL === '';

/**
 * MySQL connection options for typeorm / mysql2
 */
export type MariaDbTestOptions = {
    type: 'mysql';
    host: string;
    port: number;
    username: string;
    password: string;
    database: string;
};

/**
 * Connection options from the test URL
 * @return {MariaDbTestOptions}
 */
export const mariaDbTestOptions = (): MariaDbTestOptions => {
    const url = new URL(MARIADB_TEST_URL);

    return {
        type: 'mysql',
        host: url.hostname,
        port: Number(url.port || 3306),
        username: decodeURIComponent(url.username),
        password: decodeURIComponent(url.password),
        database: url.pathname.slice(1)
    };
};