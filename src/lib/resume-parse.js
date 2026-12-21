// Fills a consultant profile from resume text. Rules only: anything not clearly written is left empty.
import { parseJd } from './jd.js';
import { findLocation } from './geo.js';
import { jobBlocks, usage } from './experience.js';

const NOT_NAME = /resume|curriculum|vitae|profile|summary|objective|developer|engineer|analyst|manager|consultant|architect|experience|email|phone|address/i;
const AUTH = [['H4-EAD', /h-?4[- ]?ead/i], ['GC-EAD', /gc[- ]ead/i], ['USC', /u\.?s\.? citizen|\busc\b/i], ['GC', /green card|permanent resident|\bgc\b/i],
  ['H1B', /\bh-?1-?b\b/i], ['OPT', /\bopt\b/i], ['CPT', /\bcpt\b/i], ['TN', /\btn visa\b/i]];
const titleCase = (s) => s.toLowerCase().replace(/(^|[\s'-])\p{L}/gu, (c) => c.toUpperCase());

function findName(lines, filename) {
  for (const line of lines.slice(0, 5)) {
    const v = line.split(/[|,•\t]| - | – /)[0].replace(/^name\s*[:\-]\s*/i, '').trim();
    if (/^\p{L}[\p{L}.'-]*( \p{L}[\p{L}.'-]*){1,3}$/u.test(v) && !NOT_NAME.test(v)) return v === v.toUpperCase() ? titleCase(v) : v;
  }
  const fromFile = String(filename || '').replace(/\.(pdf|docx)$/i, '').replace(/[_\-.()]+/g, ' ').replace(/\b(resume|cv|updated?|latest|final|new|\d+)\b/gi, ' ').replace(/\s+/g, ' ').trim();
  return titleCase(fromFile).slice(0, 120) || 'Name not found';
}

export function parseResume(text, filename, dict, titleList, now = new Date()) {
  const lines = String(text || '').split('\n').map((l) => l.trim()).filter(Boolean);
  const header = lines.slice(0, 8).join('\n');
  const lower = String(text || '').toLowerCase();
  const firstTitle = (s) => titleList.map((t) => [t, s.indexOf(t)]).filter(([, i]) => i >= 0).sort((a, b) => a[1] - b[1])[0]?.[0];
  const title = firstTitle(header.toLowerCase()) || firstTitle(lower);
  const found = parseJd(text, dict);
  const stated = /(\d{1,2}(?:\.\d)?)\s*\+?\s*(?:years?|yrs?)(?: of)?(?: \w+){0,3}? experience/i.exec(text);
  const dated = usage(jobBlocks(text, now), () => true);
  const years = stated ? +stated[1] : dated?.years;
  const place = findLocation(header);
  // Work authorisation only from a line that is clearly about it.
  const authLine = lines.find((l) => /visa|work auth|authorization|citizen|green card/i.test(l)) || '';
  return {
    full_name: findName(lines, filename),
    title: title ? titleCase(title) : 'Title not found',
    skills: [...new Set([...found.must, ...found.nice])].slice(0, 30),
    experience_yrs: years > 0 && years <= 60 ? years : null,
    city: place?.city || null,
    state: place?.state || null,
    work_auth: AUTH.find(([, re]) => re.test(authLine))?.[0] || null,
    contact_email: /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.exec(text)?.[0] || null,
    contact_phone: /(?:\+?1[\s.-]?)?\(?\b\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/.exec(header)?.[0] || null,
  };
}
