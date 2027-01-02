// Golden Exams — Cloudflare Pages Function: /api/stats (D1 binding: STATS_DB)
// Public GET: { onlineTotal, onlineBySubject, totalVisits, subjectVisits }
// Admin GET (?mode=admin + X-Admin-User & X-Admin-Pass headers verified against Cloudflare Secrets):
//   Full analytics with customizable ?days=N (0=all, 1..365) and ?subject=all|<subject>
// POST events: ping (default), test_start, test_submit, click

const SUBJECT_LIST = ['behaviors', 'electronics', 'english', 'math1', 'drawing', 'it', 'physics'];
const VALID_SUBJECTS = new Set(['home', ...SUBJECT_LIST]);
const ACTIVE_WINDOW_MS = 75000; // 75s (2.5x 30s heartbeat)
const MAX_ADMIN_FAILS = 5;
const ADMIN_LOCK_MS = 15 * 60 * 1000; // 15 minutes

function isAllowedPostOrigin(request) {
  const secSite = (request.headers.get('Sec-Fetch-Site') || '').toLowerCase();
  if (secSite === 'cross-site') return false;
  const origin = request.headers.get('Origin') || '';
  if (!origin) {
    // Allow same-origin keepalive/beacon without Origin only if Referer matches
    const ref = request.headers.get('Referer') || '';
    if (!ref) return false;
    try {
      const h = new URL(ref).hostname.toLowerCase();
      return h === 'hussain-spider-golden-exams.pages.dev' || h.endsWith('.hussain-spider-golden-exams.pages.dev') || h === 'localhost' || h === '127.0.0.1';
    } catch (e) { return false; }
  }
  try {
    const u = new URL(origin);
    const h = u.hostname.toLowerCase();
    return h === 'hussain-spider-golden-exams.pages.dev' || h.endsWith('.hussain-spider-golden-exams.pages.dev') || h === 'localhost' || h === '127.0.0.1';
  } catch (e) {
    return false;
  }
}

async function checkAdminRateLimit(db, ip, now) {
  const row = await db.prepare('SELECT fails, locked_until FROM admin_login_attempts WHERE ip = ?').bind(ip).first();
  if (row && Number(row.locked_until || 0) > now) {
    const retryAfterSec = Math.ceil((Number(row.locked_until) - now) / 1000);
    return { locked: true, retryAfterSec };
  }
  return { locked: false, fails: Number(row?.fails || 0) };
}

async function recordAdminFail(db, ip, now) {
  const row = await db.prepare('SELECT fails, last_attempt FROM admin_login_attempts WHERE ip = ?').bind(ip).first();
  const prevFails = (row && (now - Number(row.last_attempt || 0)) < ADMIN_LOCK_MS) ? Number(row.fails || 0) : 0;
  const nextFails = prevFails + 1;
  const lockedUntil = nextFails >= MAX_ADMIN_FAILS ? (now + ADMIN_LOCK_MS) : 0;
  await db.prepare(
    'INSERT INTO admin_login_attempts (ip, fails, locked_until, last_attempt) VALUES (?, ?, ?, ?) ON CONFLICT(ip) DO UPDATE SET fails = excluded.fails, locked_until = excluded.locked_until, last_attempt = excluded.last_attempt'
  ).bind(ip, nextFails, lockedUntil, now).run();
  return { nextFails, lockedUntil };
}

async function clearAdminFail(db, ip) {
  await db.prepare('DELETE FROM admin_login_attempts WHERE ip = ?').bind(ip).run();
}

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

function cleanText(v, max = 120) {
  return String(v || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, max);
}

function cleanSubject(v) {
  const s = String(v || 'home').toLowerCase().trim();
  if (s === 'math') return 'math1';
  return VALID_SUBJECTS.has(s) ? s : 'home';
}

function safeEq(a, b) {
  const sa = String(a || '');
  const sb = String(b || '');
  const len = Math.max(sa.length, sb.length);
  let diff = sa.length ^ sb.length;
  for (let i = 0; i < len; i++) {
    diff |= (sa.charCodeAt(i) || 0) ^ (sb.charCodeAt(i) || 0);
  }
  return diff === 0 && sa.length > 0;
}

