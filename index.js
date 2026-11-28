'use strict';
/* مشغّل موحّد لكل بوتات 971 في خدمة واحدة — يمنع تجاوز حد المجاني */
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');
const express = require('express');

const app = express();
const PORT = Number(process.env.PORT) || 3000;

const state = new Map();

app.get('/', (_req, res) => res.json({ status: 'ok', hub: '971', bots: 4 }));
app.get('/health', (_req, res) => res.json({ status: 'ok' }));

// اللوحات تستدعي /control/* عبر BOT_HEALTH — نوجّهها للبوت المناسب داخل نفس الخدمة
function proxyTo(port) {
  return (req, res) => {
    const opts = {
      hostname: '127.0.0.1', port, path: req.url || '/', method: req.method,
      headers: { ...req.headers, host: '127.0.0.1:' + port }
    };
    const p = http.request(opts, (pr) => {
      res.writeHead(pr.statusCode || 502, pr.headers);
      pr.pipe(res);
    });
    p.on('error', (e) => { res.writeHead(502, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: e.message })); });
    req.pipe(p);
  };
}
app.use('/ticket', proxyTo(3102));
app.use('/security', proxyTo(3103));

app.get('/diag', async (_req, res) => {
  const out = {};
  for (const [name, url, token] of [
    ['gateway', 'https://discord.com/api/v10/gateway', ''],
    ['gatewayBot', 'https://discord.com/api/v10/gateway/bot', process.env.TICKET_TOKEN || '']
  ]) {
    try {
      const r = await fetch(url, {
        headers: token ? { Authorization: 'Bot ' + token } : {},
        signal: AbortSignal.timeout(15000)
      });
      const body = await r.text();
      out[name] = { status: r.status, retryAfter: r.headers.get('retry-after'), body: body.slice(0, 400) };
    } catch (e) { out[name] = { error: e.message }; }
  }
  res.json(out);
});
app.get('/status', (_req, res) => {
  const out = {};
  for (const [key, s] of state) {
    out[key] = { pid: s.child.pid, alive: !s.child.killed, restarts: s.restarts, lines: s.lines.slice(-12) };
  }
  res.json({ uptimeSeconds: Math.floor(process.uptime()), bots: out });
});
app.listen(PORT, '0.0.0.0', () => console.log('[hub] health server on ' + PORT));

const BOTS = [
  { key: 'AI',       dir: 'bots/ai',       repo: 'ai-971-bot',                port: 3101 },
  { key: 'TICKET',   dir: 'bots/ticket',   repo: 'discord-ticket-bot',        port: 3102, control: true },
  { key: 'SECURITY', dir: 'bots/security', repo: 'abuabdulaziz-security-bot', port: 3103, control: true },
  { key: 'WELCOME',  dir: 'bots/welcome',  repo: 'welcome-971-bot',           port: 3104 }
];

function childEnv(bot) {
  const env = { ...process.env };
  for (const key of ['AI', 'TICKET', 'SECURITY', 'WELCOME']) {
    delete env[key + '_TOKEN'];
    delete env[key + '_GH_TOKEN'];
  }
  delete env.SELF_PING_URL;
  env.PORT = String(bot.port);
  env.NODE_ENV = 'production';
  env.DISCORD_TOKEN = String(process.env[bot.key + '_TOKEN'] || '').trim();
  env.GH_TOKEN = String(process.env[bot.key + '_GH_TOKEN'] || process.env.GH_TOKEN || '').trim();
  env.GH_OWNER = process.env.GH_OWNER || 'D7r968';
  env.GH_REPO = bot.repo;
  if (bot.control) {
    env.CLIENT_ID = String(process.env.CLIENT_ID || '').trim();
    env.DASHBOARD_LOG_TOKEN = String(process.env.DASHBOARD_LOG_TOKEN || '').trim();
    // ما نمرّر DASHBOARD_URL عشان البوت يقرأ الإعدادات من GitHub بدل ما يوقظ اللوحة
    delete env.DASHBOARD_URL;
  }
  return env;
}

function startBot(bot) {
  const cwd = path.join(__dirname, bot.dir);
  const child = spawn(process.execPath, ['index.js'], {
    cwd,
    env: childEnv(bot),
    stdio: ['ignore', 'pipe', 'pipe']
  });
  const s = { child, restarts: 0, lines: [] };
  state.set(bot.key, s);

  function feed(tag, chunk) {
    const text = chunk.toString();
    for (const line of text.split(/\r?\n/).filter(Boolean)) {
      s.lines.push(tag + line.slice(0, 240));
      if (s.lines.length > 40) s.lines.shift();
    }
    process.stdout.write('[' + bot.key + '] ' + text);
  }
  child.stdout.on('data', (d) => feed('', d));
  child.stderr.on('data', (d) => feed('ERR ', d));

  child.on('exit', (code, signal) => {
    if (state.get(bot.key)?.child !== child) return;
    state.delete(bot.key);
    console.error('[hub] ' + bot.key + ' exited code=' + code + ' signal=' + signal + ' — restart in 5s');
    setTimeout(() => startBot(bot), 5000);
  });
}

BOTS.forEach(startBot);

function shutdown() {
  for (const s of state.values()) s.child.kill('SIGTERM');
  setTimeout(() => process.exit(0), 1500);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
