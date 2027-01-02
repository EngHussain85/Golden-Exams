// Golden Exams — Cloudflare Pages Function: /api/alert (D1 binding: STATS_DB)
// Multi-Alert Manager backed by D1 `live_alerts` table
// Public GET: returns { alerts: [...] } of all currently active alerts (404 if D1 has 0 rows so client falls back to /live-alert.json)
// Admin GET (?mode=admin): returns { alerts: [...] } of ALL alerts (active, paused, scheduled, expired)
// Admin POST: actions = save (create/update), toggle (pause/resume), delete, stop_all

const MAX_ADMIN_FAILS = 5;
const ADMIN_LOCK_MS = 15 * 60 * 1000;
const MAX_IMAGE_CHARS = 520000;

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders
    }
  });
}

function safeEq(a, b) {
  const sa = String(a || '');
  const sb = String(b || '');
  const len = Math.max(sa.length, sb.length);
  let diff = sa.length ^ sb.length;
  for (let i = 0; i < len; i++) diff |= (sa.charCodeAt(i) || 0) ^ (sb.charCodeAt(i) || 0);
  return diff === 0 && sa.length > 0;
}

function isAdminAuthorized(request, env) {
  const u = request.headers.get('X-Admin-User') || '';
  const p = request.headers.get('X-Admin-Pass') || '';
  return Boolean(env.STATS_ADMIN_USER && env.STATS_ADMIN_PASS && safeEq(u, env.STATS_ADMIN_USER) && safeEq(p, env.STATS_ADMIN_PASS));
}

async function verifyAdminWithRateLimit(request, env) {
  const now = Date.now();
  const ip = String(request.headers.get('CF-Connecting-IP') || 'unknown').slice(0, 64);
  const row = await env.STATS_DB.prepare('SELECT fails, locked_until, last_attempt FROM admin_login_attempts WHERE ip = ?').bind(ip).first();
  if (row && Number(row.locked_until || 0) > now) {
    const retryAfterSec = Math.ceil((Number(row.locked_until) - now) / 1000);
    return { ok: false, res: json({ error: 'Too many failed attempts', retryAfterSec }, 429, { 'Retry-After': String(retryAfterSec) }) };
  }
  if (!isAdminAuthorized(request, env)) {
    const prevFails = (row && (now - Number(row.last_attempt || 0)) < ADMIN_LOCK_MS) ? Number(row.fails || 0) : 0;
    const nextFails = prevFails + 1;
    const lockedUntil = nextFails >= MAX_ADMIN_FAILS ? (now + ADMIN_LOCK_MS) : 0;
    await env.STATS_DB.prepare(
      'INSERT INTO admin_login_attempts (ip, fails, locked_until, last_attempt) VALUES (?, ?, ?, ?) ON CONFLICT(ip) DO UPDATE SET fails = excluded.fails, locked_until = excluded.locked_until, last_attempt = excluded.last_attempt'
    ).bind(ip, nextFails, lockedUntil, now).run();
    if (lockedUntil > now) {
      const retrySec = Math.ceil((lockedUntil - now) / 1000);
      return { ok: false, res: json({ error: 'Too many failed attempts', retryAfterSec: retrySec }, 429, { 'Retry-After': String(retrySec) }) };
    }
    return { ok: false, res: json({ error: 'Unauthorized' }, 401) };
  }
  await env.STATS_DB.prepare('DELETE FROM admin_login_attempts WHERE ip = ?').bind(ip).run();
  return { ok: true };
}

