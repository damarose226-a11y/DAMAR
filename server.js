require('dotenv').config();
const express = require('express');
const path = require('path');

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SUPABASE_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

if (!SUPABASE_URL) {
  console.error('NEXT_PUBLIC_SUPABASE_URL is required');
}
if (!SUPABASE_KEY) {
  console.error('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY is required');
}

const app = express();
const PRODUCTION_ORIGIN = 'https://damar-ebon.vercel.app';
const readOnlyPreview = process.env.VERCEL_ENV === 'preview' || process.env.DAMA_READ_ONLY_PREVIEW === '1';
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '8mb' }));

app.get(['/box-builder','/box-builder.html'], (_req, res) => res.redirect(308, '/index.html#products'));
if (readOnlyPreview) app.use((_req, res, next) => { res.setHeader('X-Robots-Tag', 'noindex, nofollow'); next(); });

function functionUrl(req) {
  return SUPABASE_URL.replace(/\/$/, '') + '/functions/v1/dama-api' + req.originalUrl;
}

function getCookie(req, name) {
  const raw = String(req.headers.cookie || '');
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) {
      return decodeURIComponent(part.slice(i + 1).trim());
    }
  }
  return '';
}

app.use('/api', async (req, res) => {
  if (req.method === 'GET' && req.path === '/preview-status') {
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ readOnly:readOnlyPreview });
  }
  if (readOnlyPreview) {
    const publicRead = /^\/(?:snapshot|settings|offers|products)$/.test(req.path) ||
      /^\/(?:products|product-image|category-image)\/[a-zA-Z0-9_-]+$/.test(req.path) ||
      /^\/page-background\/[a-z-]+(?:\/image)?$/.test(req.path);
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    if (req.method !== 'GET' || !publicRead) return res.status(403).json({ error:'read_only_preview' });
    try {
      const url = new URL(req.originalUrl, PRODUCTION_ORIGIN);
      if (url.origin !== PRODUCTION_ORIGIN) return res.status(400).json({ error:'invalid_path' });
      const upstream = await fetch(url, { headers:{ accept:'*/*' }, redirect:'error', signal:AbortSignal.timeout(12000) });
      const body = Buffer.from(await upstream.arrayBuffer());
      const contentType = upstream.headers.get('content-type');
      if (contentType) res.setHeader('content-type', contentType);
      res.setHeader('X-Content-Type-Options','nosniff');
      return res.status(upstream.status).send(body);
    } catch (error) {
      console.error('Preview data proxy error', error.message);
      return res.status(502).json({ error:'preview_data_unavailable' });
    }
  }
  const noStore = req.path.startsWith('/admin/') || req.path.startsWith('/auth/') ||
    req.path.startsWith('/setup/') || req.path === '/settings' || req.path === '/snapshot' ||
    req.path.startsWith('/page-background/');
  if (noStore) {
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('Vary', 'Cookie');
  } else if (req.method === 'GET' && req.path === '/products') {
    res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=86400');
  } else if (req.method === 'GET') {
    res.setHeader('Cache-Control', 'public, s-maxage=120, stale-while-revalidate=3600');
  }
  if (!SUPABASE_URL || !SUPABASE_KEY) {
    return res.status(503).json({ error: 'supabase_not_configured' });
  }

  try {
    const headers = {
      'accept': req.method === 'GET' ? '*/*' : 'application/json',
      'content-type': 'application/json',
      'apikey': SUPABASE_KEY,
      'authorization': 'Bearer ' + SUPABASE_KEY,
      'x-forwarded-for': String(req.headers['x-forwarded-for'] || req.ip || '')
    };
    const sessionToken = getCookie(req, 'dr_session');
    if (sessionToken) headers.cookie = 'dr_session=' + encodeURIComponent(sessionToken);

    const options = {
      method: req.method,
      headers
    };
    if (!['GET', 'HEAD'].includes(req.method)) {
      options.body = JSON.stringify(req.body || {});
    }

    const upstream = await fetch(functionUrl(req), options);
    const body = Buffer.from(await upstream.arrayBuffer());

    const contentType = upstream.headers.get('content-type');
    if (contentType) res.setHeader('content-type', contentType);
    if (req.method === 'GET' && /^\/page-background\/[a-z-]+\/image$/.test(req.path) &&
        upstream.ok && /^image\/(?:jpeg|png|webp)$/.test(contentType || '')) {
      res.setHeader('Cache-Control', upstream.headers.get('cache-control') || 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.removeHeader('Vary');
    }

    const newSession = upstream.headers.get('x-dama-session');
    if (newSession) {
      res.cookie('dr_session', newSession, {
        httpOnly: true,
        secure: true,
        sameSite: 'lax',
        maxAge: 7 * 24 * 60 * 60 * 1000,
        path: '/'
      });
    }

    if (upstream.headers.get('x-dama-clear-session') === '1') {
      res.clearCookie('dr_session', {
        httpOnly: true,
        secure: true,
        sameSite: 'lax',
        path: '/'
      });
    }

    res.status(upstream.status).send(body);
  } catch (error) {
    console.error('Supabase proxy error', error);
    res.status(502).json({ error: 'backend_unavailable' });
  }
});

app.use(express.static(path.join(__dirname, 'public'), {
  extensions: ['html'],
  index: 'index.html'
}));

if (require.main === module) {
  app.listen(process.env.PORT || 3000, () => console.log('Dama Rose server ready'));
}

module.exports = app;
