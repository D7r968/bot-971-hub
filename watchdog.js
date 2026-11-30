'use strict';
/* 971 keep-alive: يعيد إنشاء خدمات Render إذا علقت أو طفت */
const KEY = String(process.env.RENDER_API_KEY || '').trim();
const CFG = JSON.parse(process.env.RENDER_WATCHDOG_CONFIG || '{}');
const H = { Authorization: 'Bearer ' + KEY, Accept: 'application/json', 'Content-Type': 'application/json' };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(path, opts = {}) {
  try {
    const r = await fetch('https://api.render.com/v1' + path, {
      method: opts.method || 'GET',
      headers: H,
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      signal: AbortSignal.timeout(30000)
    });
    const text = await r.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* ignore */ }
    return { status: r.status, ok: r.ok, text, json };
  } catch (e) {
    return { status: 0, ok: false, text: e.message, json: null };
  }
}

async function findByName(name) {
  const r = await api('/services?limit=100');
  if (!r.ok) return null;
  for (const x of r.json || []) {
    const s = x.service || x;
    if (s.name === name) return s;
  }
  return null;
}

async function healthOk(url, path, tries, delayMs) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url.replace(/\/+$/, '') + path, { signal: AbortSignal.timeout(20000) });
      if (r.status >= 200 && r.status < 500) return true;
    } catch { /* ignore */ }
    if (i < tries - 1) await sleep(delayMs);
  }
  return false;
}

async function ensure(spec) {
  const existing = await findByName(spec.name);
  console.log(`[${spec.key}] existing=${existing ? existing.id + '/' + existing.suspended : 'none'}`);

  if (existing && existing.suspended !== 'suspended') {
    if (spec.key === 'hub') {
      if (await healthOk(spec.url, spec.healthPath, 8, 15000)) {
        console.log(`[${spec.key}] already healthy`);
        return { ok: true, id: existing.id };
      }
      console.log(`[${spec.key}] not healthy — recreating`);
    } else {
      // اللوحات تنام — لا نوقظها بالفحص، نعتبر غير المعلّقة سليمة
      console.log(`[${spec.key}] active (may be sleeping) — ok`);
      return { ok: true, id: existing.id };
    }
  }

  if (existing) {
    const d = await api('/services/' + existing.id, { method: 'DELETE' });
    console.log(`[${spec.key}] delete=${d.status}`);
    if (!d.ok && d.status !== 404) return { ok: false, reason: 'delete failed' };
  }

  const env = { ...spec.env };
  if (spec.key !== 'hub' && process.env.HUB_SERVICE_ID) env.SERVICE_ID = process.env.HUB_SERVICE_ID;

  const body = {
    type: 'web_service',
    name: spec.name,
    ownerId: CFG.ownerId,
    repo: spec.repo,
    branch: spec.branch || 'main',
    autoDeployTrigger: 'off',
    serviceDetails: {
      runtime: 'node',
      plan: 'free',
      region: spec.region || 'frankfurt',
      healthCheckPath: spec.healthPath || '/health',
      envSpecificDetails: {
        buildCommand: spec.buildCommand,
        startCommand: spec.startCommand
      }
    },
    envVars: Object.entries(env).map(([key, value]) => ({ key, value: String(value) }))
  };

  const c = await api('/services', { method: 'POST', body });
  if (!c.ok) {
    console.log(`[${spec.key}] CREATE FAILED http=${c.status} ${c.text.slice(0, 300)}`);
    return { ok: false, reason: c.text.slice(0, 300) };
  }
  const id = c.json?.service?.id;
  console.log(`[${spec.key}] created id=${id}`);

  if (spec.key === 'hub') {
    const ok = await healthOk(spec.url, spec.healthPath, 60, 15000);
    console.log(`[${spec.key}] health=${ok ? 'OK' : 'PENDING'}`);
  }
  return { ok: true, id };
}

(async () => {
  if (!KEY || !CFG.services) {
    console.error('missing RENDER_API_KEY or RENDER_WATCHDOG_CONFIG');
    process.exit(1);
  }

  const hubSpec = CFG.services.find((s) => s.key === 'hub');
  const hub = await ensure(hubSpec);
  if (!hub.ok) { console.log('hub unavailable — panels skipped'); return; }
  process.env.HUB_SERVICE_ID = hub.id;

  for (const spec of CFG.services.filter((s) => s.key !== 'hub')) {
    await ensure(spec);
  }
})().catch((e) => { console.error('watchdog error:', e.message); process.exit(1); });
