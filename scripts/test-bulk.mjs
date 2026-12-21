import { parseResume } from '../src/lib/resume-parse.js';
const dict = { java: [], 'spring boot': ['springboot'], aws: [] };
const titles = ['java developer', 'data analyst'];
const now = new Date('2026-12-15');
let failed = 0;
const check = (name, ok, extra) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : '   -> ' + JSON.stringify(extra)}`); if (!ok) failed++; };
const p = parseResume(`RAVI KUMAR
Senior Java Developer
Plano, TX | ravi@example.com | (972) 555-0123
Visa status: H1B
Experience
Acme Jan 2019 - Present
Java, Spring Boot on AWS`, 'x.pdf', dict, titles, now);
check('name', p.full_name === 'Ravi Kumar', p);
check('title and location', p.title === 'Java Developer' && p.city === 'Plano' && p.state === 'TX', p);
check('contact', p.contact_email === 'ravi@example.com' && p.contact_phone === '(972) 555-0123', p);
check('skills', p.skills.length === 3, p.skills);
check('years from dates', p.experience_yrs > 7.5 && p.experience_yrs < 8.5, p.experience_yrs);
check('work auth', p.work_auth === 'H1B', p.work_auth);
const q = parseResume('Summary\nI like to opt in to new work.', 'Asha_Verma_Resume_2026.docx', dict, titles, now);
check('name from file, nothing guessed', q.full_name === 'Asha Verma' && q.work_auth === null && q.city === null && q.experience_yrs === null, q);
process.exit(failed ? 1 : 0);
