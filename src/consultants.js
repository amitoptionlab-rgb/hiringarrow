import express from 'express';
import rateLimit from 'express-rate-limit';
import { q, tx, HttpError } from './db.js';
import multer from 'multer';
import { parseJd, scoreCandidate, hasTerm } from './lib/jd.js';
import { buildSourcing, buildStrings, defaultModes, isGeneral, searchPeople, searchGithub, headlineOf, learnedQueries, similarQueries, bestFirst, weakReason } from './lib/sourcing.js';
import { config } from './config.js';
import { askLlm } from './ai.js';
import { JD_PROMPT, stripContacts, mergeAi } from './lib/jd-ai.js';
import { JUDGE_PROMPT, judgeInput, applyVerdicts } from './lib/judge.js';
import { shortlist } from './shortlist.js';
import { DEEP_PROMPT, deepInput, applyDeep } from './lib/deep.js';
import { jdKey, cacheGet, cachePut } from './lib/ai-usage.js';
import { parseResume } from './lib/resume-parse.js';

// Consultant profiles: add/edit your own, search public ones across tenants.
// Mounted by api.js AFTER its auth middleware, so req.user = { uid, tid, role } is always set.
export const consultants = express.Router();
consultants.use('/shortlist', shortlist);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const AUTH = ['USC', 'GC', 'GC-EAD', 'H1B', 'H4-EAD', 'OPT', 'CPT', 'TN', 'Other'];
const ENGAGE = ['C2C', 'W2', '1099'];
const STATUS = ['available', 'placed', 'inactive'];
const VIS = ['public', 'private'];
const MAX_PER_TENANT = 5000;

