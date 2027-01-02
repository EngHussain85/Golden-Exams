// Golden Exams — Cloudflare Pages Function: /api/alert (D1 binding: STATS_DB)
// Public GET: returns live alert JSON from D1 (404 if not yet configured so client falls back to /live-alert.json)
// Admin GET (?mode=admin): returns { current, history }
// Admin POST: publishes/updates/disables the live alert in real-time (supports text + optional image)

const MAX_ADMIN_FAILS = 5;
const ADMIN_LOCK_MS = 15 * 60 * 1000;
const MAX_IMAGE_CHARS = 520000; // ~380KB binary after base64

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
  if (!s) return '';
  if (s.length > MAX_IMAGE_CHARS) return '';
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
  const pages = Array.isArray(raw.pages) && raw.pages.length
    ? raw.pages.map(p => String(p || '').trim()).filter(Boolean).slice(0, 20)
    : ['*'];
  const actRaw = String(raw.actionUrl || '').trim().slice(0, 400);
  const actionUrl = (actRaw === '#refresh' || actRaw === '#reload' || actRaw.startsWith('/') || /^https?:\/\//i.test(actRaw)) ? actRaw : '';

  const sigFontRaw = String(raw.sigFont || 'ruqaa').toLowerCase();
  const sigFont = ['ruqaa', 'amiri', 'cairo', 'mono', 'hand'].includes(sigFontRaw) ? sigFontRaw : 'ruqaa';
  const sigLineRaw = String(raw.sigUnderline || 'none').toLowerCase();
  const sigUnderline = ['none', 'gold', 'double', 'wave', 'badge'].includes(sigLineRaw) ? sigLineRaw : 'none';

  return {
    id: String(raw.id || ('alert-' + Date.now())).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80) || ('alert-' + Date.now()),
    active: Boolean(raw.active),
    type,
    position,
    backdrop: position === 'modal' ? (raw.backdrop !== false) : Boolean(raw.backdrop),
    hideClose: Boolean(raw.hideClose),
    dir,
    title: String(raw.title || '').trim().slice(0, 160),
    body: String(raw.body || '').trim().slice(0, 2000),
    signature: String(raw.signature || '').trim().slice(0, 100),
    sigSub: String(raw.sigSub || '').trim().slice(0, 100),
    sigIcon: String(raw.sigIcon || '').trim().slice(0, 12),
    sigFont,
    sigUnderline,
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

export async function onRequestGet({ request, env }) {
  if (!env.STATS_DB) return json({ error: 'STATS_DB not bound' }, 503);
  const url = new URL(request.url);
  const mode = url.searchParams.get('mode') || '';

  if (mode === 'admin') {
    const auth = await verifyAdminWithRateLimit(request, env);
    if (!auth.ok) return auth.res;
    const [curRow, histRows] = await Promise.all([
      env.STATS_DB.prepare("SELECT config, updated_at FROM live_alerts WHERE id = 'current'").first(),
      env.STATS_DB.prepare('SELECT id, title, config, created_at FROM live_alert_history ORDER BY created_at DESC LIMIT 12').all()
    ]);
    let current = null;
    try { if (curRow && curRow.config) current = JSON.parse(curRow.config); } catch (e) {}
    const history = (histRows.results || []).map(r => {
      let cfg = null;
      try { cfg = JSON.parse(r.config); } catch (e) {}
      return { id: r.id, title: r.title, createdAt: r.created_at, config: cfg };
    }).filter(r => r.config);
    return json({ current, updatedAt: curRow ? curRow.updated_at : null, history });
  }

  const row = await env.STATS_DB.prepare("SELECT config FROM live_alerts WHERE id = 'current'").first();
  if (!row || !row.config) return json({ error: 'Not configured in D1' }, 404);
  return new Response(row.config, {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    }
  });
}

export async function onRequestPost({ request, env }) {
  if (!env.STATS_DB) return json({ error: 'STATS_DB not bound' }, 503);
  const auth = await verifyAdminWithRateLimit(request, env);
  if (!auth.ok) return auth.res;

  let raw = {};
  try { raw = await request.json(); } catch (e) { return json({ error: 'Invalid JSON' }, 400); }

  if (raw.action === 'delete_history' && raw.historyId) {
    await env.STATS_DB.prepare('DELETE FROM live_alert_history WHERE id = ?').bind(String(raw.historyId).slice(0, 120)).run();
    return json({ ok: true });
  }

  if (raw.image && String(raw.image).length > MAX_IMAGE_CHARS) {
    return json({ error: 'Image too large (max ~380KB compressed)' }, 413);
  }

  const cfg = sanitizeAlert(raw);
  const now = Date.now();
  const cfgStr = JSON.stringify(cfg);

  const stmts = [
    env.STATS_DB.prepare(
      "INSERT INTO live_alerts (id, config, updated_at) VALUES ('current', ?, ?) ON CONFLICT(id) DO UPDATE SET config = excluded.config, updated_at = excluded.updated_at"
    ).bind(cfgStr, now)
  ];

  if (cfg.active && (cfg.body || cfg.image)) {
    const histId = cfg.id + '_' + now;
    stmts.push(
      env.STATS_DB.prepare(
        'INSERT OR REPLACE INTO live_alert_history (id, title, config, created_at) VALUES (?, ?, ?, ?)'
      ).bind(histId, cfg.title || cfg.id, cfgStr, now)
    );
  }

  await env.STATS_DB.batch(stmts);
  return json({ ok: true, alert: cfg, updatedAt: now });
}
