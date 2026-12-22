import { judgeInput, applyVerdicts } from '../src/lib/judge.js';
import { buildSourcing, buildStrings, searchPeople, searchLinkedin, searchGithub } from '../src/lib/sourcing.js';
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
const jd = { skills: ['teamcenter', 'substance compliance', 'active workspace', 'bmide', 'java', 'kotlin'], nice: ['rac'], any: [['java', 'kotlin']],
  aliases: { teamcenter: ['siemens teamcenter', 'tcua'], 'active workspace': ['aws teamcenter'] }, roles: ['Sr. Teamcenter Developer', 'PLM Developer'], location: 'Dallas, TX' };
const plan = buildStrings(jd);
check('several recruiter strings', plan.strings.length === 4 && new Set(plan.strings.map((x) => x.keywords)).size === 4, plan.strings);
check('AND between concepts, OR inside, NOT for noise', plan.strings[0].keywords.startsWith('(teamcenter OR "siemens teamcenter" OR tcua) AND "substance compliance" AND ') && plan.strings[0].keywords.includes('NOT (recruiter OR "talent acquisition"'), plan.strings[0]);
check('title variants without seniority', plan.strings[1].keywords.startsWith('("teamcenter developer" OR "plm developer") AND '), plan.strings[1]);
check('live queries stay plain', plan.live.length === 6 && plan.live.every((x) => !/\(| OR | AND /.test(x.query)), plan.live);
check('inside Brave limits', plan.live.every((x) => x.query.length <= 400 && x.query.split(/\s+/).length <= 50), plan.live);
check('another spelling is searched', plan.live.some((x) => x.query.includes('"siemens teamcenter"')), plan.live);
check('or group is one requirement', plan.groups.some((g) => g.label === 'java or kotlin'), plan.groups);
check('one skill still works', buildStrings({ skills: ['java'] }).strings.length === 1 && buildStrings({ skills: ['java'] }).live.length === 1);
check('no skills, no strings', !buildStrings({}).strings.length);
const long = buildStrings({ skills: Array.from({ length: 6 }, (_, i) => `very long product module name ${i}`), location: 'Dallas, TX' });
check('long names stay inside limits', long.live.length && long.live.every((x) => x.query.length <= 400), long.live);
let calls = 0;
const pages = async () => ({ ok: true, json: async () => ({ web: { results: calls++ ? [
  { url: 'https://www.linkedin.com/in/best/', title: 'Engineer', description: 'Substance Compliance, Active Workspace' },
] : [
  { url: 'https://www.linkedin.com/in/weak', title: 'Analyst', description: 'Java' },
  { url: 'https://www.linkedin.com/in/best', title: 'PLM', description: 'Siemens Teamcenter' },
  { url: 'https://www.linkedin.com/in/hr', title: 'Technical Recruiter', description: 'Teamcenter' },
] } }) });
const found = await searchPeople(plan, 'k', { fetchFn: pages, wait: 0 });
check('merged, ranked, recruiters removed', found.rows.length === 2 && found.rows[0].url.includes('/best') && found.rows[0].matched.length === 3 && found.rows[0].found_by === 9, found.rows);
check('a failed search is reported', (await searchPeople(plan, 'k', { fetchFn: fake({}, false, 429), wait: 0 })).notes.length === 6);
check('second round runs when few are good', found.ran.length === 9 && found.ran.length === new Set(found.ran).size, found.ran);
const enough = async () => ({ ok: true, json: async () => ({ web: { results: [1, 2, 3, 4, 5].map((n) => ({ url: `https://www.linkedin.com/in/p${n}`, title: 'Dev', description: 'teamcenter substance compliance active workspace' })) } }) });
check('no second round when enough are good', (await searchPeople(plan, 'k', { fetchFn: enough, wait: 0 })).ran.length === 6);
const rows = [
  { title: 'Ravi Kumar - PLM Developer | LinkedIn', snippet: 'Ravi builds Teamcenter substance compliance. ravi@x.com', score: 60 },
  { title: 'Asha - Student', snippet: 'Teamcenter course', score: 90 },
  { title: 'Sam - Engineer', snippet: 'CAD work', score: 10 },
];
check('name and email are not sent', !/ravi/i.test(judgeInput({ must: ['teamcenter'] }, rows)), judgeInput({ must: ['teamcenter'] }, rows));
const v = applyVerdicts(rows, { people: [{ id: 1, verdict: 'strong', evidence: 'builds Teamcenter substance compliance', why: 'hands on' }, { id: 2, verdict: 'no', evidence: 'Teamcenter course', why: 'student' }, { id: 3, verdict: 'strong', evidence: '10 years Teamcenter', why: 'expert' }] });
check('proven strong first, proven no last', v[0].verdict === 'strong' && v[2].verdict === 'no', v);
check('made-up proof becomes maybe', v[1].title.startsWith('Sam') && v[1].verdict === 'maybe' && !v[1].evidence, v[1]);
check('bad AI reply keeps the rows', applyVerdicts(rows, null).length === 3);
process.exit(failed ? 1 : 0);
