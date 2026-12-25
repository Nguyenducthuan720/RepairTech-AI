import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'

const target = new URL('../.env', import.meta.url)
if (existsSync(target) && readFileSync(target, 'utf8').trim()) {
  console.log('Đã có .env. Giữ nguyên cấu hình hiện tại.')
} else {
  const sample = readFileSync(new URL('../.env.example', import.meta.url), 'utf8')
  const values = {}
  for (const key of ['POSTGRES_PASSWORD', 'API_DB_PASSWORD', 'AI_DB_PASSWORD',
    'JWT_SECRET', 'GRAFANA_PASSWORD', 'AI_INTERNAL_TOKEN']) {
    values[key] = randomBytes(32).toString('hex')
  }
  values.DATABASE_URL = 'postgresql://repairtech_api:' + values.API_DB_PASSWORD + '@127.0.0.1:5433/repairtech_ai'
  values.AI_DATABASE_URL = 'postgresql://repairtech_ai_reader:' + values.AI_DB_PASSWORD + '@127.0.0.1:5433/repairtech_ai'
  values.DEV_AUTO_ACTIVATE = 'true'
  const env = sample.replace(/^(\w+)=(.*)$/gm, (line, key) => key in values ? key + '=' + values[key] : line)
  writeFileSync(target, env, { mode: 0o600 })
  console.log('Đã tạo .env cho môi trường phát triển. Chỉ dùng DEV_AUTO_ACTIVATE khi chạy thử.')
}
