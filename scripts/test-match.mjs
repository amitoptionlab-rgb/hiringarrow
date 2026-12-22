import { parseJd, scoreCandidate } from '../src/lib/jd.js';
import { findLocation } from '../src/lib/geo.js';
import { jobBlocks, usage } from '../src/lib/experience.js';
const dict = { java: [], aws: [], kafka: [] };
const now = new Date('2026-12-15');
let failed = 0;
const check = (name, ok, extra) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : '   -> ' + JSON.stringify(extra)}`); if (!ok) failed++; };
check('location in sentence', findLocation('Onsite in Fort Worth, TX. Long term.')?.city === 'Fort Worth');
check('full state name', findLocation('Location: Austin, Texas')?.state === 'TX');
check('", or" is not Oregon', findLocation('Java, or Portland style') === null);
check('location label without comma', findLocation('Location: Iselin NJ (Hybrid)')?.city === 'Iselin');
check('signature address ignored', findLocation('Java developer, remote team.\n\nThank you.\nBhavesh\n120 Wood Ave S, Iselin, NJ 08830') === null);
check('label wins over other places', findLocation('Client HQ Austin, TX\nLocation: Dallas, TX')?.city === 'Dallas');
const jd = parseJd('Role: Java Developer\nLocation: Dallas, TX (Hybrid)\nRequired: Java, 5+ years of AWS. Kafka.', dict);
check('skill years', jd.skill_years.aws === 5 && !jd.skill_years.java, jd.skill_years);
const resume = `Experience
Developer, A Corp  Jan 2022 - Present
Java and AWS services
Developer, B Corp  03/2018 - 12/2021
Java, Kafka
Education
B.Tech 2012 - 2016
Java`;
const blocks = jobBlocks(resume, now);
check('education dates ignored', blocks.length === 2, blocks.length);
check('years and last used', usage(blocks, (t) => t.includes('java')).years > 8 && usage(blocks, (t) => t.includes('kafka')).last === 2021, usage(blocks, (t) => t.includes('java')));
const base = { title: 'Java Developer', skills: ['java', 'aws', 'kafka'], resume_text: resume, experience_yrs: 9 };
const near = scoreCandidate({ ...base, city: 'Plano', state: 'TX' }, jd, dict, now);
const far = scoreCandidate({ ...base, city: 'Seattle', state: 'WA' }, jd, dict, now);
check('near beats far', near.score > far.score && near.distance_miles < 50 && far.distance_miles > 1000, [near.score, far.score, near.distance_miles]);
check('short skill flagged', near.flags.some((f) => f.startsWith('aws: ')), near.flags);
check('old skill flagged', near.flags.some((f) => f.includes('kafka (last used 2021)')) && !near.flags.some((f) => f.includes('java (last')) && scoreCandidate({ ...base, resume_text: 'Jan 2015 - Jan 2019\nKafka', skills: ['kafka'] }, jd, dict, now).flags.some((f) => f.includes('last used 2019')), near.flags);
check('remote JD ignores distance', scoreCandidate(base, parseJd('Remote. Java. Client in Dallas, TX', dict), dict, now).distance_miles === null);
const d2 = { java: [], kotlin: [], postgresql: ['postgres'], mysql: [], aws: [], azure: [], gcp: [] };
const orJd = parseJd('Required: Java or Kotlin. PostgreSQL. AWS, Azure or GCP.', d2);
check('or groups read', orJd.any.length === 2 && orJd.any[1].length === 3, orJd.any);
const r2 = scoreCandidate({ skills: ['java', 'mysql', 'azure'] }, orJd, d2, now);
check('one of a group is enough', r2.missing_must.join() === 'postgresql', r2.missing_must);
check('related skill gets part credit', r2.flags.some((f) => f.startsWith('Related skill only: mysql')) && r2.score > scoreCandidate({ skills: ['java', 'azure'] }, orJd, d2, now).score, r2);
const kj = parseJd('Required: Kafka.', dict);
const used = scoreCandidate({ resume_text: 'Jan 2022 - Present\nBuilt Kafka pipelines' }, kj, dict, now);
const listed = scoreCandidate({ skills: ['kafka'], resume_text: 'Jan 2022 - Present\nSupport work' }, kj, dict, now);
check('used in a job beats listed only', used.score > listed.score && listed.flags.some((f) => f.startsWith('Listed but')), [used.score, listed.score]);
const d3 = { python: [], dbt: [], aws: [], react: ['reactjs'], javascript: ['js'] };
const a = parseJd('Must have: Python.\nGood to have: dbt\nExperience with AWS.\nRate: $55-60/hr', d3);
check('inline good-to-have stays on its line', a.must.includes('aws') && a.nice.join() === 'dbt', [a.must, a.nice]);
check('rate read', a.rate?.min === 55 && a.rate?.max === 60, a.rate);
check('React JS is not JavaScript', parseJd('Required: React JS', d3).must.join() === 'react');
const b = parseJd('Client in Charlotte NC (3 days onsite). Banking domain. Local candidates only.', d3);
check('city without comma, hybrid days, local, domain', b.location?.city === 'Charlotte' && b.mode === 'hybrid' && b.onsite_days === 3 && b.local_only && b.domain === 'banking', b);
check('missing details listed', b.ask.includes('rate') && b.ask.includes('visa'), b.ask);
const pay = (t) => { const r = parseJd(t, d3).rate; return r ? `${r.min}-${r.max}` : ''; };
check('rate formats', ['$60/hr', '55/hr to 65/hr', '$55 - $65 per hour', '24/7 support'].map(pay).join() === '60-60,55-65,55-65,', ['$60/hr', '55/hr to 65/hr', '$55 - $65 per hour', '24/7 support'].map(pay));
const v = parseJd('Location: Dearborn, MI. Local only.\nBill rate\nUp to $98/hr\nW2 or H1B transfer only\nRequired: Python.', d3);
check('W2 or H1B does not mean H1B only', !v.work_auth.length && v.engagement.join() === 'W2' && v.rate.bill, v);
const outOfTown = scoreCandidate({ skills: ['python'], city: 'Dallas', state: 'TX' }, v, d3, now);
check('local only caps a far candidate', outOfTown.score <= 30, outOfTown.score);
process.exit(failed ? 1 : 0);
