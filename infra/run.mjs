// One entry point for running RepairTech. Usage: .\chay.cmd [docker|thuong|cap-nhat|tat|trang-thai|kiem-tra]
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import { join } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { fileURLToPath } from 'node:url'
import { parseEnv } from 'node:util'

const root = fileURLToPath(new URL('../', import.meta.url))
const snapshot = join(root, '.local', 'docker', 'repairtech_ai.dump')
const pgBin = join(root, '.local', 'pgsql19', 'bin')
const dataVolume = 'repairtech-thesis_db_data'
const dockerWeb = 'http://localhost:' + (process.env.DOCKER_WEB_PORT || 8080)
const say = text => console.log('\n> ' + text)

function run(program, args, options = {}) {
  const result = spawnSync(program, args, { cwd: root, stdio: 'inherit', ...options })
  if (result.error) throw Error('Không chạy được ' + program + ': ' + result.error.message)
  if (result.status && !options.optional) throw Error('Lệnh thất bại: ' + program + ' ' + args.join(' '))
  return result
}
const quiet = (program, args) => spawnSync(program, args, { cwd: root, encoding: 'utf8' })
const ready = async url => { try { return (await fetch(url, { signal: AbortSignal.timeout(2000) })).ok } catch { return false } }
const portOpen = port => new Promise(done => {
  const socket = connect({ host: '127.0.0.1', port, timeout: 1000 })
  const end = open => { socket.destroy(); done(open) }
  socket.once('connect', () => end(true)).once('error', () => end(false)).once('timeout', () => end(false))
})
const openBrowser = url => {
  if (!process.env.REPAIRTECH_NO_BROWSER) spawn('cmd', ['/c', 'start', '', url], { stdio: 'ignore', detached: true }).unref()
}
async function waitFor(url, seconds, stopped = () => false) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end && !stopped();) {
    if (await ready(url)) return true
    await new Promise(done => setTimeout(done, 1000))
  }
  return false
}

async function ensureDocker() {
  const up = () => quiet('docker', ['info', '--format', '{{.ServerVersion}}']).status === 0
  if (up()) return
  say('Đang mở Docker Desktop, có thể mất một phút...')
  quiet('docker', ['desktop', 'start'])
  for (let i = 0; i < 60; i++) {
    if (up()) return
    await new Promise(done => setTimeout(done, 2000))
  }
  throw Error('Docker chưa chạy. Hãy mở Docker Desktop rồi thử lại.')
}

/** Copy the local database into a private file. The Docker database is restored from it. */
function takeSnapshot() {
  if (!existsSync(join(root, '.repairtech', 'pgdata', 'PG_VERSION'))) {
    if (existsSync(snapshot)) return say('Máy này không có database gốc, dùng bản chụp có sẵn.')
    return say('Chưa có dữ liệu để chép. Docker sẽ chạy với database trống.')
  }
  run('node', ['infra/postgres-local.mjs', 'start'])
  say('Đang chép dữ liệu hiện tại cho Docker...')
  mkdirSync(join(root, '.local', 'docker'), { recursive: true })
  const config = parseEnv(readFileSync(join(root, '.env'), 'utf8'))
  const partial = snapshot + '.part'
  rmSync(partial, { force: true })
  run(join(pgBin, 'pg_dump.exe'), ['-w', '-h', '127.0.0.1', '-p', '5433', '-U', 'repairtech_owner', '-Fc', '-f', partial, 'repairtech_ai'],
    { env: { ...process.env, PGPASSWORD: config.POSTGRES_PASSWORD } })
  renameSync(partial, snapshot)
  console.log('Đã chép ' + (statSync(snapshot).size / 1048576).toFixed(1) + ' MB')
}