function sanitizeImage(raw) {
  const s = String(raw || '').trim();
  if (!s || s.length > MAX_IMAGE_CHARS) return '';
  if (/^data:image\/(webp|jpeg|jpg|png|gif);base64,[A-Za-z0-9+/=]+$/.test(s)) return s;
  if (s.startsWith('/') || /^https?:\/\//i.test(s)) return s.slice(0, 600);
  return '';
}

function sanitizeAlert(raw) {
  const typeRaw = String(raw.type || 'info').toLowerCase();
  const type = ['info', 'success', 'warning', 'urgent'].includes(typeRaw) ? typeRaw : 'info';
  const posRaw = String(raw.position || 'modal').toLowerCase();
  const position = ['modal', 'top', 'bottom'].includes(posRaw) ? posRaw : 'modal';
  const dirRaw = String(raw.dir || 'rtl').toLowerCase();
  const dir = ['rtl', 'ltr', 'auto'].includes(dirRaw) ? dirRaw : 'rtl';
  const ALLOWED_FONTS = ['cairo', 'ruqaa', 'amiri', 'reem', 'marhey', 'changa', 'lateef', 'mono'];
  const pickFont = (v, def) => {
    const s = String(v || def).toLowerCase();
    return ALLOWED_FONTS.includes(s) ? s : def;
  };
  const titleFont = pickFont(raw.titleFont, 'cairo');
  const bodyFont = pickFont(raw.bodyFont, 'cairo');
  const sigFont = pickFont(raw.sigFont, 'ruqaa');
  const sigLineRaw = String(raw.sigUnderline || 'none').toLowerCase();
  const sigUnderline = ['none', 'gold', 'double', 'wave', 'badge'].includes(sigLineRaw) ? sigLineRaw : 'none';
  const ALLOWED_DECOR = new Set(['u-gold', 'u-double', 'u-wave', 'u-dashed', 'u-cyan', 'd-glow', 'd-grad', 'd-badge', 'd-glass', 'd-tilt', 'd-wings', 'd-crown']);
  const sigDecor = Array.isArray(raw.sigDecor)
    ? Array.from(new Set(raw.sigDecor.map(x => String(x || '').toLowerCase()).filter(x => ALLOWED_DECOR.has(x)))).slice(0, 12)
    : [];
  const themeRaw = String(raw.cardTheme || 'default').toLowerCase();
  const cardTheme = ['default', 'aurora', 'emerald', 'crimson', 'midnight', 'royal', 'sunset', 'frost'].includes(themeRaw) ? themeRaw : 'default';
  const shapeRaw = String(raw.cardShape || 'rounded').toLowerCase();
  const cardShape = ['rounded', 'pill', 'sharp', 'double', 'neon'].includes(shapeRaw) ? shapeRaw : 'rounded';
  const pages = Array.isArray(raw.pages) && raw.pages.length
    ? raw.pages.map(p => String(p || '').trim()).filter(Boolean).slice(0, 20)
    : ['*'];
  const actRaw = String(raw.actionUrl || '').trim().slice(0, 400);
  const actionUrl = (actRaw === '#refresh' || actRaw === '#reload' || actRaw === '#close' || actRaw.startsWith('/') || /^https?:\/\//i.test(actRaw)) ? actRaw : '';
  const priority = Math.max(1, Math.min(10, Math.floor(Number(raw.priority) || 5)));
  const audRaw = String(raw.audience || 'all').toLowerCase();
  const audience = ['all', 'returning', 'new', 'solved_any', 'solved_subject', 'not_solved', 'online_now'].includes(audRaw) ? audRaw : 'all';
  const onlineOnly = Boolean(raw.onlineOnly) || audience === 'online_now';
  const onlineCutoff = Math.max(0, Math.floor(Number(raw.onlineCutoff) || 0));
  const devRaw = String(raw.device || 'all').toLowerCase();
  const device = ['all', 'mobile', 'desktop'].includes(devRaw) ? devRaw : 'all';
  const appRaw = String(raw.appMode || 'all').toLowerCase();
  const appMode = ['all', 'browser', 'pwa'].includes(appRaw) ? appRaw : 'all';
  const maxShows = Math.max(0, Math.min(20, Math.floor(Number(raw.maxShows) || 0)));
  const delaySeconds = Math.max(0, Math.min(120, Math.floor(Number(raw.delaySeconds) || 0)));

  return {
    id: String(raw.id || ('alert-' + Date.now())).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80) || ('alert-' + Date.now()),
    active: Boolean(raw.active),
    priority,
    audience,
    onlineOnly,
    onlineCutoff,
    device,
    appMode,
    maxShows,
    delaySeconds,
    type,
    position,
    backdrop: position === 'modal' ? (raw.backdrop !== false) : Boolean(raw.backdrop),
    hideClose: Boolean(raw.hideClose),
    dir,
    title: String(raw.title || '').trim().slice(0, 160),
    titleFont,
    body: String(raw.body || '').trim().slice(0, 2000),
    bodyFont,
    signature: String(raw.signature || '').trim().slice(0, 100),
    sigSub: String(raw.sigSub || '').trim().slice(0, 100),
    sigIcon: String(raw.sigIcon || '').trim().slice(0, 12),
    sigFont,
    sigUnderline,
    sigDecor,
    cardTheme,
    cardShape,
    image: sanitizeImage(raw.image),
    actionText: String(raw.actionText || '').trim().slice(0, 80),
    actionUrl,
    timerSeconds: Math.max(0, Math.min(300, Math.floor(Number(raw.timerSeconds) || 0))),
    autoClose: Boolean(raw.autoClose),
    sticky: Boolean(raw.sticky),
    pages,
    startsAt: String(raw.startsAt || '').trim().slice(0, 40),
    expiresAt: String(raw.expiresAt || '').trim().slice(0, 40)
  };
}

async function listAllAlerts(db) {
  const rows = await db.prepare('SELECT id, config, updated_at FROM live_alerts ORDER BY updated_at DESC').all();
  const list = [];
  for (const r of (rows.results || [])) {
    try {
      const cfg = JSON.parse(r.config);
      if (cfg && typeof cfg === 'object') {
        cfg._rowKey = r.id;
        cfg._updatedAt = Number(r.updated_at || 0);
        list.push(cfg);
      }
    } catch (e) {}
  }
  list.sort((a, b) => (Number(b.priority || 5) - Number(a.priority || 5)) || (Number(b._updatedAt || 0) - Number(a._updatedAt || 0)));
  return list;
}

export async function onRequestGet({ request, env }) {
  if (!env.STATS_DB) return json({ error: 'STATS_DB not bound' }, 503);
  const url = new URL(request.url);
  const mode = url.searchParams.get('mode') || '';

  if (mode === 'admin') {
    const auth = await verifyAdminWithRateLimit(request, env);
    if (!auth.ok) return auth.res;
    const alerts = await listAllAlerts(env.STATS_DB);
    return json({ alerts });
  }

  const all = await listAllAlerts(env.STATS_DB);
  if (all.length === 0) {
    // No alerts managed in D1 yet -> let client seamlessly fall back to static /live-alert.json
    return json({ error: 'Not configured in D1' }, 404);
  }
  const active = all.filter(a => a.active && (a.body || a.image)).map(a => {
    const clean = { ...a };
    delete clean._rowKey;
    delete clean._updatedAt;
    return clean;
  });
  return json({ alerts: active, serverNow: Date.now() });
}

export async function onRequestPost({ request, env }) {
  if (!env.STATS_DB) return json({ error: 'STATS_DB not bound' }, 503);
  const auth = await verifyAdminWithRateLimit(request, env);
  if (!auth.ok) return auth.res;

  let raw = {};
  try { raw = await request.json(); } catch (e) { return json({ error: 'Invalid JSON' }, 400); }

  const action = String(raw.action || 'save').toLowerCase();
  const now = Date.now();

  if (action === 'delete') {
    const rowKey = String(raw.rowKey || raw.id || '').slice(0, 120);
    if (!rowKey) return json({ error: 'Missing id' }, 400);
    await env.STATS_DB.prepare('DELETE FROM live_alerts WHERE id = ?').bind(rowKey).run();
    return json({ ok: true, alerts: await listAllAlerts(env.STATS_DB) });
  }

  if (action === 'toggle') {
    const rowKey = String(raw.rowKey || raw.id || '').slice(0, 120);
    if (!rowKey) return json({ error: 'Missing id' }, 400);
    const row = await env.STATS_DB.prepare('SELECT config FROM live_alerts WHERE id = ?').bind(rowKey).first();
    if (!row || !row.config) return json({ error: 'Alert not found' }, 404);
    const cfg = JSON.parse(row.config);
    const nextActive = raw.active !== undefined ? Boolean(raw.active) : !cfg.active;
    if (nextActive && !cfg.active && (cfg.onlineOnly || cfg.audience === 'online_now')) {
      cfg.onlineCutoff = now;
    }
    cfg.active = nextActive;
    await env.STATS_DB.prepare('UPDATE live_alerts SET config = ?, updated_at = ? WHERE id = ?')
      .bind(JSON.stringify(cfg), now, rowKey).run();
    return json({ ok: true, alert: cfg, alerts: await listAllAlerts(env.STATS_DB) });
  }

  if (action === 'stop_all') {
    const all = await listAllAlerts(env.STATS_DB);
    const stmts = all.filter(a => a.active).map(a => {
      const copy = { ...a, active: false };
      const key = copy._rowKey || copy.id;
      delete copy._rowKey;
      delete copy._updatedAt;
      return env.STATS_DB.prepare('UPDATE live_alerts SET config = ?, updated_at = ? WHERE id = ?')
        .bind(JSON.stringify(copy), now, key);
    });
    if (stmts.length) await env.STATS_DB.batch(stmts);
    return json({ ok: true, stopped: stmts.length, alerts: await listAllAlerts(env.STATS_DB) });
  }

  // Default action: save (create new or update existing)
  if (raw.image && String(raw.image).length > MAX_IMAGE_CHARS) {
    return json({ error: 'Image too large (max ~380KB compressed)' }, 413);
  }
  const cfg = sanitizeAlert(raw);
  if (cfg.onlineOnly && cfg.active) {
    cfg.onlineCutoff = now;
  }
  const oldRowKey = String(raw.oldRowKey || '').slice(0, 120);
  const stmts = [];
  if (oldRowKey && oldRowKey !== cfg.id) {
    stmts.push(env.STATS_DB.prepare('DELETE FROM live_alerts WHERE id = ?').bind(oldRowKey));
  }
  stmts.push(
    env.STATS_DB.prepare(
      'INSERT INTO live_alerts (id, config, updated_at) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET config = excluded.config, updated_at = excluded.updated_at'
    ).bind(cfg.id, JSON.stringify(cfg), now)
  );
  await env.STATS_DB.batch(stmts);
  return json({ ok: true, alert: cfg, alerts: await listAllAlerts(env.STATS_DB) });
}
