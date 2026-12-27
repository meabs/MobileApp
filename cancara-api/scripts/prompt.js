// Builds private/chat.md, the first app's chat prompt, from that app's own files. It stays out of the repository, which is public.
// The prompts of the iPhone app and the agent-first app, private/chat.iphone.md and private/chat.agent.md, are written by hand and kept with it.
//   npm run prompt -- /path/to/cancara     --ensure: use the sample if there is none     --check: is the real one there?
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = join(root, 'private/chat.md');
const iphone = join(root, 'private/chat.iphone.md');
const agent = join(root, 'private/chat.agent.md');
const agentOut = join(root, 'private/chat.agent.out.md'); // what is added when it goes into other apps
const sample = join(root, 'prompts/chat.sample.md');
const stop = (message) => { console.error(message); process.exit(1); };
const [arg] = process.argv.slice(2);

if (arg === '--ensure') {
  mkdirSync(join(root, 'private'), { recursive: true });
  for (const file of [out, iphone, agent, agentOut]) if (!existsSync(file)) { copyFileSync(sample, file); console.log('Using the sample chat prompt.'); }
} else if (arg === '--check') {
  if (!existsSync(out) || readFileSync(out, 'utf8') === readFileSync(sample, 'utf8')) stop('The real chat prompt is missing. Run: npm run prompt -- /path/to/cancara');
  if (!existsSync(iphone) || readFileSync(iphone, 'utf8') === readFileSync(sample, 'utf8')) stop('The iPhone app’s chat prompt is missing: private/chat.iphone.md.');
  if (/lloyds/i.test(readFileSync(iphone, 'utf8'))) stop('The iPhone app’s prompt mentions Lloyds.');
  for (const file of [agent, agentOut]) {
    if (!existsSync(file) || readFileSync(file, 'utf8') === readFileSync(sample, 'utf8')) stop(`The agent-first app’s prompt is missing: ${file}.`);
    if (/lloyds/i.test(readFileSync(file, 'utf8'))) stop(`This prompt mentions Lloyds: ${file}.`);
  }
  console.log('The real chat prompts are in place.');
} else {
  if (!arg) stop('Say where the app is: npm run prompt -- /path/to/cancara');
  const src = existsSync(join(arg, 'src/instructions.md')) ? join(arg, 'src') : arg;
  const kit = JSON.parse(readFileSync(join(src, 'kit.json'), 'utf8'));
  const text = `${readFileSync(join(src, 'instructions.md'), 'utf8').trim()}

# The blocks
${kit.blocks}
- **combine**: one sum between two figures: a, b and op (add, subtract, times, divide, share, months_to_cover). a and b can be facts such as "m.pay_new".

${kit.library}
`;
  if (/lloyds/i.test(text)) stop('That prompt mentions Lloyds. Use the app’s cleaned files.');
  mkdirSync(join(root, 'private'), { recursive: true });
  writeFileSync(out, text);
  console.log(`Wrote private/chat.md, ${text.length} characters.`);
}
