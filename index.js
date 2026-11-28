'use strict';
/* مشغّل موحّد لكل بوتات 971 في خدمة واحدة — يمنع تجاوز حد المجاني */
const { spawn } = require('child_process');
const path = require('path');
const express = require('express');

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.get('/', (_req, res) => res.json({ status: 'ok', hub: '971', bots: 4 }));
app.get('/health', (_req, res) => res.json({ status: 'ok' }));
app.listen(PORT, '0.0.0.0', () => console.log('[hub] health server on ' + PORT));

const BOTS = [
  { key: 'AI',       dir: 'bots/ai',       repo: 'ai-971-bot',          port: 3101, common: true },
  { key: 'TICKET',   dir: 'bots/ticket',   repo: 'discord-ticket-bot',  port: 3102, common: true, control: true },
  { key: 'SECURITY', dir: 'bots/security', repo: 'abuabdulaziz-security-bot', port: 3103, common: true, control: true },
  { key: 'WELCOME',  dir: 'bots/welcome',  repo: 'welcome-971-bot',     port: 3104, common: true }
];

function childEnv(bot, index) {
  const env = { ...process.env };
  for (const key of ['AI', 'TICKET', 'SECURITY', 'WELCOME']) {
    delete env[key + '_TOKEN'];
    delete env[key + '_GH_TOKEN'];
  }
  delete env.SELF_PING_URL;
  env.PORT = String(bot.port || (3100 + index));
  env.NODE_ENV = 'production';
  env.DISCORD_TOKEN = String(process.env[bot.key + '_TOKEN'] || '').trim();
  env.GH_TOKEN = String(process.env[bot.key + '_GH_TOKEN'] || process.env.GH_TOKEN || '').trim();
  env.GH_OWNER = process.env.GH_OWNER || 'D7r968';
  env.GH_REPO = bot.repo;
  if (bot.control) {
    env.CLIENT_ID = String(process.env.CLIENT_ID || '').trim();
    env.DASHBOARD_LOG_TOKEN = String(process.env.DASHBOARD_LOG_TOKEN || '').trim();
    env.DASHBOARD_URL = String(process.env.DASHBOARD_URL || '').trim();
  }
  return env;
}

const children = new Map();

function startBot(bot, index) {
  const cwd = path.join(__dirname, bot.dir);
  const child = spawn(process.execPath, ['index.js'], {
    cwd,
    env: childEnv(bot, index),
    stdio: ['ignore', 'pipe', 'pipe']
  });
  children.set(bot.key, child);

  child.stdout.on('data', (d) => process.stdout.write('[' + bot.key + '] ' + d));
  child.stderr.on('data', (d) => process.stderr.write('[' + bot.key + ' ERR] ' + d));

  child.on('exit', (code, signal) => {
    children.delete(bot.key);
    console.error('[hub] ' + bot.key + ' exited code=' + code + ' signal=' + signal + ' — restart in 5s');
    setTimeout(() => startBot(bot, index), 5000);
  });
}

BOTS.forEach((bot, i) => startBot(bot, i));

function shutdown() {
  for (const child of children.values()) child.kill('SIGTERM');
  setTimeout(() => process.exit(0), 1500);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
