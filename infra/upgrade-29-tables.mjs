// Moves an existing 58-table database to the 29-table schema in one transaction. Back up first.
// node --env-file=.env infra/upgrade-29-tables.mjs <database>
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const database = process.argv[2]
if (!/^repairtech_\w+$/.test(database ?? '')) throw Error('Cần tên database, ví dụ: repairtech_ai')
const psql = join(root, '.local', 'pgsql19', 'bin', 'psql.exe')
if (!existsSync(psql)) throw Error('Không tìm thấy PostgreSQL của dự án trong .local')
const read = path => readFileSync(join(root, path), 'utf8')
const args = ['-w', '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-h', '127.0.0.1', '-p', '5433', '-U', 'repairtech_owner', '-d', database]
const env = { ...process.env, PGPASSWORD: process.env.POSTGRES_PASSWORD, PGCLIENTENCODING: 'UTF8' }
const run = (extra, input) => spawnSync(psql, [...args, ...extra], { env, input, encoding: 'utf8', maxBuffer: 1 << 26 })

const old = run(['-At', '-c', "SELECT to_regclass('public.user_roles') IS NOT NULL"])
if (old.status) throw Error(old.stderr)
if (old.stdout.trim() !== 't') { console.log(`${database} đã dùng cấu trúc 29 bảng.`); process.exit() }

// The included files open and close their own transaction. Here everything must succeed or fail together.
const body = sql => sql.replace(/^(BEGIN|COMMIT);\r?$/gm, '')
const result = run([], `BEGIN;
SET LOCAL lock_timeout='10s';
ALTER SCHEMA public RENAME TO old58;
CREATE SCHEMA public;
ALTER SCHEMA public OWNER TO pg_database_owner;
GRANT USAGE ON SCHEMA public TO PUBLIC;
ALTER EXTENSION btree_gist SET SCHEMA public;
DO $$ BEGIN IF EXISTS (SELECT FROM pg_extension WHERE extname='vector') THEN ALTER EXTENSION vector SET SCHEMA public; END IF; END $$;
${body(read('database/repairtech_ai.sql'))}
${read('infra/upgrade-29-tables.sql')}
${body(read('infra/postgres-roles.sql'))}
COMMIT;
ANALYZE;
`)
process.stdout.write(result.stderr.replace(/^psql:<stdin>:\d+: /gm, ''))
if (result.status) { console.error('Không đổi gì trong database.'); process.exit(1) }
console.log(`Đã chuyển ${database} sang 29 bảng.`)
