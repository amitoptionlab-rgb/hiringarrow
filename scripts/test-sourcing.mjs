import { buildSourcing, searchLinkedin, searchGithub } from '../src/lib/sourcing.js';
let failed = 0;
const check = (name, ok, extra) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : '   -> ' + JSON.stringify(extra)}`); if (!ok) failed++; };
const s = buildSourcing({ titles: ['java developer'], skills: ['java', 'spring boot'], location: 'Dallas' });
check('linkedin query', s.queries.linkedin === 'site:www.linkedin.com/in "java developer" java "spring boot" ("Dallas" OR "Greater Dallas")', s.queries);
check('github query', s.queries.github === 'type:user language:java location:Dallas', s.queries);
check('no language, no github', !buildSourcing({ skills: ['tableau'] }).queries.github);
check('quotes cannot break the query', !buildSourcing({ skills: ['a" OR "b'] }).queries.linkedin.includes('a"'));
const tx = buildSourcing({ skills: ['java'], location: 'Dallas, TX' });
check('city and state written as LinkedIn does', tx.queries.linkedin.includes('("Dallas, Texas" OR "Greater Dallas" OR "Dallas Metropolitan Area")') && tx.queries.github.endsWith('location:Dallas'), tx.queries);
check('no location still means US', buildSourcing({ skills: ['java'] }).queries.linkedin.endsWith('"United States"'));
const fake = (body, ok = true, status = 200) => async () => ({ ok, status, json: async () => body });
const li = await searchLinkedin('x', ['java', 'aws'], 'k', fake({ web: { results: [
  { url: 'https://www.linkedin.com/in/one', title: 'Dev', description: 'Java only' },
  { url: 'https://in.linkedin.com/in/abroad', title: 'Java AWS', description: '' },
  { url: 'https://www.linkedin.com/jobs/view/1', title: 'Job', description: 'java aws' },
  { url: 'https://www.linkedin.com/in/two', title: 'Java <strong>AWS</strong>', description: '' },
] } }));
check('only profile URLs, best first', li.length === 2 && li[0].url.endsWith('/two') && li[0].title === 'Java AWS', li);
const gh = await searchGithub('x', '', fake({ items: [{ login: 'abc', html_url: 'https://github.com/abc' }, { login: 'bad', html_url: 'javascript:alert(1)' }] }));
check('only github profile URLs', gh.length === 1, gh);
check('rate limit message', await searchGithub('x', '', fake({}, false, 403)).then(() => false, (e) => /limit/.test(e.message)));
process.exit(failed ? 1 : 0);
