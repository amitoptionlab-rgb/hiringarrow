import { parseJd, scoreCandidate } from '../src/lib/jd.js';
const dict = { java: [], javascript: ['js'], 'spring boot': ['springboot'], aws: [], kafka: [], docker: [] };
let failed = 0;
const check = (name, ok, extra) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : '   -> ' + JSON.stringify(extra)}`); if (!ok) failed++; };
const jd = parseJd(`Role: Senior Java Developer
Requirements:
- 8+ years of experience, 3 years on AWS.
- Java, Spring Boot and AWS.
Preferred skills:
- Kafka
- Docker
USC or GC only. No C2C. Onsite in Dallas.`, dict);
check('must-have', jd.must.join() === 'java,aws,spring boot', jd.must);
check('nice-to-have', jd.nice.join() === 'kafka,docker', jd.nice);
check('experience uses the highest number', jd.min_exp === 8, jd.min_exp);
check('work auth', jd.work_auth.join() === 'USC,GC', jd.work_auth);
check('excluded engagement', jd.engagement_excluded.join() === 'C2C' && !jd.engagement.length, jd);
check('javascript is not java', !parseJd('We need JavaScript.', dict).must.includes('java'));
const good = scoreCandidate({ title: 'Java Developer', skills: ['java', 'aws'], resume_text: 'Built SpringBoot services with Kafka.', experience_yrs: 10, work_auth: 'USC', engagement: ['W2'] }, jd, dict);
const weak = scoreCandidate({ title: 'UI Developer', skills: ['aws'], experience_yrs: 3, work_auth: 'H1B', engagement: ['C2C'] }, jd, dict);
check('resume text counts', good.resume_only.join() === 'spring boot,kafka' && !good.missing_must.length, good);
check('strong beats weak', good.score > 80 && weak.score < 40, [good.score, weak.score]);
check('weak profile is flagged', weak.flags.length === 3 && weak.missing_must.join() === 'java,spring boot', weak);
check('longer skill name wins', parseJd('Spring Boot and SQL Server', { spring: [], 'spring boot': [], sql: [], 'sql server': [] }).must.join() === 'spring boot,sql server');
process.exit(failed ? 1 : 0);
