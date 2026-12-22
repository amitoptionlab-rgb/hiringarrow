// JD parsing + candidate scoring. Pure functions, no database, no AI, no external calls.
import { findLocation, locate, miles, stateCode } from './geo.js';
import { jobBlocks, usage } from './experience.js';
const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// "java" must not match "javascript"; a full stop after a word ("knows aws.") still counts.
export const hasTerm = (text, t) => new RegExp(`(?<![a-z0-9+#.])${reEsc(t)}(?![a-z0-9+#]|\\.[a-z0-9])`).test(text);

const NICE = /nice[- ]to[- ]have|good[- ]to[- ]have|preferred|desired|desirable|\bbonus\b|(?:is|are) a plus|\ba plus\b|added advantage/;
const MUST_HEAD = /\b(required|requirements|must[- ]have|mandatory|responsibilities|qualifications|skills required)\b/;
const AUTHS = [['USC', /\busc\b|u\.?s\.? citizens?/], ['GC', /\bgc\b(?!-)|green card(?! ead)/], ['GC-EAD', /gc[- ]ead/],
  ['H1B', /\bh-?1-?b\b/], ['H4-EAD', /h4[- ]?ead/], ['OPT', /\bopt\b(?! (?:for|in|out))/], ['CPT', /\bcpt\b/], ['TN', /\btn (?:visa|status)\b/]];

// Splits the JD into must-have and nice-to-have text. A heading such as "Preferred skills:" switches the mode until a required-style heading.
function sections(jd) {
  const must = [], nice = [];
  let inNice = false;
  for (const line of jd.split(/\n|(?<=[.!?;])\s+/)) {
    const t = line.trim();
    if (!t) continue;
    const heading = t.length < 60 && (/:$/.test(t) || !/[,.]/.test(t));
    const inline = /:\s*\S/.test(t);
    if (heading && !inline && NICE.test(t)) { inNice = true; nice.push(t); continue; }
    if (heading && MUST_HEAD.test(t)) inNice = false;
    (inNice || NICE.test(t) ? nice : must).push(t);
  }
  return { must: must.join('\n'), nice: nice.join('\n') };
}

// Skills where knowing one makes learning another quicker. Partial credit only: the asked skill stays "missing".
const RELATED = [['postgresql', 'mysql', 'sql server', 'oracle'], ['aws', 'azure', 'gcp'], ['react', 'angular', 'vue'],
  ['tableau', 'power bi', 'looker', 'qlik'], ['snowflake', 'redshift', 'bigquery'], ['jenkins', 'github actions']];
const RELATED_CREDIT = 0.4, LISTED_ONLY = 0.7, LOCAL_ONLY_CAP = 30;

// "Java or Kotlin", "AWS, Azure or GCP": any one of them is enough.
function anyOf(text, skills, terms) {
  const found = skills.flatMap((k, i) => (terms.get(k) || [k]).map((t) => [t, i])).sort((a, b) => b[0].length - a[0].length);
  let marked = text;
  for (const [t, i] of found) marked = marked.replace(new RegExp(`(?<![a-z0-9+#.])${reEsc(t)}(?![a-z0-9+#]|\\.[a-z0-9])`, 'g'), `§${i}§`);
  return [...marked.matchAll(/§\d+§(?:[ \t]*,[ \t]*§\d+§)*[ \t]*,?[ \t]*\bor\b[ \t]*§\d+§/g)]
    .map((m) => [...new Set([...m[0].matchAll(/§(\d+)§/g)].map((x) => skills[+x[1]]))]).filter((g) => g.length > 1);
}