function isAdminAuthorized(request, env) {
  const reqUser = request.headers.get('X-Admin-User') || '';
  const reqPass = request.headers.get('X-Admin-Pass') || '';
  if (env.STATS_ADMIN_USER && env.STATS_ADMIN_PASS) {
    return safeEq(reqUser, env.STATS_ADMIN_USER) && safeEq(reqPass, env.STATS_ADMIN_PASS);
  }
  return false;
}

function getCairoDateParts(nowMs) {
  try {
    const fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Cairo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      hour12: false
    });
    const parts = {};
    for (const p of fmt.formatToParts(new Date(nowMs))) {
      parts[p.type] = p.value;
    }
    const hour = Number(parts.hour) % 24;
    return { day: `${parts.year}-${parts.month}-${parts.day}`, hour: Number.isFinite(hour) ? hour : 0 };
  } catch (e) {
    const d = new Date(nowMs + 2 * 3600000);
    const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(d.getUTCDate()).padStart(2, '0');
    return { day: `${y}-${m}-${dd}`, hour: d.getUTCHours() };
  }
}

function shiftDay(dayStr, deltaDays) {
  const [y, m, d] = dayStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

async function readPublicStats(db, now) {
  const cutoff = now - ACTIVE_WINDOW_MS;
  await db.prepare('DELETE FROM active_sessions WHERE last_seen < ?').bind(cutoff).run();

  const [onlineRows, counterRows] = await Promise.all([
    db.prepare('SELECT subject, COUNT(DISTINCT uid) AS cnt FROM active_sessions WHERE last_seen >= ? GROUP BY subject').bind(cutoff).all(),
    db.prepare('SELECT key, value FROM counters').all()
  ]);

  const onlineBySubject = {};
  for (const s of SUBJECT_LIST) onlineBySubject[s] = 0;
  let onlineHome = 0;
  for (const r of (onlineRows.results || [])) {
    if (r.subject === 'home') onlineHome = Number(r.cnt || 0);
    else if (r.subject && Object.prototype.hasOwnProperty.call(onlineBySubject, r.subject)) {
      onlineBySubject[r.subject] = Number(r.cnt || 0);
    }
  }
  const onlineTotal = Object.values(onlineBySubject).reduce((sum, n) => sum + Number(n || 0), 0);

  const cMap = {};
  for (const r of (counterRows.results || [])) cMap[r.key] = Number(r.value || 0);

  const totalVisits = BASE_SITE_VISITS + (cMap.site_visits || 0);
  const subjectVisits = {};
  for (const [subj, base] of Object.entries(BASE_SUBJECT_VISITS)) {
    subjectVisits[subj] = base + (cMap['subj_visits_' + subj] || 0);
  }

  return { onlineTotal, onlineBySubject, totalVisits, subjectVisits, _cMap: cMap, _onlineHome: onlineHome };
}

async function readAdminStats(db, now, days, subjectFilter) {
  const pub = await readPublicStats(db, now);
  const cMap = pub._cMap;
  const { day: cairoDay, hour: cairoHour } = getCairoDateParts(now);

  const validDays = Number.isFinite(days) ? Math.max(0, Math.min(365, Math.floor(days))) : 14;
  const startDay = validDays > 0 ? shiftDay(cairoDay, -(validDays - 1)) : null;
  const subj = subjectFilter && SUBJECT_LIST.includes(subjectFilter) ? subjectFilter : 'all';

  const dayWhere = startDay ? 'WHERE day >= ?' : '';
  const dayParams = startDay ? [startDay] : [];

  const testWhere = subj !== 'all' ? 'WHERE subject = ?' : '';
  const testParams = subj !== 'all' ? [subj] : [];

  const featWhereParts = [];
  const featParams = [];
  if (startDay) { featWhereParts.push('day >= ?'); featParams.push(startDay); }
  if (subj !== 'all') { featWhereParts.push('subject = ?'); featParams.push(subj); }
  const featWhere = featWhereParts.length ? 'WHERE ' + featWhereParts.join(' AND ') : '';

  const [
    userSummary,
    subjUserRows,
    deviceRows,
    themeRows,
    modeRows,
    testRows,
    qRows,
    dailyRows,
    hourlyRows,
    featureRows
  ] = await Promise.all([
    db.prepare('SELECT COUNT(*) AS total, SUM(CASE WHEN days_active >= 2 THEN 1 ELSE 0 END) AS returning_cnt, SUM(CASE WHEN is_pwa = 1 THEN 1 ELSE 0 END) AS pwa_cnt, AVG(days_active) AS avg_days FROM unique_users').first(),
    db.prepare('SELECT subject, COUNT(*) AS cnt FROM subject_users GROUP BY subject').all(),
    db.prepare("SELECT COALESCE(NULLIF(device,''), 'unknown') AS k, COUNT(*) AS cnt FROM unique_users GROUP BY k").all(),
    db.prepare("SELECT COALESCE(NULLIF(theme,''), 'unknown') AS k, COUNT(*) AS cnt FROM unique_users GROUP BY k").all(),
    db.prepare("SELECT COALESCE(NULLIF(answer_mode,''), 'unknown') AS k, COUNT(*) AS cnt FROM unique_users GROUP BY k").all(),
    db.prepare(`SELECT subject, kid, title, starts, submissions, sum_correct, sum_total, sum_duration_sec FROM test_stats ${testWhere} ORDER BY submissions DESC, starts DESC`).bind(...testParams).all(),
    db.prepare(`SELECT q.subject, q.kid, COALESCE(t.title, q.kid) AS title, q.q_idx, q.attempts, q.wrong_count FROM question_stats q LEFT JOIN test_stats t ON t.subject = q.subject AND t.kid = q.kid ${subj !== 'all' ? 'WHERE q.subject = ?' : ''} ORDER BY (CAST(q.wrong_count AS REAL) / MAX(q.attempts, 1)) DESC, q.wrong_count DESC, q.attempts DESC LIMIT 80`).bind(...testParams).all(),
    db.prepare(`SELECT day, subject, visits, submissions, answers FROM daily_stats ${dayWhere} ORDER BY day ASC`).bind(...dayParams).all(),
    db.prepare(`SELECT hour, SUM(hits) AS hits FROM hourly_stats ${dayWhere} GROUP BY hour ORDER BY hour ASC`).bind(...dayParams).all(),
    db.prepare(`SELECT feature, SUM(clicks) AS clicks FROM feature_clicks ${featWhere} GROUP BY feature ORDER BY clicks DESC`).bind(...featParams).all()
  ]);

  const trackedUniqueUsers = Number(userSummary?.total || 0);
  const returningUsers = Number(userSummary?.returning_cnt || 0);
  const pwaUsers = Number(userSummary?.pwa_cnt || 0);
  const avgDaysActive = trackedUniqueUsers > 0 ? Number(Number(userSummary?.avg_days || 1).toFixed(2)) : 0;

  const uniqueUsersBySubject = {};
  for (const s of SUBJECT_LIST) uniqueUsersBySubject[s] = 0;
  for (const r of (subjUserRows.results || [])) {
    if (Object.prototype.hasOwnProperty.call(uniqueUsersBySubject, r.subject)) {
      uniqueUsersBySubject[r.subject] = Number(r.cnt || 0);
    }
  }

  // Per-subject rollups from test_stats
  const allTestRows = subj === 'all'
    ? (testRows.results || [])
    : ((await db.prepare('SELECT subject, starts, submissions, sum_correct, sum_total FROM test_stats').all()).results || []);

  const subjRollup = {};
  for (const s of SUBJECT_LIST) {
    subjRollup[s] = { starts: 0, submissions: 0, sumCorrect: 0, sumTotal: 0 };
  }
  let grandCorrect = 0;
  let grandTotal = 0;
  for (const r of allTestRows) {
    if (subjRollup[r.subject]) {
      subjRollup[r.subject].starts += Number(r.starts || 0);
      subjRollup[r.subject].submissions += Number(r.submissions || 0);
      subjRollup[r.subject].sumCorrect += Number(r.sum_correct || 0);
      subjRollup[r.subject].sumTotal += Number(r.sum_total || 0);
    }
    grandCorrect += Number(r.sum_correct || 0);
    grandTotal += Number(r.sum_total || 0);
  }

  const subjects = SUBJECT_LIST.map((s) => {
    const base = BASE_SUBJECT_VISITS[s] || 0;
    const live = cMap['subj_visits_' + s] || 0;
    const ru = subjRollup[s];
    const submissions = Math.max(cMap['subj_submissions_' + s] || 0, ru.submissions);
    const answers = Math.max(cMap['subj_answers_' + s] || 0, ru.sumTotal);
    const avgScorePct = ru.sumTotal > 0 ? Number(((ru.sumCorrect / ru.sumTotal) * 100).toFixed(1)) : null;
    const completionRatePct = ru.starts > 0 ? Number(Math.min(100, (ru.submissions / ru.starts) * 100).toFixed(1)) : null;
    return {
      key: s,
      online: pub.onlineBySubject[s] || 0,
      visits: base + live,
      baseVisits: base,
      liveVisits: live,
      uniqueUsers: uniqueUsersBySubject[s] || 0,
      starts: ru.starts,
      submissions,
      answers,
      avgScorePct,
      completionRatePct
    };
  });

  const tests = (testRows.results || []).map((r) => {
    const starts = Number(r.starts || 0);
    const submissions = Number(r.submissions || 0);
    const sc = Number(r.sum_correct || 0);
    const st = Number(r.sum_total || 0);
    const sd = Number(r.sum_duration_sec || 0);
    return {
      subject: r.subject,
      kid: r.kid,
      title: r.title || r.kid,
      starts,
      submissions,
      totalAnswered: st,
      avgScorePct: st > 0 ? Number(((sc / st) * 100).toFixed(1)) : null,
      completionRatePct: starts > 0 ? Number(Math.min(100, (submissions / starts) * 100).toFixed(1)) : null,
      avgDurationSec: submissions > 0 ? Math.round(sd / submissions) : null
    };
  });

  const hardestQuestions = (qRows.results || []).map((r) => {
    const attempts = Number(r.attempts || 0);
    const wrongCount = Number(r.wrong_count || 0);
    return {
      subject: r.subject,
      kid: r.kid,
      title: r.title || r.kid,
      qIdx: Number(r.q_idx || 0),
      attempts,
      wrongCount,
      errorRatePct: attempts > 0 ? Number(((wrongCount / attempts) * 100).toFixed(1)) : 0
    };
  });

  // Aggregate daily stats (filtering by subject if requested)
  const dailyMap = new Map();
  if (validDays > 0 && validDays <= 90) {
    for (let i = validDays - 1; i >= 0; i--) {
      const d = shiftDay(cairoDay, -i);
      dailyMap.set(d, { day: d, siteVisits: 0, subjectVisits: 0, submissions: 0, answers: 0 });
    }
  }
  for (const r of (dailyRows.results || [])) {
    if (subj !== 'all' && r.subject !== subj) continue;
    if (!dailyMap.has(r.day)) {
      dailyMap.set(r.day, { day: r.day, siteVisits: 0, subjectVisits: 0, submissions: 0, answers: 0 });
    }
    const entry = dailyMap.get(r.day);
    if (r.subject === 'home') entry.siteVisits += Number(r.visits || 0);
    else entry.subjectVisits += Number(r.visits || 0);
    entry.submissions += Number(r.submissions || 0);
    entry.answers += Number(r.answers || 0);
  }
  const daily = Array.from(dailyMap.values()).sort((a, b) => a.day.localeCompare(b.day));

  const hourly = Array.from({ length: 24 }, (_, h) => ({ hour: h, hits: 0 }));
  for (const r of (hourlyRows.results || [])) {
    const h = Number(r.hour);
    if (h >= 0 && h < 24) hourly[h].hits = Number(r.hits || 0);
  }

  const features = (featureRows.results || []).map((r) => ({
    feature: r.feature,
    clicks: Number(r.clicks || 0)
  }));

  const toMap = (rows) => {
    const out = {};
    for (const r of (rows.results || [])) out[r.k] = Number(r.cnt || 0);
    return out;
  };

  return {
    meta: {
      generatedAt: new Date(now).toISOString(),
      cairoDay,
      cairoHour,
      days: validDays,
      startDay,
      subject: subj
    },
    overview: {
      onlineTotal: pub.onlineTotal,
      onlineHome: pub._onlineHome,
      onlineAllActive: pub.onlineTotal + pub._onlineHome,
      onlineBySubject: pub.onlineBySubject,
      totalVisits: pub.totalVisits,
      baseSiteVisits: BASE_SITE_VISITS,
      liveSiteVisits: cMap.site_visits || 0,
      trackedUniqueUsers,
      suggestedBaseUsers: SUGGESTED_BASE_USERS,
      estimatedTotalUniqueUsers: SUGGESTED_BASE_USERS + trackedUniqueUsers,
      returningUsers,
      returningRatePct: trackedUniqueUsers > 0 ? Number(((returningUsers / trackedUniqueUsers) * 100).toFixed(1)) : 0,
      totalSubmissions: cMap.total_submissions || 0,
      totalAnswers: cMap.total_answers || 0,
      overallAvgScorePct: grandTotal > 0 ? Number(((grandCorrect / grandTotal) * 100).toFixed(1)) : null
    },
    subjects,
    tests,
    hardestQuestions,
    daily,
    hourly,
    features,
    insights: {
      devices: toMap(deviceRows),
      themes: toMap(themeRows),
      answerModes: toMap(modeRows),
      pwaUsers,
      avgDaysActive
    }
  };
}

export async function onRequestGet({ request, env }) {
  if (!env.STATS_DB) return json({ error: 'STATS_DB not bound' }, 503);
  const url = new URL(request.url);
  const mode = url.searchParams.get('mode') || '';
  const now = Date.now();

  if (mode === 'admin') {
    const ip = cleanText(request.headers.get('CF-Connecting-IP') || 'unknown', 64);
    const rl = await checkAdminRateLimit(env.STATS_DB, ip, now);
    if (rl.locked) {
      return new Response(JSON.stringify({ error: 'Too many failed attempts', retryAfterSec: rl.retryAfterSec }), {
        status: 429,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          'Retry-After': String(rl.retryAfterSec)
        }
      });
    }
    if (!isAdminAuthorized(request, env)) {
      const failInfo = await recordAdminFail(env.STATS_DB, ip, now);
      if (failInfo.lockedUntil > now) {
        const retrySec = Math.ceil((failInfo.lockedUntil - now) / 1000);
        return new Response(JSON.stringify({ error: 'Too many failed attempts', retryAfterSec: retrySec }), {
          status: 429,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
            'Retry-After': String(retrySec)
          }
        });
      }
      return json({ error: 'Unauthorized', remainingAttempts: Math.max(0, MAX_ADMIN_FAILS - failInfo.nextFails) }, 401);
    }
    await clearAdminFail(env.STATS_DB, ip);
    const daysParam = url.searchParams.get('days');
    const days = daysParam === null || daysParam === '' ? 14 : Number(daysParam);
    const subj = (url.searchParams.get('subject') || 'all').toLowerCase().trim();
    const data = await readAdminStats(env.STATS_DB, now, days, subj);
    return json(data);
  }

  const pub = await readPublicStats(env.STATS_DB, now);
  return json({
    onlineTotal: pub.onlineTotal,
    onlineBySubject: pub.onlineBySubject,
    totalVisits: pub.totalVisits,
    subjectVisits: pub.subjectVisits
  });
}

