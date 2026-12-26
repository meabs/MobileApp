// Gives a tester a new 6-digit code on the live API, or takes them off it. The code is shown once and kept only in Cloudflare.
//   npm run tester -- add sam      npm run tester -- remove sam      npm run tester -- list
// Adding someone again gives them a new code and signs out their phones. For local use, add --local: it prints a line for .dev.vars.
import { spawnSync } from 'node:child_process';
import { randomInt } from 'node:crypto';

const [action, name, where] = process.argv.slice(2);
const secret = `TESTER_${(name ?? '').toUpperCase()}`;
const wrangler = (args, input) => spawnSync('npx', ['wrangler', 'secret', ...args], { input, encoding: 'utf8', env: { ...process.env, WRANGLER_HIDE_BANNER: 'true' } });
const must = (run) => { if (run.status) { console.error(run.stderr || run.stdout); process.exit(1); } return run.stdout; };

if (action === 'list') console.log(JSON.parse(must(wrangler(['list', '--format', 'json']))).map((s) => s.name).filter((n) => n.startsWith('TESTER_')).map((n) => n.slice(7).toLowerCase()).join('\n') || 'No testers yet.');
else if (action === 'add' && /^[a-z0-9_]{1,30}$/.test(name ?? '')) {
  const code = String(randomInt(1_000_000)).padStart(6, '0');
  if (where === '--local') console.log(`${secret}=${code}`);
  else { must(wrangler(['put', secret], code)); console.log(`Code for ${name}, shown only now: ${code}`); }
} else if (action === 'remove' && name) { must(wrangler(['delete', secret], 'y\n')); console.log(`${name} can no longer use the API.`); }
else { console.error('Use: add <name>, remove <name> or list. Names are lower-case letters, digits and underscores.'); process.exit(1); }
