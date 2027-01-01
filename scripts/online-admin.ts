// For the owner of the online server: looks at reports and deals with them. See online/README.md.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { cleanName } from '../src/online/names.ts';

const HELP = `npm run online:admin -- <what> [player]

  list                    players with reports that nobody has looked at
  show <id>               a player's profile, reports and best scores; saves the pictures to look at them
  clear <id>              nothing is wrong: show everything again and settle the reports
  hide <id>               hide the pictures and the text from others, and settle the reports
  rename <id> <name>      give the player another name
  remove-scores <id>      take the player off every leaderboard
  delete <id>             delete the player and everything of theirs

  --local                 the database on this computer instead of the real one (--persist-to for another folder)`;

type Row = Record<string, string | number | null>;
const root = join(import.meta.dirname, '..');
const { values, positionals } = parseArgs({ allowPositionals: true, options: { local: { type: 'boolean' }, 'persist-to': { type: 'string' }, help: { type: 'boolean' } } });
const [what = '', id = '', ...rest] = positionals;

function stop(message: string): never {
  console.error(message);
  process.exit(1);
}

/** Runs statements and returns the rows of each. */
function sql(...statements: string[]): Row[][] {
  const where = values.local ? ['--local', ...(values['persist-to'] ? ['--persist-to', values['persist-to']] : [])] : ['--remote'];
  const run = spawnSync(
    process.execPath,
    [join(root, 'node_modules/wrangler/bin/wrangler.js'), 'd1', 'execute', 'DB', ...where, '--json', '--yes', '-c', join(root, 'online/wrangler.jsonc'), '--command', statements.join('; ')],
    { cwd: root, encoding: 'utf8', maxBuffer: 2e7, env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } },
  );
  if (run.status !== 0) stop(run.stdout + run.stderr);
  return (JSON.parse(run.stdout) as { results: Row[] }[]).map((r) => r.results);
}

// Wrangler takes no values apart from the statement. The id has been checked, and quotes are all that can end a text.
const text = (value: string): string => `'${value.replaceAll("'", "''")}'`;
const settle = (): string => `UPDATE reports SET settled = 1 WHERE player = ${text(id)}`;
const day = (ms: unknown): string => new Date(Number(ms)).toISOString().slice(0, 10);

function list(): void {
  const [rows, hidden] = sql(
    `SELECT p.id, p.name, p.hidden, COUNT(*) AS reports, GROUP_CONCAT(DISTINCT r.reason) AS reasons, MAX(r.at) AS last
     FROM reports r JOIN players p ON p.id = r.player WHERE r.settled = 0 GROUP BY p.id ORDER BY reports DESC, last DESC LIMIT 100`,
    'SELECT id, name FROM players WHERE hidden = 1 LIMIT 100',
  );
  if (!rows.length) console.log('No open reports.');
  else console.table(rows.map((r) => ({ id: r.id, name: r.name, reports: r.reports, about: r.reasons, last: day(r.last), hidden: r.hidden ? 'yes' : '' })));
  if (hidden.length) console.log('Hidden at the moment:', hidden.map((p) => `${p.name} (${p.id})`).join(', '));
}

function show(): void {
  const [[player], reports, pictures, scores] = sql(
    `SELECT name, about, picture, banner, level, rating, hidden, created_at FROM players WHERE id = ${text(id)}`,
    `SELECT reason, at, settled FROM reports WHERE player = ${text(id)} ORDER BY at DESC`,
    `SELECT slot, bytes FROM pictures WHERE player = ${text(id)}`,
    `SELECT s.song, t.title, s.difficulty, s.score, s.accuracy FROM scores s LEFT JOIN songs t ON t.id = s.song WHERE s.player = ${text(id)} ORDER BY s.points DESC LIMIT 20`,
  );
  if (!player) stop('There is no such player.');
  console.log({ ...player, hidden: player.hidden === 1, created_at: day(player.created_at) });
  console.table(reports.map((r) => ({ about: r.reason, on: day(r.at), settled: r.settled ? 'yes' : '' })));
  console.table(scores);
  if (!pictures.length) return;
  const folder = mkdtempSync(join(tmpdir(), 'rhythm-player-'));
  for (const { slot, bytes } of pictures) {
    const file = join(folder, `${slot}.webp`);
    writeFileSync(file, Buffer.from(String(bytes), 'base64'));
    console.log(file);
  }
}

/** Changes a player, and says so only when there was one. */
function change(done: string, ...statements: string[]): void {
  const [[player]] = sql(`SELECT name FROM players WHERE id = ${text(id)}`, ...statements);
  if (!player) stop('There is no such player.');
  console.log(`${player.name}: ${done}`);
}

const actions: Record<string, () => void> = {
  list,
  show,
  clear: () => change('shown again, reports settled.', `UPDATE players SET hidden = 0 WHERE id = ${text(id)}`, settle()),
  hide: () => change('pictures and text are hidden, reports settled.', `UPDATE players SET hidden = 1 WHERE id = ${text(id)}`, settle()),
  rename() {
    const name = cleanName(rest.join(' '));
    if (!name) stop('A name has 2 to 20 letters or numbers.');
    change(`is now called ${name}.`, `UPDATE players SET name = ${text(name)} WHERE id = ${text(id)}`);
  },
  'remove-scores': () => change('is on no leaderboard any more.', `DELETE FROM scores WHERE player = ${text(id)}`, `UPDATE players SET rating = 0 WHERE id = ${text(id)}`),
  delete: () =>
    change(
      'deleted.',
      ...['scores', 'pictures', 'reports'].map((table) => `DELETE FROM ${table} WHERE player = ${text(id)}`),
      `DELETE FROM reports WHERE reporter = ${text(id)}`,
      `DELETE FROM players WHERE id = ${text(id)}`,
    ),
};

const action = Object.hasOwn(actions, what) ? actions[what] : undefined;
if (!action || values.help) {
  console.log(HELP);
  process.exit(values.help ? 0 : 1);
}
if (what !== 'list' && !/^[2-9a-z]{10}$/.test(id)) stop('Which player? An id has 10 letters and numbers, see the list.');
action();
