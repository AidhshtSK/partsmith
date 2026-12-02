#!/usr/bin/env node
// Lets Partsmith opened from index.html in a browser use your Claude Code as its assistant.
// Run:  node bridge/claude-bridge.js   (needs Claude Code installed and signed in)
const http = require('http');
const cc = require('../desktop/claude-code');
const PORT = +process.env.PORT || 4417;
http.createServer(async (req, res) => {
  const origin = req.headers.origin || '';
  // only pages opened from disk or localhost may use the bridge
  if (origin && origin !== 'null' && !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) { res.writeHead(403); return res.end(); }
  res.setHeader('Access-Control-Allow-Origin', origin || '*'); res.setHeader('Access-Control-Allow-Headers', 'content-type'); res.setHeader('Access-Control-Allow-Private-Network', 'true');
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  const send = o => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
  if (req.url === '/health') { const c = await cc.check(); return send({ ok: c.ok, version: c.version, error: c.error }); }
  if (req.url === '/ask' && req.method === 'POST') {
    let body = ''; req.on('data', d => { body += d; if (body.length > 8e6) req.destroy(); });
    req.on('end', async () => { let j; try { j = JSON.parse(body); } catch (e) { return send({ error: 'bad request' }); }
      const id = Math.random().toString(36).slice(2); res.on('close', () => { if (!res.writableEnded) cc.cancel(id); });
      send(await cc.ask({ id, prompt: String(j.prompt || ''), complex: !!j.complex })); });
    return;
  }
  res.writeHead(404); res.end();
}).listen(PORT, '127.0.0.1', () => console.log(`Partsmith Claude Code bridge on http://127.0.0.1:${PORT}`));
