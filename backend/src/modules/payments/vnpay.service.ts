import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { isIPv4 } from 'node:net';
import { VNPay } from 'vnpay';

@Injectable()
export class VnpaySandboxService {
  constructor(private readonly config: ConfigService) {}

  get configured() {
    return Boolean(this.config.get('VNPAY_TMN_CODE') && this.config.get('VNPAY_HASH_SECRET'));
  }

  private client() {
    const tmnCode = this.config.get<string>('VNPAY_TMN_CODE');
    const secureSecret = this.config.get<string>('VNPAY_HASH_SECRET');
    if (!tmnCode || !secureSecret) throw new ServiceUnavailableException('VNPay chưa cấu hình');
    return new VNPay({ tmnCode, secureSecret, testMode: true, enableLog: false });
  }

  // Call only after resolving the payment reference and amount on the server.
  paymentUrl(reference: string, amountVnd: number, ip: string) {
    const returnUrl = this.config.get<string>('VNPAY_RETURN_URL')
      || (this.config.get<string>('WEB_URL') || 'http://localhost:5173').replace(/\/+$/, '') + '/thanh-toan';
    if (!Number.isSafeInteger(amountVnd) || amountVnd <= 0) throw new RangeError('Invalid amount');
    return this.client().buildPaymentUrl({
      vnp_TxnRef: reference, vnp_Amount: amountVnd, vnp_IpAddr: isIPv4(ip.replace(/^::ffff:/, '')) ? ip.replace(/^::ffff:/, '') : '127.0.0.1',
      vnp_OrderInfo: 'RepairTech ' + reference, vnp_ReturnUrl: returnUrl,
    });
  }

  // Signature verification only. The billing module still has to reconcile the transaction.
  verifyIpn(query: Parameters<VNPay['verifyIpnCall']>[0]) {
    return this.client().verifyIpnCall(query);
  }
}
