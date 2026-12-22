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