/** Back up the Docker database, and keep the same copy for a machine whose volume is empty. */
function backUpDocker() {
  run('docker', ['compose', 'up', '-d', '--wait', '--no-recreate', 'db'])
  say('Đang sao lưu dữ liệu trong Docker...')
  const config = parseEnv(readFileSync(join(root, '.env'), 'utf8'))
  const dump = run('docker', ['compose', 'exec', '-T', 'db', 'pg_dump', '-Fc', '-U', config.POSTGRES_USER || 'repairtech_owner', config.POSTGRES_DB || 'repairtech_ai'],
    { stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 2 ** 30 }).stdout
  if (dump.subarray(0, 5).toString() !== 'PGDMP') throw Error('Bản sao lưu không hợp lệ, chưa cập nhật gì.')
  const name = 'docker-' + new Date().toISOString().slice(0, 19).replace(/\D/g, '') + '-truoc-cap-nhat.dump'
  mkdirSync(join(root, '.local', 'backups'), { recursive: true })
  mkdirSync(join(root, '.local', 'docker'), { recursive: true })
  writeFileSync(join(root, '.local', 'backups', name), dump)
  writeFileSync(snapshot + '.part', dump)
  renameSync(snapshot + '.part', snapshot)
  console.log('Đã lưu .local/backups/' + name + ' (' + (dump.length / 1048576).toFixed(1) + ' MB)')
}

async function docker(refresh = false) {
  await ensureDocker()
  run('node', ['infra/setup-env.mjs'])
  const hasData = quiet('docker', ['volume', 'inspect', dataVolume]).status === 0
  if (!hasData) takeSnapshot()
  if (refresh) {
    // The Docker database is the one in use: an update replaces the code and never the data.
    if (hasData) backUpDocker()
    run('docker', ['compose', 'build'])
  }
  say('Đang khởi động. Lần đầu cần mạng và mất vài phút để dựng, các lần sau nhanh hơn.')
  // Without --build a second start works offline from the images already made.
  if (run('docker', ['compose', 'up', '-d', '--wait'], { optional: true }).status) {
    run('docker', ['compose', 'ps', '-a'], { optional: true })
    throw Error('Docker chưa khởi động đủ. Xem lỗi bằng: docker compose logs --tail 50')
  }
  if (!await waitFor(dockerWeb + '/api/v1/categories', 30)) throw Error('Trang web chưa trả lời. Xem: docker compose logs --tail 50')
  say('Đã chạy xong')
  console.log('  Trang web: ' + dockerWeb + '\n  Tài liệu API: ' + dockerWeb + '/docs\n  Tắt: .\\chay.cmd tat')
  openBrowser(dockerWeb)
}

