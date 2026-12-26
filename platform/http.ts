import { analyticsConfig } from './analytics.ts';
import { readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage } from 'node:http';
import { sac } from '../invoices.mjs';
import { endpoint } from '../rpc.mjs';
import { readBody, staticAssets } from '../web/server.ts';
import { demoCheckout, demoWorkspace } from './demo.ts';
import { Ledger, settlementHash } from './ledger.ts';
import { Problem, assetCode, lifetime, requireValue, type Input } from './store.ts';

const files = staticAssets();
for (const file of ['app.js', 'analytics.js', 'wallet.js', 'stellar.js', 'assets.js', 'theme.js', 'workspace.css', 'design.css',
  'overview.js', 'replay.js', 'overview.css', 'activity.js', 'activity.css', 'branding.js', 'branding.css', 'clients.js', 'clients.css', 'settlement.js', 'settlement.css', 'receipts.js', 'receipts.css', 'pdf.js',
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

function contentType(path: string) {
  if (path.endsWith('.woff2')) return 'font/woff2';
  if (path.endsWith('.svg')) return 'image/svg+xml';
  if (path.endsWith('.js')) return 'text/javascript';
  if (path.endsWith('.png')) return 'image/png';
  return 'text/css';
}

type JsonWriter = (status: number, data: unknown) => void;

async function handlePublicGet(
  path: string,
  pathname: string,
  origin: string,
  res: import('node:http').ServerResponse,
  ledger: Ledger,
  json: JsonWriter,
  analytics?: ReturnType<typeof analyticsConfig>,
): Promise<boolean> {
  if (path === '/healthz') {
    try {
      ledger.store.db.prepare('SELECT 1 FROM merchants LIMIT 1').get();
      json(200, { ok: true });
    } catch {
      json(503, { ok: false });
    }
    return true;
  }
  if (pathname === '/robots.txt') {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.end('User-agent: *\nDisallow: /pay/\nDisallow: /api/\n');
    return true;
  }
  if (pathname.startsWith('/pay/') || pathname.startsWith('/demo/pay/') || pathname.startsWith('/api/')) {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  }
  const file = files.get(path);
  if (file) {
    res.setHeader('Content-Type', contentType(path));
    res.end(await readFile(file));
    return true;
  }
  if (pathname === '/' || pathname === '/demo' || /^\/(?:pay\/[a-f0-9]{48}|demo\/pay\/[a-z0-9-]{4,32})$/.test(pathname)) {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    const html = await readFile(shell, 'utf8');
    res.end(analytics ? html.replace('</head>', analytics.meta + '</head>') : html);
    return true;
  }
  if (pathname === '/api/demo') {
    json(200, demoWorkspace(origin));
    return true;
  }
  const demoPay = /^\/api\/demo\/pay\/([a-z0-9-]{4,32})$/.exec(pathname);
  if (demoPay) {
    json(200, demoCheckout(demoPay[1]));
    return true;
  }
  const checkout = /^\/api\/pay\/([a-f0-9]{48})(\?check=1)?$/.exec(path);
  if (checkout) {
    if (checkout[2]) await ledger.refreshCheckout(checkout[1]);
    json(200, ledger.store.checkout(checkout[1]));
    return true;
  }
  if (!pathname.startsWith('/api/')) {
    json(404, { error: 'Not found.' });
    return true;
  }
  return false;
}

async function handleMerchantPost(
  path: string,
  id: string,
  input: Input,
  ledger: Ledger,
  json: JsonWriter,
): Promise<boolean> {
  const { store } = ledger;
  const client = /^\/api\/clients(?:\/([a-f0-9]{32}))?$/.exec(path);
  const draft = /^\/api\/drafts(?:\/([a-f0-9]{32}))?$/.exec(path);
  const issue = /^\/api\/issue\/([a-f0-9]{32})$/.exec(path);
  if (path === '/api/profile') { json(200, store.saveProfile(id, input)); return true; }
  if (path === '/api/acknowledge') { json(200, store.acknowledge(id, input)); return true; }
  if (client) { json(200, store.saveClient(id, input, client[1])); return true; }
  if (draft) { json(200, store.saveDraft(id, input, draft[1])); return true; }
  if (issue) { json(200, await ledger.issue(id, issue[1], input.version)); return true; }
  if (path === '/api/settlement') { await ledger.connect(id, input); json(200, { ok: true }); return true; }
  if (path === '/api/refresh') { await ledger.refresh(id, assetCode(input.asset)); json(200, { ok: true }); return true; }
  return false;
}

export function server(ledger: Ledger, external?: string, config = analyticsConfig(process.env)) {
  const { store } = ledger;
  const secure = Boolean(external);
  const cookie = secure ? '__Host-matchline' : 'matchline';
  const attempts = new Map<string, { count: number; until: number }>();
  let authenticating = 0;

  async function authenticate(req: IncomingMessage, session: string, register: boolean, setSession: (t: string) => void) {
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
      const fresh = await store.authenticate(input, register);
      if (session) store.logout(session);
      setSession(fresh);
    } finally {
      authenticating--;
    }
  }

  return createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    const publicPath = req.url?.split('?', 1)[0];
    const analytics = publicPath === '/' || publicPath === '/demo' ? config : undefined;
    res.setHeader('Content-Security-Policy', `default-src 'self'; img-src 'self' data: blob:; connect-src 'self' ${endpoint}${analytics ? ' ' + analytics.host : ''}; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'`);
    const json: JsonWriter = (status, data) => {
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
      } else if (await handlePublicGet(path, pathname, origin, res, ledger, json, analytics)) {
        return;
      }

      const session = req.headers.cookie?.split(/;\s*/).find(v => v.startsWith(`${cookie}=`))?.slice(cookie.length + 1) ?? '';
      if (post && (path === '/api/signup' || path === '/api/login')) {
        await authenticate(req, session, path === '/api/signup', setSession);
        return json(200, { ok: true });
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
      if (post && await handleMerchantPost(path, id, await body(req), ledger, json)) return;
      json(404, { error: 'Not found.' });
    } catch (error) {
      if (error instanceof Problem) return json(error.status, { error: error.message });
      json(500, { error: 'Unable to complete this request.' });
    }
  });
}