export async function onRequestPost({ request, env }) {
  if (!env.STATS_DB) return json({ error: 'STATS_DB not bound' }, 503);
  if (!isAllowedPostOrigin(request)) return json({ error: 'Forbidden origin' }, 403);
  let body = {};
  try { body = await request.json(); } catch (e) { return json({ error: 'Invalid JSON' }, 400); }

  const event = String(body.event || 'ping').toLowerCase().trim();
  const subject = cleanSubject(body.subject);
  const now = Date.now();
  const { day, hour } = getCairoDateParts(now);

  // 1) Test Start event
  if (event === 'test_start') {
    if (subject === 'home') return json({ ok: false }, 400);
    const kid = cleanId(body.kid, 80);
    if (!kid) return json({ error: 'Missing kid' }, 400);
    const title = cleanText(body.title, 120);
    await env.STATS_DB.prepare(
      'INSERT INTO test_stats (subject, kid, title, starts) VALUES (?, ?, ?, 1) ON CONFLICT(subject, kid) DO UPDATE SET starts = starts + 1, title = CASE WHEN excluded.title != \'\' THEN excluded.title ELSE title END'
    ).bind(subject, kid, title).run();
    return json({ ok: true });
  }

  // 2) Test Submit event (records score, duration, daily rollup, and per-question stats)
  if (event === 'test_submit') {
    if (subject === 'home') return json({ ok: false }, 400);
    const kid = cleanId(body.kid, 80);
    if (!kid) return json({ error: 'Missing kid' }, 400);
    const title = cleanText(body.title, 120);
    const total = Math.max(0, Math.min(250, Math.floor(Number(body.total) || 0)));
    const correct = Math.max(0, Math.min(total, Math.floor(Number(body.correct) || 0)));
    const durationSec = Math.max(0, Math.min(14400, Math.floor(Number(body.durationSec) || 0)));
    const results = Array.isArray(body.results) ? body.results.slice(0, 250) : [];
    const answeredCount = results.length > 0 ? results.length : total;

    const stmts = [
      env.STATS_DB.prepare(
        'INSERT INTO test_stats (subject, kid, title, starts, submissions, sum_correct, sum_total, sum_duration_sec) VALUES (?, ?, ?, 1, 1, ?, ?, ?) ON CONFLICT(subject, kid) DO UPDATE SET submissions = submissions + 1, sum_correct = sum_correct + excluded.sum_correct, sum_total = sum_total + excluded.sum_total, sum_duration_sec = sum_duration_sec + excluded.sum_duration_sec, title = CASE WHEN excluded.title != \'\' THEN excluded.title ELSE title END'
      ).bind(subject, kid, title, correct, total, durationSec),
      env.STATS_DB.prepare(
        'INSERT INTO daily_stats (day, subject, visits, submissions, answers) VALUES (?, ?, 0, 1, ?) ON CONFLICT(day, subject) DO UPDATE SET submissions = submissions + 1, answers = answers + excluded.answers'
      ).bind(day, subject, answeredCount),
      env.STATS_DB.prepare(
        "INSERT INTO counters (key, value) VALUES ('total_submissions', 1) ON CONFLICT(key) DO UPDATE SET value = value + 1"
      ),
      env.STATS_DB.prepare(
        "INSERT INTO counters (key, value) VALUES ('total_answers', ?) ON CONFLICT(key) DO UPDATE SET value = value + excluded.value"
      ).bind(answeredCount),
      env.STATS_DB.prepare(
        'INSERT INTO counters (key, value) VALUES (?, 1) ON CONFLICT(key) DO UPDATE SET value = value + 1'
      ).bind('subj_submissions_' + subject),
      env.STATS_DB.prepare(
        'INSERT INTO counters (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = value + excluded.value'
      ).bind('subj_answers_' + subject, answeredCount)
    ];

    for (const item of results) {
      const qIdx = Math.floor(Number(item && item.i));
      if (!Number.isFinite(qIdx) || qIdx < 0 || qIdx > 500) continue;
      const wrong = item && item.ok ? 0 : 1;
      stmts.push(
        env.STATS_DB.prepare(
          'INSERT INTO question_stats (subject, kid, q_idx, attempts, wrong_count) VALUES (?, ?, ?, 1, ?) ON CONFLICT(subject, kid, q_idx) DO UPDATE SET attempts = attempts + 1, wrong_count = wrong_count + excluded.wrong_count'
        ).bind(subject, kid, qIdx, wrong)
      );
    }

    // Batch in chunks of 45 statements to stay well within D1 batch limits
    for (let i = 0; i < stmts.length; i += 45) {
      await env.STATS_DB.batch(stmts.slice(i, i + 45));
    }
    return json({ ok: true });
  }

  // 3) Feature / Button Click event
  if (event === 'click') {
    const feature = cleanId(body.feature, 48).toLowerCase();
    if (!feature) return json({ error: 'Missing feature' }, 400);
    await env.STATS_DB.prepare(
      'INSERT INTO feature_clicks (day, subject, feature, clicks) VALUES (?, ?, ?, 1) ON CONFLICT(day, subject, feature) DO UPDATE SET clicks = clicks + 1'
    ).bind(day, subject, feature).run();
    return json({ ok: true });
  }

  // 4) Default: Heartbeat / Visit ping
  const uid = cleanId(body.uid);
  const sid = cleanId(body.sid);
  if (!uid || !sid) return json({ error: 'Missing uid or sid' }, 400);

  const device = body.device === 'mobile' ? 'mobile' : (body.device === 'desktop' ? 'desktop' : '');
  const theme = body.theme === 'light' ? 'light' : (body.theme === 'dark' ? 'dark' : '');
  const answerMode = body.answerMode === 'instant' ? 'instant' : (body.answerMode === 'exam' ? 'exam' : '');
  const isPwa = body.isPwa === true ? 1 : 0;

  const stmts = [
    env.STATS_DB.prepare(
      `INSERT INTO unique_users (uid, first_seen, last_seen, last_day, days_active, device, theme, answer_mode, is_pwa)
       VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?)
       ON CONFLICT(uid) DO UPDATE SET
         last_seen = excluded.last_seen,
         days_active = CASE WHEN unique_users.last_day IS NULL OR unique_users.last_day != excluded.last_day THEN unique_users.days_active + 1 ELSE unique_users.days_active END,
         last_day = excluded.last_day,
         device = CASE WHEN excluded.device != '' THEN excluded.device ELSE unique_users.device END,
         theme = CASE WHEN excluded.theme != '' THEN excluded.theme ELSE unique_users.theme END,
         answer_mode = CASE WHEN excluded.answer_mode != '' THEN excluded.answer_mode ELSE unique_users.answer_mode END,
         is_pwa = MAX(unique_users.is_pwa, excluded.is_pwa)`
    ).bind(uid, now, now, day, device, theme, answerMode, isPwa),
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

  let recordHit = false;
  if (body.isNewSiteVisit === true) {
    recordHit = true;
    stmts.push(
      env.STATS_DB.prepare(
        "INSERT INTO counters (key, value) VALUES ('site_visits', 1) ON CONFLICT(key) DO UPDATE SET value = value + 1"
      ),
      env.STATS_DB.prepare(
        "INSERT INTO daily_stats (day, subject, visits, submissions, answers) VALUES (?, 'home', 1, 0, 0) ON CONFLICT(day, subject) DO UPDATE SET visits = visits + 1"
      ).bind(day)
    );
  }

  if (body.isNewSubjectVisit === true && subject !== 'home') {
    recordHit = true;
    stmts.push(
      env.STATS_DB.prepare(
        'INSERT INTO counters (key, value) VALUES (?, 1) ON CONFLICT(key) DO UPDATE SET value = value + 1'
      ).bind('subj_visits_' + subject),
      env.STATS_DB.prepare(
        'INSERT INTO daily_stats (day, subject, visits, submissions, answers) VALUES (?, ?, 1, 0, 0) ON CONFLICT(day, subject) DO UPDATE SET visits = visits + 1'
      ).bind(day, subject)
    );
  }

  if (recordHit) {
    stmts.push(
      env.STATS_DB.prepare(
        'INSERT INTO hourly_stats (day, hour, hits) VALUES (?, ?, 1) ON CONFLICT(day, hour) DO UPDATE SET hits = hits + 1'
      ).bind(day, hour)
    );
  }

  await env.STATS_DB.batch(stmts);
  const pub = await readPublicStats(env.STATS_DB, now);
  return json({
    onlineTotal: pub.onlineTotal,
    onlineBySubject: pub.onlineBySubject,
    totalVisits: pub.totalVisits,
    subjectVisits: pub.subjectVisits
  });
}
