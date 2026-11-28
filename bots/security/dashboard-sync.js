'use strict';

// يقرأ إعدادات البوت من GitHub (أو من اللوحة لو DASHBOARD_URL مضبوط) ويطبّقها
// بدون إعادة نشر — البوتات تستخدم نفس كائن config في كل الأحداث.

const DASHBOARD_URL = String(process.env.DASHBOARD_URL || '').trim().replace(/\/+$/, '');
const GH_TOKEN = String(process.env.GH_TOKEN || '').trim();
const GH_REPO = String(process.env.GH_REPO || '').trim();
const GH_OWNER = String(process.env.GH_OWNER || 'D7r968').trim();
const GH_URL = `https://api.github.com/repos/${GH_OWNER}/${GH_REPO}/contents/settings.json`;
const POLL_MS = Math.max(5000, Number(process.env.DASHBOARD_POLL_MS) || 30000);

function deepMerge(target, source) {
  for (const [key, value] of Object.entries(source || {})) {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      if (!target[key] || typeof target[key] !== 'object' || Array.isArray(target[key])) target[key] = {};
      deepMerge(target[key], value);
    } else {
      target[key] = value;
    }
  }
  return target;
}

async function readRemote(botName) {
  if (DASHBOARD_URL) {
    const res = await fetch(`${DASHBOARD_URL}/api/settings/${botName}`, { signal: AbortSignal.timeout(10000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  }
  if (GH_TOKEN && GH_REPO) {
    const res = await fetch(GH_URL, {
      headers: {
        Authorization: `Bearer ${GH_TOKEN}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'bot-sync',
        'X-GitHub-Api-Version': '2022-11-28'
      },
      signal: AbortSignal.timeout(10000)
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    const parsed = JSON.parse(Buffer.from(json.content, 'base64').toString('utf8'));
    return parsed.settings || parsed;
  }
  return null;
}

async function start(botName, config, allowedKeys, onApply) {
  if (!DASHBOARD_URL && !GH_TOKEN) {
    console.log('[dashboard] مفيش مصدر إعدادات — الإعدادات محلية فقط');
    return null;
  }

  let lastHash = '';

  async function poll() {
    try {
      const remote = await readRemote(botName);
      if (!remote || typeof remote !== 'object') return;
      const hash = JSON.stringify(remote);
      if (hash === lastHash) return;

      let changed = false;
      for (const key of allowedKeys) {
        if (!(key in remote)) continue;
        const value = remote[key];
        if (value && typeof value === 'object' && !Array.isArray(value)) {
          if (!config[key] || typeof config[key] !== 'object' || Array.isArray(config[key])) {
            config[key] = {};
          }
          deepMerge(config[key], value);
        } else {
          config[key] = value;
        }
        changed = true;
      }

      if (typeof onApply === 'function') onApply(remote, config);
      lastHash = hash;
      if (changed) console.log(`[dashboard] ✅ تم تطبيق إعدادات جديدة (${botName})`);
    } catch (err) {
      console.error('[dashboard] فشل جلب الإعدادات:', err.message);
    }
  }

  poll();
  const timer = setInterval(poll, POLL_MS);
  timer.unref();
  console.log(`[dashboard] مزامنة ${botName} كل ${POLL_MS / 1000} ثانية`);
  return timer;
}

module.exports = { start, deepMerge };
