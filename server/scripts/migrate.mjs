import { createHash, createHmac, pbkdf2Sync, randomBytes, randomUUID } from 'node:crypto';
import { readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { parseEnv } from 'node:util';
import pg from 'pg';

const envFile = new URL('../.env', import.meta.url);
const migrationsDir = new URL('../migrations/', import.meta.url);
const runtimeRole = 'film_app_runtime';
const lockKey = "pg_catalog.hashtextextended('film_app.migrations', 0)";

class MigrationError extends Error {}

async function readEnvFile() {
    try {
        return await readFile(envFile, 'utf8');
    } catch (error) {
        if (error.code === 'ENOENT') return null;
        throw new MigrationError('A server/.env fájl nem olvasható.');
    }
}

function parseDatabaseUrl(value, variable) {
    try {
        const url = new URL(value);
        if (!['postgres:', 'postgresql:'].includes(url.protocol)
            || !url.username || !url.password || !url.hostname
            || url.pathname.length <= 1 || url.search || url.hash) throw new Error();
        return { url, user: decodeURIComponent(url.username), password: decodeURIComponent(url.password) };
    } catch {
        throw new MigrationError(`A ${variable} értéke teljes PostgreSQL URL legyen query paraméterek nélkül.`);
    }
}

function runtimeUserFor(admin) {
    if (isLocal(admin.url)) return runtimeRole;

    const project = /^postgres\.([a-z0-9]+)$/.exec(admin.user)?.[1];
    if (!project || admin.url.port !== '5432' || !admin.url.hostname.endsWith('.pooler.supabase.com')) {
        throw new MigrationError('A MIGRATION_DATABASE_URL értéke a Supabase Session pooler 5432-es URL-je legyen.');
    }
    return `${runtimeRole}.${project}`;
}

function isLocal(url) {
    return ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
}

function verifyRuntimeUrl(runtime, admin, runtimeUser) {
    if (admin.user === runtimeUser || runtime.user !== runtimeUser
        || runtime.url.host !== admin.url.host || runtime.url.pathname !== admin.url.pathname
        || runtime.password === admin.password) {
        throw new MigrationError('A DATABASE_URL a film_app_runtime felhasználó külön jelszavával ugyanarra az adatbázisra mutasson.');
    }
}

function createScramVerifier(password) {
    // Printable ASCII needs no SASLprep, and the generated password always meets this rule.
    if (!/^[!-~]+$/.test(password)) {
        throw new MigrationError('A DATABASE_URL jelszava szóköz nélküli ASCII karakterekből álljon.');
    }
    const salt = randomBytes(16);
    const iterations = 4096;
    const salted = pbkdf2Sync(password, salt, iterations, 32, 'sha256');
    const clientKey = createHmac('sha256', salted).update('Client Key').digest();
    const storedKey = createHash('sha256').update(clientKey).digest('base64');
    const serverKey = createHmac('sha256', salted).update('Server Key').digest('base64');
    return `SCRAM-SHA-256$${iterations}:${salt.toString('base64')}$${storedKey}:${serverKey}`;
}

async function readRuntimeRole(client) {
    const { rows: [role] } = await client.query(`
        SELECT rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls
            OR EXISTS (SELECT FROM pg_catalog.pg_auth_members WHERE member = pg_roles.oid) AS privileged,
            rolcanlogin
        FROM pg_catalog.pg_roles
        WHERE rolname = $1
    `, [runtimeRole]);
    if (role?.privileged || (role && !role.rolcanlogin)) {
        throw new MigrationError('A meglévő film_app_runtime szerepkör jogosultságai nem felelnek meg az alkalmazásnak.');
    }
    return role;
}

async function ensureRuntimeRole(client, role, runtime, regenerate) {
    if (!role || regenerate) {
        // Send only a verifier to PostgreSQL so statement logs cannot contain the password.
        const verifier = client.escapeLiteral(createScramVerifier(runtime.password));
        if (role) {
            await client.query(`ALTER ROLE film_app_runtime PASSWORD ${verifier}`);
        } else {
            await client.query(`CREATE ROLE film_app_runtime WITH LOGIN NOINHERIT PASSWORD ${verifier}`);
        }
    }
}

async function applyMigrations(client) {
    await client.query(`
        CREATE SCHEMA IF NOT EXISTS film_app;
        REVOKE ALL ON SCHEMA film_app FROM PUBLIC;
        CREATE TABLE IF NOT EXISTS film_app.schema_migrations (
            filename text PRIMARY KEY,
            checksum text NOT NULL,
            applied_at timestamptz NOT NULL DEFAULT now()
        );
        REVOKE ALL ON film_app.schema_migrations FROM PUBLIC;
    `);

    const files = (await readdir(migrationsDir)).filter((name) => /^\d{3}_[a-z0-9_]+\.sql$/.test(name)).sort();
    if (files.length === 0) throw new MigrationError('A server/migrations könyvtárban nincs SQL migráció.');

    const { rows } = await client.query('SELECT filename, checksum FROM film_app.schema_migrations');
    const applied = new Map(rows.map(({ filename, checksum }) => [filename, checksum]));
    for (const filename of files) {
        const sql = (await readFile(new URL(filename, migrationsDir), 'utf8')).replace(/\r\n/g, '\n');
        const checksum = createHash('sha256').update(sql).digest('hex');
        if (applied.has(filename)) {
            if (applied.get(filename) !== checksum) {
                throw new MigrationError(`A már alkalmazott migráció megváltozott (${filename}).`);
            }
            continue;
        }
        try {
            await client.query(sql);
        } catch (error) {
            throw new MigrationError(`A(z) ${filename} SQL-migráció sikertelen${safeErrorCode(error)}.`);
        }
        await client.query('INSERT INTO film_app.schema_migrations (filename, checksum) VALUES ($1, $2)', [filename, checksum]);
    }
}

async function storeRuntimeUrl(env, url) {
    const line = `DATABASE_URL="${url.href}"`;
    const newline = env.includes('\r\n') ? '\r\n' : '\n';
    const emptyUrlLine = /^[\t ]*(?:export[\t ]+)?DATABASE_URL[\t ]*=[\t ]*(?:""|'')?[\t ]*(?:#[^\r\n]*)?(?=\r?$)/m;
    const contents = emptyUrlLine.test(env)
        ? env.replace(emptyUrlLine, () => line)
        : `${env.endsWith('\n') || !env ? env : env + newline}${line}${newline}`;
    const temp = new URL(`../.env.${randomUUID()}.tmp`, import.meta.url);
    try {
        await writeFile(temp, contents, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
        await rename(temp, envFile);
    } catch {
        throw new MigrationError('A server/.env fájl frissítése sikertelen. A fájljogosultságok ellenőrzése után futtasd újra a migrációt.');
    } finally {
        await unlink(temp).catch(() => {});
    }
}

async function verifyRuntimeConnection(runtime, ssl, fresh, checkSchema = true) {
    for (const wait of fresh ? [0, 500, 1_000, 2_000] : [0]) {
        if (wait) await delay(wait);
        const client = new pg.Client({ connectionString: runtime.url.href, ssl, connectionTimeoutMillis: 5_000 });
        try {
            await client.connect();
            if (checkSchema) await client.query('SELECT 1 FROM film_app.rooms LIMIT 0');
            return;
        } catch {
            // The pooler may need a few seconds to recognise the new login.
        } finally {
            await client.end().catch(() => {});
        }
    }
    throw new MigrationError('A film_app_runtime kapcsolata sikertelen. Ellenőrizd a DATABASE_URL beállítását, vagy töröld az értékét új alkalmazásjelszó generálásához.');
}

async function migrate() {
    const initial = await readEnvFile();
    const config = { ...parseEnv(initial ?? ''), ...process.env };
    const admin = parseDatabaseUrl(config.MIGRATION_DATABASE_URL, 'MIGRATION_DATABASE_URL');
    const runtimeUser = runtimeUserFor(admin);
    const caPath = config.DATABASE_SSL_CA?.trim();
    const ca = caPath ? await readFile(caPath, 'utf8').catch(() => {
        throw new MigrationError('A DATABASE_SSL_CA tanúsítványfájl nem olvasható.');
    }) : undefined;
    const ssl = ca || !isLocal(admin.url) ? { rejectUnauthorized: true, ca } : false;
    const client = new pg.Client({
        connectionString: admin.url.href,
        ssl,
        connectionTimeoutMillis: 10_000,
    });
    await client.connect();
    try {
        // Keep the lock through the atomic .env update so a concurrent bootstrap sees the same URL.
        await client.query(`SELECT pg_catalog.pg_advisory_lock(${lockKey})`);
        const env = await readEnvFile();
        const configuredUrl = process.env.DATABASE_URL?.trim() || parseEnv(env ?? '').DATABASE_URL?.trim();
        if (env === null && !configuredUrl) {
            throw new MigrationError('A server/.env fájl hiányzik. Másold le a server/.env.example mintát.');
        }
        let runtimeUrl = configuredUrl;
        if (!runtimeUrl) {
            const generated = new URL(admin.url);
            generated.username = runtimeUser;
            generated.password = randomBytes(32).toString('base64url');
            runtimeUrl = generated.href;
        }
        const runtime = parseDatabaseUrl(runtimeUrl, 'DATABASE_URL');
        verifyRuntimeUrl(runtime, admin, runtimeUser);
        const role = await readRuntimeRole(client);
        if (configuredUrl && role) await verifyRuntimeConnection(runtime, ssl, false, false);

        await client.query('BEGIN');
        try {
            await client.query('SET LOCAL search_path = pg_catalog');
            await ensureRuntimeRole(client, role, runtime, !configuredUrl);
            await applyMigrations(client);
            await client.query('COMMIT');
        } catch (error) {
            await client.query('ROLLBACK').catch(() => {});
            throw error;
        }
        await verifyRuntimeConnection(runtime, ssl, !configuredUrl || !role);
        if (!configuredUrl) await storeRuntimeUrl(env, runtime.url);
    } finally {
        await client.query(`SELECT pg_catalog.pg_advisory_unlock(${lockKey})`).catch(() => {});
        await client.end();
    }
}

function safeErrorCode(error) {
    return typeof error.code === 'string' && /^[A-Z0-9_]+$/.test(error.code) ? ` (${error.code})` : '';
}

try {
    await migrate();
    console.log('Az adatbázis migrációja kész.');
} catch (error) {
    console.error(error instanceof MigrationError ? error.message : `Az adatbázis migrációja sikertelen${safeErrorCode(error)}.`);
    process.exitCode = 1;
}
