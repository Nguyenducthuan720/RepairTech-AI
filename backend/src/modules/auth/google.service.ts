import { Injectable, Logger, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { createPublicKey, JsonWebKey } from 'node:crypto';

type GoogleKey = JsonWebKey & { kid: string };
type Claims = { email?: string; email_verified?: boolean; name?: string; hd?: string };

const KEYS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const KEEP_KEYS_MS = 60 * 60_000;
/** Between forced reloads, so made-up key names cannot make us call Google each time. */
const RELOAD_AFTER_MS = 60_000;

/** Checks the signed identity that Google's sign-in button hands to the page. Off without GOOGLE_CLIENT_ID. */
@Injectable()
export class GoogleService {
  private readonly logger = new Logger(GoogleService.name);
  // Its own verifier: the app's JWT secret must never vouch for a Google token.
  private readonly verifier = new JwtService({});
  private keys: GoogleKey[] = [];
  private loadedAt = 0;

  constructor(private readonly config: ConfigService) {
    if (config.get<string>('GOOGLE_CLIENT_ID')?.trim() && !this.clientId) {
      this.logger.warn('GOOGLE_CLIENT_ID phải là Client ID có đuôi .apps.googleusercontent.com, không phải Client secret. Nút Google đang tắt.');
    }
  }

  /** The page receives this value, so anything else pasted here, such as the client secret, must not get out. */
  get clientId() {
    const id = this.config.get<string>('GOOGLE_CLIENT_ID')?.trim() ?? '';
    return id.endsWith('.apps.googleusercontent.com') ? id : null;
  }

  protected async fetchKeys(): Promise<GoogleKey[]> {
    const response = await fetch(KEYS_URL, { signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    return (await response.json() as { keys: GoogleKey[] }).keys;
  }

  private async key(kid?: string) {
    const known = () => this.keys.find(k => k.kid === kid);
    const age = Date.now() - this.loadedAt;
    if (age > KEEP_KEYS_MS || (!known() && age > RELOAD_AFTER_MS)) {
      try {
        this.keys = await this.fetchKeys();
        this.loadedAt = Date.now();
      } catch {
        this.logger.warn('Không tải được khóa của Google');
        if (!known()) throw new ServiceUnavailableException('Chưa kết nối được Google. Vui lòng thử lại hoặc đăng nhập bằng mật khẩu.');
      }
    }
    return known();
  }

  async identify(credential: string) {
    const refuse = () => new UnauthorizedException('Google chưa xác nhận được tài khoản này');
    const audience = this.clientId;
    if (!audience) throw refuse();
    const decoded = this.verifier.decode<{ header?: { kid?: string } } | null>(credential, { complete: true });
    const jwk = await this.key(decoded?.header?.kid);
    if (!jwk) throw refuse();
    const claims = await this.verifier.verifyAsync<Claims>(credential, {
      publicKey: createPublicKey({ key: jwk, format: 'jwk' }).export({ type: 'spki', format: 'pem' }) as string,
      algorithms: ['RS256'], audience, issuer: ['https://accounts.google.com', 'accounts.google.com'],
    }).catch(() => { throw refuse(); });
    const email = claims.email?.toLowerCase();
    // Google runs these mailboxes, so the address proves the owner. For others it may have changed hands since.
    if (!email || claims.email_verified !== true || !(email.endsWith('@gmail.com') || claims.hd)) {
      throw new UnauthorizedException('Chỉ đăng nhập được bằng tài khoản Gmail. Email khác hãy dùng mật khẩu.');
    }
    return { email, name: (claims.name?.trim() || email.split('@')[0]).slice(0, 100) };
  }
}
