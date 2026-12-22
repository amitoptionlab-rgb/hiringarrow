// Find public profiles outside our database. Search links are free and open in the user's own browser.
// Live results use only official APIs (GitHub user search, Brave web search). No page scraping, no email harvesting.
import { hasTerm } from './jd.js';
import { linkedinPlaces } from './geo.js';

const GH_LANG = { java: 'java', javascript: 'javascript', typescript: 'typescript', python: 'python', 'c#': 'c#', 'c++': 'c++', golang: 'go',
  php: 'php', ruby: 'ruby', scala: 'scala', kotlin: 'kotlin', swift: 'swift', rust: 'rust' };
const clean = (s, max = 40) => String(s ?? '').replace(/["\r\n]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const quote = (s) => (/[^a-z0-9]/i.test(s) ? `"${s}"` : s);
const list = (v, n) => (Array.isArray(v) ? v : []).map((x) => clean(x)).filter(Boolean).slice(0, n);

export function buildSourcing({ titles, skills, location } = {}, dict = {}) {
  const t = list(titles, 2), s = list(skills, 4), loc = clean(location, 60);
  const base = [t.length > 1 ? `(${t.map(quote).join(' OR ')})` : t.map(quote).join(''), ...s.map(quote), loc && quote(loc)].filter(Boolean).join(' ');
  const google = (q) => 'https://www.google.com/search?q=' + encodeURIComponent(q);
  // www.linkedin.com/in holds US profiles; other countries are on in., uk., ca. and so on.
  // People write the same skill differently, so search every spelling.
  const spellings = (k) => { const v = [k, ...(Object.hasOwn(dict, k.toLowerCase()) ? dict[k.toLowerCase()] : [])].slice(0, 3); return v.length > 1 ? `(${v.map(quote).join(' OR ')})` : quote(k); };
  const role = [t.length > 1 ? `(${t.map(quote).join(' OR ')})` : t.map(quote).join(''), ...s.map(spellings)].filter(Boolean).join(' ');
  const places = linkedinPlaces(loc).map((p) => `"${p}"`);
  const linkedin = `site:www.linkedin.com/in ${role} ${places.length > 1 ? `(${places.join(' OR ')})` : places[0]}`;
  const lang = s.map((x) => GH_LANG[x.toLowerCase()]).find(Boolean);
  const github = lang ? `type:user language:${quote(lang)}${loc ? ` location:${quote(loc.split(',')[0].trim())}` : ''}` : '';
  const links = [
    { label: 'LinkedIn (Google X-ray)', url: google(`${linkedin} -intitle:jobs`) },
    ...(github ? [{ label: 'GitHub users', url: 'https://github.com/search?type=users&q=' + encodeURIComponent(github) }] : []),
    { label: 'Stack Overflow', url: google(`site:stackoverflow.com/users ${base}`) },
    { label: 'Public resumes', url: google(`${base} (intitle:resume OR inurl:resume) (filetype:pdf OR filetype:docx) -job -jobs -sample -template`) },
  ];
  return { links, queries: { linkedin, github }, skills: s };
}

const matched = (text, skills) => skills.filter((k) => hasTerm(text.toLowerCase(), k.toLowerCase()));
const ENTITY = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
  if (e[0] !== '#') return ENTITY[e.toLowerCase()] ?? m;
  const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
  return n <= 0x10ffff ? String.fromCodePoint(n) : m;
});
// Tags go first, then entities. The page escapes the text again before showing it.
const strip = (s) => decode(String(s || '').replace(/<[^>]*>/g, '')).slice(0, 300);