const tid = (req) => req.user.tid;
const bad = (m) => { throw new HttpError(400, m); };
const uuid = (v) => (UUID.test(v || '') ? v : bad('Invalid id.'));
const txt = (v, max) => String(v ?? '').trim().slice(0, max) || null;
const csv = (v, max, len) => [...new Set((Array.isArray(v) ? v : String(v ?? '').split(/[,;|]/)).map((x) => String(x).trim().toLowerCase().slice(0, len)).filter(Boolean))].slice(0, max);
const num = (v, lo, hi, label) => { if (v === '' || v == null) return null; const n = Number(v); if (!Number.isFinite(n) || n < lo || n > hi) bad(`${label} must be a number between ${lo} and ${hi}.`); return n; };
const bool = (v) => v === true || v === 'true';
const authOf = (v) => AUTH.find((a) => a.toLowerCase() === String(v).trim().toLowerCase());
const okDate = (v) => { if (!/^\d{4}-\d{2}-\d{2}$/.test(v || '')) return false; const d = new Date(`${v}T00:00:00Z`); return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v; };
const maskName = (n) => { const p = String(n).trim().split(/\s+/); return p.length > 1 ? `${p[0]} ${p[p.length - 1][0].toUpperCase()}.` : p[0]; };
const redact = (s) => (s == null ? null : String(s).replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[email hidden]').replace(/\+?\d[\d\s().-]{8,}\d/g, '[phone hidden]'));
const limiter = (limit, windowMs, message) => rateLimit({ windowMs, limit, standardHeaders: true, legacyHeaders: false, keyGenerator: (req) => req.user.tid, message: { error: message } });
const searchLimiter = limiter(120, 10 * 60 * 1000, 'Too many searches. Try again in a few minutes.');
const viewLimiter = limiter(300, 60 * 60 * 1000, 'Too many profile views. Try again later.');
// Other tenants' profiles are only visible to approved (active) accounts: stops throw-away signups from scraping.
// A post disappears for a company that reported it, and for everyone else once three companies have. Its owner still sees it.
const notReported = (col, me) => `NOT EXISTS (SELECT 1 FROM feed_social_marks r WHERE r.${col} = f.id AND r.kind = 'report' AND r.tenant_id = ${me})
  AND (SELECT count(DISTINCT r.tenant_id) FROM feed_social_marks r WHERE r.${col} = f.id AND r.kind = 'report') < 3`;
const canSeeOthers = async (req) => (await q('SELECT status FROM tenants WHERE id = $1', [tid(req)])).rows[0]?.status === 'active';

function clean(b, create) {
  const o = {}, has = (k) => b[k] !== undefined;
  if (create || has('full_name')) o.full_name = txt(b.full_name, 120) || bad('Name is required.');
  if (create || has('title')) o.title = txt(b.title, 150) || bad('Job title is required.');
  if (has('skills')) o.skills = csv(b.skills, 30, 40);
  if (has('experience_yrs')) o.experience_yrs = num(b.experience_yrs, 0, 60, 'Experience');
  if (has('work_auth')) { const v = txt(b.work_auth, 20); o.work_auth = v ? (authOf(v) || bad(`Work authorization must be one of: ${AUTH.join(', ')}.`)) : null; }
  if (has('engagement')) { o.engagement = csv(b.engagement, 3, 6).map((x) => x.toUpperCase()); if (o.engagement.some((x) => !ENGAGE.includes(x))) bad('Engagement must be C2C, W2 or 1099.'); }
  if (has('rate_usd_hr')) o.rate_usd_hr = num(b.rate_usd_hr, 0, 1000, 'Rate');
  if (has('city')) o.city = txt(b.city, 60);
  if (has('state')) o.state = txt(b.state, 60);
  if (has('country')) o.country = (txt(b.country, 2) || 'US').toUpperCase();
  if (has('relocate')) o.relocate = bool(b.relocate);
  if (has('remote_ok')) o.remote_ok = bool(b.remote_ok);
  if (has('available_from')) { const v = txt(b.available_from, 10); if (v && !okDate(v)) bad('Available-from must be a real date, YYYY-MM-DD.'); o.available_from = v; }
  if (has('status')) o.status = STATUS.includes(b.status) ? b.status : bad('Invalid status.');
  if (has('visibility')) o.visibility = VIS.includes(b.visibility) ? b.visibility : bad('Invalid visibility.');
  if (has('contact_email')) { const v = txt(b.contact_email, 200); if (v && !/^\S+@\S+\.\S+$/.test(v)) bad('Contact email looks invalid.'); o.contact_email = v; }
  if (has('contact_phone')) o.contact_phone = txt(b.contact_phone, 30);
  if (has('resume_text')) o.resume_text = txt(b.resume_text, 100000);
  return o;
}

const MINE_COLS = `id, full_name, title, skills, experience_yrs, work_auth, engagement, rate_usd_hr, city, state, country, relocate, remote_ok,
  available_from, status, visibility, contact_email, contact_phone, (resume_text IS NOT NULL) AS has_resume, EXISTS (SELECT 1 FROM consultant_resumes r WHERE r.consultant_id = consultants.id) AS has_file, created_at, updated_at`;
const PUBLIC_COLS = `c.id, c.full_name, c.title, c.skills, c.experience_yrs, c.work_auth, c.engagement, c.rate_usd_hr, c.city, c.state, c.country,
  c.relocate, c.remote_ok, c.available_from, c.status, c.updated_at, (c.tenant_id = $1) AS mine`;
const view = (r) => (r.mine ? r : { ...r, full_name: maskName(r.full_name) });

// ---------- search (own profiles + other tenants' public, available ones) ----------
const zipCache = new Map();
consultants.get('/zip/:zip', searchLimiter, async (req, res) => {
  const z = String(req.params.zip || '').trim();
  if (!/^\d{5}$/.test(z)) return res.status(400).json({ error: 'ZIP must be 5 digits.' });
  if (zipCache.has(z)) return res.json(zipCache.get(z));
  try {
    const r = await fetch('https://api.zippopotam.us/us/' + z, { signal: AbortSignal.timeout(4000) });
    if (r.status === 404) return res.status(404).json({ error: 'ZIP not found.' });
    if (!r.ok) return res.status(502).json({ error: 'ZIP lookup failed.' });
    const d = await r.json();
    const p = d.places && d.places[0];
    if (!p) return res.status(404).json({ error: 'ZIP not found.' });
    const out = { city: p['place name'], state: p['state abbreviation'] };
    zipCache.set(z, out);
    return res.json(out);
  } catch (_) {
    return res.status(502).json({ error: 'ZIP lookup failed.' });
  }
});

consultants.get('/search', searchLimiter, async (req, res) => {
  const others = await canSeeOthers(req);
  const p = [tid(req)];
  const add = (v) => { p.push(v); return `$${p.length}`; };
  let where = others ? `(c.tenant_id = $1 OR (c.visibility = 'public' AND c.status = 'available'))` : 'c.tenant_id = $1';
  let score = '0';
  const qs = String(req.query.q || '').trim().slice(0, 200);
  if (qs) { const n = add(qs); where += ` AND c.search_doc @@ websearch_to_tsquery('simple', ${n})`; score = `ts_rank(c.search_doc, websearch_to_tsquery('simple', ${n}))`; }
  const sk = csv(req.query.skills, 10, 40);
  if (sk.length) where += ` AND c.skills @> ${add(sk)}::text[]`;
  const wa = csv(req.query.work_auth, 9, 10).map(authOf).filter(Boolean);
  if (wa.length) where += ` AND c.work_auth = ANY(${add(wa)}::text[])`;
  const en = csv(req.query.engagement, 3, 6).map((x) => x.toUpperCase()).filter((x) => ENGAGE.includes(x));
  if (en.length) where += ` AND c.engagement && ${add(en)}::text[]`;
  const st = txt(req.query.state, 60);
  if (st) where += ` AND lower(c.state) = ${add(st.toLowerCase())}`;
  const mr = num(req.query.max_rate, 0, 1000, 'max_rate');
  if (mr !== null) where += ` AND c.rate_usd_hr <= ${add(mr)}`;
  if (req.query.relocate === 'true') where += ' AND c.relocate';
  if (req.query.remote === 'true') where += ' AND c.remote_ok';
  const ab = txt(req.query.available_before, 10);
  if (ab && okDate(ab)) where += ` AND (c.available_from IS NULL OR c.available_from <= ${add(ab)}::date)`;

  const page = Math.max(1, Math.floor(+req.query.page || 1)), size = 25;
  const { rows } = await q(`SELECT ${PUBLIC_COLS}, ${score} AS score FROM consultants c WHERE ${where} ORDER BY score DESC, c.updated_at DESC LIMIT ${size} OFFSET ${(page - 1) * size}`, p);
  const { rows: [{ total }] } = await q(`SELECT count(*)::int AS total FROM consultants c WHERE ${where}`, p);
  res.json({ rows: rows.map(({ score: _s, ...r }) => view(r)), total, page, size, searched_others: others });
});

// ---------- JD match: score available profiles against the JD (skill tags + resume text) ----------
// Built-in skills dictionary (canonical -> aliases). Extend freely; all lowercase.
const SKILLS = {
  'java': [], 'javascript': ['js'], 'typescript': [], 'python': [], 'sql': [], 'pl/sql': ['plsql'], 't-sql': ['tsql'],
  'c#': ['csharp'], 'c++': ['cpp'], '.net': ['dotnet'], 'asp.net': [], 'golang': [], 'php': [], 'ruby': [], 'scala': [],
  'kotlin': [], 'swift': [], 'rust': [], 'perl': [], 'bash': [], 'sas': [], 'matlab': [], 'cobol': [],
  'spring boot': ['springboot'], 'spring': [], 'hibernate': [], 'react': ['reactjs', 'react.js'], 'angular': ['angularjs'],
  'vue': ['vue.js', 'vuejs'], 'node.js': ['nodejs'], 'django': [], 'flask': [], 'fastapi': [], 'jquery': [], 'html': [], 'css': [],
  'rest api': ['restful', 'restful api', 'rest apis'], 'graphql': [], 'microservices': [], 'junit': [], 'selenium': [], 'cypress': [],
  'aws': [], 'azure': [], 'gcp': ['google cloud'], 'kubernetes': ['k8s'], 'docker': [], 'terraform': [], 'ansible': [],
  'jenkins': [], 'ci/cd': [], 'git': [], 'github actions': [], 'linux': [], 'devops': [],
  'kafka': [], 'spark': ['apache spark', 'pyspark'], 'hadoop': [], 'hive': [], 'airflow': [], 'snowflake': [], 'databricks': [],
  'redshift': [], 'bigquery': [], 'dbt': [], 'etl': [], 'informatica': [], 'talend': [], 'ssis': [], 'ssrs': [],
  'mongodb': [], 'postgresql': ['postgres'], 'mysql': [], 'oracle': [], 'sql server': [], 'dynamodb': [], 'redis': [],
  'elasticsearch': [], 'cassandra': [], 'nosql': [], 'data warehouse': [], 'data modeling': [],
  'tableau': [], 'power bi': ['powerbi'], 'looker': [], 'thoughtspot': [], 'qlik': [], 'excel': [],
  'pandas': [], 'numpy': [], 'scikit-learn': [], 'tensorflow': [], 'pytorch': [], 'machine learning': [], 'deep learning': [],
  'nlp': [], 'statistics': [], 'a/b testing': ['experimentation'], 'forecasting': [],
  'salesforce': [], 'sap': [], 'servicenow': [], 'workday': [], 'peoplesoft': [], 'sharepoint': [], 'mulesoft': [],
  'power apps': [], 'power automate': [], 'jira': [], 'agile': [], 'scrum': [],
  'testng': [], 'postman': [], 'manual testing': [], 'automation testing': [], 'performance testing': [], 'jmeter': [],
  'ios': [], 'android': [], 'flutter': [], 'react native': [], 'hl7': [], 'fhir': [], 'cerner': [], 'tibco': [], 'websphere': [], 'weblogic': [],
};
Object.assign(SKILLS, {
  'requirements gathering': ['requirement gathering', 'requirements analysis', 'requirements elicitation'],
  'user stories': [], 'acceptance criteria': [], 'backlog management': ['product backlog'], 'uat': ['user acceptance testing'],
  'business process analysis': ['business process', 'process mapping'], 'stakeholder management': [], 'gap analysis': [],
  'data mapping': [], 'data quality': [], 'data analysis': [], 'data visualization': ['data visualisation'],
  'power platform': [], 'data lakehouse': ['lakehouse'], 'confluence': [], 'visio': [], 'bpmn': [], 'sdlc': [], 'kanban': [],
  'project management': [], 'ecommerce': ['e-commerce'], 'rpa': [], 'uipath': [], 'api testing': [], 'wireframing': [],
});
Object.assign(SKILLS, {
  'agentic ai': ['agentic', 'ai agents', 'multi-agent', 'multi agent'], 'generative ai': ['genai', 'gen ai'],
  'llm': ['llms', 'large language model', 'large language models'], 'rag': ['retrieval augmented generation', 'retrieval-augmented generation'],
  'mcp': ['model context protocol'], 'vector database': ['vector databases', 'vector db', 'vector store', 'pinecone', 'pgvector'],
  'embeddings': ['embedding'], 'semantic search': [], 'langchain': [], 'langgraph': [], 'prompt engineering': [], 'mlops': ['llmops'],
  'cloud-native': ['cloud native'], 'event-driven': ['event driven'], 'api design': ['api-first', 'api first'],
});
const SKILL_ALIAS = new Map(Object.entries(SKILLS).flatMap(([k, al]) => al.map((a) => [a, k])));
const TITLES = ['business analyst', 'product owner', 'data analyst', 'data scientist', 'data engineer', 'data architect', 'software engineer',
  'java developer', 'python developer', 'full stack developer', 'devops engineer', 'cloud engineer', 'qa engineer', 'project manager',
  'program manager', 'scrum master', 'solutions architect', 'systems analyst', 'analytics consultant', 'bi developer', 'etl developer',
  'salesforce developer', 'tableau developer', 'power bi developer', 'technical lead'];

consultants.post('/match', searchLimiter, async (req, res) => {
  const others = await canSeeOthers(req);
  const p = [tid(req)];
  const add = (v) => { p.push(v); return `$${p.length}`; };
  const base = others ? `(c.tenant_id = $1 OR c.visibility = 'public')` : 'c.tenant_id = $1';
  const b = req.body || {};

  const raw = String(b.jd || '').slice(0, 20000);
  // Skills already used on visible, available profiles count too, beyond the built-in dictionary.
  const known = raw ? (await q(`SELECT DISTINCT s FROM consultants c, unnest(c.skills) s WHERE ${base} AND c.status = 'available' AND length(s) > 1 LIMIT 5000`, p)).rows.map((r) => r.s) : [];
  let jd = parseJd(raw, SKILLS, known, TITLES);
  let dict = SKILLS;
  let readBy = config.ai.baseUrl ? 'rules' : 'rules-no-ai';
  if (raw && config.ai.baseUrl) {
    try {
      const text = stripContacts(raw), key = jdKey(config.ai.model, JD_PROMPT, text);
      const saved = await cacheGet(tid(req), key);
      const out = saved || await askLlm(JD_PROMPT, text, { tenantId: tid(req), feature: 'jd' });
      const ai = mergeAi(jd, out, SKILLS);
      if (ai) {
        ({ jd, dict } = ai); readBy = 'ai';
        if (!saved) await cachePut(tid(req), key, out).catch((e) => console.warn('[jd] not cached:', e.message));
      }
    } catch (e) {
      if (e.reason) readBy = `rules-${e.reason}`;
      console.warn('[jd] AI could not read the JD, using rules:', e.message);
    }
  }
  jd.read_by = readBy;
  const typed = csv(b.skills, 30, 40);
  if (typed.length) { jd.must = [...new Set(typed.map((s) => SKILL_ALIAS.get(s) || s))]; jd.nice = []; }
  jd.must = jd.must.slice(0, 30);
  jd.nice = jd.nice.slice(0, 30 - jd.must.length);
  const sk = [...jd.must, ...jd.nice];
  if (!sk.length) return res.json({ skills_used: [], rows: [], jd });

  const terms = sk.flatMap((k) => [k, ...(dict[k] || [])]);
  const sn = add(terms);
  const tq = add(terms.map((t) => `"${t.replace(/"/g, '')}"`).join(' or '));
  // Wide net here (tags OR resume text); scoreCandidate() below does the exact matching.
  let where = `${base} AND c.status = 'available' AND (c.skills && ${sn}::text[] OR c.search_doc @@ websearch_to_tsquery('simple', ${tq}))`;
  const wa = csv(b.work_auth, 9, 10).map(authOf).filter(Boolean);
  if (wa.length) where += ` AND c.work_auth = ANY(${add(wa)}::text[])`;
  const en = csv(b.engagement, 3, 6).map((x) => x.toUpperCase()).filter((x) => ENGAGE.includes(x));
  if (en.length) where += ` AND c.engagement && ${add(en)}::text[]`;
  const st = txt(b.state, 60);
  if (st) where += bool(b.onsite)
    ? ` AND lower(c.state) = ${add(st.toLowerCase())}`
    : ` AND (lower(c.state) = ${add(st.toLowerCase())} OR c.remote_ok OR c.relocate)`;
  const cn = txt(b.city, 60);
  if (cn) { const cp = add(cn.toLowerCase()); where += bool(b.onsite) ? ` AND lower(c.city) = ${cp}` : ` AND (lower(c.city) = ${cp} OR c.remote_ok OR c.relocate)`; }
  const me = num(b.min_exp, 0, 60, 'min_exp');
  if (me !== null) where += ` AND c.experience_yrs >= ${add(me)}`;
  if (bool(b.remote)) where += ' AND c.remote_ok';
  const av = txt(b.available_by, 10);
  if (av && okDate(av)) where += ` AND (c.available_from IS NULL OR c.available_from <= ${add(av)}::date)`;
  const mr = num(b.max_rate, 0, 1000, 'max_rate');
  if (mr !== null) where += ` AND c.rate_usd_hr <= ${add(mr)}`;
  if (bool(b.relocate)) where += ' AND c.relocate';
  if (bool(b.has_resume)) where += ' AND (c.resume_text IS NOT NULL OR EXISTS (SELECT 1 FROM consultant_resumes r WHERE r.consultant_id = c.id))';
  const mm = num(b.min_match, 0, 100, 'min_match');

  const CAP = 500;
  const { rows } = await q(
    `SELECT ${PUBLIC_COLS}, left(c.resume_text, 30000) AS resume_text
     FROM consultants c WHERE ${where}
     ORDER BY (SELECT count(*) FROM unnest(c.skills) s WHERE s = ANY(${sn}::text[])) DESC, c.updated_at DESC LIMIT ${CAP}`, p);
  let scored = rows.map(({ resume_text, ...r }) => {
    const x = scoreCandidate({ ...r, resume_text }, jd, dict);
    return { ...r, ...x, matched: x.matched_skills.length };
  }).filter((r) => r.matched && (!mm || r.matched * 100 >= mm * sk.length));
  const n = (v, empty) => (v == null ? empty : Number(v));
  const SORTS = {
    best: (x, y) => y.score - x.score,
    rate_low: (x, y) => n(x.rate_usd_hr, 1e9) - n(y.rate_usd_hr, 1e9) || y.score - x.score,
    exp_high: (x, y) => n(y.experience_yrs, -1) - n(x.experience_yrs, -1) || y.score - x.score,
    available_soon: (x, y) => n(x.available_from && +new Date(x.available_from), 0) - n(y.available_from && +new Date(y.available_from), 0) || y.score - x.score,
  };
  scored = scored.sort(Object.hasOwn(SORTS, b.sort) ? SORTS[b.sort] : SORTS.best).slice(0, 25);
  res.json({ skills_used: sk, jd, titles_found: jd.titles, capped: rows.length === CAP, skill_aliases: Object.fromEntries(sk.map((s) => [s, Object.hasOwn(dict, s) ? dict[s] : []])), rows: scored.map(view) });
});

// ---------- profiles outside our database ----------
// Live API calls can cost money, so they need an approved account and have a tighter limit.
const sourceLimiter = limiter(20, 60 * 60 * 1000, 'Too many outside searches. Try again in an hour.');
// Strings only: no outside search, so it can run on every button click.
consultants.post('/strings', async (req, res) => {
  const b = req.body || {};
  if (b.defaults) return res.json({ modes: defaultModes(b) });
  res.json({ strings: buildStrings(b).strings });
});

// One pasted profile against the job, skill by skill. The text is sent to the AI without emails and phones, and is not saved.
const deepLimiter = limiter(30, 60 * 60 * 1000, 'Too many deep checks. Try again in an hour.');
consultants.post('/source/deep', deepLimiter, async (req, res) => {
  const b = req.body || {};
  if (!(await canSeeOthers(req))) throw new HttpError(403, 'Deep check needs an approved account.');
  if (!config.ai.baseUrl) bad('AI is not set up, so Deep check is off.');
  const profile = stripContacts(b.profile).trim();
  if (profile.length < 200) bad('Paste more of the profile: the About and Experience sections.');
  const job = { title: txt(b.title, 80) || '', skills: csv(b.skills, 8, 40), anyOne: csv(b.anyOne, 8, 40), nice: csv(b.nice, 4, 40), minExp: Number(b.min_exp) || null };
  if (!job.skills.length && !job.anyOne.length) bad('Set at least one skill to Must or Any one.');
  let reply;
  try { reply = await askLlm(DEEP_PROMPT, deepInput(job, profile), { tenantId: tid(req), feature: 'deep' }); }
  catch (e) {
    console.warn('[deep]', e.message);
    throw new HttpError(503, /limit|budget/i.test(e.message) ? `Deep check stopped: ${e.message}.` : 'The AI did not answer. Try again.');
  }
  res.json(applyDeep(job, reply, profile));
});

// Right / Wrong on a result. Sending no mark removes it.
consultants.post('/source/feedback', async (req, res) => {
  const b = req.body || {};
  const url = txt(b.url, 300);
  if (!/^https:\/\/(www\.)?linkedin\.com\/in\/[^\s]+$/i.test(url || '')) bad('Not a LinkedIn profile link.');
  const job = (txt(b.job, 80) || '').toLowerCase();
  if (!b.mark) await q('DELETE FROM sourcing_feedback WHERE tenant_id = $1 AND url = $2 AND job = $3', [tid(req), url, job]);
  else {
    if (!['right', 'wrong'].includes(b.mark)) bad('Mark must be right or wrong.');
    await q(`INSERT INTO sourcing_feedback (tenant_id, url, job, mark, ai_verdict, via, headline) VALUES ($1, $2, $3, $4, $5, $6, $7)
      ON CONFLICT (tenant_id, url, job) DO UPDATE SET mark = excluded.mark, ai_verdict = excluded.ai_verdict, via = excluded.via, headline = excluded.headline, at = now()`,
    [tid(req), url, job, b.mark, ['strong', 'maybe', 'no'].includes(b.verdict) ? b.verdict : null, csv(b.via, 8, 40), headlineOf(txt(b.title, 300), true)]);
  }
  res.json({ stats: await feedbackStats(tid(req)) });
});

// Which live searches bring the right people.
async function feedbackStats(tenant) {
  const { rows } = await q(`SELECT v AS search, count(*) FILTER (WHERE mark = 'right')::int AS right, count(*) FILTER (WHERE mark = 'wrong')::int AS wrong
    FROM sourcing_feedback, unnest(via) AS v WHERE tenant_id = $1 GROUP BY v ORDER BY 2 DESC, 3, 1`, [tenant]);
  return rows;
}

consultants.post('/source', sourceLimiter, async (req, res) => {
  const b = req.body || {};
  const s = buildSourcing(b, SKILLS);
  const plan = buildStrings(b);
  if (!plan.strings.length) bad('Choose at least one skill.');
  const out = { strings: plan.strings, live: plan.live.map((x) => x.query), links: s.links.filter((l) => !l.label.startsWith('LinkedIn')), linkedin: null, github: null, notes: [] };
  // More of the same search (page), or people like one result (similar). Both return only people not on screen yet.
  const page = Math.min(9, Math.max(0, Math.floor(+b.page || 0)));
  const similar = b.similar && typeof b.similar === 'object' ? b.similar : null;
  const extra = !!(page || similar);
  if (await canSeeOthers(req)) {
    // Marks are extra: a problem with them (migration not run yet) must not stop the search.
    const job = (txt(b.title, 80) || '').toLowerCase();
    let marks = [], stats = [];
    try {
      ({ rows: marks } = await q('SELECT url, mark, headline FROM sourcing_feedback WHERE tenant_id = $1 AND job = $2 ORDER BY at DESC LIMIT 500', [tid(req), job]));
      stats = await feedbackStats(tid(req));
      out.stats = stats;
    } catch (e) {
      console.warn('[feedback]', e.message);
    }
    // Without a job title, marks from different jobs share one key, so nobody is hidden and nothing is learned.
    const own = job ? marks : [];
    const learned = learnedQueries(own.filter((m) => m.mark === 'right').map((m) => m.headline), plan);
    const live = similar ? similarQueries(similar, plan) : bestFirst([...plan.live, ...learned], stats);
    const skip = (Array.isArray(b.seen) ? b.seen : []).slice(0, 500).map((u) => String(u).slice(0, 300));
    await Promise.all([
      config.braveKey && searchPeople({ ...plan, live }, config.braveKey, {
        city: String(b.location || '').split(',')[0].trim(), page, skip: extra ? skip : [], secondRound: !extra,
        hide: own.filter((m) => m.mark === 'wrong').map((m) => m.url),
      })
        .then(async (r) => {
          const byUrl = new Map(marks.map((m) => [m.url, m.mark]));
          const mark = ({ more, ...x }) => ({ ...x, mark: byUrl.get(x.url) || null, weak: weakReason(x) });
          out.linkedin = r.rows; out.live = r.ran; out.notes.push(...r.notes);
          out.hidden = r.hidden.map((x) => ({ ...mark(x), mark: 'wrong' }));
          if (!r.rows.length || !config.ai.baseUrl) { out.linkedin = r.rows.map(mark); return; }
          const title = txt(b.title, 80);
          const titles = [title, ...csv(b.roles, 8, 80)].filter(Boolean).map((t) => t.toLowerCase());
          const must = csv(b.skills, 8, 40), anyOne = csv(b.anyOne, 8, 40);
          const general = [...must, ...anyOne].filter((s) => isGeneral(s, titles));
          const judged = { must: must.filter((s) => !general.includes(s)), anyOne: anyOne.filter((s) => !general.includes(s)), general, nice: csv(b.nice, 4, 40), title, minExp: Number(b.min_exp) || null };
          try {
            const verdicts = await askLlm(JUDGE_PROMPT, judgeInput(judged, r.rows), { tenantId: tid(req), feature: 'judge' });
            out.linkedin = applyVerdicts(r.rows, verdicts);
          } catch (e) {
            console.warn('[judge] AI could not check the profiles:', e.message);
            out.notes.push('AI check did not run, so these are ranked by skill words only.');
          }
          out.linkedin = out.linkedin.map(mark);
        }),
      !extra && s.queries.github && searchGithub(s.queries.github, config.githubToken)
        .then((r) => { out.github = r; }, (e) => { out.notes.push(`github: ${e.message}`); }),
    ]);
    if (!config.braveKey) out.notes.push('LinkedIn results inside the app are off (BRAVE_API_KEY not set). Use the links under each string.');
  } else out.notes.push('Results inside the app need an approved account. The links work now.');
  res.json(out);
});

// ---------- my profiles ----------
consultants.get('/mine', async (req, res) => {
  const page = Math.max(1, Math.floor(+req.query.page || 1)), size = 50;
  const { rows } = await q(`SELECT ${MINE_COLS} FROM consultants WHERE tenant_id = $1 ORDER BY updated_at DESC LIMIT ${size} OFFSET ${(page - 1) * size}`, [tid(req)]);
  const { rows: [{ total }] } = await q('SELECT count(*)::int AS total FROM consultants WHERE tenant_id = $1', [tid(req)]);
  res.json({ rows, total, page, size });
});

consultants.post('/', async (req, res) => {
  const o = clean(req.body || {}, true);
  const { rows: [n] } = await q('SELECT count(*)::int AS n FROM consultants WHERE tenant_id = $1', [tid(req)]);
  if (n.n >= MAX_PER_TENANT) throw new HttpError(403, `Profile limit reached (${MAX_PER_TENANT}).`);
  const cols = Object.keys(o);
  const { rows: [r] } = await q(
    `INSERT INTO consultants (tenant_id, created_by, ${cols.join(', ')}) VALUES ($1, $2, ${cols.map((_, i) => `$${i + 3}`).join(', ')}) RETURNING id`,
    [tid(req), req.user.uid, ...cols.map((c) => o[c])]);
  res.status(201).json({ id: r.id });
});

// ---------- hotlist feed (must stay above '/:id') ----------
const MAX_LIVE_POSTS = 5;
const postLimiter = limiter(20, 60 * 60 * 1000, 'Too many posts. Try again later.');

consultants.post('/hotlists', postLimiter, async (req, res) => {
  const b = req.body || {};
  if (!bool(b.consent)) bad('Confirm that you have permission from these consultants.');
  if (!await canSeeOthers(req)) throw new HttpError(403, 'You can post once your account is approved.');
  const title = redact(txt(b.title, 150)) || bad('Add a headline.');
  const ids = [...new Set((Array.isArray(b.ids) ? b.ids : []).map(uuid))];
  if (!ids.length || ids.length > 50) bad('Choose 1 to 50 consultants.');
  const { rows } = await q('SELECT full_name, visibility, status FROM consultants WHERE tenant_id = $1 AND id = ANY($2::uuid[])', [tid(req), ids]);
  if (rows.length !== ids.length) bad('You can only post your own consultants.');
  const blocked = rows.filter((r) => r.visibility !== 'public' || r.status !== 'available');
  if (blocked.length) bad(`Set these to public and available first: ${blocked.slice(0, 5).map((r) => r.full_name).join(', ')}${blocked.length > 5 ? '…' : ''}`);
  const { rows: [{ n }] } = await q('SELECT count(*)::int AS n FROM hotlist_posts WHERE tenant_id = $1 AND expires_at > now()', [tid(req)]);
  if (n >= MAX_LIVE_POSTS) bad(`You already have ${MAX_LIVE_POSTS} live posts. Delete one first.`);
  const { rows: [r] } = await q('INSERT INTO hotlist_posts (tenant_id, created_by, title, consultant_ids) VALUES ($1, $2, $3, $4::uuid[]) RETURNING id', [tid(req), req.user.uid, title, ids]);
  res.status(201).json({ id: r.id });
});

// Profiles are read live: one that is made private, placed or deleted leaves every post at once.
consultants.get('/hotlists', searchLimiter, async (req, res) => {
  const others = await canSeeOthers(req);
  const p = [tid(req)];
  const add = (v) => { p.push(v); return `$${p.length}`; };
  let match = '';
  const sk = csv(req.query.skills, 10, 40);
  if (sk.length) match += ` AND c.skills @> ${add(sk)}::text[]`;
  const wa = authOf(req.query.work_auth || '');
  if (wa) match += ` AND c.work_auth = ${add(wa)}`;
  const st = txt(req.query.state, 60);
  if (st) match += ` AND lower(c.state) = ${add(st.toLowerCase())}`;
  if (req.query.company) match += ` AND h.tenant_id = ${add(uuid(req.query.company))}`;
  const { rows } = await q(`SELECT h.id, h.title, h.created_at, h.expires_at, t.name AS company, h.tenant_id AS company_id,
      h.created_by AS author_id, up.full_name AS author_name, up.headline AS author_headline, up.photo AS author_photo, (h.tenant_id = $1) AS mine,
      json_agg(json_build_object('id', c.id, 'full_name', c.full_name, 'title', c.title, 'skills', c.skills, 'experience_yrs', c.experience_yrs,
        'work_auth', c.work_auth, 'city', c.city, 'state', c.state, 'remote_ok', c.remote_ok) ORDER BY c.full_name) AS people
    FROM hotlist_posts h
    JOIN tenants t ON t.id = h.tenant_id
    LEFT JOIN user_profiles up ON up.user_id = h.created_by
    JOIN consultants c ON c.id = ANY(h.consultant_ids) AND c.tenant_id = h.tenant_id AND c.visibility = 'public' AND c.status = 'available'
    WHERE h.expires_at > now() AND h.hidden_at IS NULL AND (h.tenant_id = $1${others ? ` OR (t.status = 'active' AND ${notReported('hotlist_id', '$1').replaceAll('f.id', 'h.id')})` : ''})${match}
    GROUP BY h.id, t.name, up.user_id ORDER BY h.created_at DESC LIMIT 50`, p);
  res.json({ rows: rows.map((h) => (h.mine ? h : { ...h, people: h.people.map((x) => ({ ...x, full_name: maskName(x.full_name) })) })), searched_others: others });
});

// ---------- job and update posts ----------
const MAX_LIVE_FEED = 10;
consultants.post('/feed', postLimiter, async (req, res) => {
  const b = req.body || {};
  if (!await canSeeOthers(req)) throw new HttpError(403, 'You can post once your account is approved.');
  const kind = b.kind === 'job' ? 'job' : 'update';
  const title = kind === 'job' ? redact(txt(b.title, 120)) || bad('Add the job title.') : '';
  const body = redact(txt(b.body, 2000)) || bad('Write something first.');
  const { rows: [{ n }] } = await q('SELECT count(*)::int AS n FROM feed_posts WHERE created_by = $1 AND expires_at > now()', [req.user.uid]);
  if (n >= MAX_LIVE_FEED) bad(`You already have ${MAX_LIVE_FEED} live posts. Delete one first.`);
  const { rows: [r] } = await q('INSERT INTO feed_posts (tenant_id, created_by, kind, title, body, location) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id',
    [tid(req), req.user.uid, kind, title, body, redact(txt(b.location, 80)) || '']);
  res.status(201).json({ id: r.id });
});

consultants.get('/feed', searchLimiter, async (req, res) => {
  const others = await canSeeOthers(req);
  const { rows } = await q(`SELECT f.id, f.kind, f.title, f.body, f.location, f.created_at, f.tenant_id AS company_id, t.name AS company,
      f.created_by AS author_id, up.full_name AS author_name, up.headline AS author_headline, up.photo AS author_photo,
      cp.contact_email, (f.tenant_id = $1) AS mine
    FROM feed_posts f JOIN tenants t ON t.id = f.tenant_id
    LEFT JOIN user_profiles up ON up.user_id = f.created_by
    LEFT JOIN company_profiles cp ON cp.tenant_id = f.tenant_id
    WHERE f.expires_at > now() AND f.hidden_at IS NULL AND (f.tenant_id = $1${others ? ` OR (t.status = 'active' AND ${notReported('feed_id', '$1')})` : ''})
    ORDER BY f.created_at DESC LIMIT 50`, [tid(req)]);
  res.json({ rows, searched_others: others });
});

consultants.delete('/feed/:id', async (req, res) => {
  const { rowCount } = await q('DELETE FROM feed_posts WHERE id = $1 AND tenant_id = $2', [uuid(req.params.id), tid(req)]);
  if (!rowCount) throw new HttpError(404, 'Post not found.');
  res.json({ ok: true });
});

// ---------- likes, saves, reports, comments ----------
const POST_TABLES = { feed: ['feed_posts', 'feed_id'], hotlist: ['hotlist_posts', 'hotlist_id'] };
const socialLimiter = limiter(600, 10 * 60 * 1000, 'Too many requests. Try again in a few minutes.');
const commentLimiter = limiter(60, 60 * 60 * 1000, 'Too many comments. Try again later.');

// The post behind /posts/:type/:id, only if this account is allowed to see it.
async function findPost(req) {
  const [table, col] = Object.hasOwn(POST_TABLES, req.params.type) ? POST_TABLES[req.params.type] : bad('Invalid post type.');
  const id = table === 'feed_posts' ? uuid(req.params.id) : (/^\d{1,18}$/.test(req.params.id) ? req.params.id : bad('Invalid id.'));
  const others = await canSeeOthers(req);
  const { rows: [p] } = await q(`SELECT f.tenant_id FROM ${table} f JOIN tenants t ON t.id = f.tenant_id
    WHERE f.id = $1 AND f.expires_at > now() AND f.hidden_at IS NULL AND (f.tenant_id = $2${others ? ` OR (t.status = 'active' AND ${notReported(col, '$2')})` : ''})`, [id, tid(req)]);
  if (!p) throw new HttpError(404, 'Post not found.');
  return { id, col, mine: p.tenant_id === tid(req), others };
}

// Counts for every live post this account can see, keyed "feed:<id>" or "hotlist:<id>".
consultants.get('/social', socialLimiter, async (req, res) => {
  const others = await canSeeOthers(req), out = {};
  for (const [type, [table, col]] of Object.entries(POST_TABLES)) {
    const { rows } = await q(`SELECT f.id::text AS id,
        (SELECT count(*)::int FROM feed_social_marks m WHERE m.${col} = f.id AND m.kind = 'like') AS likes,
        (SELECT count(*)::int FROM feed_social_comments c JOIN tenants ct ON ct.id = c.tenant_id WHERE c.${col} = f.id AND c.hidden_at IS NULL AND (ct.status = 'active' OR c.tenant_id = $1)) AS comments,
        EXISTS (SELECT 1 FROM feed_social_marks m WHERE m.${col} = f.id AND m.kind = 'like' AND m.user_id = $2) AS liked,
        EXISTS (SELECT 1 FROM feed_social_marks m WHERE m.${col} = f.id AND m.kind = 'save' AND m.user_id = $2) AS saved
      FROM ${table} f JOIN tenants t ON t.id = f.tenant_id
      WHERE f.expires_at > now() AND f.hidden_at IS NULL AND (f.tenant_id = $1${others ? " OR t.status = 'active'" : ''})`, [tid(req), req.user.uid]);
    for (const { id, ...r } of rows) out[`${type}:${id}`] = r;
  }
  res.json({ posts: out });
});

consultants.post('/posts/:type/:id/mark', socialLimiter, async (req, res) => {
  const kind = ['like', 'save', 'report'].includes(req.body?.kind) ? req.body.kind : bad('Invalid action.');
  const p = await findPost(req);
  // Reports hide posts from others, so only approved accounts may send one.
  if (kind === 'report' && (p.mine || !p.others)) bad('You cannot report this post.');
  const args = [p.id, req.user.uid, kind];
  if (bool(req.body.on)) await q(`INSERT INTO feed_social_marks (${p.col}, user_id, kind, tenant_id) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`, [...args, tid(req)]);
  else await q(`DELETE FROM feed_social_marks WHERE ${p.col} = $1 AND user_id = $2 AND kind = $3`, args);
  const { rows: [n] } = await q(`SELECT count(*)::int AS likes FROM feed_social_marks WHERE ${p.col} = $1 AND kind = 'like'`, [p.id]);
  res.json(n);
});

consultants.get('/posts/:type/:id/comments', socialLimiter, async (req, res) => {
  const p = await findPost(req);
  const { rows } = await q(`SELECT c.id, c.body, c.created_at, c.user_id AS author_id, t.name AS company, up.full_name AS author_name, up.photo AS author_photo,
      (c.user_id = $2 OR $4) AS can_delete
    FROM feed_social_comments c JOIN tenants t ON t.id = c.tenant_id LEFT JOIN user_profiles up ON up.user_id = c.user_id
    WHERE c.${p.col} = $1 AND c.hidden_at IS NULL AND (t.status = 'active' OR c.tenant_id = $3) ORDER BY c.created_at LIMIT 200`, [p.id, req.user.uid, tid(req), p.mine]);
  res.json({ rows });
});

consultants.post('/posts/:type/:id/comments', commentLimiter, async (req, res) => {
  const p = await findPost(req);
  if (!p.others) throw new HttpError(403, 'You can comment once your account is approved.');
  const body = redact(txt(req.body?.body, 500)) || bad('Write something first.');
  await q(`INSERT INTO feed_social_comments (${p.col}, tenant_id, user_id, body) VALUES ($1, $2, $3, $4)`, [p.id, tid(req), req.user.uid, body]);
  res.status(201).json({ ok: true });
});

// A comment can be removed by its writer or by the company that owns the post.
consultants.delete('/comments/:id', async (req, res) => {
  const { rowCount } = await q(`DELETE FROM feed_social_comments c WHERE c.id = $1 AND (c.user_id = $2
      OR EXISTS (SELECT 1 FROM feed_posts f WHERE f.id = c.feed_id AND f.tenant_id = $3)
      OR EXISTS (SELECT 1 FROM hotlist_posts h WHERE h.id = c.hotlist_id AND h.tenant_id = $3))`, [uuid(req.params.id), req.user.uid, tid(req)]);
  if (!rowCount) throw new HttpError(404, 'Comment not found.');
  res.json({ ok: true });
});

// ---------- personal profile ----------
consultants.get('/people/:id', searchLimiter, async (req, res) => {
  const id = req.params.id === 'me' ? req.user.uid : uuid(req.params.id);
  const { rows: [u] } = await q(`SELECT u.id, t.id AS company_id, t.name AS company, t.status, coalesce(p.full_name, '') AS full_name,
      coalesce(p.headline, '') AS headline, coalesce(p.location, '') AS location, coalesce(p.about, '') AS about, coalesce(p.photo, '') AS photo
    FROM users u JOIN tenants t ON t.id = u.tenant_id LEFT JOIN user_profiles p ON p.user_id = u.id WHERE u.id = $1`, [id]);
  const sameCompany = u && u.company_id === tid(req);
  // Another company sees a person only if both accounts are approved and the person has filled a profile.
  if (!u || (!sameCompany && (!u.full_name || u.status !== 'active' || !await canSeeOthers(req)))) throw new HttpError(404, 'Profile not found.');
  const { status: _s, ...pub } = u;
  res.json({ ...pub, mine: u.id === req.user.uid });
});

consultants.put('/people/me', postLimiter, async (req, res) => {
  const b = req.body || {};
  const name = txt(b.full_name, 80) || bad('Enter your name.');
  const photo = String(b.photo || '');
  if (photo && (photo.length > 60000 || !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(photo))) bad('That photo could not be used.');
  await q(`INSERT INTO user_profiles (user_id, full_name, headline, location, about, photo) VALUES ($1, $2, $3, $4, $5, $6)
    ON CONFLICT (user_id) DO UPDATE SET full_name = $2, headline = $3, location = $4, about = $5, photo = $6, updated_at = now()`,
    [req.user.uid, name, redact(txt(b.headline, 120) || ''), txt(b.location, 80) || '', txt(b.about, 1000) || '', photo]);
  res.json({ ok: true });
});

// ---------- company profile ----------
consultants.get('/companies/:id', searchLimiter, async (req, res) => {
  const id = req.params.id === 'me' ? tid(req) : uuid(req.params.id);
  const mine = id === tid(req);
  if (!mine && !await canSeeOthers(req)) throw new HttpError(404, 'Company not found.');
  const { rows: [c] } = await q(`SELECT t.id, t.name, t.status, coalesce(p.about, '') AS about, coalesce(p.location, '') AS location,
      coalesce(p.website, '') AS website, coalesce(p.contact_email, '') AS contact_email
    FROM tenants t LEFT JOIN company_profiles p ON p.tenant_id = t.id WHERE t.id = $1`, [id]);
  if (!c || (!mine && c.status !== 'active')) throw new HttpError(404, 'Company not found.');
  const { status: _s, ...pub } = c;
  res.json({ ...pub, mine, can_edit: mine && req.user.role !== 'member' });
});

consultants.put('/companies/me', postLimiter, async (req, res) => {
  if (req.user.role === 'member') throw new HttpError(403, 'Only the account owner or an admin can edit the company profile.');
  const b = req.body || {};
  const about = txt(b.about, 1000) || '', location = txt(b.location, 80) || '';
  const email = txt(b.contact_email, 200) || '';
  if (email && !/^[^\s@<>"']+@[^\s@<>"']+\.[a-z]{2,}$/i.test(email)) bad('Enter a valid contact email.');
  let website = txt(b.website, 200) || '';
  if (website) {
    if (!/^[a-z][a-z0-9+.-]*:/i.test(website)) website = `https://${website}`;
    let u; try { u = new URL(website); } catch { bad('Enter a valid website.'); }
    if (!['http:', 'https:'].includes(u.protocol) || !u.hostname.includes('.')) bad('Enter a valid website.');
    website = u.href;
  }
  await q(`INSERT INTO company_profiles (tenant_id, about, location, website, contact_email) VALUES ($1, $2, $3, $4, $5)
    ON CONFLICT (tenant_id) DO UPDATE SET about = $2, location = $3, website = $4, contact_email = $5, updated_at = now()`, [tid(req), about, location, website, email]);
  res.json({ ok: true });
});

consultants.delete('/hotlists/:id', async (req, res) => {
  if (!/^\d{1,18}$/.test(req.params.id)) bad('Invalid id.');
  const { rowCount } = await q('DELETE FROM hotlist_posts WHERE id = $1 AND tenant_id = $2', [req.params.id, tid(req)]);
  if (!rowCount) throw new HttpError(404, 'Post not found.');
  res.json({ ok: true });
});

consultants.get('/:id', viewLimiter, async (req, res) => {
  const { rows: [c] } = await q('SELECT c.*, (c.tenant_id = $2) AS mine FROM consultants c WHERE c.id = $1', [uuid(req.params.id), tid(req)]);
  if (!c) throw new HttpError(404, 'Profile not found.');
  if (!c.mine && !(c.visibility === 'public' && c.status === 'available' && await canSeeOthers(req))) throw new HttpError(404, 'Profile not found.');
  const { search_doc: _s, tenant_id: _t, created_by: _c, ...r } = c;
  if (c.mine) return res.json(r);
  const { contact_email: _e, contact_phone: _p, resume_key: _k, ...pub } = r;
  res.json({ ...pub, full_name: maskName(r.full_name), resume_text: redact(r.resume_text) });
});

consultants.put('/:id', async (req, res) => {
  const id = uuid(req.params.id), o = clean(req.body || {}, false), cols = Object.keys(o);
  if (!cols.length) bad('Nothing to update.');
  const { rowCount } = await q(`UPDATE consultants SET ${cols.map((c, i) => `${c} = $${i + 3}`).join(', ')} WHERE id = $1 AND tenant_id = $2`, [id, tid(req), ...cols.map((c) => o[c])]);
  if (!rowCount) throw new HttpError(404, 'Profile not found.');
  res.json({ ok: true });
});

consultants.delete('/:id', async (req, res) => {
  const { rowCount } = await q('DELETE FROM consultants WHERE id = $1 AND tenant_id = $2', [uuid(req.params.id), tid(req)]);
  if (!rowCount) throw new HttpError(404, 'Profile not found.');
  res.json({ ok: true });
});

// ---------- resume file (PDF/DOCX, stored in Postgres table consultant_resumes) ----------
const RESUME_MAX = 5 * 1024 * 1024;
const MIME = { pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' };
const resumeUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: RESUME_MAX, files: 1 } }).single('file');
const resumeLimiter = limiter(30, 60 * 60 * 1000, 'Too many resume uploads. Try again in an hour.');
const takeResume = (req, res, next) => resumeUpload(req, res, (err) => {
  if (!err) return next();
  next(err.code === 'LIMIT_FILE_SIZE' ? new HttpError(413, 'Resume must be 5 MB or smaller.') : new HttpError(400, 'Upload failed. Send exactly one file in the "file" field.'));
});
// Trust the bytes, not the extension or the client's mime type.
const sniff = (b) => {
  if (b.length > 5 && b.subarray(0, 5).toString('latin1') === '%PDF-') return 'pdf';
  if (b.length > 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04) return 'docx';
  return null;
};
async function extractText(kind, buf) {
  if (kind === 'pdf') { const { default: pdfParse } = await import('pdf-parse/lib/pdf-parse.js'); return (await pdfParse(buf)).text; }
  const { default: mammoth } = await import('mammoth');
  return (await mammoth.extractRawText({ buffer: buf })).value;
}
const safeName = (n, kind) => {
  const base = String(n || 'resume').replace(/[^\w.\- ]+/g, '_').slice(0, 100) || 'resume';
  return base.toLowerCase().endsWith('.' + kind) ? base : `${base}.${kind}`;
};

// Text of a resume for Deep check. The file is read in memory and not stored.
consultants.post('/source/resume-text', resumeLimiter, takeResume, async (req, res) => {
  if (!req.file) bad('Attach a PDF or DOCX.');
  const kind = sniff(req.file.buffer) || bad('Only PDF or DOCX files are accepted.');
  let text;
  try { text = String((await extractText(kind, req.file.buffer)) || '').replace(/\u0000/g, '').trim().slice(0, 30000); }
  catch { bad('Could not read this file.'); }
  if (!text) bad('No text found. It looks like a scanned resume.');
  res.json({ text });
});

consultants.post('/:id/resume', resumeLimiter, takeResume, async (req, res) => {
  const id = uuid(req.params.id);
  if (!req.file) bad('Attach a PDF or DOCX in the "file" field.');
  const buf = req.file.buffer;
  const kind = sniff(buf) || bad('Only PDF or DOCX files are accepted.');
  const { rows: [own] } = await q('SELECT 1 AS ok FROM consultants WHERE id = $1 AND tenant_id = $2', [id, tid(req)]);
  if (!own) throw new HttpError(404, 'Profile not found.');
  let text;
  try { text = String((await extractText(kind, buf)) || '').replace(/\u0000/g, '').replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, 100000); }
  catch { bad('Could not read this file. Is it a valid, unprotected PDF or DOCX?'); }
  await tx(async (c) => {
    await c.query(
      `INSERT INTO consultant_resumes (consultant_id, filename, mime, size_bytes, data) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (consultant_id) DO UPDATE SET filename = EXCLUDED.filename, mime = EXCLUDED.mime, size_bytes = EXCLUDED.size_bytes, data = EXCLUDED.data, uploaded_at = now()`,
      [id, safeName(req.file.originalname, kind), MIME[kind], buf.length, buf]);
    // Scanned PDFs give no text: keep whatever text the profile already had instead of wiping it.
    if (text) await c.query('UPDATE consultants SET resume_text = $3 WHERE id = $1 AND tenant_id = $2', [id, tid(req), text]);
  });
  res.status(201).json({ ok: true, text_extracted: !!text, size_bytes: buf.length });
});

