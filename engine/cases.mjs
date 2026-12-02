// engine/cases.mjs — a machine's cases, recorded: machines/<machine>/cases.json.
//
// Every case of the machine's fixtures (the plugin's decide.json: a base patched by a jq expression) is built into
// its raw facts; a case of a kind the machine covers gets its named facts (the machine's facts.jq), jq's decision
// (the machine's eval.jq) and the reference answer (the plugin's decide.jq), all through jq. The file is committed,
// so the agreement test and the simulator run from it with node alone (no jq, no plugin checkout): CI does.
// Rebuild it whenever the plugin's fixtures, facts.jq, eval.jq or rules.json change.
//
//   node engine/cases.mjs [machine]     (needs jq and the plugin: SETTLE_PLUGIN_ROOT or ../jira-sdlc-plugin)

import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { loadMachine, PLUGIN } from './lib.mjs';

const { dir, manifest, path } = loadMachine(process.argv[2] ?? 'issue-layer1');
const jq = (args, input) => execFileSync('jq', args, { input, maxBuffer: 64 << 20 }).toString();
const fix = JSON.parse(readFileSync(path(manifest.fixtures), 'utf8'));
const rulesFile = path(manifest.rules);
const cases = fix.cases.map((c, i) => {
  const raw = jq(['-c', `${fix.prelude} ${c.patch ?? '.'}`], JSON.stringify(fix.bases[c.base]));
  const kind = JSON.parse(raw).kind;
  const entry = { n: i + 1, name: c.name, base: c.base, kind };
  if (!manifest.kinds.includes(kind)) return { ...entry, supported: false, why: `kind ${kind}: not in this machine` };
  const named = JSON.parse(jq(['-c', '-f', path(manifest.factsJq)], raw));
  const decision = JSON.parse(jq(['-c', '-f', path(manifest.evalJq), '--slurpfile', 'rules', rulesFile], JSON.stringify(named)));
  const ref = manifest.reference ? JSON.parse(jq(['-c', '-f', path(manifest.reference), '--arg', 'view', 'decision'], raw)) : null;
  return { ...entry, supported: true, named, jq: decision,
           reference: ref && { state: ref.state, action: ref.action, who: ref.who, code: ref.code, reason: ref.reason } };
});
let pluginRev = '';
try { pluginRev = execFileSync('git', ['-C', PLUGIN, 'rev-parse', '--short=12', 'HEAD']).toString().trim(); } catch { /* not a checkout */ }
writeFileSync(join(dir, 'cases.json'), JSON.stringify({ machine: manifest.id, plugin: pluginRev, cases }, null, 1) + '\n');
console.log(`${manifest.id}: ${cases.filter((c) => c.supported).length} of ${cases.length} cases recorded (plugin ${pluginRev || '?'})`);
