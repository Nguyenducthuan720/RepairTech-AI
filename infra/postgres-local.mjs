// Start only the Windows cluster created by this project. No Windows service is modified.
import { spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, unlinkSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseEnv } from 'node:util'

const root = fileURLToPath(new URL('../', import.meta.url))
const state = join(root, '.repairtech')
const data = join(state, 'pgdata')
const marker = join(state, 'initialized')
const host = '127.0.0.1'
const port = '5433'
const owner = 'repairtech_owner'
const database = 'repairtech_ai'
const localBin = join(root, '.local', 'pgsql19', 'bin')
const bin = process.env.REPAIRTECH_PG_BIN || (existsSync(join(localBin, 'postgres.exe')) ? localBin : 'C:/Program Files/PostgreSQL/19/bin')
const command = process.argv[2] || 'status'
if (!['start', 'stop', 'status'].includes(command)) throw Error('Usage: node infra/postgres-local.mjs start|stop|status')
for (const dir of [state, data]) {
  if (existsSync(dir) && lstatSync(dir).isSymbolicLink()) throw Error('Refusing linked PostgreSQL directory')
}
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^PG/i.test(key)))
const read = file => readFileSync(file, 'utf8').trim()

function run(program, args, options = {}) {
  const result = spawnSync(join(bin, program + '.exe'), args, {
    cwd: root, env, encoding: 'utf8', windowsHide: true,
    // pg_ctl hands its file handles to the long-lived server on Windows.
    stdio: program === 'pg_ctl' && args.includes('start') ? 'ignore' : ['ignore', 'pipe', 'pipe'],
  })
  if (result.error) throw result.error
  if (result.status && !options.missing) throw Error(result.stderr || result.stdout || program + ' failed. See .repairtech/postgres.log')
  return result
}

// After a power loss or reboot postmaster.pid outlives its process. PostgreSQL replaces
// the file and runs crash recovery itself, so only a PID known to be gone counts as stale.
function stalePid() {
  const pid = Number(read(join(data, 'postmaster.pid')).split(/\r?\n/)[0])
  if (!Number.isInteger(pid) || pid <= 0) return false
  try { process.kill(pid, 0); return false } catch (error) { return error.code === 'ESRCH' }
}

function running() {
  if (!existsSync(join(data, 'PG_VERSION'))) return false
  const result = run('pg_ctl', ['-D', data, 'status'], { missing: true })
  if (result.status === 3) {
    if (existsSync(join(data, 'postmaster.pid')) && !stalePid()) throw Error('Cannot verify the running cluster. Check the Windows account that started it.')
    return false
  }
  if (result.status !== 0) throw Error(result.stderr || 'Cannot inspect cluster')
  const pid = read(join(data, 'postmaster.pid')).split(/\r?\n/)
  if (realpathSync(resolve(pid[1])) !== realpathSync(data) || pid[3] !== port || pid[5] !== host)
    throw Error('Unexpected PostgreSQL process. Refusing to continue.')
  return true
}

function start() {
  const config = parseEnv(read(join(root, '.env')))
  if (config.POSTGRES_PORT !== port || config.POSTGRES_USER !== owner || config.POSTGRES_DB !== database)
    throw Error('Expected repairtech_owner and repairtech_ai on port 5433')
  for (const key of ['POSTGRES_PASSWORD', 'API_DB_PASSWORD', 'AI_DB_PASSWORD']) {
    if (!config[key] || /[\r\n]/.test(config[key])) throw Error('Invalid ' + key)
    env[key] = config[key]
  }
  env.PGPASSWORD = config.POSTGRES_PASSWORD
  env.PGCLIENTENCODING = 'UTF8'
  const args = ['-w', '-h', host, '-p', port, '-U', owner]
  const psql = (db, ...params) => run('psql', [...args, '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-d', db, ...params]).stdout.trim()

  mkdirSync(state, { recursive: true })
  if (!existsSync(join(data, 'PG_VERSION'))) {
    if (existsSync(marker)) throw Error('Missing data directory. Check your backup before proceeding.')
    const pw = join(state, 'init-password-' + process.pid)
    writeFileSync(pw, config.POSTGRES_PASSWORD, { flag: 'wx', mode: 0o600 })
    try {
      run('initdb', ['-D', data, '-U', owner, '--pwfile=' + pw, '-A', 'scram-sha-256', '-E', 'UTF8', '--locale=C'])
    } finally { unlinkSync(pw) }
    appendFileSync(join(data, 'postgresql.conf'), "\nport = 5433\nlisten_addresses = '127.0.0.1'\ncluster_name = 'repairtech_thesis'\ntimezone = 'UTC'\n")
  }
  if (!running()) {
    run('pg_ctl', ['-D', data, '-l', join(state, 'postgres.log'), '-o', '-h 127.0.0.1 -p 5433', '-w', 'start'])
  }
  if (!running() || psql('postgres', '-c', 'SHOW cluster_name') !== 'repairtech_thesis')
    throw Error('Unexpected cluster. No import performed.')
  if (!existsSync(marker)) {
    if (!psql('postgres', '-c', "SELECT 1 FROM pg_database WHERE datname='repairtech_ai'"))
      run('createdb', [...args, '--maintenance-db=postgres', database])
    if (!psql(database, '-c', "SELECT to_regclass('public.users')"))
      psql(database, '-f', join(root, 'database', 'repairtech_ai.sql'))
    psql(database, '-f', join(root, 'infra', 'postgres-roles.sql'))
    writeFileSync(marker, 'repairtech_thesis', { flag: 'wx' })
  }
  const count = psql(database, '-c', "SELECT count(*) FROM pg_tables WHERE schemaname='public'")
  console.log('RepairTech PostgreSQL · ' + host + ':' + port + '/' + database + ' · ' + count + ' tables')
}

if (command === 'start') start()
else if (!running()) console.log('RepairTech PostgreSQL stopped')
else if (command === 'stop') {
  run('pg_ctl', ['-D', data, '-m', 'fast', '-w', 'stop'])
  console.log('RepairTech PostgreSQL stopped')
} else console.log('RepairTech PostgreSQL running on ' + host + ':' + port)
