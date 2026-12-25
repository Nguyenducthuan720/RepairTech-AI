import { ConfigService } from '@nestjs/config';
import { VnpaySandboxService } from '../src/modules/payments/vnpay.service';

it('builds a sandbox URL offline with synthetic credentials', () => {
  const service = new VnpaySandboxService(new ConfigService({
    VNPAY_TMN_CODE: 'TESTCODE', VNPAY_HASH_SECRET: 'local-test-only',
    VNPAY_RETURN_URL: 'http://127.0.0.1:5173/payment-result',
  }));
  const url = new URL(service.paymentUrl('DEMO001', 650000, '127.0.0.1'));
  expect(url.hostname).toBe('sandbox.vnpayment.vn');
  expect(url.searchParams.get('vnp_TxnRef')).toBe('DEMO001');
});
