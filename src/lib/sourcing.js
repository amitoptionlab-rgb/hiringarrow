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
const strip = (s) => String(s || '').replace(/<[^>]*>/g, '').slice(0, 300);

async function getJson(fetchFn, url, headers) {
  const r = await fetchFn(url, { headers, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(r.status === 403 || r.status === 429 ? 'Search limit reached, try again later.' : `Search failed (${r.status}).`);
  return r.json();
}

export async function searchLinkedin(query, skills, key, fetchFn = fetch, city = '') {
  const d = await getJson(fetchFn, 'https://api.search.brave.com/res/v1/web/search?count=20&country=us&q=' + encodeURIComponent(query), { Accept: 'application/json', 'X-Subscription-Token': key });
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

// ---------- skill-wise Boolean strings from a JD ----------
// Titles differ from company to company, so these strings use skills only. Brave takes at most 400 characters and 50 words.
const fits = (q) => q.length <= 400 && q.split(/\s+/).length <= 50;

export function buildStrings({ skills, nice, any, aliases, location } = {}) {
  const must = list(skills, 8), extra = list(nice, 4).filter((s) => !must.includes(s));
  const also = aliases && typeof aliases === 'object' ? aliases : {};
  const spell = (k) => [k, ...list(Object.hasOwn(also, k) ? also[k] : [], 5)];
  // "Java or Kotlin" is one requirement. Order is kept: the JD reader puts the most important skill first.
  const used = new Set();
  const group = (s) => {
    const g = (Array.isArray(any) ? any : []).map((x) => list(x, 6)).find((x) => x.includes(s));
    const names = (g ? [s, ...g.filter((x) => x !== s && must.includes(x))] : [s]).filter((x) => !used.has(x));
    names.forEach((x) => used.add(x));
    return names.length ? { label: names.join(' or '), names, terms: names.flatMap(spell) } : null;
  };
  const core = must.map(group).filter(Boolean), good = extra.map(group).filter(Boolean);
  if (!core.length) return { strings: [], groups: [] };

  const [a, b, c, d] = core;
  const wide = core.slice(1, 4);
  const plans = [
    ['Top skills', [a, b, c]],
    ['Different third skill', d && [a, b, d]],
    ['Second angle', (good[0] || d) && c && [a, c, good[0] || d]],
    ['Wider net', wide.length > 1 && [a, { names: wide.flatMap((g) => g.names), terms: wide.flatMap((g) => g.terms) }]],
  ];
  const places = linkedinPlaces(clean(location, 60)).map((p) => `"${p}"`);
  const clause = (g, n) => {
    const terms = [...new Set(g.names.flatMap((k) => spell(k).slice(0, n)))].map(quote);
    return terms.length > 1 ? `(${terms.join(' OR ')})` : terms[0];
  };
  const write = (groups) => {
    for (let parts = groups; parts.length; parts = parts.slice(0, -1)) {
      for (const [n, p] of [[3, places.length], [2, places.length], [2, 1], [1, 1]]) {
        const where = p > 1 ? `(${places.slice(0, p).join(' OR ')})` : places[0];
        const q = [...parts.map((g) => clause(g, n)), where].join(' ');
        if (fits(`site:www.linkedin.com/in ${q}`)) return q;
      }
    }
    return '';
  };
  const seen = new Set();
  const strings = [];
  for (const [label, groups] of plans) {
    if (!groups) continue;
    const q = write(groups.filter(Boolean));
    if (q && !seen.has(q)) { seen.add(q); strings.push({ label, keywords: q, query: `site:www.linkedin.com/in ${q}` }); }
  }
  return { strings, groups: [...core.map((g, i) => ({ ...g, weight: Math.max(2, 6 - i) })), ...good.map((g) => ({ ...g, weight: 1 }))] };
}

const RECRUITER = /recruiter|recruiting|talent acquisition|staffing|sourcer/i;

// Runs every string, merges the same person and ranks by the skills visible in the search result text.
export async function searchPeople({ strings, groups }, key, { fetchFn = fetch, city = '', wait = 1100 } = {}) {
  const people = new Map(), notes = [];
  const total = groups.reduce((n, g) => n + g.weight, 0);
  for (const [i, s] of strings.entries()) {
    // The smaller Brave plans allow one request a second.
    if (i && wait) await new Promise((done) => setTimeout(done, wait));
    let found;
    try { found = await searchLinkedin(s.query, [], key, fetchFn, city); } catch (e) { notes.push(`${s.label}: ${e.message}`); continue; }
    for (const x of found) {
      if (RECRUITER.test(x.title)) continue;
      const id = x.url.toLowerCase().split(/[?#]/)[0].replace(/\/+$/, '');
      const old = people.get(id);
      if (old) { old.text += ` ${x.title} ${x.snippet}`; old.found_by += 1; old.place ||= x.place; }
      else people.set(id, { url: x.url, title: x.title, snippet: x.snippet, place: x.place, found_by: 1, text: `${x.title} ${x.snippet}` });
    }
  }
  const rows = [...people.values()].map(({ text, ...p }) => {
    const hit = groups.filter((g) => matched(text, g.terms).length);
    return { ...p, matched: hit.map((g) => g.label), missing: groups.filter((g) => !hit.includes(g)).map((g) => g.label), score: Math.round(hit.reduce((n, g) => n + g.weight, 0) / total * 100) };
  }).sort((x, y) => y.score - x.score || y.found_by - x.found_by || y.place - x.place).slice(0, 30);
  return { rows, notes };
}
