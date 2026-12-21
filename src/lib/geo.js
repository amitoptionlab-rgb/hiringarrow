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

// Finds "City, ST" or "City, State" in a job description. "Onsite in Fort Worth, TX" -> Fort Worth.
export function findLocation(text) {
  for (const m of String(text || '').matchAll(/([A-Za-z][A-Za-z. ]{1,40}?),[ \t]*([A-Za-z]{2}\b|[A-Z][a-z]+(?: [A-Z][a-z]+)?)/g)) {
    // A two letter state must be upper case, so ", or" and ", in" are not read as Oregon or Indiana.
    if (m[2].length === 2 && m[2] !== m[2].toUpperCase()) continue;
    const words = m[1].trim().split(/\s+/);
    for (let n = Math.min(3, words.length); n > 0; n--) {
      const hit = locate(words.slice(-n).join(' '), m[2]);
      if (hit) return hit;
    }
  }
  return null;
}