// ---------- bulk upload: one file per request, the profile is filled from the resume ----------
const bulkLimiter = limiter(300, 60 * 60 * 1000, 'Upload limit reached (300 per hour). Try again later.');
consultants.post('/bulk', bulkLimiter, takeResume, async (req, res) => {
  if (!req.file) bad('Attach a PDF or DOCX in the "file" field.');
  if (req.body?.consent !== 'true') bad('Confirm that you are allowed to store these resumes.');
  const buf = req.file.buffer;
  const kind = sniff(buf) || bad('Only PDF or DOCX files are accepted.');
  let text;
  try { text = String((await extractText(kind, buf)) || '').replace(/\u0000/g, '').replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, 100000); }
  catch { bad('Could not read this file.'); }
  if (!text) bad('No text found. It looks like a scanned resume; add it by hand.');
  const filename = safeName(req.file.originalname, kind);
  const p = parseResume(text, filename, SKILLS, TITLES);
  // Bulk profiles start private: the person uploading decides later what other companies may see.
  const o = clean({ ...p, resume_text: text, visibility: 'private' }, true);
  const out = await tx(async (c) => {
    // One upload at a time per account, so two copies of a resume cannot both get in.
    await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`bulk:${tid(req)}`]);
    const { rows: [dup] } = await c.query(
      'SELECT id, full_name FROM consultants WHERE tenant_id = $1 AND (contact_email = $2 OR resume_text = $3) LIMIT 1', [tid(req), p.contact_email, text]);
    if (dup) return { duplicate: true, id: dup.id, full_name: dup.full_name };
    const { rows: [n] } = await c.query('SELECT count(*)::int AS n FROM consultants WHERE tenant_id = $1', [tid(req)]);
    if (n.n >= MAX_PER_TENANT) throw new HttpError(403, `Profile limit reached (${MAX_PER_TENANT}).`);
    const cols = Object.keys(o);
    const { rows: [r] } = await c.query(
      `INSERT INTO consultants (tenant_id, created_by, ${cols.join(', ')}) VALUES ($1, $2, ${cols.map((_, i) => `$${i + 3}`).join(', ')}) RETURNING id`,
      [tid(req), req.user.uid, ...cols.map((k) => o[k])]);
    await c.query('INSERT INTO consultant_resumes (consultant_id, filename, mime, size_bytes, data) VALUES ($1, $2, $3, $4, $5)', [r.id, filename, MIME[kind], buf.length, buf]);
    const missing = [['title', p.title !== 'Title not found'], ['skills', p.skills.length], ['experience', p.experience_yrs != null], ['location', p.city], ['work authorization', p.work_auth]].filter(([, ok]) => !ok).map(([k]) => k);
    return { id: r.id, full_name: p.full_name, title: p.title, skills: p.skills, missing };
  });
  res.status(out.duplicate ? 200 : 201).json(out);
});

