import http from 'k6/http'
import { check, sleep } from 'k6'

export const options = {
  vus: 5, duration: '20s',
  thresholds: { checks: ['rate==1'], http_req_failed: ['rate<0.01'], http_req_duration: ['p(95)<500'] }
}

export default function () {
  const host = __ENV.BASE_URL || 'http://127.0.0.1:5180'
  const filtered = (__ITER + __VU) % 2 === 0
  const res = http.get(host + '/api/v1/products?page=1&pageSize=8' +
    (filtered ? '&categoryCode=RAM&inStock=true&maxPrice=3000000' : ''))
  check(res, {
    'catalog contains products': r => r.status === 200 && r.json('items').length > 0,
    'stock and price filters': r => !filtered || (r.status === 200 && r.json('items').every(
      p => p.categoryCode === 'RAM' && p.available > 0 && p.price > 0 && p.price <= 3000000)),
  })
  sleep(1)
}
