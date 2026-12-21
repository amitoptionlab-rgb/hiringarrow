// JD parsing + candidate scoring. Pure functions, no database, no AI, no external calls.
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
    if (heading && NICE.test(t)) { inNice = true; nice.push(t); continue; }
    if (heading && MUST_HEAD.test(t)) inNice = false;
    (inNice || NICE.test(t) ? nice : must).push(t);
  }
  return { must: must.join('\n'), nice: nice.join('\n') };
}

export function parseJd(raw, dict, extraSkills = [], titleList = []) {
  const jd = String(raw || '').toLowerCase();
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
    for (const [a, re] of AUTHS) if (re.test(line)) (neg(re) ? authNo : auth).push(a);
    for (const e of ['c2c', 'w2', '1099']) { const re = new RegExp(`\\b${e}\\b`); if (re.test(line)) (neg(re) ? engagementNo : engagement).push(e.toUpperCase()); }
  }
  const titleLine = /(?:job title|title|role|position)\s*[:\-–]\s*([^\n|,(]{3,60})/.exec(jd)?.[1]?.trim();
  const titles = [...new Set([...(titleLine ? [titleLine] : []), ...titleList.filter((t) => hasTerm(jd, t))])].slice(0, 4);
  return {
    must, nice, titles, min_exp: years.length ? Math.max(...years) : null,
    work_auth: [...new Set(auth)], work_auth_excluded: [...new Set(authNo)],
    engagement: [...new Set(engagement)], engagement_excluded: [...new Set(engagementNo)],
    mode: /\bhybrid\b/.test(jd) ? 'hybrid' : /\bon-?site\b/.test(jd) ? 'onsite' : /\bremote\b/.test(jd) ? 'remote' : null,
  };
}

const words = (s) => String(s || '').toLowerCase().split(/[^a-z0-9+#]+/).filter((w) => w.length > 1 && !['senior', 'sr', 'jr', 'junior', 'lead'].includes(w));

// Score 0-100. Weights: must 60, nice 15, experience 15, title 10. Parts the JD does not mention are left out.
export function scoreCandidate(c, jd, dict) {
  const tags = new Set((c.skills || []).map((s) => s.toLowerCase()));
  const resume = String(c.resume_text || '').toLowerCase();
  const where = (k) => { const t = [k, ...(dict[k] || [])]; return t.some((x) => tags.has(x)) ? 1 : t.some((x) => hasTerm(resume, x)) ? 0.8 : 0; };
  const hits = (list) => list.map((s) => [s, where(s)]);
  const m = hits(jd.must), n = hits(jd.nice), parts = [];
  const cover = (h) => h.reduce((a, [, v]) => a + v, 0) / h.length;
  if (m.length) parts.push([60, cover(m)]);
  if (n.length) parts.push([m.length ? 15 : 60, cover(n)]);
  const exp = c.experience_yrs == null ? null : Number(c.experience_yrs);
  if (jd.min_exp) parts.push([15, exp == null ? 0 : Math.min(1, exp / jd.min_exp)]);
  const title = words(c.title);
  if (jd.titles.length) parts.push([10, Math.max(...jd.titles.map((t) => { const w = words(t); return w.length ? w.filter((x) => title.includes(x)).length / w.length : 0; }))]);
  const flags = [];
  if (jd.min_exp && (exp == null || exp < jd.min_exp)) flags.push(exp == null ? `Experience not set (JD asks ${jd.min_exp}+)` : `${exp} yrs, JD asks ${jd.min_exp}+`);
  if (c.work_auth && (jd.work_auth_excluded.includes(c.work_auth) || (jd.work_auth.length && !jd.work_auth.includes(c.work_auth)))) flags.push(`JD work authorization does not include ${c.work_auth}`);
  else if (!c.work_auth && (jd.work_auth.length || jd.work_auth_excluded.length)) flags.push('Work authorization not set, confirm');
  const eng = c.engagement || [];
  if (eng.length && (eng.every((e) => jd.engagement_excluded.includes(e)) || (jd.engagement.length && !eng.some((e) => jd.engagement.includes(e))))) flags.push(`Engagement ${eng.join('/')} may not fit JD`);
  if (jd.mode === 'remote' && !c.remote_ok) flags.push('Not marked remote OK');
  const all = [...m, ...n];
  const total = parts.reduce((a, [w]) => a + w, 0);
  return {
    score: total ? Math.round(parts.reduce((a, [w, v]) => a + w * v, 0) / total * 100) : 0,
    matched_skills: all.filter(([, v]) => v).map(([s]) => s),
    resume_only: all.filter(([, v]) => v === 0.8).map(([s]) => s),
    missing_must: m.filter(([, v]) => !v).map(([s]) => s),
    flags,
  };
}
