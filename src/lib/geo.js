// US city lookup and distance, fully offline (zipcodes package).
import zipcodes from 'zipcodes';

const ABBR = zipcodes.states.abbr; // { TX: 'TEXAS', ... }
export const stateCode = (s) => {
  const v = String(s || '').trim().toUpperCase();
  return ABBR[v] ? v : Object.keys(ABBR).find((k) => ABBR[k] === v) || null;
};
export function locate(city, state) {
  const st = stateCode(state), c = String(city || '').trim();
  if (!st || !c) return null;
  const hit = zipcodes.lookupByName(c, st)[0];
  return hit ? { city: hit.city, state: st, zip: hit.zip } : null;
}
export const miles = (a, b) => (a && b ? (a.zip === b.zip ? 0 : zipcodes.distance(a.zip, b.zip)) : null);

// The recruiter's own office address sits in the signature and must not be read as the job location.
const SIGNATURE = /\n\s*(?:thanks?(?: you| & regards| and regards)?|(?:best |warm |kind )?regards|sincerely|_{5,}|-{5,})[\s,.!]*(?=\n|$)/i;
const LABEL = /(?:^|\n)[ \t*]*(?:job |work )?location[ \t*]*[:\-–][ \t*]*([^\n]+)/i;

function inLine(text, commaOptional) {
  const sep = commaOptional ? '(?:[ \\t]*[,/\\-][ \\t]*|[ \\t]+)' : ',[ \\t]*';
  for (const m of text.matchAll(new RegExp(`([A-Za-z][A-Za-z. ]{1,40}?)${sep}([A-Z]{2}\\b|[A-Z][a-z]+(?: [A-Z][a-z]+)?)`, 'g'))) {
    const words = m[1].trim().split(/\s+/);
    for (let n = Math.min(3, words.length); n > 0; n--) {
      const hit = locate(words.slice(-n).join(' '), m[2]);
      if (hit) return hit;
    }
  }
  return null;
}

// A "Location:" line wins. Otherwise "City, ST" or "City, State" anywhere above the signature.
// A two letter state must be upper case, so ", or" and ", in" are not read as Oregon or Indiana.
export function findLocation(text) {
  const all = String(text || '').replace(/\r/g, '');
  const labelled = LABEL.exec(all)?.[1];
  if (labelled) return inLine(labelled, true);
  const body = all.split(SIGNATURE)[0];
  // "our client in Charlotte NC": no comma, so require "in" or "at" and an upper case state.
  const loose = /\b(?:in|at) ([A-Z][a-z]+(?: [A-Z][a-z]+){0,2} [A-Z]{2})\b/.exec(body)?.[1];
  return inLine(body, false) || (loose ? inLine(loose, true) : null);
}

// "Dallas, TX" -> the ways LinkedIn writes that place.
export function linkedinPlaces(location) {
  const [city, state] = String(location || '').split(',').map((x) => x.replace(/["\r\n]/g, ' ').trim());
  if (!city) return ['United States'];
  const code = stateCode(state || city);
  const name = code && ABBR[code].toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
  if (!state) return name ? [`${name}, United States`] : [city, `Greater ${city}`];
  return name ? [`${city}, ${name}`, `Greater ${city}`, `${city} Metropolitan Area`] : [city];
}
