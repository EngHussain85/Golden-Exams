// Golden Exams — Cloudflare Pages Function: /api/stats (D1 binding: STATS_DB)
// Public GET: { onlineTotal, onlineBySubject, totalVisits, subjectVisits }
// Admin GET (?mode=admin + X-Admin-User & X-Admin-Pass headers verified against Cloudflare Secrets):
//   Full analytics with customizable ?days=N (0=all, 1..365) and ?subject=all|<subject>
// POST events: ping (default), test_start, test_submit, click

const SUBJECT_LIST = ['behaviors', 'electronics', 'english', 'math1', 'drawing', 'it', 'physics'];
const VALID_SUBJECTS = new Set(['home', ...SUBJECT_LIST]);
const ACTIVE_WINDOW_MS = 270000; // 4.5 min (1.5x 3-min heartbeat — sharp online accuracy + ultra-low usage)
const VISIT_COOLDOWN_MS = 180000; // 3 min anti-spam cooldown per device for new site/subject sessions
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

async function readPublicStats(db, now, includeAlerts = false) {
  const cutoff = now - ACTIVE_WINDOW_MS;
  await db.prepare('DELETE FROM active_sessions WHERE last_seen < ?').bind(cutoff).run();

  const queries = [
    db.prepare('SELECT subject, COUNT(DISTINCT uid) AS cnt FROM active_sessions WHERE last_seen >= ? GROUP BY subject').bind(cutoff).all(),
    db.prepare('SELECT key, value FROM counters').all()
  ];
  if (includeAlerts) {
    queries.push(db.prepare('SELECT id, config, updated_at FROM live_alerts ORDER BY updated_at DESC').all().catch(() => ({ results: [] })));
  }
  const [onlineRows, counterRows, alertRows] = await Promise.all(queries);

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

  // Track peak concurrent online students automatically
  const onlineAllActive = onlineTotal + onlineHome;
  const peakStmts = [];
  if (onlineTotal > (cMap.peak_online_subjects || 0)) {
    cMap.peak_online_subjects = onlineTotal;
    cMap.peak_online_subjects_at = now;
    peakStmts.push(
      db.prepare("INSERT INTO counters (key, value) VALUES ('peak_online_subjects', ?) ON CONFLICT(key) DO UPDATE SET value = MAX(value, excluded.value)").bind(onlineTotal),
      db.prepare("INSERT INTO counters (key, value) VALUES ('peak_online_subjects_at', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(now)
    );
  }
  if (onlineAllActive > (cMap.peak_online_all || 0)) {
    cMap.peak_online_all = onlineAllActive;
    cMap.peak_online_all_at = now;
    peakStmts.push(
      db.prepare("INSERT INTO counters (key, value) VALUES ('peak_online_all', ?) ON CONFLICT(key) DO UPDATE SET value = MAX(value, excluded.value)").bind(onlineAllActive),
      db.prepare("INSERT INTO counters (key, value) VALUES ('peak_online_all_at', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(now)
    );
  }
  if (peakStmts.length) {
    try { await db.batch(peakStmts); } catch (e) {}
  }

  const totalVisits = BASE_SITE_VISITS + (cMap.site_visits || 0);
  const subjectVisits = {};
  for (const [subj, base] of Object.entries(BASE_SUBJECT_VISITS)) {
    subjectVisits[subj] = base + (cMap['subj_visits_' + subj] || 0);
  }

  let activeAlerts = undefined;
  if (includeAlerts) {
    const parsed = [];
    for (const r of ((alertRows && alertRows.results) || [])) {
      try {
        const cfg = JSON.parse(r.config);
        if (cfg && cfg.active && (cfg.body || cfg.image)) {
          cfg._updatedAt = Number(r.updated_at || 0);
          parsed.push(cfg);
        }
      } catch (e) {}
    }
    parsed.sort((a, b) => (Number(b.priority || 5) - Number(a.priority || 5)) || (Number(b._updatedAt || 0) - Number(a._updatedAt || 0)));
    activeAlerts = parsed.map((a) => {
      const c = { ...a };
      delete c._rowKey;
      delete c._updatedAt;
      return c;
    });
  }

  return { onlineTotal, onlineBySubject, totalVisits, subjectVisits, alerts: activeAlerts, serverNow: now, _cMap: cMap, _onlineHome: onlineHome };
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
    osRows,
    browserRows,
    screenRows,
    depthRows,
    recentTestRows,
    testRows,
    qRows,
    flaggedRows,
    dailyRows,
    hourlyRows,
    featureRows,
    backfillAgg,
    perfRows,
    errorRows,
    onlineDetailRows,
    firstSeenRows,
    recentUserRows,
    histModesAgg,
    topSolversRows,
    topVisitorsRows
  ] = await Promise.all([
    db.prepare('SELECT COUNT(*) AS total, SUM(CASE WHEN days_active >= 2 THEN 1 ELSE 0 END) AS returning_cnt, SUM(CASE WHEN is_pwa = 1 THEN 1 ELSE 0 END) AS pwa_cnt, SUM(CASE WHEN offline_ready = 1 THEN 1 ELSE 0 END) AS offline_cnt, AVG(days_active) AS avg_days FROM unique_users').first(),
    db.prepare('SELECT subject, COUNT(*) AS cnt FROM subject_users GROUP BY subject').all(),
    db.prepare("SELECT COALESCE(NULLIF(device,''), 'unknown') AS k, COUNT(*) AS cnt FROM unique_users GROUP BY k").all(),
    db.prepare("SELECT COALESCE(NULLIF(theme,''), 'unknown') AS k, COUNT(*) AS cnt FROM unique_users GROUP BY k").all(),
    db.prepare("SELECT COALESCE(NULLIF(answer_mode,''), 'unknown') AS k, COUNT(*) AS cnt FROM unique_users GROUP BY k").all(),
    db.prepare("SELECT COALESCE(NULLIF(os,''), 'unknown') AS k, COUNT(*) AS cnt FROM unique_users GROUP BY k ORDER BY cnt DESC").all(),
    db.prepare("SELECT COALESCE(NULLIF(browser,''), 'unknown') AS k, COUNT(*) AS cnt FROM unique_users GROUP BY k ORDER BY cnt DESC").all(),
    db.prepare("SELECT COALESCE(NULLIF(screen_tier,''), 'unknown') AS k, COUNT(*) AS cnt FROM unique_users GROUP BY k ORDER BY cnt DESC").all(),
    db.prepare('SELECT cnt AS subj_cnt, COUNT(*) AS users FROM (SELECT uid, COUNT(*) AS cnt FROM subject_users GROUP BY uid) GROUP BY cnt ORDER BY cnt ASC').all(),
    db.prepare("SELECT last_subject AS subject, last_test AS test, COUNT(*) AS users, MAX(last_seen) AS last_seen FROM unique_users WHERE COALESCE(last_subject,'') != '' AND COALESCE(last_test,'') != '' GROUP BY last_subject, last_test ORDER BY last_seen DESC LIMIT 18").all(),
    db.prepare(`SELECT subject, kid, title, starts, submissions, sum_correct, sum_total, sum_duration_sec FROM test_stats ${testWhere} ORDER BY submissions DESC, starts DESC`).bind(...testParams).all(),
    db.prepare(`SELECT q.subject, q.kid, COALESCE(t.title, q.kid) AS title, q.q_idx, q.attempts, q.wrong_count, q.flag_count FROM question_stats q LEFT JOIN test_stats t ON t.subject = q.subject AND t.kid = q.kid ${subj !== 'all' ? 'WHERE q.subject = ? AND q.attempts > 0' : 'WHERE q.attempts > 0'} ORDER BY (CAST(q.wrong_count AS REAL) / MAX(q.attempts, 1)) DESC, q.wrong_count DESC, q.attempts DESC LIMIT 80`).bind(...testParams).all(),
    db.prepare(`SELECT q.subject, q.kid, COALESCE(t.title, q.kid) AS title, q.q_idx, q.flag_count, q.attempts, q.wrong_count FROM question_stats q LEFT JOIN test_stats t ON t.subject = q.subject AND t.kid = q.kid ${subj !== 'all' ? 'WHERE q.subject = ? AND q.flag_count > 0' : 'WHERE q.flag_count > 0'} ORDER BY q.flag_count DESC, q.attempts DESC LIMIT 40`).bind(...testParams).all(),
    db.prepare(`SELECT day, subject, visits, submissions, answers FROM daily_stats ${dayWhere} ORDER BY day ASC`).bind(...dayParams).all(),
    db.prepare(`SELECT hour, SUM(hits) AS hits FROM hourly_stats ${dayWhere} GROUP BY hour ORDER BY hour ASC`).bind(...dayParams).all(),
    db.prepare(`SELECT feature, SUM(clicks) AS clicks FROM feature_clicks ${featWhere} GROUP BY feature ORDER BY clicks DESC`).bind(...featParams).all(),
    db.prepare('SELECT COUNT(*) AS devices, COALESCE(SUM(answers_cnt), 0) AS answers, COALESCE(SUM(submissions_cnt), 0) AS submissions, COALESCE(SUM(tests_cnt), 0) AS tests, MAX(synced_at) AS last_synced_at FROM backfill_log').first(),
    db.prepare(`SELECT subject, device, SUM(samples) AS samples, SUM(sum_load_ms) AS sum_load_ms, SUM(sum_dom_ms) AS sum_dom_ms FROM perf_stats ${featWhere} GROUP BY subject, device`).bind(...featParams).all(),
    db.prepare('SELECT id, ts, subject, kind, message, source, device, browser FROM client_errors ORDER BY id DESC LIMIT 50').all(),
    db.prepare(`SELECT a.uid, a.subject, MAX(a.last_seen) AS last_seen, u.device, u.os, u.browser, u.theme, u.answer_mode, u.days_active, u.last_test, u.is_pwa, (SELECT COUNT(*) FROM subject_users su WHERE su.uid = a.uid) AS subj_cnt FROM active_sessions a LEFT JOIN unique_users u ON u.uid = a.uid WHERE a.last_seen >= ? GROUP BY a.uid ORDER BY last_seen DESC LIMIT 120`).bind(now - ACTIVE_WINDOW_MS).all(),
    db.prepare('SELECT first_seen, first_visit_at FROM unique_users').all(),
    db.prepare('SELECT u.uid, u.first_seen, u.first_visit_at, u.last_seen, u.days_active, u.visit_count, u.solved_qs, u.submitted_tests, u.device, u.os, u.browser, u.theme, u.answer_mode, u.last_subject, u.last_test, u.is_pwa, (SELECT COUNT(*) FROM subject_users su WHERE su.uid = u.uid) AS subj_cnt FROM unique_users u ORDER BY u.last_seen DESC LIMIT 30').all(),
    db.prepare('SELECT COALESCE(SUM(hist_instant_qs),0) AS instant_qs, COALESCE(SUM(hist_exam_qs),0) AS exam_qs, COALESCE(SUM(timer_used_tests),0) AS timer_tests, SUM(CASE WHEN v2_synced = 1 THEN 1 ELSE 0 END) AS v2_devices, SUM(CASE WHEN first_visit_at = 1 THEN 1 ELSE 0 END) AS legacy_pioneers FROM unique_users').first(),
    db.prepare('SELECT u.uid, u.solved_qs, u.submitted_tests, u.visit_count, u.days_active, u.hist_exam_qs, u.hist_instant_qs, u.first_visit_at, u.first_seen, u.last_seen, u.device, u.os, u.browser, u.answer_mode, u.last_subject, u.last_test, u.is_pwa, (SELECT COUNT(*) FROM subject_users su WHERE su.uid = u.uid) AS subj_cnt FROM unique_users u WHERE u.solved_qs > 0 ORDER BY u.solved_qs DESC, u.submitted_tests DESC, u.visit_count DESC LIMIT 10').all(),
    db.prepare('SELECT u.uid, u.solved_qs, u.submitted_tests, u.visit_count, u.days_active, u.hist_exam_qs, u.hist_instant_qs, u.first_visit_at, u.first_seen, u.last_seen, u.device, u.os, u.browser, u.answer_mode, u.last_subject, u.last_test, u.is_pwa, (SELECT COUNT(*) FROM subject_users su WHERE su.uid = u.uid) AS subj_cnt FROM unique_users u ORDER BY u.visit_count DESC, u.days_active DESC, u.solved_qs DESC LIMIT 10').all()
  ]);

  const trackedUniqueUsers = Number(userSummary?.total || 0);
  const returningUsers = Number(userSummary?.returning_cnt || 0);
  const pwaUsers = Number(userSummary?.pwa_cnt || 0);
  const offlineReadyUsers = Number(userSummary?.offline_cnt || 0);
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

  const multiSubjectDepth = { '1': 0, '2': 0, '3': 0, '4+': 0 };
  for (const r of (depthRows.results || [])) {
    const c = Number(r.subj_cnt || 0);
    const u = Number(r.users || 0);
    if (c >= 4) multiSubjectDepth['4+'] += u;
    else if (c >= 1) multiSubjectDepth[String(c)] += u;
  }

  const flaggedQuestions = (flaggedRows.results || []).map((r) => ({
    subject: r.subject,
    kid: r.kid,
    title: r.title || r.kid,
    qIdx: Number(r.q_idx || 0),
    flagCount: Number(r.flag_count || 0),
    attempts: Number(r.attempts || 0),
    wrongCount: Number(r.wrong_count || 0)
  }));

  const recentTests = (recentTestRows.results || []).map((r) => ({
    subject: r.subject,
    test: r.test,
    users: Number(r.users || 0),
    lastSeen: Number(r.last_seen || 0)
  }));

  let perfSamples = 0, perfLoadSum = 0, perfDomSum = 0;
  const perfByDeviceMap = {};
  const perfBySubjMap = {};
  for (const r of (perfRows.results || [])) {
    const s = Number(r.samples || 0);
    const lm = Number(r.sum_load_ms || 0);
    const dm = Number(r.sum_dom_ms || 0);
    perfSamples += s; perfLoadSum += lm; perfDomSum += dm;
    const dk = r.device || 'unknown';
    if (!perfByDeviceMap[dk]) perfByDeviceMap[dk] = { device: dk, samples: 0, loadSum: 0, domSum: 0 };
    perfByDeviceMap[dk].samples += s; perfByDeviceMap[dk].loadSum += lm; perfByDeviceMap[dk].domSum += dm;
    const sk = r.subject || 'home';
    if (!perfBySubjMap[sk]) perfBySubjMap[sk] = { subject: sk, samples: 0, loadSum: 0, domSum: 0 };
    perfBySubjMap[sk].samples += s; perfBySubjMap[sk].loadSum += lm; perfBySubjMap[sk].domSum += dm;
  }
  const perf = {
    totalSamples: perfSamples,
    avgLoadMs: perfSamples > 0 ? Math.round(perfLoadSum / perfSamples) : null,
    avgDomMs: perfSamples > 0 ? Math.round(perfDomSum / perfSamples) : null,
    byDevice: Object.values(perfByDeviceMap).map((x) => ({
      device: x.device,
      samples: x.samples,
      avgLoadMs: x.samples > 0 ? Math.round(x.loadSum / x.samples) : 0,
      avgDomMs: x.samples > 0 ? Math.round(x.domSum / x.samples) : 0
    })),
    bySubject: Object.values(perfBySubjMap).map((x) => ({
      subject: x.subject,
      samples: x.samples,
      avgLoadMs: x.samples > 0 ? Math.round(x.loadSum / x.samples) : 0,
      avgDomMs: x.samples > 0 ? Math.round(x.domSum / x.samples) : 0
    })).sort((a, b) => b.samples - a.samples)
  };

  const clientErrors = (errorRows.results || []).map((r) => ({
    id: Number(r.id),
    ts: Number(r.ts || 0),
    subject: r.subject,
    kind: r.kind,
    message: r.message,
    source: r.source,
    device: r.device,
    browser: r.browser
  }));

  const backfill = {
    devices: Number(backfillAgg?.devices || 0),
    answers: Number(backfillAgg?.answers || 0),
    submissions: Number(backfillAgg?.submissions || 0),
    tests: Number(backfillAgg?.tests || 0),
    lastSyncedAt: Number(backfillAgg?.last_synced_at || 0)
  };

  const maskUid = (u) => {
    const s = String(u || '');
    return s.length > 8 ? ('#' + s.slice(0, 4) + '…' + s.slice(-3)) : ('#' + s);
  };

  const onlineUsers = (onlineDetailRows.results || []).map((r) => ({
    uid: maskUid(r.uid),
    subject: r.subject || 'home',
    lastSeen: Number(r.last_seen || 0),
    secAgo: Math.max(0, Math.floor((now - Number(r.last_seen || now)) / 1000)),
    device: r.device || 'unknown',
    os: r.os || '',
    browser: r.browser || '',
    theme: r.theme || '',
    answerMode: r.answer_mode || '',
    daysActive: Number(r.days_active || 1),
    lastTest: r.last_test || '',
    isPwa: Number(r.is_pwa || 0) === 1,
    subjCnt: Number(r.subj_cnt || 0)
  }));

  const uniqueHourly = Array.from({ length: 24 }, (_, h) => ({ hour: h, count: 0 }));
  const uniqueDailyMap = {};
  const firstVisitCohortMap = {};
  let uniqueToday = 0;
  for (const r of (firstSeenRows.results || [])) {
    const fs = Number(r.first_seen || 0);
    if (fs) {
      const p = getCairoDateParts(fs);
      if (p.hour >= 0 && p.hour < 24) uniqueHourly[p.hour].count++;
      uniqueDailyMap[p.day] = (uniqueDailyMap[p.day] || 0) + 1;
      if (p.day === cairoDay) uniqueToday++;
    }
    const fv = Number(r.first_visit_at || 0);
    if (fv === 1) {
      firstVisitCohortMap['الروّاد (قبل 1/1)'] = (firstVisitCohortMap['الروّاد (قبل 1/1)'] || 0) + 1;
    } else if (fv > 1000000000000) {
      const fp = getCairoDateParts(fv);
      firstVisitCohortMap[fp.day] = (firstVisitCohortMap[fp.day] || 0) + 1;
    } else if (fs) {
      const sp = getCairoDateParts(fs);
      firstVisitCohortMap[sp.day] = (firstVisitCohortMap[sp.day] || 0) + 1;
    }
  }
  const peakUniqueHour = uniqueHourly.reduce((best, r) => (r.count > best.count ? r : best), { hour: 0, count: 0 });
  const uniqueDaily = Object.entries(uniqueDailyMap).map(([day, count]) => ({ day, count })).sort((a, b) => a.day.localeCompare(b.day));

  const mapLbUser = (r) => ({
    uid: maskUid(r.uid),
    solvedQs: Number(r.solved_qs || 0),
    submittedTests: Number(r.submitted_tests || 0),
    visitCount: Number(r.visit_count || 1),
    daysActive: Number(r.days_active || 1),
    histExamQs: Number(r.hist_exam_qs || 0),
    histInstantQs: Number(r.hist_instant_qs || 0),
    firstVisitAt: Number(r.first_visit_at || r.first_seen || 0),
    firstSeen: Number(r.first_seen || 0),
    lastSeen: Number(r.last_seen || 0),
    device: r.device || 'unknown',
    os: r.os || '',
    browser: r.browser || '',
    answerMode: r.answer_mode || '',
    lastSubject: r.last_subject || '',
    lastTest: r.last_test || '',
    isPwa: Number(r.is_pwa || 0) === 1,
    subjCnt: Number(r.subj_cnt || 0)
  });

  const histInstantQs = Number(histModesAgg?.instant_qs || 0);
  const histExamQs = Number(histModesAgg?.exam_qs || 0);
  const histTotalQs = histInstantQs + histExamQs;
  const historicalModes = {
    instantQs: histInstantQs,
    examQs: histExamQs,
    totalQs: histTotalQs,
    examPct: histTotalQs > 0 ? Number(((histExamQs / histTotalQs) * 100).toFixed(1)) : 0,
    instantPct: histTotalQs > 0 ? Number(((histInstantQs / histTotalQs) * 100).toFixed(1)) : 0,
    timerUsedTests: Number(histModesAgg?.timer_tests || 0),
    v2Devices: Number(histModesAgg?.v2_devices || 0),
    legacyPioneers: Number(histModesAgg?.legacy_pioneers || 0),
    cohorts: Object.entries(firstVisitCohortMap).map(([label, count]) => ({ label, count })).sort((a, b) => a.label.localeCompare(b.label))
  };

  const leaderboards = {
    topSolvers: (topSolversRows.results || []).map(mapLbUser),
    topVisitors: (topVisitorsRows.results || []).map(mapLbUser)
  };

  const recentUsers = (recentUserRows.results || []).map(mapLbUser);

  const peakOnline = {
    subjectsPeak: Math.max(Number(cMap.peak_online_subjects || 0), pub.onlineTotal),
    subjectsPeakAt: Number(cMap.peak_online_subjects_at || 0),
    allPeak: Math.max(Number(cMap.peak_online_all || 0), pub.onlineTotal + pub._onlineHome),
    allPeakAt: Number(cMap.peak_online_all_at || 0)
  };

  return {
    meta: {
      generatedAt: new Date(now).toISOString(),
      serverNow: now,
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
      uniqueToday,
      suggestedBaseUsers: SUGGESTED_BASE_USERS,
      estimatedTotalUniqueUsers: SUGGESTED_BASE_USERS + trackedUniqueUsers,
      returningUsers,
      returningRatePct: trackedUniqueUsers > 0 ? Number(((returningUsers / trackedUniqueUsers) * 100).toFixed(1)) : 0,
      totalSubmissions: cMap.total_submissions || 0,
      totalAnswers: cMap.total_answers || 0,
      overallAvgScorePct: grandTotal > 0 ? Number(((grandCorrect / grandTotal) * 100).toFixed(1)) : null
    },
    peakOnline,
    onlineUsers,
    uniqueUsersHourly: uniqueHourly,
    uniqueUsersDaily: uniqueDaily,
    peakUniqueHour,
    recentUsers,
    historicalModes,
    leaderboards,
    backfill,
    subjects,
    tests,
    hardestQuestions,
    flaggedQuestions,
    recentTests,
    daily,
    hourly,
    features,
    perf,
    clientErrors,
    insights: {
      devices: toMap(deviceRows),
      themes: toMap(themeRows),
      answerModes: toMap(modeRows),
      os: toMap(osRows),
      browsers: toMap(browserRows),
      screenTiers: toMap(screenRows),
      multiSubjectDepth,
      pwaUsers,
      offlineReadyUsers,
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
    const uid = cleanId(body.uid);
    const stmts = [
      env.STATS_DB.prepare(
        'INSERT INTO test_stats (subject, kid, title, starts) VALUES (?, ?, ?, 1) ON CONFLICT(subject, kid) DO UPDATE SET starts = starts + 1, title = CASE WHEN excluded.title != \'\' THEN excluded.title ELSE title END'
      ).bind(subject, kid, title)
    ];
    if (uid) {
      stmts.push(
        env.STATS_DB.prepare(
          'UPDATE unique_users SET last_subject = ?, last_test = ?, last_seen = ? WHERE uid = ?'
        ).bind(subject, title || kid, now, uid)
      );
    }
    await env.STATS_DB.batch(stmts);
    return json({ ok: true });
  }

  // 1b) Historical Backfill event (idempotent per uid — zero double-counting)
  if (event === 'backfill') {
    const uid = cleanId(body.uid);
    if (!uid) return json({ error: 'Missing uid' }, 400);

    const device = body.device === 'mobile' ? 'mobile' : (body.device === 'desktop' ? 'desktop' : '');
    const theme = body.theme === 'light' ? 'light' : (body.theme === 'dark' ? 'dark' : '');
    const answerMode = body.answerMode === 'instant' ? 'instant' : (body.answerMode === 'exam' ? 'exam' : '');
    const isPwa = body.isPwa === true ? 1 : 0;
    const offlineReady = body.offlineReady === true ? 1 : 0;
    const os = cleanText(body.os || '', 32);
    const browser = cleanText(body.browser || '', 32);
    const screenTier = cleanText(body.screenTier || '', 24);
    const lastSubject = body.lastSubject && SUBJECT_LIST.includes(cleanSubject(body.lastSubject)) ? cleanSubject(body.lastSubject) : '';
    const lastTest = cleanText(body.lastTest || '', 120);
    const isHistorical = body.isHistorical === true;

    const subjectsVisited = Array.isArray(body.subjectsVisited)
      ? Array.from(new Set(body.subjectsVisited.map(cleanSubject).filter((s) => s !== 'home')))
      : [];
    const testsIn = Array.isArray(body.tests) ? body.tests.slice(0, 120) : [];

    // Atomic claim on backfill_log so concurrent tabs or repeated refreshes NEVER double-count
    const claim = await env.STATS_DB.prepare(
      'INSERT OR IGNORE INTO backfill_log (uid, synced_at, subjects_cnt, tests_cnt, answers_cnt, submissions_cnt) VALUES (?, ?, 0, 0, 0, 0)'
    ).bind(uid, now).run();
    if (!claim?.meta?.changes) {
      return json({ ok: true, alreadySynced: true });
    }

    const stmts = [
      env.STATS_DB.prepare(
        `INSERT INTO unique_users (uid, first_seen, last_seen, last_day, days_active, device, theme, answer_mode, is_pwa, os, browser, screen_tier, offline_ready, last_subject, last_test)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(uid) DO UPDATE SET
           last_seen = excluded.last_seen,
           days_active = MAX(unique_users.days_active, excluded.days_active),
           device = CASE WHEN excluded.device != '' THEN excluded.device ELSE unique_users.device END,
           theme = CASE WHEN excluded.theme != '' THEN excluded.theme ELSE unique_users.theme END,
           answer_mode = CASE WHEN excluded.answer_mode != '' THEN excluded.answer_mode ELSE unique_users.answer_mode END,
           is_pwa = MAX(unique_users.is_pwa, excluded.is_pwa),
           os = CASE WHEN excluded.os != '' THEN excluded.os ELSE unique_users.os END,
           browser = CASE WHEN excluded.browser != '' THEN excluded.browser ELSE unique_users.browser END,
           screen_tier = CASE WHEN excluded.screen_tier != '' THEN excluded.screen_tier ELSE unique_users.screen_tier END,
           offline_ready = MAX(unique_users.offline_ready, excluded.offline_ready),
           last_subject = CASE WHEN excluded.last_subject != '' THEN excluded.last_subject ELSE unique_users.last_subject END,
           last_test = CASE WHEN excluded.last_test != '' THEN excluded.last_test ELSE unique_users.last_test END`
      ).bind(uid, now, now, day, isHistorical ? 2 : 1, device, theme, answerMode, isPwa, os, browser, screenTier, offlineReady, lastSubject, lastTest)
    ];

    for (const s of subjectsVisited) {
      stmts.push(
        env.STATS_DB.prepare('INSERT OR IGNORE INTO subject_users (uid, subject, first_seen) VALUES (?, ?, ?)').bind(uid, s, now)
      );
    }

    let totalAnswers = 0;
    let totalSubmissions = 0;
    let validTests = 0;
    const subjAnswers = {};
    const subjSubmissions = {};

    for (const t of testsIn) {
      if (!t || typeof t !== 'object') continue;
      const tSubj = cleanSubject(t.subject);
      if (tSubj === 'home') continue;
      const kid = cleanId(t.kid, 80);
      if (!kid) continue;
      const title = cleanText(t.title || '', 120);
      const submitted = t.submitted === true;
      const total = Math.max(0, Math.min(250, Math.floor(Number(t.total) || 0)));
      const points = Math.max(0, Math.min(total || 250, Math.floor(Number(t.points) || 0)));
      const answeredCount = Math.max(0, Math.min(250, Math.floor(Number(t.answeredCount) || 0)));
      const wrongIndices = Array.isArray(t.wrongIndices) ? t.wrongIndices.slice(0, 120) : [];
      const flaggedIndices = Array.isArray(t.flaggedIndices) ? t.flaggedIndices.slice(0, 100) : [];

      const effectiveAnswers = Math.max(answeredCount, submitted ? total : 0);
      if (!submitted && effectiveAnswers === 0 && wrongIndices.length === 0 && flaggedIndices.length === 0) continue;

      validTests++;
      if (submitted) {
        totalSubmissions++;
        subjSubmissions[tSubj] = (subjSubmissions[tSubj] || 0) + 1;
        stmts.push(
          env.STATS_DB.prepare(
            'INSERT INTO test_stats (subject, kid, title, starts, submissions, sum_correct, sum_total, sum_duration_sec) VALUES (?, ?, ?, 1, 1, ?, ?, 0) ON CONFLICT(subject, kid) DO UPDATE SET starts = starts + 1, submissions = submissions + 1, sum_correct = sum_correct + excluded.sum_correct, sum_total = sum_total + excluded.sum_total, title = CASE WHEN excluded.title != \'\' THEN excluded.title ELSE title END'
          ).bind(tSubj, kid, title, points, total)
        );
      } else if (effectiveAnswers > 0) {
        stmts.push(
          env.STATS_DB.prepare(
            'INSERT INTO test_stats (subject, kid, title, starts) VALUES (?, ?, ?, 1) ON CONFLICT(subject, kid) DO UPDATE SET starts = starts + 1, title = CASE WHEN excluded.title != \'\' THEN excluded.title ELSE title END'
          ).bind(tSubj, kid, title)
        );
      }

      if (effectiveAnswers > 0) {
        totalAnswers += effectiveAnswers;
        subjAnswers[tSubj] = (subjAnswers[tSubj] || 0) + effectiveAnswers;
      }

      for (const qiRaw of wrongIndices) {
        const qi = Math.floor(Number(qiRaw));
        if (!Number.isFinite(qi) || qi < 0 || qi > 500) continue;
        stmts.push(
          env.STATS_DB.prepare(
            'INSERT INTO question_stats (subject, kid, q_idx, attempts, wrong_count) VALUES (?, ?, ?, 1, 1) ON CONFLICT(subject, kid, q_idx) DO UPDATE SET attempts = attempts + 1, wrong_count = wrong_count + 1'
          ).bind(tSubj, kid, qi)
        );
      }

      for (const qiRaw of flaggedIndices) {
        const qi = Math.floor(Number(qiRaw));
        if (!Number.isFinite(qi) || qi < 0 || qi > 500) continue;
        stmts.push(
          env.STATS_DB.prepare(
            'INSERT INTO question_stats (subject, kid, q_idx, attempts, wrong_count, flag_count) VALUES (?, ?, ?, 0, 0, 1) ON CONFLICT(subject, kid, q_idx) DO UPDATE SET flag_count = flag_count + 1'
          ).bind(tSubj, kid, qi)
        );
      }
    }

    if (totalSubmissions > 0) {
      stmts.push(
        env.STATS_DB.prepare("INSERT INTO counters (key, value) VALUES ('total_submissions', ?) ON CONFLICT(key) DO UPDATE SET value = value + excluded.value").bind(totalSubmissions)
      );
    }
    if (totalAnswers > 0) {
      stmts.push(
        env.STATS_DB.prepare("INSERT INTO counters (key, value) VALUES ('total_answers', ?) ON CONFLICT(key) DO UPDATE SET value = value + excluded.value").bind(totalAnswers)
      );
    }
    for (const [s, cnt] of Object.entries(subjSubmissions)) {
      stmts.push(
        env.STATS_DB.prepare('INSERT INTO counters (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = value + excluded.value').bind('subj_submissions_' + s, cnt)
      );
    }
    for (const [s, cnt] of Object.entries(subjAnswers)) {
      stmts.push(
        env.STATS_DB.prepare('INSERT INTO counters (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = value + excluded.value').bind('subj_answers_' + s, cnt)
      );
    }

    stmts.push(
      env.STATS_DB.prepare(
        'UPDATE backfill_log SET subjects_cnt = ?, tests_cnt = ?, answers_cnt = ?, submissions_cnt = ? WHERE uid = ?'
      ).bind(subjectsVisited.length, validTests, totalAnswers, totalSubmissions, uid),
      env.STATS_DB.prepare(
        'UPDATE unique_users SET solved_qs = MAX(solved_qs, ?), submitted_tests = MAX(submitted_tests, ?) WHERE uid = ?'
      ).bind(totalAnswers, totalSubmissions, uid)
    );

    for (let i = 0; i < stmts.length; i += 45) {
      await env.STATS_DB.batch(stmts.slice(i, i + 45));
    }
    return json({ ok: true, recoveredAnswers: totalAnswers, recoveredSubmissions: totalSubmissions, subjectsCount: subjectsVisited.length });
  }

  // 1b2) Profile Enrichment Backfill v2 (first_visit_at + historical Exam vs Instant + timer usage — NEVER double-counts counters!)
  if (event === 'backfill_v2') {
    const uid = cleanId(body.uid);
    if (!uid) return json({ error: 'Missing uid' }, 400);
    const rawFv = Number(body.firstVisitAt || 0);
    const firstVisitAt = (rawFv === 1 || (rawFv > 1700000000000 && rawFv <= now + 86400000)) ? Math.floor(rawFv) : now;
    const histInstantQs = Math.max(0, Math.min(5000, Math.floor(Number(body.histInstantQs) || 0)));
    const histExamQs = Math.max(0, Math.min(5000, Math.floor(Number(body.histExamQs) || 0)));
    const timerUsedTests = Math.max(0, Math.min(200, Math.floor(Number(body.timerUsedTests) || 0)));
    const localSolved = Math.max(0, Math.min(5000, Math.floor(Number(body.totalSolvedLocal) || (histInstantQs + histExamQs))));
    const localSubmitted = Math.max(0, Math.min(200, Math.floor(Number(body.totalSubmittedLocal) || 0)));

    await env.STATS_DB.prepare(
      `INSERT INTO unique_users (uid, first_seen, first_visit_at, last_seen, last_day, days_active, hist_instant_qs, hist_exam_qs, timer_used_tests, solved_qs, submitted_tests, v2_synced)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
       ON CONFLICT(uid) DO UPDATE SET
         first_visit_at = CASE WHEN excluded.first_visit_at = 1 THEN 1 WHEN unique_users.first_visit_at = 1 THEN 1 WHEN unique_users.first_visit_at > 0 AND unique_users.first_visit_at < excluded.first_visit_at THEN unique_users.first_visit_at ELSE excluded.first_visit_at END,
         hist_instant_qs = MAX(unique_users.hist_instant_qs, excluded.hist_instant_qs),
         hist_exam_qs = MAX(unique_users.hist_exam_qs, excluded.hist_exam_qs),
         timer_used_tests = MAX(unique_users.timer_used_tests, excluded.timer_used_tests),
         solved_qs = MAX(unique_users.solved_qs, excluded.solved_qs),
         submitted_tests = MAX(unique_users.submitted_tests, excluded.submitted_tests),
         v2_synced = 1`
    ).bind(uid, now, firstVisitAt, now, day, firstVisitAt === 1 ? 2 : 1, histInstantQs, histExamQs, timerUsedTests, localSolved, localSubmitted).run();
    return json({ ok: true });
  }

  // 1c) Instant Mode Live Batch Answers
  if (event === 'instant_batch') {
    if (subject === 'home') return json({ ok: false }, 400);
    const kid = cleanId(body.kid, 80);
    if (!kid) return json({ error: 'Missing kid' }, 400);
    const title = cleanText(body.title || '', 120);
    const items = Array.isArray(body.items) ? body.items.slice(0, 100) : [];
    if (!items.length) return json({ ok: true });

    let okCnt = 0;
    const stmts = [];
    for (const it of items) {
      const qi = Math.floor(Number(it && it.i));
      if (!Number.isFinite(qi) || qi < 0 || qi > 500) continue;
      const isOk = !!(it && it.ok);
      if (isOk) okCnt++;
      stmts.push(
        env.STATS_DB.prepare(
          'INSERT INTO question_stats (subject, kid, q_idx, attempts, wrong_count) VALUES (?, ?, ?, 1, ?) ON CONFLICT(subject, kid, q_idx) DO UPDATE SET attempts = attempts + 1, wrong_count = wrong_count + excluded.wrong_count'
        ).bind(subject, kid, qi, isOk ? 0 : 1)
      );
    }
    const cnt = stmts.length;
    if (!cnt) return json({ ok: true });
    const uid = cleanId(body.uid);
    if (uid) {
      stmts.push(
        env.STATS_DB.prepare('UPDATE unique_users SET solved_qs = solved_qs + ?, hist_instant_qs = hist_instant_qs + ? WHERE uid = ?').bind(cnt, cnt, uid)
      );
    }
    stmts.unshift(
      env.STATS_DB.prepare(
        'INSERT INTO test_stats (subject, kid, title, starts, sum_correct, sum_total) VALUES (?, ?, ?, 1, ?, ?) ON CONFLICT(subject, kid) DO UPDATE SET sum_correct = sum_correct + excluded.sum_correct, sum_total = sum_total + excluded.sum_total, title = CASE WHEN excluded.title != \'\' THEN excluded.title ELSE title END'
      ).bind(subject, kid, title, okCnt, cnt),
      env.STATS_DB.prepare(
        'INSERT INTO daily_stats (day, subject, visits, submissions, answers) VALUES (?, ?, 0, 0, ?) ON CONFLICT(day, subject) DO UPDATE SET answers = answers + excluded.answers'
      ).bind(day, subject, cnt),
      env.STATS_DB.prepare("INSERT INTO counters (key, value) VALUES ('total_answers', ?) ON CONFLICT(key) DO UPDATE SET value = value + excluded.value").bind(cnt),
      env.STATS_DB.prepare('INSERT INTO counters (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = value + excluded.value').bind('subj_answers_' + subject, cnt)
    );
    for (let i = 0; i < stmts.length; i += 45) {
      await env.STATS_DB.batch(stmts.slice(i, i + 45));
    }
    return json({ ok: true, count: cnt });
  }

  // 1d) Question Flag event
  if (event === 'flag') {
    if (subject === 'home') return json({ ok: false }, 400);
    const kid = cleanId(body.kid, 80);
    const qi = Math.floor(Number(body.qIdx));
    if (!kid || !Number.isFinite(qi) || qi < 0 || qi > 500) return json({ error: 'Invalid flag' }, 400);
    await env.STATS_DB.batch([
      env.STATS_DB.prepare(
        'INSERT INTO question_stats (subject, kid, q_idx, attempts, wrong_count, flag_count) VALUES (?, ?, ?, 0, 0, 1) ON CONFLICT(subject, kid, q_idx) DO UPDATE SET flag_count = flag_count + 1'
      ).bind(subject, kid, qi),
      env.STATS_DB.prepare(
        "INSERT INTO feature_clicks (day, subject, feature, clicks) VALUES (?, ?, 'flag_question', 1) ON CONFLICT(day, subject, feature) DO UPDATE SET clicks = clicks + 1"
      ).bind(day, subject)
    ]);
    return json({ ok: true });
  }

  // 1e) Silent Client Error Radar
  if (event === 'client_error') {
    const kind = cleanId(body.kind || 'js', 24).toLowerCase();
    const message = cleanText(body.message || '', 220);
    if (!message) return json({ ok: false }, 400);
    const source = cleanText(body.source || '', 160);
    const device = body.device === 'mobile' ? 'mobile' : (body.device === 'desktop' ? 'desktop' : '');
    const browser = cleanText(body.browser || '', 32);
    await env.STATS_DB.batch([
      env.STATS_DB.prepare(
        'INSERT INTO client_errors (ts, subject, kind, message, source, device, browser) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).bind(now, subject, kind, message, source, device, browser),
      env.STATS_DB.prepare(
        'DELETE FROM client_errors WHERE id NOT IN (SELECT id FROM client_errors ORDER BY id DESC LIMIT 100)'
      )
    ]);
    return json({ ok: true });
  }

  // 1f) Admin Clear Client Errors
  if (event === 'clear_errors') {
    if (!isAdminAuthorized(request, env)) return json({ error: 'Unauthorized' }, 401);
    await env.STATS_DB.prepare('DELETE FROM client_errors').run();
    return json({ ok: true });
  }

  // 1g) Real Page Speed Telemetry
  if (event === 'perf') {
    const loadMs = Math.floor(Number(body.loadMs) || 0);
    const domMs = Math.floor(Number(body.domMs) || 0);
    if (loadMs <= 0 || loadMs > 60000) return json({ ok: false }, 400);
    const safeDom = domMs > 0 && domMs <= 60000 ? domMs : loadMs;
    const device = body.device === 'mobile' ? 'mobile' : 'desktop';
    await env.STATS_DB.prepare(
      'INSERT INTO perf_stats (day, subject, device, samples, sum_load_ms, sum_dom_ms) VALUES (?, ?, ?, 1, ?, ?) ON CONFLICT(day, subject, device) DO UPDATE SET samples = samples + 1, sum_load_ms = sum_load_ms + excluded.sum_load_ms, sum_dom_ms = sum_dom_ms + excluded.sum_dom_ms'
    ).bind(day, subject, device, loadMs, safeDom).run();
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
    const uid = cleanId(body.uid);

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
    if (uid) {
      stmts.push(
        env.STATS_DB.prepare(
          'UPDATE unique_users SET solved_qs = solved_qs + ?, submitted_tests = submitted_tests + 1, hist_exam_qs = hist_exam_qs + ? WHERE uid = ?'
        ).bind(answeredCount, answeredCount, uid)
      );
    }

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

  // 3) Feature / Button Click event (supports single click OR batched clicks map!)
  if (event === 'click') {
    const feature = cleanId(body.feature, 48).toLowerCase();
    if (!feature) return json({ error: 'Missing feature' }, 400);
    await env.STATS_DB.prepare(
      'INSERT INTO feature_clicks (day, subject, feature, clicks) VALUES (?, ?, ?, 1) ON CONFLICT(day, subject, feature) DO UPDATE SET clicks = clicks + 1'
    ).bind(day, subject, feature).run();
    return json({ ok: true });
  }

  if (event === 'click_batch') {
    const clicks = body.clicks && typeof body.clicks === 'object' ? body.clicks : null;
    const flags = Array.isArray(body.flags) ? body.flags.slice(0, 20) : [];
    const cStmts = [];
    if (clicks) {
      for (const [featRaw, cntRaw] of Object.entries(clicks).slice(0, 30)) {
        const feat = cleanId(featRaw, 48).toLowerCase();
        const cnt = Math.max(1, Math.min(50, Math.floor(Number(cntRaw) || 0)));
        if (!feat || !cnt) continue;
        cStmts.push(
          env.STATS_DB.prepare(
            'INSERT INTO feature_clicks (day, subject, feature, clicks) VALUES (?, ?, ?, ?) ON CONFLICT(day, subject, feature) DO UPDATE SET clicks = clicks + excluded.clicks'
          ).bind(day, subject, feat, cnt)
        );
      }
    }
    if (subject !== 'home' && flags.length) {
      for (const fl of flags) {
        const fKid = cleanId(fl && fl.kid, 80);
        const fQi = Math.floor(Number(fl && fl.qIdx));
        if (!fKid || !Number.isFinite(fQi) || fQi < 0 || fQi > 500) continue;
        cStmts.push(
          env.STATS_DB.prepare(
            'INSERT INTO question_stats (subject, kid, q_idx, attempts, wrong_count, flag_count) VALUES (?, ?, ?, 0, 0, 1) ON CONFLICT(subject, kid, q_idx) DO UPDATE SET flag_count = flag_count + 1'
          ).bind(subject, fKid, fQi)
        );
      }
      cStmts.push(
        env.STATS_DB.prepare(
          "INSERT INTO feature_clicks (day, subject, feature, clicks) VALUES (?, ?, 'flag_question', ?) ON CONFLICT(day, subject, feature) DO UPDATE SET clicks = clicks + excluded.clicks"
        ).bind(day, subject, flags.length)
      );
    }
    if (cStmts.length) await env.STATS_DB.batch(cStmts);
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
  const offlineReady = body.offlineReady === true ? 1 : 0;
  const os = cleanText(body.os || '', 32);
  const browser = cleanText(body.browser || '', 32);
  const screenTier = cleanText(body.screenTier || '', 24);
  const lastSubject = body.lastSubject && SUBJECT_LIST.includes(cleanSubject(body.lastSubject)) ? cleanSubject(body.lastSubject) : (subject !== 'home' ? subject : '');
  const lastTest = cleanText(body.lastTest || '', 120);

  // Server-side 3-minute anti-spam cooldown for site/subject sessions
  let allowSiteVisit = body.isNewSiteVisit === true;
  let allowSubjectVisit = body.isNewSubjectVisit === true && subject !== 'home';
  if (allowSiteVisit || allowSubjectVisit) {
    const cooldownSince = now - VISIT_COOLDOWN_MS;
    const recentRows = await env.STATS_DB.prepare(
      'SELECT subject, MAX(last_seen) AS ls FROM active_sessions WHERE uid = ? AND last_seen >= ? GROUP BY subject'
    ).bind(uid, cooldownSince).all().catch(() => ({ results: [] }));
    const rows = (recentRows && recentRows.results) || [];
    if (allowSiteVisit && rows.length > 0) allowSiteVisit = false;
    if (allowSubjectVisit && rows.some((r) => r.subject === subject)) allowSubjectVisit = false;
  }

  const addVisit = (allowSiteVisit || allowSubjectVisit) ? 1 : 0;
  const stmts = [
    env.STATS_DB.prepare(
      `INSERT INTO unique_users (uid, first_seen, first_visit_at, last_seen, last_day, days_active, visit_count, device, theme, answer_mode, is_pwa, os, browser, screen_tier, offline_ready, last_subject, last_test)
       VALUES (?, ?, ?, ?, ?, 1, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(uid) DO UPDATE SET
         last_seen = excluded.last_seen,
         days_active = CASE WHEN unique_users.last_day IS NULL OR unique_users.last_day != excluded.last_day THEN unique_users.days_active + 1 ELSE unique_users.days_active END,
         visit_count = unique_users.visit_count + ?,
         last_day = excluded.last_day,
         device = CASE WHEN excluded.device != '' THEN excluded.device ELSE unique_users.device END,
         theme = CASE WHEN excluded.theme != '' THEN excluded.theme ELSE unique_users.theme END,
         answer_mode = CASE WHEN excluded.answer_mode != '' THEN excluded.answer_mode ELSE unique_users.answer_mode END,
         is_pwa = MAX(unique_users.is_pwa, excluded.is_pwa),
         os = CASE WHEN excluded.os != '' THEN excluded.os ELSE unique_users.os END,
         browser = CASE WHEN excluded.browser != '' THEN excluded.browser ELSE unique_users.browser END,
         screen_tier = CASE WHEN excluded.screen_tier != '' THEN excluded.screen_tier ELSE unique_users.screen_tier END,
         offline_ready = MAX(unique_users.offline_ready, excluded.offline_ready),
         last_subject = CASE WHEN excluded.last_subject != '' THEN excluded.last_subject ELSE unique_users.last_subject END,
         last_test = CASE WHEN excluded.last_test != '' THEN excluded.last_test ELSE unique_users.last_test END`
    ).bind(uid, now, now, now, day, device, theme, answerMode, isPwa, os, browser, screenTier, offlineReady, lastSubject, lastTest, addVisit),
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
  if (allowSiteVisit) {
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

  if (allowSubjectVisit) {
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

  // Also flush any bundled clicks, flags, and page-speed perf inside ping (zero extra requests!)
  if (body.clicks && typeof body.clicks === 'object') {
    for (const [featRaw, cntRaw] of Object.entries(body.clicks).slice(0, 25)) {
      const feat = cleanId(featRaw, 48).toLowerCase();
      const cnt = Math.max(1, Math.min(50, Math.floor(Number(cntRaw) || 0)));
      if (!feat || !cnt) continue;
      stmts.push(
        env.STATS_DB.prepare(
          'INSERT INTO feature_clicks (day, subject, feature, clicks) VALUES (?, ?, ?, ?) ON CONFLICT(day, subject, feature) DO UPDATE SET clicks = clicks + excluded.clicks'
        ).bind(day, subject, feat, cnt)
      );
    }
  }

  if (subject !== 'home' && Array.isArray(body.flags) && body.flags.length) {
    let validFlags = 0;
    for (const fl of body.flags.slice(0, 15)) {
      const fKid = cleanId(fl && fl.kid, 80);
      const fQi = Math.floor(Number(fl && fl.qIdx));
      if (!fKid || !Number.isFinite(fQi) || fQi < 0 || fQi > 500) continue;
      validFlags++;
      stmts.push(
        env.STATS_DB.prepare(
          'INSERT INTO question_stats (subject, kid, q_idx, attempts, wrong_count, flag_count) VALUES (?, ?, ?, 0, 0, 1) ON CONFLICT(subject, kid, q_idx) DO UPDATE SET flag_count = flag_count + 1'
        ).bind(subject, fKid, fQi)
      );
    }
    if (validFlags > 0) {
      stmts.push(
        env.STATS_DB.prepare(
          "INSERT INTO feature_clicks (day, subject, feature, clicks) VALUES (?, ?, 'flag_question', ?) ON CONFLICT(day, subject, feature) DO UPDATE SET clicks = clicks + excluded.clicks"
        ).bind(day, subject, validFlags)
      );
    }
  }

  if (body.perf && typeof body.perf === 'object') {
    const pLoad = Math.floor(Number(body.perf.loadMs) || 0);
    const pDom = Math.floor(Number(body.perf.domMs) || 0);
    if (pLoad > 0 && pLoad <= 60000) {
      const safeDom = pDom > 0 && pDom <= 60000 ? pDom : pLoad;
      const pDev = device === 'mobile' ? 'mobile' : 'desktop';
      stmts.push(
        env.STATS_DB.prepare(
          'INSERT INTO perf_stats (day, subject, device, samples, sum_load_ms, sum_dom_ms) VALUES (?, ?, ?, 1, ?, ?) ON CONFLICT(day, subject, device) DO UPDATE SET samples = samples + 1, sum_load_ms = sum_load_ms + excluded.sum_load_ms, sum_dom_ms = sum_dom_ms + excluded.sum_dom_ms'
        ).bind(day, subject, pDev, pLoad, safeDom)
      );
    }
  }

  for (let i = 0; i < stmts.length; i += 45) {
    await env.STATS_DB.batch(stmts.slice(i, i + 45));
  }
  const pub = await readPublicStats(env.STATS_DB, now, true);
  return json({
    onlineTotal: pub.onlineTotal,
    onlineBySubject: pub.onlineBySubject,
    totalVisits: pub.totalVisits,
    subjectVisits: pub.subjectVisits,
    alerts: pub.alerts,
    serverNow: pub.serverNow
  });
}
