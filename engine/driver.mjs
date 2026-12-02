// engine/driver.mjs — a machine as a driver, in SHADOW mode: it reads, decides and logs; it never acts.
//
//   node engine/driver.mjs poll KEY [--root DIR] [--machine M]   one read: the facts, the machine fed, its move logged
//   node engine/driver.mjs replay KEY [--machine M]              the move history rebuilt from the saved snapshots
//
// poll runs the real read path read-only: `repos.sh next KEY` with JSW_MACHINE_FACTS=<file> (collect.sh's reads:
// Jira, GitHub, git fetch of remote-tracking refs; nothing else is written), keeps that facts document as a
// snapshot, derives the named facts with facts.jq, restores the issue's machine from its persisted snapshot,
// sends FACTS, and logs each move with the action it WOULD take and an idempotency key. It also records
// repos.sh next's own answer, to compare. It runs no act.sh, no advance/land/cut/record, no jsw write, no
// Jira or GitHub write: the "would" lines are the whole output.
//
// replay starts a fresh machine and sends every saved snapshot in order, with no side effects: the history
// (moves, the facts behind each) is a projection of the snapshots, rebuildable at any time (idea 24, C).
//
// Kept: machines/<M>/traces/<KEY>/named-<n>.json (the named-fact snapshots: the simulator's player reads them).
// Not kept (out/, ignored): machines/<M>/out/driver/<KEY>/facts-<n>.json (the raw facts), machine.json (the persisted
// XState snapshot), moves.jsonl (the log). The read path is the plugin's repos.sh (SETTLE_PLUGIN_ROOT, else the
// workspace's ../jira-sdlc-plugin), run in the workspace (--root, default: this repo's parent).

import { createActor } from 'xstate';
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, appendFileSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { makeMachine } from './machine.mjs';
import { loadMachine, PLUGIN, REPO } from './lib.mjs';

const REPOS = join(PLUGIN, 'plugins/jira-sdlc/skills/_shared/scripts/posix/repos.sh');
const argv = process.argv.slice(2);
const opt = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
const [verb, KEY] = argv;
const rootArg = opt('--root', join(REPO, '..'));
if (!['poll', 'replay'].includes(verb) || !KEY) { console.error('usage: driver.mjs poll|replay KEY [--root DIR] [--machine M]'); process.exit(2); }
const M = loadMachine(opt('--machine', 'issue-layer1'));
const dir = join(M.dir, 'out', 'driver', KEY);
const traceDir = join(M.dir, 'traces', KEY);
mkdirSync(dir, { recursive: true });
mkdirSync(traceDir, { recursive: true });

// What each action would be, never run. The idempotency key: the issue, the state entered, the rule and the
// heads it was decided on: a restart or a second settle on the same heads gives the same key (done once).
function would(state, d, named) {
  const heads = (named.params.rows ?? []).map((r) => `${r.repo}:${r.head}`).join(',');
  const idem = createHash('sha1').update(`${KEY}|${state}|${d.rule}|${heads}`).digest('hex').slice(0, 12);
  const cmd = {
    cut: `repos.sh advance ${KEY}  (script: cuts the branch)`,
    execute: `jsw run executor ${KEY}`,
    review: `jsw run reviewer ${KEY}`,
    merge: `notify the user: merge ${KEY} (the user's; never automatic)`,
    land: `repos.sh land ${KEY}`,
    resolve: `start the resolver on ${KEY}`,
    decide: `a card to the user: ${d.code}`,
    retry: 'nothing: read again',
    '-': 'nothing',
  }[d.action] ?? `? ${d.action}`;
  return { idem, cmd };
}

function feed(actor, named, n, log) {
  const before = actor.getSnapshot().value;
  actor.send({ type: 'FACTS', named });
  const snap = actor.getSnapshot();
  const d = snap.context.decision;
  const moved = snap.value !== before;
  const w = would(snap.value, d, named);
  const line = { n, from: before, to: snap.value, moved, rule: d.rule, action: d.action, who: d.who, code: d.code,
                 reason: d.reason, would: moved ? w.cmd : null, idem: moved ? w.idem : null };
  log(line);
  return line;
}

if (verb === 'poll') {
  const n = readdirSync(traceDir).filter((f) => /^named-\d+\.json$/.test(f)).length + 1;
  const factsFile = join(dir, `facts-${n}.json`);
  const r = spawnSync('bash', [REPOS, 'next', KEY, '--role', 'reviewer'], { cwd: rootArg, env: { ...process.env, JSW_MACHINE_FACTS: factsFile }, encoding: 'utf8' });
  const next = Object.fromEntries((r.stdout || '').split('\n').filter((l) => /^[a-z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
  if (!existsSync(factsFile)) { console.error(`repos.sh next ${KEY} gave no facts (exit ${r.status}): ${(r.stdout || '').slice(0, 300)} ${(r.stderr || '').slice(0, 300)}`); process.exit(1); }
  const named = JSON.parse(execFileSync('jq', ['-c', '-f', M.path(M.manifest.factsJq), factsFile]).toString());
  writeFileSync(join(traceDir, `named-${n}.json`), JSON.stringify(named) + '\n');
  const machine = makeMachine(M.rules);
  const persisted = join(dir, 'machine.json');
  const actor = createActor(machine, existsSync(persisted) ? { snapshot: JSON.parse(readFileSync(persisted, 'utf8')) } : {});
  actor.start();
  const line = feed(actor, named, n, (l) => appendFileSync(join(dir, 'moves.jsonl'), JSON.stringify({ at: new Date().toISOString(), ...l }) + '\n'));
  writeFileSync(persisted, JSON.stringify(actor.getPersistedSnapshot()) + '\n');
  actor.stop();
  const cmp = ['state', 'action', 'who', 'code'].map((k) => `${k}: machine=${k === 'state' ? line.to : line[k]} repos.sh=${next[k]}${(k === 'state' ? line.to : line[k]) === next[k] ? '' : '  ← DIFFERS'}`);
  console.log(`${KEY} poll #${n}: ${line.moved ? `moved ${line.from} → ${line.to}` : `stayed ${line.to}`} (rule ${line.rule})`);
  if (line.moved) console.log(`  would: ${line.would}  [idempotency ${line.idem}]`);
  console.log(`  reason: ${line.reason}`);
  for (const c of cmp) console.log('  ' + c);
  console.log(`  reason (repos.sh): ${next.reason ?? ''}${next.reason === line.reason ? '  (same)' : '  ← DIFFERS'}`);
} else {
  const files = readdirSync(traceDir).filter((f) => /^named-\d+\.json$/.test(f)).sort((a, b) => parseInt(a.slice(6)) - parseInt(b.slice(6)));
  const actor = createActor(makeMachine(M.rules)).start();   // fresh, from initial: no side effects, the log is the output
  for (const f of files) {
    const named = JSON.parse(readFileSync(join(traceDir, f), 'utf8'));
    const l = feed(actor, named, parseInt(f.slice(6)), () => {});
    console.log(`#${l.n}: ${l.moved ? `${l.from} → ${l.to}  would: ${l.would} [${l.idem}]` : `stays ${l.to}`}`);
  }
  console.log(`replayed ${files.length} snapshot(s): the machine is in ${actor.getSnapshot().value}`);
}
