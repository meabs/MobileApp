// Checks the real services. GOV.UK needs no key; the Register is skipped without one.
import { createGuidance, TOPICS } from '../src/guidance.js';
import { createRegister } from '../src/register.js';

let failed = 0;
const step = async (label, work) => {
  try { console.log('ok  ', label, await work()); } catch (e) { failed += 1; console.log('FAIL', label, e.message); }
};

const guidance = createGuidance();
for (const [topic, t] of Object.entries(TOPICS)) {
  if (t.govuk) await step(topic, async () => { const r = await guidance.get({ topic }); return `${r.title}, ${r.text.length} characters`; });
}
const { FCA_REGISTER_EMAIL: email, FCA_REGISTER_KEY: key } = process.env;
if (email && key) {
  const register = createRegister({ email, key });
  await step('Register search and check', async () => {
    const { firms } = await register.search('Lloyds Bank');
    const r = await register.check({ frn: firms[0].frn });
    return `${firms.length} found; first is ${r.name}: ${r.status} (read as "${r.standing}"), ${r.register_contacts.length} address(es), ${r.permissions.items.length} permission(s)`;
  });
} else console.log('skip Register: FCA_REGISTER_EMAIL and FCA_REGISTER_KEY are not set');
process.exitCode = failed ? 1 : 0;
