/**
 * Set or change one family member's four-digit wall PIN, on the server, by hand.
 *
 *   docker compose exec -it burrow bun tools/set-pin.ts <username>
 *   bun tools/set-pin.ts <username>            (outside Docker)
 *
 * The PIN is typed twice and never shown, never written to a file and never
 * printed. It goes through the same rule the app uses (tasks/pin.ts): four
 * digits, and different from everyone else's PIN. The change is audited as
 * `tasks.pin.set`. A parent's PIN is what opens the wall's parent tools and,
 * in this house, adding events to the family calendar at the wall.
 */
import { defaultDbPath, openDb } from '../server/db.ts';
import { allMigrations } from '../server/modules/index.ts';
import { setPin } from '../server/modules/tasks/pin.ts';
import { audit } from '../server/audit.ts';

// Keystrokes not yet used by a prompt (piped input can bring both answers at once).
let pending = '';
function readHidden(prompt: string): Promise<string> {
  return new Promise((resolve) => {
    process.stdout.write(prompt);
    const stdin = process.stdin;
    const raw = stdin.isTTY;
    let value = '';
    const finish = (rest: string) => {
      stdin.off('data', onData);
      if (raw) stdin.setRawMode(false);
      stdin.pause();
      pending = rest;
      process.stdout.write('\n');
      resolve(value);
    };
    const take = (chunk: string): boolean => {
      for (let i = 0; i < chunk.length; i++) {
        const ch = chunk[i]!;
        if (ch === '\r' || ch === '\n') {
          const rest = chunk.slice(i + 1).replace(/^\n/, '');
          finish(rest);
          return true;
        }
        if (ch === '\u0003') { process.stdout.write('\n'); process.exit(130); }
        if (ch === '\u007f' || ch === '\b') value = value.slice(0, -1);
        else value += ch;
      }
      return false;
    };
    const onData = (chunk: string) => { take(chunk); };
    if (raw) stdin.setRawMode(true);
    stdin.setEncoding('utf8');
    stdin.on('data', onData);
    const queued = pending;
    pending = '';
    if (queued && take(queued)) return;
    stdin.resume();
  });
}

const username = process.argv[2]?.trim().toLowerCase();
if (!username) {
  console.error('Say whose PIN to set: bun tools/set-pin.ts <username>');
  process.exit(2);
}

const db = openDb(defaultDbPath(), allMigrations());
// guests: returns no other person's name: looks up the one family member the operator named, by username
const person = db
  .query<{ id: string; name: string; role: string }, [string]>(
    "SELECT id, name, role FROM users WHERE lower(username) = ? AND role <> 'guest' AND disabled_at IS NULL",
  )
  .get(username);
if (!person) {
  const known = db
    .query<{ username: string }, []>("SELECT username FROM users WHERE role <> 'guest' AND disabled_at IS NULL ORDER BY sort, name")
    .all()
    .map((row) => row.username);
  console.error(`No family member has the username "${username}". The usernames are: ${known.join(', ')}`);
  process.exit(1);
}

const first = await readHidden(`New 4-digit PIN for ${person.name}: `);
const again = await readHidden('Type it again: ');
if (first !== again) {
  console.error('Those did not match. Nothing was changed.');
  process.exit(1);
}
try {
  await setPin(db, person.id, first);
} catch (error) {
  console.error(`Not saved: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
audit(db, { kind: 'anon', scopes: [] }, 'tasks.pin.set', person.id, { via: 'server' });
console.log(`${person.name}'s PIN is set${person.role === 'admin' ? ' (a parent PIN)' : ''}.`);
db.close();
process.exit(0);
