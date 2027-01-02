require('dotenv').config();
const express = require('express');
const path = require('node:path');
const { isIP } = require('node:net');
const { headers: deploymentHeaders } = require('./vercel.json');

const PRODUCTION_ORIGIN = 'https://damar-ebon.vercel.app';
const PRODUCTION_DATABASE = 'https://buejocniilfjvrgzwpxg.supabase.co';
const DEFAULT_ORIGINS = 'https://www.damarosesweet.com,https://damarosesweet.com,' + PRODUCTION_ORIGIN;
const SESSION_COOKIE = '__Host-dr_session';
const SESSION_MAX_AGE = 8 * 60 * 60 * 1000;
const SESSION_OPTIONS = { httpOnly: true, secure: true, sameSite: 'lax', path: '/' };
const NO_STORE = 'private, no-store';
const adminPath = process.env.DAMA_ADMIN_PATH || '/admin';
const MAX_API_BYTES = 8_000_000;
const smallJson = express.json({ limit: '64kb', inflate: false });
const adminJson = express.json({ limit: MAX_API_BYTES, inflate: false });
const API_PATH = /^\/api\/[a-z0-9_-]+(?:\/[a-z0-9_-]+)*$/i;
const SESSION_TOKEN = /^[0-9a-f]{64}$/;

function readBackendOrigin(value) {
  try {
    const url = new URL(value);
    if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) return null;
    if (url.protocol === 'https:') return url.origin;
    if (process.env.NODE_ENV === 'test' && url.protocol === 'http:' && url.hostname === '127.0.0.1') {
      return url.origin;
    }
  } catch {}
  return null;
}

const backendOrigin = readBackendOrigin(process.env.NEXT_PUBLIC_SUPABASE_URL);
const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const proxySecret = process.env.DAMA_PROXY_SECRET || '';
const edgeFunction = process.env.DAMA_EDGE_FUNCTION || 'dama-api';
const testRequested = process.env.DAMA_ISOLATED_TEST === '1';
const isolatedTest = testRequested && process.env.VERCEL_ENV !== 'production' &&
  backendOrigin?.endsWith('.supabase.co') && backendOrigin !== PRODUCTION_DATABASE &&
  backendOrigin === readBackendOrigin(process.env.DAMA_TEST_SUPABASE_URL);
const readOnlyPreview = process.env.DAMA_READ_ONLY_PREVIEW === '1' ||
  (process.env.VERCEL_ENV === 'preview' && !isolatedTest);
const allowedOrigins = new Set((process.env.DAMA_ALLOWED_ORIGINS || DEFAULT_ORIGINS).split(',').map(x => x.trim()));

if (isolatedTest && process.env.VERCEL === '1') {
  for (const hostname of [process.env.VERCEL_URL, process.env.VERCEL_BRANCH_URL]) {
    if (/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.vercel\.app$/i.test(hostname || '')) {
      allowedOrigins.add('https://' + hostname.toLowerCase());
    }
  }
}

function clientIp(req) {
  // Vercel supplies the platform header. Other hosts use the actual peer address.
  const ip = process.env.VERCEL === '1' ? req.get('x-vercel-forwarded-for') : req.socket.remoteAddress;
  return isIP(ip || '') ? ip : 'unknown';
}

function sessionCookie(req) {
  for (const part of String(req.get('cookie') || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === SESSION_COOKIE) {
      const token = part.slice(i + 1).trim();
      return SESSION_TOKEN.test(token) ? token : null;
    }
  }
  return null;
}

function validApiMediaType(type, imageRoute) {
  if (/^application\/json(?:\s*;|$)/i.test(type)) return true;
  return imageRoute && /^image\/(?:jpeg|png|webp|gif|avif)(?:\s*;|$)/i.test(type);
}

