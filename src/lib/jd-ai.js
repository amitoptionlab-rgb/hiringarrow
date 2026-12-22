// Optional: an AI model reads the JD, so skills outside the built-in list are found too. parseJd() stays the fallback.
export const JD_PROMPT = `You read a US IT staffing job requirement, often a forwarded email thread. Newer messages are at the top and override older ones (remote allowed, visa, rate, focus skills).
Reply with JSON only:
{"title":"","titles":[""],"must":[{"skill":"","also":[""]}],"nice":[{"skill":"","also":[""]}],"any":[["",""]],"mode":"remote|hybrid|onsite|null","min_exp":0,"visa":"any|listed|unknown","visa_list":[],"rate_min":0,"rate_max":0,"rate_flexible":false}
"must": at most 8 searchable skills, products or modules that decide who is qualified, most important first, as short names a resume would contain (for example "teamcenter", "substance compliance", "active workspace"). No soft skills. "any": groups of \"must\" skill names where the JD says one of them is enough (\"Java or Kotlin\"), else []. "also": up to 5 other ways a profile would write the same thing (abbreviations, full form, old and new product names, spelling variants); never a different or broader skill. "titles": up to 6 job titles people doing this exact work use on their profiles, without seniority words. visa_list uses only USC, GC, GC-EAD, H1B, H4-EAD, OPT, CPT, TN. Use 0 or [] when not stated. Never invent.`;

// Emails, phone numbers and mail headers are not needed to understand the job.
export const stripContacts = (text) => String(text || '')
  .replace(/^(from|to|cc|bcc):.*$/gim, '')
  .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '')
  .replace(/\+?\d?[\s.(-]*\d{3}[\s.)-]+\d{3}[\s.-]+\d{4}/g, '')
  .slice(0, 12000);

const clean = (s) => String(s ?? '').toLowerCase().replace(/["§]/g, '').trim().slice(0, 40);
const AUTH = ['USC', 'GC', 'GC-EAD', 'H1B', 'H4-EAD', 'OPT', 'CPT', 'TN'];

// Merges the model's reading into the rule-based result. Returns null when the reply has no usable skills.
export function mergeAi(jd, out, dict) {
  const terms = { ...dict };
  const take = (list, max) => (Array.isArray(list) ? list : []).map((x) => {
    const k = clean(x?.skill);
    if (k.length < 2) return null;
    terms[k] = [...new Set([...(dict[k] || []), ...(Array.isArray(x.also) ? x.also : []).map(clean).filter((a) => a.length > 1 && a !== k)])].slice(0, 6);
    return k;
  }).filter(Boolean).slice(0, max);
  const must = [...new Set(take(out?.must, 8))];
  if (!must.length) return null;
  const nice = [...new Set(take(out?.nice, 8))].filter((s) => !must.includes(s));
  // "One of these is enough" groups: only names that are really in must.
  const any = (Array.isArray(out.any) ? out.any : []).map((g) => [...new Set((Array.isArray(g) ? g : []).map(clean))].filter((s) => must.includes(s))).filter((g) => g.length > 1);
  const mode = ['remote', 'hybrid', 'onsite'].includes(out.mode) ? out.mode : jd.mode;
  const exp = Number(out.min_exp);
  const max = Number(out.rate_max) || Number(out.rate_min);
  const listed = (Array.isArray(out.visa_list) ? out.visa_list : []).filter((a) => AUTH.includes(a));
  const work_auth = out.visa === 'any' ? [] : listed.length ? listed : jd.work_auth;
  const title = clean(out.title);
  const variants = [...new Set((Array.isArray(out.titles) ? out.titles : []).map(clean).filter((t) => t.length > 2))].slice(0, 6);
  const merged = {
    title_variants: variants,
    ...jd, must, nice, any, skill_years: {}, mode, work_auth,
    work_auth_excluded: out.visa === 'any' ? [] : jd.work_auth_excluded,
    any_visa: out.visa === 'any',
    min_exp: exp > 0 && exp <= 40 ? exp : jd.min_exp,
    rate: max > 0 && max < 1000 ? { min: Number(out.rate_min) || max, max, bill: jd.rate?.bill, flexible: out.rate_flexible === true } : jd.rate,
    titles: title ? [title, ...jd.titles.filter((t) => t !== title)].slice(0, 4) : jd.titles,
  };
  merged.ask = (jd.ask || []).filter((a) => !(a === 'visa' && (out.visa === 'any' || work_auth.length)) && !(a === 'rate' && merged.rate)
    && !(a === 'onsite or remote' && mode) && !(a === 'location' && mode === 'remote') && a !== 'must-have skills' && !(a === 'years of experience' && merged.min_exp));
  return { jd: merged, dict: terms };
}
