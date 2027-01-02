// Golden Exams — Cloudflare Pages Function: /api/stats (D1 binding: STATS_DB)
// Public metrics: onlineTotal, onlineBySubject, totalVisits, subjectVisits
// Private metrics (only with ?admin=<STATS_ADMIN_KEY>): trackedUniqueUsers, estimatedTotalUniqueUsers, uniqueUsersBySubject

const VALID_SUBJECTS = new Set(['home', 'behaviors', 'electronics', 'english', 'math1', 'drawing', 'it', 'physics']);
const ACTIVE_WINDOW_MS = 120000; // 2 minutes

// Historical Cloudflare Web Analytics baselines (from Dec 21, 2026 to Jan 1, 2027)
const BASE_SITE_VISITS = 8430;
const BASE_SUBJECT_VISITS = {
  electronics: 3680,
  english: 3670,
  math1: 1243,
  drawing: 240,
  behaviors: 460,
  it: 0,
  physics: 0
};
const SUGGESTED_BASE_USERS = 1000;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    }
  });
}

function cleanId(v, max = 64) {
  return String(v || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, max);
}

function cleanSubject(v) {
  const s = String(v || 'home').toLowerCase().trim();
  if (s === 'math') return 'math1';
  return VALID_SUBJECTS.has(s) ? s : 'home';
}

async function readStats(db, now, includePrivate) {
  const cutoff = now - ACTIVE_WINDOW_MS;
  await db.prepare('DELETE FROM active_sessions WHERE last_seen < ?').bind(cutoff).run();

  const [onlineRows, counterRows] = await Promise.all([
    db.prepare('SELECT subject, COUNT(DISTINCT uid) AS cnt FROM active_sessions WHERE last_seen >= ? GROUP BY subject').bind(cutoff).all(),
    db.prepare('SELECT key, value FROM counters').all()
  ]);

  const totalOnlineRow = await db.prepare('SELECT COUNT(DISTINCT uid) AS cnt FROM active_sessions WHERE last_seen >= ?').bind(cutoff).first();
  const onlineTotal = Number(totalOnlineRow?.cnt || 0);

  const onlineBySubject = { behaviors: 0, electronics: 0, english: 0, math1: 0, drawing: 0, it: 0, physics: 0 };
  for (const r of (onlineRows.results || [])) {
    if (r.subject && r.subject !== 'home' && Object.prototype.hasOwnProperty.call(onlineBySubject, r.subject)) {
      onlineBySubject[r.subject] = Number(r.cnt || 0);
    }
  }

  const cMap = {};
  for (const r of (counterRows.results || [])) {
    cMap[r.key] = Number(r.value || 0);
  }

  const totalVisits = BASE_SITE_VISITS + (cMap.site_visits || 0);
  const subjectVisits = {};
  for (const [subj, base] of Object.entries(BASE_SUBJECT_VISITS)) {
    subjectVisits[subj] = base + (cMap['subj_visits_' + subj] || 0);
  }

  const payload = { onlineTotal, onlineBySubject, totalVisits, subjectVisits };

  if (includePrivate) {
    const [uTotalRow, uSubjRows] = await Promise.all([
      db.prepare('SELECT COUNT(*) AS cnt FROM unique_users').first(),
      db.prepare('SELECT subject, COUNT(*) AS cnt FROM subject_users GROUP BY subject').all()
    ]);
    const trackedUniqueUsers = Number(uTotalRow?.cnt || 0);
    const uniqueUsersBySubject = { behaviors: 0, electronics: 0, english: 0, math1: 0, drawing: 0, it: 0, physics: 0 };
    for (const r of (uSubjRows.results || [])) {
      if (Object.prototype.hasOwnProperty.call(uniqueUsersBySubject, r.subject)) {
        uniqueUsersBySubject[r.subject] = Number(r.cnt || 0);
      }
    }
    payload.private = {
      suggestedBaseUsers: SUGGESTED_BASE_USERS,
      trackedUniqueUsers,
      estimatedTotalUniqueUsers: SUGGESTED_BASE_USERS + trackedUniqueUsers,
      uniqueUsersBySubject
    };
  }

  return payload;
}

export async function onRequestGet({ request, env }) {
  if (!env.STATS_DB) return json({ error: 'STATS_DB not bound' }, 503);
  const url = new URL(request.url);
  const adminParam = url.searchParams.get('admin') || '';
  const includePrivate = Boolean(env.STATS_ADMIN_KEY && adminParam && adminParam === env.STATS_ADMIN_KEY);
  const data = await readStats(env.STATS_DB, Date.now(), includePrivate);
  return json(data);
}

export async function onRequestPost({ request, env }) {
  if (!env.STATS_DB) return json({ error: 'STATS_DB not bound' }, 503);
  let body = {};
  try { body = await request.json(); } catch (e) { return json({ error: 'Invalid JSON' }, 400); }

  const uid = cleanId(body.uid);
  const sid = cleanId(body.sid);
  const subject = cleanSubject(body.subject);
  if (!uid || !sid) return json({ error: 'Missing uid or sid' }, 400);

  const now = Date.now();
  const stmts = [
    env.STATS_DB.prepare(
      'INSERT INTO unique_users (uid, first_seen, last_seen) VALUES (?, ?, ?) ON CONFLICT(uid) DO UPDATE SET last_seen = excluded.last_seen'
    ).bind(uid, now, now),
    env.STATS_DB.prepare(
      'INSERT INTO active_sessions (sid, uid, subject, last_seen) VALUES (?, ?, ?, ?) ON CONFLICT(sid) DO UPDATE SET uid = excluded.uid, subject = excluded.subject, last_seen = excluded.last_seen'
    ).bind(sid, uid, subject, now)
  ];

  if (subject !== 'home') {
    stmts.push(
      env.STATS_DB.prepare(
        'INSERT OR IGNORE INTO subject_users (uid, subject, first_seen) VALUES (?, ?, ?)'
      ).bind(uid, subject, now)
    );
  }

  if (body.isNewSiteVisit === true) {
    stmts.push(
      env.STATS_DB.prepare(
        "INSERT INTO counters (key, value) VALUES ('site_visits', 1) ON CONFLICT(key) DO UPDATE SET value = value + 1"
      )
    );
  }

  if (body.isNewSubjectVisit === true && subject !== 'home') {
    stmts.push(
      env.STATS_DB.prepare(
        'INSERT INTO counters (key, value) VALUES (?, 1) ON CONFLICT(key) DO UPDATE SET value = value + 1'
      ).bind('subj_visits_' + subject)
    );
  }

  await env.STATS_DB.batch(stmts);
  const data = await readStats(env.STATS_DB, now, false);
  return json(data);
}