async function readResponse(upstream) {
  if (!upstream.body) return Buffer.alloc(0);
  const reader = upstream.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(chunks, size);
      size += value.byteLength;
      if (size > MAX_API_BYTES) {
        await reader.cancel();
        throw new Error('upstream_response_too_large');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
}

const app = express();
app.disable('x-powered-by');

app.use((req, res, next) => {
  for (const { key, value } of deploymentHeaders[0].headers) res.setHeader(key, value);
  if (readOnlyPreview || isolatedTest) res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  next();
});

app.get(['/box-builder', '/box-builder.html'], (_req, res) => res.redirect(308, '/index.html#products'));

app.use('/api', (req, res, next) => {
  res.setHeader('Cache-Control', NO_STORE);
  if (!API_PATH.test(req.originalUrl.split('?', 1)[0])) return res.status(404).json({ error: 'not_found' });
  if (testRequested && !isolatedTest) return res.status(503).json({ error: 'isolated_test_misconfigured' });
  if (req.method === 'GET' || req.method === 'HEAD') return next();
  if (readOnlyPreview) return res.status(403).json({ error: 'read_only_preview' });
  if (!['POST', 'PUT', 'DELETE'].includes(req.method)) return res.status(405).json({ error: 'method_not_allowed' });
  if (!allowedOrigins.has(req.get('origin') || '') || req.get('sec-fetch-site') === 'cross-site') {
    return res.status(403).json({ error: 'invalid_origin' });
  }
  // The browser sends JSON content type for bodyless logout and DELETE requests as well.
  if (!/^application\/json(?:\s*;|$)/i.test(req.get('content-type') || '')) {
    return res.status(415).json({ error: 'unsupported_media_type' });
  }
  const large = /^\/admin\/(?:products(?:\/[^/]+)?|settings|page-background\/[^/]+)$/.test(req.path);
  return (large ? adminJson : smallJson)(req, res, next);
});

app.use('/api', async (req, res) => {
  const read = req.method === 'GET' || req.method === 'HEAD';
  const publicRead = read && (
    /^\/(?:snapshot|settings|offers|products|health)$/.test(req.path) ||
    /^\/(?:products|product-image|category-image)\/[a-zA-Z0-9_-]+$/.test(req.path) ||
    /^\/page-background\/[a-z-]+(?:\/image)?$/.test(req.path)
  );
  const imageRoute = /^\/(?:product-image|admin\/product-image|category-image)\//.test(req.path) ||
    /^\/page-background\/[a-z-]+\/image$/.test(req.path);

  if (read && req.path === '/preview-status') return res.json({ readOnly: readOnlyPreview });
  if (readOnlyPreview && !publicRead) return res.status(403).json({ error: 'read_only_preview' });

  let url;
  const headers = { accept: imageRoute ? 'image/*, application/json' : 'application/json' };
  if (readOnlyPreview) {
    url = new URL(req.originalUrl, PRODUCTION_ORIGIN);
  } else {
    if (!backendOrigin || !publishableKey || proxySecret.length < 32 ||
        !['dama-api', 'dama-api-secure'].includes(edgeFunction)) {
      return res.status(503).json({ error: 'supabase_not_configured' });
    }
    url = new URL('/functions/v1/' + edgeFunction + req.originalUrl, backendOrigin);
    headers.apikey = publishableKey;
    if (/^[\w-]+\.[\w-]+\.[\w-]+$/.test(publishableKey)) headers.authorization = 'Bearer ' + publishableKey;
    headers['x-dama-proxy-secret'] = proxySecret;
    headers['x-dama-client-ip'] = clientIp(req);
    if (!publicRead) {
      const token = sessionCookie(req);
      if (token) headers.cookie = 'dr_session=' + token;
    }
  }
  if (!read) headers['content-type'] = 'application/json';

  try {
    const upstream = await fetch(url, {
      method: req.method === 'HEAD' ? 'GET' : req.method,
      headers,
      body: read ? undefined : JSON.stringify(req.body || {}),
      redirect: 'error',
      signal: AbortSignal.timeout(readOnlyPreview ? 12_000 : 25_000)
    });

    const type = upstream.headers.get('content-type') || '';
    const validType = validApiMediaType(type, imageRoute);
    if (type && !validType) {
      await upstream.body?.cancel();
      return res.status(502).json({ error: 'invalid_upstream_type' });
    }
    const body = req.method === 'HEAD' ? undefined : await readResponse(upstream);
    if (req.method === 'HEAD') await upstream.body?.cancel();
    if (body?.length && !validType) return res.status(502).json({ error: 'invalid_upstream_type' });
    if (type) res.setHeader('Content-Type', type);
    const retryAfter = upstream.headers.get('retry-after');
    if (upstream.status === 429 && /^[1-9]\d{0,3}$/.test(retryAfter || '')) res.setHeader('Retry-After', retryAfter);

    if (publicRead && imageRoute && upstream.ok && !readOnlyPreview && !isolatedTest && type.startsWith('image/')) {
      res.setHeader('Cache-Control', 'public, max-age=300');
    }
    if (!readOnlyPreview && req.method === 'POST' && ['/auth/login', '/auth/email-code'].includes(req.path) && upstream.ok) {
      const token = upstream.headers.get('x-dama-session') || '';
      if (SESSION_TOKEN.test(token)) {
        res.cookie(SESSION_COOKIE, token, { ...SESSION_OPTIONS, maxAge: SESSION_MAX_AGE });
        res.clearCookie('dr_session', SESSION_OPTIONS);
      }
    }
    if (!readOnlyPreview && req.method === 'POST' && upstream.ok &&
        ['/auth/logout', '/auth/reset-password', '/auth/mfa/confirm'].includes(req.path) &&
        upstream.headers.get('x-dama-clear-session') === '1') {
      res.clearCookie(SESSION_COOKIE, SESSION_OPTIONS);
      res.clearCookie('dr_session', SESSION_OPTIONS);
    }

    return res.status(upstream.status).send(body);
  } catch (error) {
    console.error('Dama API request failed', error.name);
    return res.status(502).json({ error: 'backend_unavailable' });
  }
});

const staticOptions = { extensions: ['html'], index: 'index.html' };
if (/^\/(?:admin|[0-9]+)$/.test(adminPath)) {
  const serveAdmin = express.static(path.join(__dirname, 'admin'), staticOptions);
  app.use(adminPath, (req, res, next) => {
    res.setHeader('Cache-Control', NO_STORE);
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    const pathname = req.originalUrl.split('?', 1)[0];
    if ((req.method === 'GET' || req.method === 'HEAD') && pathname === req.baseUrl) {
      return res.redirect(308, req.baseUrl + '/' + req.originalUrl.slice(pathname.length));
    }
    return serveAdmin(req, res, next);
  });
}
app.use(express.static(path.join(__dirname, 'public'), staticOptions));
app.use((error, _req, res, next) => {
  if (res.headersSent) return next(error);
  if (error.type === 'entity.too.large') return res.status(413).json({ error: 'body_too_large' });
  if (error.type === 'entity.parse.failed') return res.status(400).json({ error: 'invalid_json' });
  if (error.status >= 400 && error.status < 500) return res.status(error.status).json({ error: 'invalid_request' });
  console.error('Dama request processing failed', error.name);
  return res.status(500).json({ error: 'server_error' });
});

if (require.main === module) {
  app.listen(process.env.PORT || 3000, () => console.log('Dama Rose server ready'));
}

module.exports = app;