async function getJson(fetchFn, url, headers) {
  const r = await fetchFn(url, { headers, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(r.status === 403 || r.status === 429 ? 'Search limit reached, try again later.' : `Search failed (${r.status}).`);
  return r.json();
}

// page is Brave's offset: 0 is the first 20 results, 1 the next 20.
export async function searchLinkedin(query, skills, key, fetchFn = fetch, city = '', page = 0) {
  const d = await getJson(fetchFn, 'https://api.search.brave.com/res/v1/web/search?count=20&country=us&q=' + encodeURIComponent(query) + (page ? `&offset=${page}` : ''), { Accept: 'application/json', 'X-Subscription-Token': key });
  return (d.web?.results || [])
    .filter((x) => /^https:\/\/(www\.)?linkedin\.com\/in\//i.test(x.url || ''))
    .map((x) => ({ url: x.url, title: strip(x.title), snippet: strip(x.description), matched: matched(`${strip(x.title)} ${strip(x.description)}`, skills),
      place: !!city && hasTerm(`${strip(x.title)} ${strip(x.description)}`.toLowerCase(), city.toLowerCase()) }))
    .sort((a, b) => b.matched.length - a.matched.length || b.place - a.place);
}

export async function searchGithub(query, token, fetchFn = fetch) {
  const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'HiringArrow', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  const d = await getJson(fetchFn, 'https://api.github.com/search/users?per_page=20&q=' + encodeURIComponent(query), headers);
  return (d.items || []).filter((x) => /^https:\/\/github\.com\/[\w-]+$/.test(x.html_url || '')).map((x) => ({ url: x.html_url, title: x.login }));
}

// ---------- Boolean strings from a JD ----------
// Two different things are built from the same skill groups:
// 1. strings: recruiter Boolean (OR inside a concept, AND between concepts, NOT for noise) for a person to paste.
// 2. live: short plain queries for Brave. Its operators are experimental, so nested OR groups are never sent to it;
//    each spelling and combination gets its own query and the results are merged.
const NOISE = ['recruiter', 'talent acquisition', 'bench sales'];
// Words most profiles never spell out. Requiring one with AND loses good people, so they only go in one OR group.
const GENERAL = /^(?:sdlc|stlc|software development life ?cycle|ci ?[\/-]? ?cd|agile(?: methodolog(?:y|ies))?|scrum|kanban|jira|confluence|git|github|(?:communication|interpersonal|analytical|leadership)(?: skills)?|problem[- ]solving|team ?work|documentation|stakeholder management|code reviews?|unit testing|debugging|troubleshooting)$/i;
const SENIORITY = /^(?:(?:senior|sr\.?|junior|jr\.?|lead(?!\s+gen)|principal|staff(?!ing))\s+)+/i;
// A JD that hires recruiters must not exclude recruiters.
const HIRES_RECRUITERS = /recruit|talent acquisition|talent sourc|sourcer|staffing|bench sales/i;
// Titles as people write them: no "(Remote)", "- Contract" or level numbers. "Java/J2EE Developer" is two titles.
const cleanTitle = (t) => {
  const s = t.replace(/\([^)]*\)?/g, ' ').replace(/\s+[-–|]\s+(?:remote|hybrid|onsite|on-site|contract|w2|c2c)\b.*$/i, '')
    .replace(/\s+/g, ' ').trim().replace(SENIORITY, '').replace(/\s+(?:i{1,3}|iv|[1-4])$/i, '').toLowerCase();
  const two = /^([a-z0-9+#.]{3,})\s*\/\s*([a-z0-9+#.]{3,})\s+(.+)$/.exec(s);
  return two ? [`${two[1]} ${two[3]}`, `${two[2]} ${two[3]}`] : [s];
};
// Inside one OR group "java" already finds "core java" and "java 8", so the longer ones only use up operators.
const prune = (terms) => terms.filter((t) => !terms.some((u) => u !== t && hasTerm(t.toLowerCase(), u.toLowerCase())));
const fits = (q) => q.length <= 400 && q.split(/\s+/).length <= 50;
const phrase = (s) => `"${s}"`;
const orGroup = (terms) => (terms.length > 1 ? `(${terms.map(quote).join(' OR ')})` : quote(terms[0]));

const titlesOf = (roles) => [...new Set(list(roles, 8).flatMap(cleanTitle).filter(Boolean))].slice(0, 6);
// A general skill that is in the job title (Scrum Master) is the job itself, not a general one.
export const isGeneral = (skill, titles) => GENERAL.test(skill) && !titles.some((t) => hasTerm(t, skill.toLowerCase()));

// Starting choice for the Must / Any one / Drop buttons: the first two specific skills are required,
// the rest share one OR group, good-to-have skills stay out. Skills the JD calls either-or move together.
export function defaultModes({ skills, nice, any, roles } = {}) {
  const all = list(skills, 12), optional = new Set(list(nice, 12)), titles = titlesOf(roles);
  const modes = {};
  let musts = 0, picked = 0;
  for (const s of all) {
    if (modes[s]) continue;
    const g = (Array.isArray(any) ? any : []).map((x) => list(x, 6)).find((x) => x.includes(s));
    const names = g ? all.filter((x) => g.includes(x) && !modes[x]) : [s];
    let mode = 'drop';
    if (!names.every((n) => optional.has(n)) && picked < 6) {
      mode = !names.every((n) => isGeneral(n, titles)) && musts < 2 ? 'must' : 'any';
      if (mode === 'must') musts++;
      picked += names.length;
    }
    names.forEach((n) => { modes[n] = mode; });
  }
  // Only general skills: searching needs them, so they stay in the OR group.
  return modes;
}

// anyOne is sent when a person chose the buttons: then skills = Must and anyOne = one OR group.
export function buildStrings({ skills, anyOne, nice, any, aliases, roles, location } = {}) {
  const manual = Array.isArray(anyOne);
  const must = list(skills, 8), either = manual ? list(anyOne, 8).filter((s) => !must.includes(s)) : [];
  const extra = list(nice, 4).filter((s) => !must.includes(s) && !either.includes(s));
  const also = aliases && typeof aliases === 'object' ? aliases : {};
  const spell = (k) => [...new Set([k, ...list(Object.hasOwn(also, k) ? also[k] : [], 5)])];
  // "Java or Kotlin" is one requirement. Order is kept: the JD reader puts the most important skill first.
  const used = new Set();
  const group = (s) => {
    const g = (Array.isArray(any) ? any : []).map((x) => list(x, 6)).find((x) => x.includes(s));
    const names = (g ? [s, ...g.filter((x) => x !== s && must.includes(x))] : [s]).filter((x) => !used.has(x));
    names.forEach((x) => used.add(x));
    return names.length ? { label: names.join(' or '), names, terms: names.flatMap(spell) } : null;
  };
  const core = must.map(group).filter(Boolean), good = extra.map(group).filter(Boolean);
  if (!core.length && !either.length) return { strings: [], live: [], groups: [] };

  const titles = titlesOf(roles);
  const recruiting = [...must, ...either, ...titles].some((x) => HIRES_RECRUITERS.test(x));
  const general = (g) => g.names.every((n) => isGeneral(n, titles));
  const join = (groups) => ({ names: groups.flatMap((g) => g.names), terms: groups.flatMap((g) => g.terms) });
  const oneOf = either.length ? { names: either, terms: either.flatMap(spell), label: either.join(' or ') } : null;
  const specific = core.filter((g) => !general(g));
  // Automatic mode keeps general skills out of the AND chain. A person's own choice is kept as it is.
  const main = manual ? (core.length ? core : [oneOf]) : specific.length ? specific : core;
  const soft = !manual && specific.length ? core.filter(general) : [];
  const pool = manual && core.length ? oneOf : null;
  const [a, b, c, d] = main;
  const places = linkedinPlaces(clean(location, 60));
  const anySoft = pool || (soft.length ? join(soft) : null);
  const rest = [b, c, d, anySoft].filter(Boolean);
  const second = b || anySoft;
  const role = titles.length ? { names: [], terms: titles, isTitle: true } : null;

  const plans = [
    ['Tight: top skills', manual ? [...main, pool] : b ? [a, b, c] : [a, anySoft]],
    ['Title + skills', role && [role, a, b]],
    ['Balanced: main skill + any other', rest.length > 0 && [a, join(rest)]],
    ['Wide: main skill only', [a]],
  ];
  // Every concept gets all its spellings; a skill with several names in one group keeps at least one of each.
  const terms = (g, n) => prune([...new Set(g.isTitle ? g.terms : g.names.flatMap((k) => prune(spell(k)).slice(0, n)))]).slice(0, g.isTitle ? n + 2 : undefined);
  const not = recruiting ? '' : ` NOT (${NOISE.map(quote).join(' OR ')})`;
  const strings = [];
  const seen = new Set();
  for (const [label, plan] of plans) {
    if (!plan) continue;
    const groups = plan.filter(Boolean);
    const keywords = `${groups.map((g) => orGroup(terms(g, 4))).join(' AND ')}${not}`;
    // Google takes about 32 words and has no AND or NOT keyword.
    const where = places.length > 1 ? `(${places.slice(0, 2).map(phrase).join(' OR ')})` : phrase(places[0]);
    const google = (n) => `site:www.linkedin.com/in ${groups.map((g) => orGroup(terms(g, n))).join(' ')} ${where}${recruiting ? '' : ' -recruiter'}`;
    // Past 32 words Google ignores the rest, so fall back to one spelling each.
    const query = google(2).split(/\s+/).length <= 32 ? google(2) : google(1);
    if (!seen.has(keywords)) { seen.add(keywords); strings.push({ label, keywords, query }); }
  }

  // Free LinkedIn accounts accept only a few operators: two concepts, two spellings, no NOT.
  const short = [a, second].filter(Boolean).map((g) => orGroup(terms(g, 2))).join(' AND ');
  if (second && !seen.has(short)) strings.push({ label: 'Short: for free LinkedIn', keywords: short, query: `site:www.linkedin.com/in ${[a, second].filter(Boolean).map((g) => orGroup(terms(g, 1))).join(' ')} ${places.length ? phrase(places[0]) : ''}` });

  const city = places[0].split(',')[0];
  const live = [];
  const add = (label, words) => {
    if (words.some((w) => !w)) return;
    let parts = words;
    let q = '';
    do { q = `site:www.linkedin.com/in ${parts.map(phrase).join(' ')} ${phrase(city)}`; parts = parts.slice(0, -1); } while (!fits(q) && parts.length);
    if (fits(q) && !live.some((x) => x.query === q)) live.push({ label, query: q });
  };
  const name = (g) => g?.terms[0];
  // With only one specific skill, the general ones give the extra queries, one each.
  const nb = name(b) || anySoft?.names[0], nc = name(c) || anySoft?.names[b ? 0 : 1];
  add('Top three', [name(a), name(b), name(c)]);
  add('Top two', [name(a), nb]);
  add('Main + third', [name(a), nc]);
  add('Title + main skill', [titles[0], name(a)]);
  add('Other spelling', [a.terms[1], nb]);
  add('Main + next', [name(a), name(d) || name(good[0])]);
  add('Main skill only', [name(a)]);
  return { strings, recruiting, place: city, live: live.slice(0, 6), groups: [...main.map((g, i) => ({ ...g, weight: Math.max(2, 6 - i) })), ...soft.map((g) => ({ ...g, weight: 1 })), ...(pool ? [{ ...pool, weight: 2 }] : []), ...good.map((g) => ({ ...g, weight: 1 }))] };
}

const RECRUITER = /recruiter|recruiting|talent acquisition|staffing|sourcer|bench sales/i;
const LEARNER = /student|intern\b|trainee|fresher|aspiring|seeking/i;

// Why a result does not belong in the main list. Empty when it does. Nobody is deleted: the page folds them away.
const BEGINNER = /\b(student|intern|trainee|fresher|aspiring)\b/i;
export function weakReason(row) {
  if (row.verdict === 'no') return 'AI says no';
  // The headline only: "intern" or "student" in the text below may be years old.
  if (BEGINNER.test(String(row.title || ''))) return 'student or trainee';
  if (!row.matched.length && row.verdict !== 'strong') return 'none of your skills seen';
  return '';
}

// The same person under www / country domains, with or without a trailing slash.
export const personId = (url) => String(url).toLowerCase().split(/[?#]/)[0].replace(/\/\/([a-z]{2,3}\.)?linkedin/, '//linkedin').replace(/\/+$/, '');

// What a person calls themself: the part after the name in "Name - Headline | LinkedIn". Empty when it is no use as a search.
export function headlineOf(title, recruiting = false) {
  const h = clean(String(title ?? '').replace(/\s*\|\s*LinkedIn\s*$/i, '').split(/\s+[-–|]\s+/)[1], 60).replace(/\s+(?:at|@)\s.*$/i, '').replace(/\.{2,}|…/g, '').trim().toLowerCase();
  return h.length > 5 && h.split(' ').length <= 6 && !LEARNER.test(h) && (recruiting || !RECRUITER.test(h)) ? h : '';
}

const xray = (label, words, place) => ({ label, query: `site:www.linkedin.com/in ${words.map(phrase).join(' ')} ${phrase(place)}` });
const unique = (queries) => queries.filter((x, i) => queries.findIndex((y) => y.query === x.query) === i && fits(x.query));

// Searches built from the headlines of people this account marked Right for the same job.
export function learnedQueries(headlines, { groups, place, recruiting = false }, max = 2) {
  const words = [...new Set(headlines.map((h) => clean(h, 60)).filter((h) => h && !LEARNER.test(h) && (recruiting || !RECRUITER.test(h))))].slice(0, max);
  return unique(words.map((h) => xray('From your Right marks', [h, groups[0].terms[0]], place)));
}

// "Find similar": the person's headline and the skills seen on their profile.
export function similarQueries(seed, { groups, place, recruiting = false }) {
  const h = headlineOf(seed?.title, recruiting);
  const seen = groups.filter((g) => list(seed?.matched, 12).includes(clean(g.label)));
  const skills = (seen.length ? seen : groups).map((g) => g.terms[0]).slice(0, 3);
  const words = [h && [h, skills[0]], h && skills[1] && [h, skills[1]], skills.length > 1 && skills, h && [h]].filter(Boolean);
  if (!words.length) words.push([skills[0]]);
  return unique(words.map((w) => xray('Similar', w, place)));
}

// Searches that brought right people before run first, so a search limit cuts the weak ones.
export function bestFirst(queries, stats = []) {
  const net = new Map(stats.map((r) => [r.search, r.right - r.wrong]));
  return [...queries].sort((a, b) => (net.get(b.label) || 0) - (net.get(a.label) || 0));
}

// Second round: what good profiles call themselves, plus spellings the first round did not use.
export function followUps(rows, { live, groups, place = 'United States', recruiting = false }) {
  const main = groups[0];
  // The same place words as the first round ("TX" is searched as "Texas").
  const where = ` "${place}"`;
  const headlines = rows.filter((r) => r.matched.includes(main.label))
    .map((r) => headlineOf(r.title, recruiting))
    .filter(Boolean);
  const words = [...new Set(headlines)].slice(0, 2).map((h) => [h, main.terms[0]]);
  for (const g of groups.slice(0, 3)) for (const t of g.terms.slice(1, 3)) words.push(g === main ? [t] : [main.terms[0], t]);
  const done = new Set(live.map((x) => x.query));
  return words.map((w) => ({ label: 'Second round', query: `site:www.linkedin.com/in ${w.map((x) => `"${x}"`).join(' ')}${where}` }))
    .filter((x) => !done.has(x.query)).slice(0, 3);
}

// Runs every live query, merges the same person and ranks by the skills visible in the search result text.
// When fewer than five people show half the skills, a second round searches again.
// skip: people already on screen. hide: people marked Wrong, returned separately so the mark can be undone.
export async function searchPeople({ live, groups, place, recruiting = false }, key, { fetchFn = fetch, city = '', wait = 1100, page = 0, skip = [], hide = [], secondRound = !page } = {}) {
  const people = new Map(), notes = [], ran = [];
  const skipped = new Set(skip.map(personId)), wrong = new Set(hide.map(personId));
  const total = groups.reduce((n, g) => n + g.weight, 0);
  let limited = false;
  const pause = () => (wait ? new Promise((done) => setTimeout(done, wait)) : null);
  const search = async (query) => {
    try { return await searchLinkedin(query, [], key, fetchFn, city, page); }
    catch (e) {
      // A limit can be the one-a-second rule (another user searching), so try once more.
      if (!/limit/i.test(e.message)) throw e;
      await pause();
      return searchLinkedin(query, [], key, fetchFn, city, page);
    }
  };
  const run = async (queries) => {
    for (const s of queries) {
      if (limited) return;
      // The smaller Brave plans allow one request a second.
      if (ran.length) await pause();
      ran.push(s.query);
      const via = s.label;
      let found;
      try { found = await search(s.query); } catch (e) {
        limited = /limit/i.test(e.message);
        const note = limited ? e.message : `${s.label}: ${e.message}`;
        if (!notes.includes(note)) notes.push(note);
        continue;
      }
      for (const x of found) {
        if (!recruiting && RECRUITER.test(x.title)) continue;
        const id = personId(x.url);
        if (skipped.has(id)) continue;
        const old = people.get(id);
        if (old) {
          old.text += ` ${x.title} ${x.snippet}`; old.found_by += 1; if (!old.via.includes(via)) old.via.push(via); old.place ||= x.place;
          // Another query often shows another part of the profile; the AI judge reads these too.
          if (x.snippet && x.snippet !== old.snippet && old.more.length < 2 && !old.more.includes(x.snippet)) old.more.push(x.snippet);
        } else people.set(id, { url: x.url, title: x.title, snippet: x.snippet, more: [], place: x.place, found_by: 1, via: [via], text: `${x.title} ${x.snippet}` });
      }
    }
  };
  const ranked = () => [...people.values()].map(({ text, ...p }) => {
    const hit = groups.filter((g) => matched(text, g.terms).length);
    return { ...p, matched: hit.map((g) => g.label), missing: groups.filter((g) => !hit.includes(g)).map((g) => g.label), score: Math.round(hit.reduce((n, g) => n + g.weight, 0) / total * 100) };
  }).sort((x, y) => y.score - x.score || y.found_by - x.found_by || y.place - x.place);
  await run(live);
  const shown = () => ranked().filter((r) => !wrong.has(personId(r.url)));
  let rows = shown();
  // No second round once the search limit is reached; one odd failure does not stop it.
  if (secondRound && !limited && rows.filter((r) => r.score >= 50).length < 5) { await run(followUps(rows, { live, groups, place, recruiting })); rows = shown(); }
  return { rows: rows.slice(0, 30), hidden: ranked().filter((r) => wrong.has(personId(r.url))).slice(0, 30), notes, ran };
}
