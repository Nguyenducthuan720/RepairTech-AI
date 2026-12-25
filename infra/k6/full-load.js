import http from 'k6/http'
import { check, sleep } from 'k6'

export const options = {
  stages: [
    { duration: '5s', target: 5 },
    { duration: '20s', target: 15 },
    { duration: '5s', target: 0 },
  ],
  thresholds: {
    checks: ['rate==1'],
    http_req_failed: ['rate<0.01'],
    'http_req_duration{group:read}': ['p(95)<300'],
    'http_req_duration{group:pc_build}': ['p(95)<1000'],
  },
}

const READ_PARAMS = { tags: { group: 'read' } }
const PC_BUILD_PARAMS = {
  headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
  tags: { group: 'pc_build' },
}

export default function () {
  const host = __ENV.BASE_URL || 'http://127.0.0.1:5180'
  const slot = (__ITER + __VU) % 5

  if (slot === 0) {
    const res = http.get(
      `${host}/api/v1/products?page=1&pageSize=12&categoryCode=RAM&inStock=true&maxPrice=3500000`,
      READ_PARAMS,
    )
    check(res, {
      'catalog ram 200': r => r.status === 200 && r.json('items').length > 0,
      'catalog ram filter valid': r =>
        r.status === 200 && r.json('items').every(p => p.categoryCode === 'RAM' && p.available > 0 && p.price <= 3500000),
    })
  } else if (slot === 1) {
    const res = http.get(`${host}/api/v1/categories`, READ_PARAMS)
    check(res, {
      'categories 200': r => r.status === 200 && r.json().length >= 13,
    })
  } else if (slot === 2) {
    const res = http.get(`${host}/api/v1/providers`, READ_PARAMS)
    const svcs = http.get(`${host}/api/v1/services?pageSize=20`, READ_PARAMS)
    check(res, { 'providers 4 verified': r => r.status === 200 && r.json().length >= 4 })
    check(svcs, { 'services tariffs 200': r => r.status === 200 && r.json('total') >= 68 })
  } else if (slot === 3) {
    const res = http.get(`${host}/api/v1/device-models`, READ_PARAMS)
    const flt = http.get(`${host}/api/v1/products/filters?categoryCode=SSD`, READ_PARAMS)
    check(res, { 'device-models 200': r => r.status === 200 && r.json().length >= 80 })
    check(flt, { 'filters 200': r => r.status === 200 && r.json('brands').length > 0 })
  } else {
    const res = http.post(
      `${host}/api/v1/services/pc-build/suggest`,
      JSON.stringify({ purpose: 'gaming', budgetVnd: 40000000 }),
      PC_BUILD_PARAMS,
    )
    check(res, {
      'pc-build 200 with 3 tiers': r => r.status === 200 && r.json('builds').length === 3,
      'pc-build descending price': r => {
        if (r.status !== 200) return false
        const b = r.json('builds')
        return b[0].partsTotal > b[1].partsTotal && b[1].partsTotal > b[2].partsTotal
      },
    })
  }

  sleep(0.5)
}
