#!/usr/bin/env node

const http = require('http');
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const PORT = Number(process.env.PORT) || 8080;
// Local-only by default. Set HOST=0.0.0.0 to reach it from another device.
const HOST = process.env.HOST || '127.0.0.1';
const ROOT = __dirname;

console.log(`🔥 Starting Wonderful App dev server on http://localhost:${PORT}`);

const MIME_TYPES = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.ico': 'image/x-icon'
};

function escHtml(value) {
  return String(value).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

/** Interactive browser page for the local /api mock. */
function apiPage(value) {
  const v = value == null ? '' : String(value);
  const endpoint = `http://localhost:${PORT}/api${v ? `?value=${encodeURIComponent(v)}` : ''}`;
  const appLink = `/?screen=mode&mode=api${v ? `&value=${encodeURIComponent(v)}` : ''}`;
  const json = JSON.stringify({
    value: v || null,
    at: new Date().toISOString(),
    hint: 'Pass ?value=... to return a value. Replace this mock with your own API in production.'
  }, null, 2);

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Wonderful App API mock</title>
<style>
  :root { color-scheme: dark; --bg:#000; --card:#111113; --line:#26262c; --fg:#f4f4f6; --muted:#8a8a94; --gold:#c9a227; }
  * { box-sizing: border-box; }
  body { margin:0; min-height:100vh; background:var(--bg); color:var(--fg);
    font:16px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    display:flex; justify-content:center; padding:32px 18px; }
  main { width:100%; max-width:620px; }
  h1 { font-size:24px; letter-spacing:.02em; margin:0 0 6px; }
  h2 { font-size:13px; letter-spacing:.12em; text-transform:uppercase; color:var(--muted); margin:26px 0 8px; }
  .sub, .hint { color:var(--muted); font-size:14px; }
  .hint { margin:10px 0 0; }
  form { margin-top:20px; }
  label { display:block; font-size:13px; color:var(--muted); margin-bottom:6px; }
  .row { display:flex; gap:8px; }
  input { flex:1; min-width:0; padding:12px 13px; border-radius:10px; border:1px solid var(--line);
    background:var(--card); color:var(--fg); font-size:16px; outline:none; }
  input:focus { border-color:var(--gold); }
  button, .btn { display:inline-flex; align-items:center; justify-content:center;
    padding:12px 16px; border-radius:10px; border:1px solid var(--gold);
    background:var(--gold); color:#111; font-size:15px; font-weight:600;
    text-decoration:none; cursor:pointer; white-space:nowrap; }
  .actions { display:flex; flex-wrap:wrap; gap:8px; margin-top:14px; }
  .btn.ghost { background:transparent; color:var(--gold); }
  pre { margin:0; padding:14px; border-radius:12px; border:1px solid var(--line);
    background:var(--card); color:#d8d8de; font-size:13px; overflow:auto; }
  code { color:var(--gold); }
  #endpoint { font-family:ui-monospace, Menlo, Consolas, monospace; font-size:13px; }
</style>
</head>
<body>
<main>
  <h1>Wonderful App API mock</h1>
  <p class="sub">Type a value below. In Wonderful App, open <strong>API Mode</strong> and use this endpoint to receive it.</p>

  <form method="get" action="/api">
    <label for="value">Value to send</label>
    <div class="row">
      <input id="value" name="value" value="${escHtml(v)}" placeholder="HELLO" autofocus autocomplete="off">
      <button type="submit">Send value</button>
    </div>
  </form>

  <div class="actions">
    <a class="btn" href="${escHtml(appLink)}">Open in Wonderful App API Mode</a>
    ${v ? '<a class="btn ghost" href="/api">Clear</a>' : ''}
  </div>

  <h2>JSON response</h2>
  <pre>${escHtml(json)}</pre>

  <h2>Endpoint</h2>
  <div class="row">
    <input id="endpoint" readonly value="${escHtml(endpoint)}">
    <button type="button" onclick="copyEndpoint()">Copy</button>
  </div>
  <p class="hint">Paste this URL into <strong>Settings → API endpoint</strong>. API Mode polls it every 5 seconds while it is open.</p>
  <p class="hint">A browser gets this form; API Mode requests JSON automatically. The local mock is for development only — deployed builds need your own HTTPS endpoint that allows CORS.</p>
</main>
<script>
function copyEndpoint() {
  var el = document.getElementById('endpoint');
  el.select();
  if (navigator.clipboard) navigator.clipboard.writeText(el.value).catch(function () {
    document.execCommand('copy');
  });
  else document.execCommand('copy');
}
</script>
</body>
</html>`;
}

const server = http.createServer((req, res) => {
  let reqUrl;
  try {
    reqUrl = new URL(req.url, 'http://localhost');
  } catch (_) {
    reqUrl = new URL('http://localhost/');
  }

  // Local mock for API Mode / Settings → API endpoint.
  // Browsers get an input form; API Mode (Accept: application/json) gets JSON.
  // GET /api?value=HELLO returns {"value":"HELLO"}; without a value it
  // returns {"value":null}, so background polling stays quiet.
  if (reqUrl.pathname === '/api') {
    const value = reqUrl.searchParams.get('value')
      ?? reqUrl.searchParams.get('prediction')
      ?? reqUrl.searchParams.get('peek')
      ?? null;
    const accept = String(req.headers.accept || '');
    const wantsHtml = req.method === 'GET' && accept.includes('text/html');

    if (wantsHtml) {
      const html = apiPage(value);
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'no-store'
      });
      res.end(html);
      console.log(`✅ API page: ${reqUrl.pathname}${reqUrl.search || ''}`);
      return;
    }

    const payload = JSON.stringify({
      value,
      at: new Date().toISOString(),
      hint: 'Pass ?value=... to return a value. Replace this mock with your own API in production.'
    });
    res.writeHead(200, {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Cache-Control': 'no-store'
    });
    res.end(req.method === 'OPTIONS' ? '' : payload);
    console.log(`✅ API: ${reqUrl.pathname}${reqUrl.search || ''}`);
    return;
  }

  let url;
  try {
    url = decodeURIComponent(reqUrl.pathname);
  } catch (_) {
    url = '/';
  }
  if (url === '/') url = '/index.html';
  if (url === '/test') url = '/src/js/test-app.html';

  // Never serve repository internals from the dev server.
  if (url.split('/').some((part) => part.startsWith('.')) ||
      /^\/(node_modules|ios|scripts)(\/|$)/.test(url)) {
    res.writeHead(403, { 'Content-Type': 'text/plain' });
    res.end('Forbidden');
    return;
  }

  // prevent path traversal (compare relative paths so sibling directories
  // such as `wonderful-app-private` cannot pass a bare prefix check)
  const filePath = path.normalize(path.join(ROOT, url));
  const relative = path.relative(ROOT, filePath);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    res.writeHead(403, { 'Content-Type': 'text/plain' });
    res.end('Forbidden');
    return;
  }
  fs.stat(filePath, (err, stat) => {
    if (err) {
      console.error(`❌ 404: ${url}`);
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not found');
      return;
    }

    const ext = path.extname(filePath);
    const mimeType = MIME_TYPES[ext] || 'application/octet-stream';

    fs.readFile(filePath, (err, data) => {
      if (err) {
        console.error(`❌ Read error: ${url}`);
        res.writeHead(500, { 'Content-Type': 'text/plain' });
        res.end('Internal error');
        return;
      }

      console.log(`✅ 200: ${url} (${data.length} bytes)`);
      res.writeHead(200, { 'Content-Type': mimeType, 'Cache-Control': 'no-store' });
      res.end(data);
    });
  });
});

server.listen(PORT, HOST, () => {
  console.log(`\n🚀 Wonderful App webapp running!`);
  console.log(`📱 Main app: http://localhost:${PORT}/`);
  console.log(`🔍 Test routes (for screenshots):`);
  console.log(`   - Home: http://localhost:${PORT}/`);
  console.log(`   - Templates: http://localhost:${PORT}/#/templates`);
  console.log(`   - Preview: http://localhost:${PORT}/#/preview`);
  console.log(`   - Settings: http://localhost:${PORT}/#/settings`);
  console.log(`   - Print test: http://localhost:${PORT}/#/print-test`);
  console.log(`\n⚡ To capture screenshots for REA comparison, use Brave/Chrome DevTools or REA browser capture.`);
  console.log(`📸 Example: visit http://localhost:${PORT}/#/home and capture the home screen.`);
});