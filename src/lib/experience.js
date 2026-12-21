// Reads dated jobs from resume text, then works out how long and how recently each skill was used.
const MON = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DATE = String.raw`(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?[ ,'’-]*(?:19|20)\d\d|(?:0?[1-9]|1[0-2])/(?:19|20)\d\d|(?:19|20)\d\d)`;
const RANGE = new RegExp(String.raw`\b(${DATE})\s*(?:-|–|—|\bto\b)\s*(${DATE}|present|current|till date|to date|now)\b`, 'i');
const STOP = /^\s*(education|academics?|certifications?|technical skills|skills|summary|professional summary)\b.{0,20}$/i;

const toMonth = (s, now) => {
  const v = s.toLowerCase();
  if (/present|current|date|now/.test(v)) return now.getFullYear() * 12 + now.getMonth();
  const year = +v.match(/(19|20)\d\d/)[0];
  const num = /^(\d{1,2})\//.exec(v);
  const month = num ? +num[1] - 1 : Math.max(0, MON.indexOf(v.slice(0, 3)));
  return year * 12 + month;
};

export function jobBlocks(text, now = new Date()) {
  const blocks = [];
  let cur = null, inEducation = false;
  for (const line of String(text || '').split('\n')) {
    if (STOP.test(line)) { cur = null; inEducation = /educ|academ/i.test(line); continue; }
    if (/^\s*(work |professional )?(experience|employment)( history)?\b.{0,10}$/i.test(line)) { inEducation = false; continue; }
    const m = RANGE.exec(line);
    if (m && !inEducation) {
      const from = toMonth(m[1], now), to = Math.min(toMonth(m[2], now), now.getFullYear() * 12 + now.getMonth());
      if (to >= from) { cur = { from, to: Math.max(to, from + 1), text: '' }; blocks.push(cur); }
    }
    if (cur) cur.text += line.toLowerCase() + '\n';
  }
  return blocks;
}

// Overlapping jobs are counted once.
export function usage(blocks, has) {
  const spans = blocks.filter((b) => has(b.text)).map((b) => [b.from, b.to]).sort((a, b) => a[0] - b[0]);
  if (!spans.length) return null;
  let months = 0, end = -Infinity;
  for (const [from, to] of spans) { if (to > end) { months += to - Math.max(from, end); end = to; } }
  return { years: Math.round(months / 12 * 10) / 10, last: Math.floor(end / 12), monthsAgoEnd: end };
}