async function local() {
  const python = join(root, 'ai-service', '.venv', 'Scripts', 'python.exe')
  for (const [path, fix] of [
    [join(root, 'backend', 'node_modules'), 'npm.cmd --prefix backend ci'],
    [join(root, 'frontend', 'node_modules'), 'npm.cmd --prefix frontend ci'],
    [python, 'py -3.13 -m venv ai-service/.venv, rồi cài ai-service/requirements.txt'],
  ]) if (!existsSync(path)) throw Error('Thiếu thư viện. Chạy: ' + fix)
  run('node', ['infra/setup-env.mjs'])
  run('node', ['infra/postgres-local.mjs', 'start'])
  const services = [
    ['AI ', 8000, 'http://127.0.0.1:8000/health', python,
      ['-m', 'uvicorn', 'app.main:app', '--app-dir', 'ai-service', '--env-file', '.env', '--host', '127.0.0.1', '--port', '8000'], root],
    ['API', 5180, 'http://127.0.0.1:5180/health', process.execPath,
      ['node_modules/nodemon/bin/nodemon.js', '--watch', 'src', '--ext', 'ts', '--exec', 'ts-node src/main.ts'], join(root, 'backend')],
    ['WEB', 5173, 'http://localhost:5173', process.execPath, ['node_modules/vite/bin/vite.js', '--strictPort'], join(root, 'frontend')],
  ]
  const children = []
  let stopping = false
  const stop = () => {
    if (stopping) return
    stopping = true
    // Kill each tree that this script started; nodemon keeps the API in a grandchild.
    for (const child of children) if (child.exitCode === null) spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
    console.log('\nĐã tắt API, AI và web. Database vẫn chạy, không mất dữ liệu.')
    process.exit(process.exitCode ?? 0)
  }
  process.on('SIGINT', stop).on('SIGTERM', stop)
  for (const [name, port, url, program, args, cwd] of services) {
    if (await portOpen(port)) {
      if (!await ready(url)) { console.error('Cổng ' + port + ' đang bị chương trình khác dùng.'); process.exitCode = 1; return stop() }
      console.log('[' + name + '] đã chạy sẵn ở cổng ' + port)
      continue
    }
    const child = spawn(program, args, { cwd, env: { ...process.env, PYTHONUTF8: '1' }, stdio: ['ignore', 'pipe', 'pipe'] })
    children.push(child)
    for (const stream of [child.stdout, child.stderr]) {
      createInterface({ input: stream }).on('line', line => { if (line.trim()) console.log('[' + name + '] ' + line) })
    }
    // Ctrl+C reaches the children too, sometimes before this process, so wait before calling it a crash.
    child.on('exit', code => setTimeout(() => {
      if (stopping) return
      console.error('[' + name + '] dừng đột ngột (mã ' + code + '). Xem lỗi phía trên.')
      process.exitCode = 1
      stop()
    }, 500))
  }
  for (const [name, , url] of services) {
    if (!await waitFor(url, 90, () => stopping)) { console.error('[' + name + '] không khởi động được.'); process.exitCode = 1; return stop() }
  }
  say('Đã chạy xong. Trang web: http://localhost:5173')
  console.log(children.length ? '  Giữ cửa sổ này mở. Bấm Ctrl + C để tắt.' : '  Mọi phần đã chạy từ trước.')
  openBrowser('http://localhost:5173')
}

async function status() {
  const urls = [['Bản thường', 'http://localhost:5173'], ['Bản thường, API', 'http://127.0.0.1:5180/health'],
    ['Bản thường, AI', 'http://127.0.0.1:8000/health'], ['Bản Docker', dockerWeb]]
  for (const [name, url] of urls) console.log((await ready(url) ? 'ĐANG CHẠY  ' : 'tắt        ') + name + '  ' + url)
}

const actions = {
  docker: () => docker(),
  thuong: local,
  'cap-nhat': () => docker(true),
  tat: () => run('docker', ['compose', 'stop']),
  'trang-thai': status,
  'kiem-tra': () => { run('node', ['infra/kiem-tra.mjs'], { optional: true }) },
}
const menu = [
  ['docker', 'Chạy bằng Docker (dùng khi trình bày)'],
  ['thuong', 'Chạy bản thường (dùng khi sửa code)'],
  ['cap-nhat', 'Cập nhật Docker theo code mới nhất (tự sao lưu, giữ nguyên dữ liệu)'],
  ['tat', 'Tắt Docker'],
  ['trang-thai', 'Xem phần nào đang chạy'],
  ['kiem-tra', 'Kiểm tra cấu hình Gmail và VNPAY'],
]
let command = process.argv[2]
if (!command) {
  console.log('REPAIRTECH AI\n')
  menu.forEach(([, text], i) => console.log('  ' + (i + 1) + '. ' + text))
  const prompt = createInterface({ input: process.stdin, output: process.stdout })
  command = menu[Number(await prompt.question('\nChọn số rồi bấm Enter: ')) - 1]?.[0]
  prompt.close()
}
if (!Object.hasOwn(actions, command ?? '')) {
  console.log('Cách dùng: .\\chay.cmd ' + Object.keys(actions).join('|'))
  process.exitCode = 1
} else {
  try { await actions[command]() } catch (error) { console.error('\nLỖI: ' + error.message); process.exitCode = 1 }
}
