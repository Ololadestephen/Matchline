import { readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage } from 'node:http';
import { sac } from '../invoices.mjs';
import { endpoint } from '../rpc.mjs';
import { readBody, staticAssets } from '../web/server.ts';
import { Ledger, settlementHash } from './ledger.ts';
import { Problem, assetCode, lifetime, requireValue, type Input } from './store.ts';

const files = staticAssets();
for (const file of ['app.js', 'wallet.js', 'stellar.js', 'assets.js', 'theme.js', 'workspace.css', 'design.css',
  'overview.js', 'overview.css', 'activity.js', 'activity.css', 'branding.js', 'branding.css', 'clients.js', 'clients.css', 'settlement.js', 'settlement.css', 'receipts.js', 'receipts.css', 'pdf.js',
  'coast.svg', 'mark.svg', 'share.png']) {
  files.set(`/${file}`, new URL(`./public/${file}`, import.meta.url));
}
files.set('/stellar-sdk.js', new URL('../node_modules/@stellar/stellar-sdk/dist/stellar-sdk.min.js', import.meta.url));
files.set('/varial.js', new URL('../node_modules/@stellar/varial-sdk/build/index.min.js', import.meta.url));
const shell = new URL('./public/index.html', import.meta.url);

async function body(req: IncomingMessage): Promise<Input> {
  try {
    const value = JSON.parse(await readBody(req, req.url === '/api/profile' ? 65536 : 32768));
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch {
    // Reject malformed or oversized requests without echoing private fields.
  }
  throw new Problem(400, 'Invalid request.');
}

export function server(ledger: Ledger, external?: string) {
  const { store } = ledger;
  const secure = Boolean(external);
  const cookie = secure ? '__Host-matchline' : 'matchline';
  const attempts = new Map<string, { count: number; until: number }>();
  let authenticating = 0;

  return createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    res.setHeader('Content-Security-Policy', `default-src 'self'; img-src 'self' data: blob:; connect-src 'self' ${endpoint}; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'`);
    const json = (status: number, data: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(data));
    };
    const setSession = (token: string) => res.setHeader('Set-Cookie',
      `${cookie}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${token ? lifetime : 0}${secure ? '; Secure' : ''}`);

    try {
      const port = req.socket.localPort;
      const host = req.headers.host;
      const origin = external || `http://${host}`;
      requireValue(external ? host === new URL(external).host :
        host === `127.0.0.1:${port}` || host === `localhost:${port}`, 'Unknown origin.', 403);
      const rawPath = req.url ?? '';
      let parsed: URL;
      try { parsed = new URL(rawPath, origin); }
      catch { throw new Problem(400, 'Invalid request.'); }
      const pathname = parsed.pathname;
      const path = rawPath;
      const post = req.method === 'POST';
      requireValue(post || req.method === 'GET', 'Method not supported.', 405);
      if (post) {
        requireValue(req.headers.origin === origin && req.headers['content-type'] === 'application/json',
          'Invalid request origin or format.', 403);
      } else {
        if (path === '/healthz') {
          try {
            store.db.prepare('SELECT 1 FROM merchants LIMIT 1').get();
            return json(200, { ok: true });
          } catch {
            return json(503, { ok: false });
          }
        }
        if (pathname === '/robots.txt') {
          res.setHeader('Content-Type', 'text/plain; charset=utf-8');
          res.end('User-agent: *\nDisallow: /pay/\nDisallow: /api/\n');
          return;
        }
        if (pathname.startsWith('/pay/') || pathname.startsWith('/api/')) {
          res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
        }
        const file = files.get(path);
        if (file) {
          const type = path.endsWith('.woff2') ? 'font/woff2' : path.endsWith('.svg') ? 'image/svg+xml' :
            path.endsWith('.js') ? 'text/javascript' : path.endsWith('.png') ? 'image/png' : 'text/css';
          res.setHeader('Content-Type', type);
          res.end(await readFile(file));
          return;
        }
        if (pathname === '/' || /^\/pay\/[a-f0-9]{48}$/.test(pathname)) {
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.end(await readFile(shell));
          return;
        }
        const checkout = /^\/api\/pay\/([a-f0-9]{48})(\?check=1)?$/.exec(path);
        if (checkout) {
          if (checkout[2]) await ledger.refreshCheckout(checkout[1]);
          return json(200, store.checkout(checkout[1]));
        }
        if (!pathname.startsWith('/api/')) return json(404, { error: 'Not found.' });
      }

      const session = req.headers.cookie?.split(/;\s*/).find(v => v.startsWith(`${cookie}=`))?.slice(cookie.length + 1) ?? '';
      if (post && (path === '/api/signup' || path === '/api/login')) {
        const input = await body(req);
        const now = Date.now();
        const name = String(input.login ?? '').toLowerCase().trim().slice(0, 40);
        for (const [key, entry] of attempts) if (entry.until < now) attempts.delete(key);
        for (const bucket of [`login:${name}`, `ip:${req.socket.remoteAddress}`]) {
          const entry = attempts.get(bucket) ?? { count: 0, until: now + 60000 };
          attempts.set(bucket, entry);
          requireValue(++entry.count <= (bucket.startsWith('ip:') ? 60 : 8), 'Try again in one minute.', 429);
        }
        requireValue(authenticating < 4, 'Sign-in busy. Try again shortly.', 429);
        authenticating++;
        try {
          const fresh = await store.authenticate(input, path === '/api/signup');
          if (session) store.logout(session);
          setSession(fresh);
          return json(200, { ok: true });
        } finally {
          authenticating--;
        }
      }
      if (post && path === '/api/logout') {
        store.logout(session);
        setSession('');
        return json(200, { ok: true });
      }
      if (!post && path === '/api/session' && !session) return json(200, null);
      const id = store.identify(session);
      if (post && req.headers['x-workspace'] && req.headers['x-workspace'] !== id) {
        throw new Problem(409, 'Workspace changed. Reload this page.');
      }
      if (!post && (path === '/api/workspace' || path === '/api/session')) {
        return json(200, { ...store.workspace(id), sac, settlementHash, origin });
      }
      if (post) {
        const input = await body(req);
        const client = /^\/api\/clients(?:\/([a-f0-9]{32}))?$/.exec(path);
        const draft = /^\/api\/drafts(?:\/([a-f0-9]{32}))?$/.exec(path);
        const issue = /^\/api\/issue\/([a-f0-9]{32})$/.exec(path);
        if (path === '/api/profile') return json(200, store.saveProfile(id, input));
        if (path === '/api/acknowledge') return json(200, store.acknowledge(id, input));
        if (client) return json(200, store.saveClient(id, input, client[1]));
        if (draft) return json(200, store.saveDraft(id, input, draft[1]));
        if (issue) return json(200, await ledger.issue(id, issue[1], input.version));
        if (path === '/api/settlement') {
          await ledger.connect(id, input);
          return json(200, { ok: true });
        }
        if (path === '/api/refresh') {
          await ledger.refresh(id, assetCode(input.asset));
          return json(200, { ok: true });
        }
      }
      json(404, { error: 'Not found.' });
    } catch (error) {
      if (error instanceof Problem) return json(error.status, { error: error.message });
      json(500, { error: 'Unable to complete this request.' });
    }
  });
}
