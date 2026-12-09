// Every Chromium launch goes through here, so they all get the same safe settings and the same helpful errors.
import { chromium, type Browser } from 'playwright';

export interface BrowserOptions {
  headless?: boolean;
  /** Tests run for a guest account: keep the browser from leaking or reaching the server's own network. */
  guest?: boolean;
  /** Make the browser use this address for one host, so a second DNS answer cannot point it somewhere private. */
  pin?: { host: string; ip: string };
}

export function launchArgs(o: BrowserOptions = {}): string[] {
  // Small hosts have a tiny shared-memory folder, and Chromium crashes without this.
  const args = ['--disable-dev-shm-usage'];
  if (process.env.SITETESTER_NO_SANDBOX === '1') args.push('--no-sandbox');
  if (o.guest) {
    // WebRTC can learn and send the server's own network addresses. Do not let pages use it for that.
    args.push('--force-webrtc-ip-handling-policy=disable_non_proxied_udp', '--disable-features=WebRtcHideLocalIpsWithMdns');
  }
  if (o.pin) args.push(`--host-resolver-rules=MAP ${o.pin.host} ${o.pin.ip.includes(':') ? `[${o.pin.ip}]` : o.pin.ip}`);
  return args;
}

export function friendlyLaunchError(e: unknown): Error {
  const message = e instanceof Error ? e.message : String(e);
  if (/Executable doesn't exist|executable .*(not found|missing)|playwright install/i.test(message)) {
    return new Error('The test browser is not installed on this computer. Run `npm run setup` once, then try again.');
  }
  return e instanceof Error ? e : new Error(message);
}

export async function launch(o: BrowserOptions = {}): Promise<Browser> {
  try { return await chromium.launch({ headless: o.headless, args: launchArgs(o) }); }
  catch (e) { throw friendlyLaunchError(e); }
}