export function parseJd(raw, dict, extraSkills = [], titleList = []) {
  // "React JS" is React, not React plus JavaScript.
  const jd = String(raw || '').toLowerCase().replace(/\b(react|node|angular|vue)[ -]js\b/g, '$1js');
  const { must: mustText, nice: niceText } = sections(jd);
  const alias = new Map(Object.entries(dict).flatMap(([k, al]) => al.map((a) => [a, k])));
  const terms = new Map(Object.entries(dict).map(([k, al]) => [k, [k, ...al]]));
  for (const s of extraSkills) { const k = alias.get(s) || s; if (!terms.has(k)) terms.set(k, [k]); }
  const all = [...terms.values()].flat();
  const pick = (text) => [...terms].map(([k, t]) => {
    // "Spring Boot" must not also count as "spring", nor "SQL Server" as "sql".
    const longer = all.filter((x) => !t.includes(x) && t.some((y) => x !== y && x.includes(y) && hasTerm(x, y)));
    const rest = longer.reduce((s, x) => s.replaceAll(x, ' '.repeat(x.length)), text);
    const at = t.filter((x) => hasTerm(rest, x)).map((x) => rest.indexOf(x));
    return at.length ? [k, Math.min(...at)] : null;
  }).filter(Boolean).sort((a, b) => a[1] - b[1]).map(([k]) => k);
  const must = pick(mustText);
  const nice = pick(niceText).filter((s) => !must.includes(s));

  const years = [...mustText.matchAll(/(\d{1,2})\s*(?:\+|(?:-|–|to)\s*\d{1,2})?\s*\+?\s*(?:years?|yrs?)\b/g)].map((m) => +m[1]).filter((n) => n > 0 && n <= 40);
  const auth = [], authNo = [], engagement = [], engagementNo = [];
  for (const line of jd.split(/\n|(?<=[.!?;])\s+/)) {
    const neg = (re) => new RegExp(`\\b(?:no|not)\\b[^.;,]{0,25}(?:${re.source})`).test(line);
    // "W2 or H1B transfer": H1B is also accepted, it is not the only visa allowed.
    const alsoH1b = /\bw2\b\s*(?:or|and|\/|&)\s*h-?1-?b\b/.test(line);
    for (const [a, re] of AUTHS) if (re.test(line) && !(a === 'H1B' && alsoH1b)) (neg(re) ? authNo : auth).push(a);
    for (const e of ['c2c', 'w2', '1099']) { const re = new RegExp(`\\b${e}\\b`); if (re.test(line)) (neg(re) ? engagementNo : engagement).push(e.toUpperCase()); }
  }
  const titleLine = /(?:job title|title|role|position)\s*[:\-–]\s*([^\n|,(]{3,60})/.exec(jd)?.[1]?.trim();
  const titles = [...new Set([...(titleLine ? [titleLine] : []), ...titleList.filter((t) => hasTerm(jd, t))])].slice(0, 4);
  // "3+ years of AWS" or "AWS: 3 years" means that skill needs its own experience.
  const skill_years = {};
  for (const k of [...must, ...nice]) {
    for (const t of terms.get(k) || [k]) {
      const s = reEsc(t);
      const hit = new RegExp(`(\\d{1,2})\\s*\\+?\\s*(?:years?|yrs?)(?: of)?(?: (?:hands[- ]on|strong|working|experience|exp))*(?: (?:in|with|on|of))? ${s}(?![a-z0-9+#])`).exec(jd)
        || new RegExp(`(?<![a-z0-9+#.])${s}\\s*[:(\\-–]\\s*(\\d{1,2})\\s*\\+?\\s*(?:years?|yrs?)`).exec(jd);
      if (hit) { skill_years[k] = +hit[1]; break; }
    }
  }
  // "$60/hr", "$55-60/hr", "55/hr to 65/hr". The "$" is optional because "/hr" already says it is pay.
  const pay = /(?<![\d.,])(\d{2,3})(?:\s?(?:\/|per )\s?(?:hr|hour))?(?:\s?(?:-|–|to)\s?\$?\s?(\d{2,3}))?\s?(?:\/|per )\s?(?:hr\b|hour)/.exec(jd);
  const rate = pay ? { min: +pay[1], max: +(pay[2] || pay[1]), bill: /\bbill(?:ing)? rate\b/.test(jd) } : null;
  const duration = /\bduration\s*[:\-–]\s*([^\n|]{2,30})/.exec(jd)?.[1]?.trim() || null;
  const AREA = '(banking|healthcare|insurance|retail|telecom|pharma|financial services|capital markets)';
  const domain = (new RegExp(`\\b${AREA}\\s+(?:domain|industry)`).exec(jd) || new RegExp(`\\b(?:domain|industry)\\s*[:\\-–]\\s*${AREA}`).exec(jd))?.[1] || null;
  const local_only = /\blocals? (?:candidates? )?only\b|\bonly locals?\b|\bmust be local\b|\bno relocation\b/.test(jd);
  const days = +(/\b([1-4])\s*days?\s*(?:a week\s*|per week\s*)?(?:on-?site|in (?:the )?office)/.exec(jd)?.[1] || 0);
  const mode = days || /\bhybrid\b/.test(jd) ? 'hybrid' : /\bon-?site\b/.test(jd) ? 'onsite' : /\bremote\b/.test(jd) ? 'remote' : null;
  const location = findLocation(raw);
  // Things a recruiter should get from the client before calling anyone.
  const ask = [!must.length && 'must-have skills', !location && mode !== 'remote' && 'location', !mode && 'onsite or remote',
    !rate && 'rate', !auth.length && !authNo.length && !/\bh-?1-?b\b/.test(jd) && 'visa', !years.length && 'years of experience'].filter(Boolean);
  return {
    rate, duration, domain, local_only, onsite_days: days || null, ask,
    skill_years, location,
    must, nice, any: anyOf(mustText, must, terms), titles, min_exp: years.length ? Math.max(...years) : null,
    work_auth: [...new Set(auth)], work_auth_excluded: [...new Set(authNo)],
    engagement: [...new Set(engagement)], engagement_excluded: [...new Set(engagementNo)],
    mode,
  };
}

const words = (s) => String(s || '').toLowerCase().split(/[^a-z0-9+#]+/).filter((w) => w.length > 1 && !['senior', 'sr', 'jr', 'junior', 'lead'].includes(w));

// Score 0-100. Weights: must 60, nice 15, experience 15, title 10. Parts the JD does not mention are left out.
export function scoreCandidate(c, jd, dict, now = new Date()) {
  const tags = new Set((c.skills || []).map((s) => s.toLowerCase()));
  const resume = String(c.resume_text || '').toLowerCase();
  const where = (k) => { const t = [k, ...(dict[k] || [])]; return t.some((x) => tags.has(x)) ? 1 : t.some((x) => hasTerm(resume, x)) ? 0.8 : 0; };
  const blocks = jobBlocks(c.resume_text, now);
  const thisMonth = now.getFullYear() * 12 + now.getMonth();
  const evidence = {}, shortSkills = [], oldSkills = [], listedOnly = [];
  // Dated jobs lower a skill that is old or too short. A resume without dates is not penalised.
  const value = (k) => {
    const base = where(k);
    const u = base && usage(blocks, (text) => [k, ...(dict[k] || [])].some((t) => hasTerm(text, t)));
    if (!u) {
      // Dated jobs exist but none mentions the skill: it may be a keyword in a skills list.
      if (base && blocks.length) { listedOnly.push(k); return base * LISTED_ONLY; }
      return base;
    }
    evidence[k] = { years: u.years, last: u.last };
    const idle = (thisMonth - u.monthsAgoEnd) / 12;
    if (idle > 2) oldSkills.push(`${k} (last used ${u.last})`);
    const need = jd.skill_years?.[k];
    if (need && u.years < need) shortSkills.push(`${k}: ${u.years} yrs found, JD asks ${need}+`);
    return base * (idle <= 2 ? 1 : idle <= 5 ? 0.8 : 0.6) * (need ? 0.5 + 0.5 * Math.min(1, u.years / need) : 1);
  };
  const hits = (list) => list.map((s) => [s, value(s)]);
  const m = hits(jd.must), n = hits(jd.nice), parts = [];
  const cover = (h) => h.reduce((a, [, v]) => a + v, 0) / h.length;
  // An "A or B" group counts as one requirement, scored by the best skill in it.
  const related = [], need = [], grouped = new Set();
  const valueOf = new Map(m);
  for (const g of jd.any || []) {
    const h = g.filter((s) => valueOf.has(s) && !grouped.has(s));
    if (h.length < 2) continue;
    h.forEach((s) => grouped.add(s));
    need.push([h.join(' or '), Math.max(...h.map((s) => valueOf.get(s)))]);
  }
  need.push(...m.filter(([s]) => !grouped.has(s)).map((x) => [...x]));
  for (const item of need) {
    if (item[1] || item[0].includes(' or ')) continue;
    const other = RELATED.find((g) => g.includes(item[0]))?.find((x) => x !== item[0] && where(x));
    if (other) { related.push(`${other} (JD asks ${item[0]})`); item[1] = RELATED_CREDIT; }
  }
  const has = new Set(m.filter(([, v]) => v).map(([s]) => s));
  if (need.length) parts.push([60, cover(need)]);
  if (n.length) parts.push([m.length ? 15 : 60, cover(n)]);
  const exp = c.experience_yrs == null ? null : Number(c.experience_yrs);
  if (jd.min_exp) parts.push([15, exp == null ? 0 : Math.min(1, exp / jd.min_exp)]);
  const title = words(c.title);
  if (jd.titles.length) parts.push([10, Math.max(...jd.titles.map((t) => { const w = words(t); return w.length ? w.filter((x) => title.includes(x)).length / w.length : 0; }))]);
  const flags = [];
  let distance = null;
  if (jd.location && jd.mode !== 'remote') {
    const home = locate(c.city, c.state);
    distance = miles(home, jd.location);
    const sameState = stateCode(c.state) === jd.location.state;
    const near = distance !== null && distance <= 50;
    const fit = near ? 1 : distance !== null && distance <= 100 ? 0.7 : c.relocate ? 0.6 : sameState ? 0.4 : !c.state ? 0.3 : 0;
    parts.push([15, fit]);
    const place = `${jd.location.city}, ${jd.location.state}`;
    if (!home) flags.push(`Location not confirmed (JD: ${place})`);
    else if (!near) flags.push(`${distance} miles from ${place}${c.relocate ? ', open to relocate' : ''}`);
  }
  if (jd.local_only && distance !== null && distance > 50) flags.push('JD asks for local candidates only');
  const ownRate = c.rate_usd_hr == null ? null : Number(c.rate_usd_hr);
  // A bill rate is what the client pays, so a consultant asking the same amount leaves no margin.
  if (jd.rate?.bill && ownRate >= jd.rate.max) flags.push(`Rate $${ownRate}/hr leaves no margin under bill rate $${jd.rate.max}/hr`);
  else if (jd.rate && !jd.rate.flexible && ownRate > jd.rate.max) flags.push(`Rate $${ownRate}/hr is above JD $${jd.rate.max}/hr`);
  if (jd.domain && resume && !hasTerm(resume, jd.domain)) flags.push(`${jd.domain} domain not seen in resume`);
  flags.push(...shortSkills);
  if (related.length) flags.push(`Related skill only: ${related.join(', ')}`);
  if (listedOnly.length) flags.push(`Listed but not shown in any job: ${listedOnly.join(', ')}`);
  if (oldSkills.length) flags.push(`Not used recently: ${oldSkills.join(', ')}`);
  if (jd.min_exp && (exp == null || exp < jd.min_exp)) flags.push(exp == null ? `Experience not set (JD asks ${jd.min_exp}+)` : `${exp} yrs, JD asks ${jd.min_exp}+`);
  if (c.work_auth && (jd.work_auth_excluded.includes(c.work_auth) || (jd.work_auth.length && !jd.work_auth.includes(c.work_auth)))) flags.push(`JD work authorization does not include ${c.work_auth}`);
  else if (!c.work_auth && (jd.work_auth.length || jd.work_auth_excluded.length)) flags.push('Work authorization not set, confirm');
  const eng = c.engagement || [];
  if (eng.length && (eng.every((e) => jd.engagement_excluded.includes(e)) || (jd.engagement.length && !eng.some((e) => jd.engagement.includes(e))))) flags.push(`Engagement ${eng.join('/')} may not fit JD`);
  if (jd.mode === 'remote' && !c.remote_ok) flags.push('Not marked remote OK');
  const all = [...m, ...n];
  const total = parts.reduce((a, [w]) => a + w, 0);
  return {
    // "Local only" is a hard condition: a far candidate never ranks as a good fit.
    score: Math.min(jd.local_only && distance > 50 ? LOCAL_ONLY_CAP : 100, total ? Math.round(parts.reduce((a, [w, v]) => a + w * v, 0) / total * 100) : 0),
    matched_skills: all.filter(([, v]) => v).map(([s]) => s),
    resume_only: all.filter(([s, v]) => v && where(s) === 0.8).map(([s]) => s),
    evidence, distance_miles: distance,
    missing_must: need.filter(([s]) => !s.split(' or ').some((x) => has.has(x))).map(([s]) => s),
    flags,
  };
}
