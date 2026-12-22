import { deepInput, applyDeep } from '../src/lib/deep.js';
import { preview, judgeInput, applyVerdicts } from '../src/lib/judge.js';
import { buildSourcing, buildStrings, followUps, defaultModes, searchPeople, searchLinkedin, searchGithub, personId, headlineOf, learnedQueries, similarQueries, bestFirst, weakReason } from '../src/lib/sourcing.js';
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
check('several recruiter strings', plan.strings.length === 5 && new Set(plan.strings.map((x) => x.keywords)).size === 5, plan.strings);
check('AND between concepts, OR inside, NOT for noise', plan.strings[0].keywords.startsWith('(teamcenter OR tcua) AND "substance compliance" AND ') && plan.strings[0].keywords.includes('NOT (recruiter OR "talent acquisition"'), plan.strings[0]);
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
const limit = await searchPeople(plan, 'k', { fetchFn: fake({}, false, 429), wait: 0 });
check('search limit stops with one note', limit.notes.length === 1 && limit.ran.length === 1, limit);
let onceN = 0;
const once = async () => (++onceN === 1 ? { ok: false, status: 500 } : pages());
const odd = await searchPeople(plan, 'k', { fetchFn: once, wait: 0 });
check('one failed search does not stop the second round', odd.notes.length === 1 && odd.ran.length === 9, odd);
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
const kept = preview({ title: 'José Núñez - Dev', snippet: 'José, Teamcenter developer 2015 - 2023, call +1 (469) 555-0132' });
check('years stay, phone and accented name go', kept.includes('2015 - 2023') && !/555|Jos/.test(kept), kept);
const one = [{ title: 'A - Dev', snippet: 'Teamcenter, substance compliance lead', more: ['Owns BOM migration'], score: 1 }];
const say = (evidence, verdict = 'strong') => applyVerdicts(one, { people: [{ id: 1, verdict, evidence }] })[0].verdict;
check('punctuation does not break a quote', say('Teamcenter substance compliance') === 'strong');
check('one word does not prove strong', say('lead') === 'maybe');
check('part of a word is no proof', say('center substance compli') === 'maybe');
check('later snippets are read', say('Owns BOM migration') === 'strong');
const dirty = await searchPeople(plan, 'k', { fetchFn: fake({ web: { results: [{ url: 'https://www.linkedin.com/in/x', title: 'X - R&amp;D', description: 'it&#x27;s <strong>C&#43;&#43;</strong>' }] } }), wait: 0 });
check('entities are decoded', dirty.rows[0].title === 'X - R&D' && dirty.rows[0].snippet === "it's C++", dirty.rows);
const stateOnly = buildStrings({ skills: ['teamcenter'], aliases: { teamcenter: ['tcua'] }, location: 'TX' });
check('second round searches the same place', followUps([], stateOnly).every((x) => x.query.includes('"Texas"')), followUps([], stateOnly));
const rec = buildStrings({ skills: ['talent acquisition', 'bench sales'], roles: ['Technical Recruiter', 'Lead Generation Specialist'] });
check('recruiter JD is not excluded', rec.strings.every((x) => !/NOT \(|-recruiter/.test(`${x.keywords} ${x.query}`)), rec.strings);
const hr = await searchPeople(rec, 'k', { fetchFn: fake({ web: { results: [{ url: 'https://www.linkedin.com/in/r', title: 'R - Technical Recruiter', description: 'bench sales' }] } }), wait: 0 });
check('recruiter profiles are kept for a recruiter JD', hr.rows.length === 1, hr.rows);
check('"lead generation" keeps its first word', rec.strings.some((x) => x.keywords.includes('lead generation specialist')), rec.strings);
const tt = buildStrings({ skills: ['java'], aliases: { java: ['core java', 'j2ee', 'java 8'] }, roles: ['Sr. Java Developer III', 'Java/J2EE Developer', 'Backend Engineer (Remote)'] });
check('titles cleaned and split', tt.strings.some((x) => x.keywords.startsWith('("java developer" OR "j2ee developer" OR "backend engineer") AND')), tt.strings);
check('longer spellings of the same word are dropped', tt.strings[0].keywords.startsWith('(java OR j2ee) NOT'), tt.strings[0]);
const sh = plan.strings.at(-1).keywords;
check('short string has few operators and no NOT', (sh.match(/\b(AND|OR|NOT)\b/g) || []).length <= 3 && !sh.includes('NOT'), sh);
const gen = buildStrings({ skills: ['generative ai', 'sdlc', 'ci/cd'], aliases: { 'generative ai': ['genai', 'gen ai'] } });
check('general skills are one OR group', gen.strings[0].keywords.startsWith('("generative ai" OR genai OR "gen ai") AND (sdlc OR "ci/cd") NOT'), gen.strings);
check('general skills are never ANDed with each other', gen.strings.every((x) => !/sdlc\)? AND|AND "ci\/cd"/.test(x.keywords)), gen.strings);
check('short string keeps the either-or', gen.strings.at(-1).keywords.endsWith('AND (sdlc OR "ci/cd")'), gen.strings.at(-1));
check('live queries still pair each general skill', ['sdlc', 'ci/cd'].every((k) => gen.live.some((x) => x.query.includes(`"${k}"`))), gen.live);
check('general skills score low', gen.groups.filter((g) => g.weight === 1).length === 2 && gen.groups[0].label === 'generative ai', gen.groups);
const late = buildStrings({ skills: ['sdlc', 'java', 'spring boot'] });
check('general skill listed first is not the main skill', late.strings[0].keywords.startsWith('java AND "spring boot" NOT') && late.groups[0].label === 'java', late);
check('only general skills still search', buildStrings({ skills: ['agile', 'jira'] }).strings[0].keywords.startsWith('agile AND jira'));
check('a skill in the title stays required', buildStrings({ skills: ['scrum', 'safe'], roles: ['Scrum Master'] }).strings[0].keywords.startsWith('scrum AND safe'));
const dm = defaultModes({ skills: ['sdlc', 'java', 'kotlin', 'spring boot', 'aws', 'rac'], nice: ['rac'], any: [['java', 'kotlin']] });
check('default buttons', dm.java === 'must' && dm.kotlin === 'must' && dm['spring boot'] === 'must' && dm.sdlc === 'any' && dm.aws === 'any' && dm.rac === 'drop', dm);
const man = buildStrings({ skills: ['java', 'sdlc'], anyOne: ['aws', 'azure'] });
check('manual choice is kept', man.strings[0].keywords.startsWith('java AND sdlc AND (aws OR azure) NOT'), man.strings[0]);
check('any-one is one scored group', man.groups.some((g) => g.label === 'aws or azure'), man.groups);
check('only any-one still searches', buildStrings({ skills: [], anyOne: ['sdlc', 'ci/cd'] }).strings[0].keywords.startsWith('(sdlc OR "ci/cd")'));
check('results say which search found them', found.rows[0].via.length > 1, found.rows[0]);
check('judge is told what is general', judgeInput({ must: ['java'], general: ['sdlc'] }, rows).includes('not needed in a preview: sdlc'));
const urls = [];
const log = async (u) => { urls.push(u); return { ok: true, json: async () => ({ web: { results: ['a', 'b', 'c'].map((n) => ({ url: `https://www.linkedin.com/in/${n}`, title: `${n} - PLM Developer | LinkedIn`, description: 'teamcenter' })) } }) }; };
const p2 = await searchPeople(plan, 'k', { fetchFn: log, wait: 0, page: 2, skip: ['https://linkedin.com/in/a/'], hide: ['https://in.linkedin.com/in/b'] });
check('load more asks for the next page, no second round', urls.length === 6 && urls.every((u) => u.endsWith('&offset=2')), urls);
check('people on screen are skipped, Wrong ones are set aside', p2.rows.length === 1 && p2.rows[0].url.endsWith('/c') && p2.hidden.length === 1 && p2.hidden[0].url.endsWith('/b'), p2);
check('one person, any domain', personId('https://in.linkedin.com/in/X/?a=1') === personId('https://www.linkedin.com/in/x'));
check('headline is read, name is not', headlineOf('Ravi Kumar - PLM Developer at Acme | LinkedIn') === 'plm developer' && headlineOf('Ravi Kumar | LinkedIn') === '', headlineOf('Ravi Kumar | LinkedIn'));
const learned = learnedQueries(['plm architect', 'plm architect', '', 'technical recruiter'], plan);
check('Right headlines become searches', learned.length === 1 && learned[0].query.startsWith('site:www.linkedin.com/in "plm architect" "teamcenter"'), learned);
const sim = similarQueries({ title: 'R - PLM Developer | LinkedIn', matched: [plan.groups[1].label] }, plan);
check('similar uses headline and seen skills', sim.length === 2 && sim[0].query.includes(`"plm developer" "${plan.groups[1].terms[0]}"`), sim);
check('similar works without a headline', similarQueries({}, plan).length === 1);
check('quotes in a headline cannot break a search', learnedQueries(['a" OR "b'], plan).every((x) => (x.query.match(/"/g) || []).length === 6), learnedQueries(['a" OR "b'], plan));
check('proven searches run first', bestFirst([{ label: 'x' }, { label: 'y' }], [{ search: 'y', right: 3, wrong: 1 }])[0].label === 'y');
const profile = 'Built REST services in Java and Spring Boot for a bank. Skills: AWS.';
const job = { skills: ['java', 'kafka'], anyOne: ['aws', 'azure'] };
const deep = applyDeep(job, { verdict: 'strong', skills: [{ skill: 'Java', status: 'yes', evidence: 'REST services in Java' }, { skill: 'kafka', status: 'yes', evidence: 'ran Kafka clusters' }, { skill: 'aws', status: 'partial', evidence: 'Skills: AWS' }] }, profile);
check('deep check keeps quoted proof', deep.skills[0].status === 'yes' && deep.skills[2].status === 'partial', deep);
check('invented proof is dropped', deep.skills[1].status === 'unclear' && !deep.skills[1].evidence, deep);
check('no Strong without proof for every Must', deep.verdict === 'maybe', deep);
check('a skill the AI skipped is shown', deep.skills[3].status === 'unclear', deep);
check('bad AI reply is safe', applyDeep(job, null, profile).verdict === 'maybe');
check('job is in the deep input', deepInput(job, profile).includes('Required skills: java, kafka'));
check('AI no is weak', weakReason({ verdict: 'no', matched: ['java'], title: 'A - Dev' }) === 'AI says no');
check('student headline is weak', weakReason({ matched: ['java'], title: 'A - Java Student' }) !== '');
check('no skill seen is weak', weakReason({ verdict: 'maybe', matched: [], title: 'A - Dev' }) !== '');
check('seeking work is not weak', weakReason({ matched: ['java'], title: 'A - Java Developer seeking C2C' }) === '');
check('international is not intern', weakReason({ matched: ['java'], title: 'A - Developer at International Bank' }) === '');
process.exit(failed ? 1 : 0);
