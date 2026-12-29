// Checks the Gmail and VNPAY settings in .env without printing them. Usage: .\\chay.cmd kiem-tra
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { parseEnv } from 'node:util'

const root = new URL('../', import.meta.url)
const require = createRequire(new URL('backend/package.json', root))
const file = new URL('.env', root)
const env = existsSync(file) ? parseEnv(readFileSync(file, 'utf8')) : {}
let failed = false
const bad = text => { failed = true; console.log('  LỖI: ' + text) }

console.log('\nGmail')
// Gmail signs in with the bare name too, but cannot send to or from it.
const user = env.SMTP_USER?.trim().replace(/^[^@]+$/, '$&@gmail.com')
const pass = env.SMTP_PASS?.replace(/\s/g, '')
if (!user || !pass) console.log('  Chưa cấu hình SMTP_USER và SMTP_PASS. Bản tin đầu ngày đang tắt.')
else {
  const transport = require('nodemailer').createTransport({
    host: 'smtp.gmail.com', port: 465, secure: true, auth: { user, pass },
    connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 20000,
  })
  try {
    await transport.sendMail({ from: `"RepairTech AI" <${user}>`, to: user, subject: 'Kiểm tra gửi email',
      text: 'RepairTech AI đã gửi được email từ máy của bạn.' })
    console.log('  Đã gửi một thư thử vào chính hộp thư này. Hãy mở Gmail để xem.')
  } catch (error) {
    bad(error.code === 'EAUTH' ? 'Gmail từ chối đăng nhập. SMTP_PASS phải là mật khẩu ứng dụng 16 chữ, không phải mật khẩu Gmail.'
      : error.code === 'EENVELOPE' ? 'SMTP_USER chưa đúng địa chỉ Gmail. Ví dụ đúng: ten@gmail.com.'
      : 'Không kết nối được máy chủ thư (' + (error.code ?? 'UNKNOWN') + '). Kiểm tra mạng.')
  }
}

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
