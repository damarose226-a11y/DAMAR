const { createHash } = require('node:crypto');
const { readdirSync, readFileSync, writeFileSync } = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const htmlDirectories = ['public', 'admin'].map(dir => path.join(root, dir));
const configPath = path.join(root, 'vercel.json');
const storageOrigins = [
  'https://buejocniilfjvrgzwpxg.supabase.co',
  'https://aofsdqmhvcdeamwepuad.supabase.co',
];

function scriptHashes() {
  const hashes = new Set();
  for (const directory of htmlDirectories) {
    for (const file of readdirSync(directory, { recursive: true })) {
      if (!file.endsWith('.html')) continue;
      // HTML normalizes newlines before parsing static script elements.
      const html = readFileSync(path.join(directory, file), 'utf8').replace(/\r\n?/g, '\n');
      for (const [, attributes, script] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
        if (/(?:^|\s)src\s*=/i.test(attributes) || !script.trim()) continue;
        hashes.add("'sha256-" + createHash('sha256').update(script).digest('base64') + "'");
      }
    }
  }
  return [...hashes].sort();
}

const policy = [
  "default-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'self'",
  "script-src 'self' " + scriptHashes().join(' '),
  "script-src-attr 'none'",
  "style-src 'self' https://fonts.googleapis.com 'unsafe-inline'",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data: blob:",
  "media-src 'self' blob: " + storageOrigins.map(origin => origin + '/storage/v1/object/public/dama-rose-media/').join(' '),
  "connect-src 'self' " + storageOrigins.map(origin => origin + '/storage/v1/').join(' '),
  "frame-src 'self' about:",
  "form-action 'self'",
].join('; ');

const config = JSON.parse(readFileSync(configPath, 'utf8'));
const header = config.headers[0].headers.find(item => item.key === 'Content-Security-Policy');
if (process.argv.includes('--write')) {
  header.value = policy;
  writeFileSync(configPath, JSON.stringify(config, null, 2) + '\n');
} else if (header.value !== policy) {
  console.error('Content Security Policy hashes changed. Run npm run update:csp and verify the affected pages.');
  process.exitCode = 1;
}
