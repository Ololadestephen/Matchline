import { readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { Service } from './service.ts';

const securityHeaders = {
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'content-security-policy': "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
};

function json(res: ServerResponse, status: number, value: unknown) {
  res.writeHead(status, { ...securityHeaders, 'content-type': 'application/json; charset=utf-8' });
  res.end(`${JSON.stringify(value)}\n`);
}

function validHost(req: IncomingMessage) {
  const match = /^([^:]+)(?::([0-9]+))?$/.exec(req.headers.host ?? '');
  if (!match || !['localhost', '127.0.0.1'].includes(match[1])) return false;
  return Number(match[2] ?? req.socket.localPort) === req.socket.localPort;
}

export async function readBody(req: IncomingMessage, limit: number) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const part = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += part.length;
    if (size > limit) throw Error('Request body too large');
    chunks.push(part);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function contentType(path: string) {
  if (path.endsWith('.js')) return 'text/javascript; charset=utf-8';
  if (path.endsWith('.css')) return 'text/css; charset=utf-8';
  if (path.endsWith('.svg')) return 'image/svg+xml';
  if (path.endsWith('.woff2')) return 'font/woff2';
  return 'text/html; charset=utf-8';
}

async function sendFile(res: ServerResponse, url: URL, type: string, replacements?: Record<string, string>) {
  try {
    let body: string | Buffer = await readFile(url);
    if (replacements) {
      body = body.toString('utf8');
      for (const [key, value] of Object.entries(replacements)) body = body.split(key).join(value);
    }
    res.writeHead(200, { ...securityHeaders, 'content-type': type });
    res.end(body);
  } catch {
    json(res, 404, { error: 'Not found' });
  }
}

export function staticAssets() {
  return new Map([
    ['/app.js', new URL('./public/app.js', import.meta.url)],
    ['/style.css', new URL('./public/style.css', import.meta.url)],
    ['/sky.svg', new URL('./public/sky.svg', import.meta.url)],
    ['/mark.svg', new URL('./public/mark.svg', import.meta.url)],
    ['/afacad.woff2', new URL('../node_modules/@fontsource-variable/afacad-flux/files/afacad-flux-latin-wght-normal.woff2', import.meta.url)],
    ['/plex-400.woff2', new URL('../node_modules/@fontsource/ibm-plex-sans/files/ibm-plex-sans-latin-400-normal.woff2', import.meta.url)],
    ['/plex-500.woff2', new URL('../node_modules/@fontsource/ibm-plex-sans/files/ibm-plex-sans-latin-500-normal.woff2', import.meta.url)],
    ['/plex-600.woff2', new URL('../node_modules/@fontsource/ibm-plex-sans/files/ibm-plex-sans-latin-600-normal.woff2', import.meta.url)],
  ]);
}

const pagePaths = new Set(['/', '/welcome', '/demo', '/receipts']);

async function handleGet(
  url: URL,
  res: ServerResponse,
  service: Service,
  role: 'merchant' | 'public',
  publicOrigin: string,
  staticFiles: Map<string, URL>,
  index: URL,
): Promise<boolean> {
  const path = url.pathname;
  const staticFile = staticFiles.get(path);
  if (staticFile && url.search === '') {
    await sendFile(res, staticFile, contentType(path));
    return true;
  }
  const invoicePath = /^\/(?:pay|receipt)\/(0|[1-9][0-9]{0,19})$/.test(path);
  if (url.search === '' && (pagePaths.has(path) || invoicePath)) {
    await sendFile(res, index, 'text/html; charset=utf-8', { __MODE__: role, __SHARE__: publicOrigin });
    return true;
  }
  const match = /^\/api\/invoices(?:\/(0|[1-9]\d{0,19}))?$/.exec(path);
  if (!match) return false;
  const scope = match[1] ?? (role === 'merchant' && !url.searchParams.has('demo') ? 'merchant' : 'demo');
  if (url.searchParams.has('check')) await service.refresh(true).catch(() => {});
  else void service.refresh().catch(() => {});
  let view = service.view(scope);
  if (match[1] && view.invoices.length === 0 && view.checking) {
    await service.refresh().catch(() => {});
    view = service.view(scope);
  }
  if (match[1] && view.invoices.length === 0) json(res, 404, { error: 'Not found' });
  else json(res, 200, view);
  return true;
}

function isBadInvoiceError(err: unknown, message: string) {
  return (
    message === 'Invalid invoice' ||
    message.startsWith('Enter a positive amount') ||
    message.startsWith('Amount outside') ||
    message.startsWith('Use a label') ||
    message === 'Request body too large' ||
    err instanceof SyntaxError
  );
}

async function handleCreateInvoice(req: IncomingMessage, url: URL, res: ServerResponse, service: Service, role: 'merchant' | 'public') {
  const validPost = role === 'merchant' &&
    url.search === '' &&
    req.headers.origin === `http://${req.headers.host}` &&
    req.headers['content-type'] === 'application/json' &&
    req.headers.authorization === undefined &&
    req.headers.cookie === undefined;
  if (!validPost) return json(res, 403, { error: 'Forbidden' });
  try {
    const body: unknown = JSON.parse(await readBody(req, 2048));
    if (typeof body !== 'object' || body === null || Array.isArray(body)) throw Error('Invalid invoice');
    const { label, amount } = body as Record<string, unknown>;
    if (typeof label !== 'string' || typeof amount !== 'string') throw Error('Invalid invoice');
    return json(res, 201, await service.create(label, amount));
  } catch (err) {
    const message = err instanceof Error ? err.message : '';
    if (message === 'Label already exists') return json(res, 409, { error: 'Label already exists' });
    if (isBadInvoiceError(err, message)) return json(res, 400, { error: 'Invalid invoice' });
    return json(res, 503, { error: 'Synchronization unavailable' });
  }
}

export function app(service: Service, role: 'merchant' | 'public', publicOrigin: string) {
  const staticFiles = staticAssets();
  const index = new URL('./public/index.html', import.meta.url);

  return createServer(async (req, res) => {
    try {
      if (!validHost(req) || !req.url) return json(res, 404, { error: 'Not found' });
      const url = new URL(req.url, `http://${req.headers.host}`);
      if (req.method === 'GET' && await handleGet(url, res, service, role, publicOrigin, staticFiles, index)) return;
      if (req.method === 'POST' && url.pathname === '/api/invoices') {
        return await handleCreateInvoice(req, url, res, service, role);
      }
      return json(res, 404, { error: 'Not found' });
    } catch {
      return json(res, 500, { error: 'Internal error' });
    }
  });
}