consultants.get('/:id/resume', viewLimiter, async (req, res) => {
  const { rows: [r] } = await q(
    'SELECT r.filename, r.mime, r.data FROM consultant_resumes r JOIN consultants c ON c.id = r.consultant_id WHERE r.consultant_id = $1 AND c.tenant_id = $2',
    [uuid(req.params.id), tid(req)]);
  if (!r) throw new HttpError(404, 'No resume on file.');
  res.set({ 'Content-Type': r.mime, 'Content-Disposition': `attachment; filename="${r.filename}"`, 'Content-Length': r.data.length, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' }).end(r.data);
});

consultants.get('/:id/resume/preview', viewLimiter, async (req, res) => {
  const { rows: [r] } = await q(
    'SELECT r.mime, r.data FROM consultant_resumes r JOIN consultants c ON c.id = r.consultant_id WHERE r.consultant_id = $1 AND c.tenant_id = $2',
    [uuid(req.params.id), tid(req)]);
  if (!r) throw new HttpError(404, 'No resume on file.');
  res.set('Cache-Control', 'private, no-store');
  if (r.mime === MIME.pdf) return res.json({ kind: 'pdf' });
  const { default: mammoth } = await import('mammoth');
  const { value } = await mammoth.convertToHtml({ buffer: r.data });
  res.json({ kind: 'docx', html: value });
});

consultants.delete('/:id/resume', async (req, res) => {
  const id = uuid(req.params.id);
  const done = await tx(async (c) => {
    const { rowCount } = await c.query('DELETE FROM consultant_resumes WHERE consultant_id = $1 AND consultant_id IN (SELECT id FROM consultants WHERE tenant_id = $2)', [id, tid(req)]);
    if (rowCount) await c.query('UPDATE consultants SET resume_text = NULL WHERE id = $1 AND tenant_id = $2', [id, tid(req)]);
    return rowCount;
  });
  if (!done) throw new HttpError(404, 'No resume on file.');
  res.json({ ok: true });
});

consultants.use((err, _req, res, next) => (err instanceof HttpError ? res.status(err.status).json({ error: err.message }) : next(err)));
