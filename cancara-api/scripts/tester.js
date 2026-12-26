// Adds or removes a tester. Codes are shown once and only their hashes are kept, in private/testers.json.
//   npm run tester -- add garry      npm run tester -- remove garry      npm run tester -- list
import { randomInt } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { hashCode } from '../src/access.js';

const file = fileURLToPath(new URL('../private/testers.json', import.meta.url));
const testers = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
const [action, name] = process.argv.slice(2);
const save = () => {
  mkdirSync(new URL('../private/', import.meta.url), { recursive: true });
  writeFileSync(file, JSON.stringify(testers), { mode: 0o600 });
  console.log('To put this live: npx wrangler secret put TESTERS < private/testers.json');
};

if (action === 'list') console.log(Object.values(testers).join('\n') || 'No testers yet.');
else if (action === 'add' && /^[a-z0-9-]{1,30}$/.test(name ?? '')) {
  if (Object.values(testers).includes(name)) { console.error(`${name} already has a code. Remove it first.`); process.exit(1); }
  // No 0, 1, I, L, O or U, which are easy to misread. 16 of the other 30 characters is about 78 bits.
  const letters = '23456789ABCDEFGHJKMNPQRSTVWXYZ';
  const code = Array.from({ length: 4 }, () => Array.from({ length: 4 }, () => letters[randomInt(letters.length)]).join('')).join('-');
  testers[await hashCode(code)] = name;
  save();
  console.log(`\nCode for ${name}, shown only now: ${code}`);
} else if (action === 'remove' && Object.values(testers).includes(name)) {
  for (const [hash, who] of Object.entries(testers)) if (who === name) delete testers[hash];
  save();
} else {
  console.error('Use: add <name>, remove <name> or list. Names are lower-case letters, digits and dashes.');
  process.exit(1);
}
