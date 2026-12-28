// Checks the VNPAY settings in .env without printing them. Usage: .\\chay.cmd kiem-tra
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { parseEnv } from 'node:util'

const root = new URL('../', import.meta.url)
const require = createRequire(new URL('backend/package.json', root))
const file = new URL('.env', root)
const env = existsSync(file) ? parseEnv(readFileSync(file, 'utf8')) : {}
let failed = false
const bad = text => { failed = true; console.log('  LỖI: ' + text) }

console.log('\nVNPAY Sandbox')
if (!env.VNPAY_TMN_CODE || !env.VNPAY_HASH_SECRET) console.log('  Chưa cấu hình VNPAY_TMN_CODE và VNPAY_HASH_SECRET. Khách chỉ trả được khi nhận hàng.')
else {
  if (/vnpay/i.test(env.VNPAY_RETURN_URL ?? '')) bad('VNPAY_RETURN_URL phải để trống. Đây là địa chỉ quay về web của bạn, không phải địa chỉ cổng VNPAY.')
  const { VNPay } = require('vnpay')
  const url = new VNPay({ tmnCode: env.VNPAY_TMN_CODE.trim(), secureSecret: env.VNPAY_HASH_SECRET.trim(), testMode: true, enableLog: false })
    .buildPaymentUrl({ vnp_TxnRef: 'KIEMTRA' + Date.now(), vnp_Amount: 10000, vnp_IpAddr: '127.0.0.1',
      vnp_OrderInfo: 'Kiem tra cau hinh', vnp_ReturnUrl: 'http://localhost:5173/thanh-toan' })
  try {
    // The first redirect already tells. Following it needs the session cookie, which fetch does not keep.
    const response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(20000) })
    const next = new URL(response.headers.get('location') ?? '/', url)
    const code = next.searchParams.get('code')
    if (/Error/i.test(next.pathname)) {
      bad({ 70: 'Sai chữ ký. Kiểm tra VNPAY_HASH_SECRET.', 71: 'VNPAY_TMN_CODE sai hoặc website chưa được duyệt.', 72: 'Không tìm thấy website. Kiểm tra VNPAY_TMN_CODE.' }[code]
        ?? 'VNPAY từ chối yêu cầu (mã ' + (code ?? 'không rõ') + ').')
    } else if (!next.pathname.includes('/Transaction/')) bad('VNPAY trả lời HTTP ' + response.status + '.')
    else console.log('  Khóa hợp lệ, cổng thanh toán đã mở được.')
  } catch { bad('Không kết nối được sandbox.vnpayment.vn. Kiểm tra mạng.') }
}
console.log('')
process.exitCode = failed ? 1 : 0
