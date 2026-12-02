// engine/agree.mjs — the agreement test: settle(S, F) == f(F), for every declared state S × every recorded case F.
//
// From machines/<machine>/cases.json (engine/cases.mjs records it with jq):
//   1. f(F): the JS evaluator's decision must equal jq's (eval.jq) field by field, and its state the reference's
//      (decide.jq, the plugin's machine today).
//   2. for every state S: an actor restored in S, sent FACTS(F) once, must settle in f(F)'s state (correctness),
//      after at most one move, with one exit and one entry when S != f(F) and none when S == f(F) (actions fire only
//      on a real move); a second FACTS(F) must not move it (settled). Twice each (determinism).
//
//   node engine/agree.mjs [machine] [--gate on|off]      exit 0: all passed

import { createActor } from 'xstate';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeMachine } from './machine.mjs';
import { decide } from './evaluator.mjs';
import { loadMachine } from './lib.mjs';

const args = process.argv.slice(2);
const gate = args.includes('--gate') ? args[args.indexOf('--gate') + 1] : 'on';
const name = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--gate') ?? 'issue-layer1';
const { dir, rules, manifest } = loadMachine(name);
const { cases } = JSON.parse(readFileSync(join(dir, 'cases.json'), 'utf8'));
const states = rules.states.map((s) => s.id);
const FIELDS = ['state', 'action', 'who', 'code', 'from', 'reason', 'notice', 'exit', 'rule', 'l1'];

let checks = 0, fails = 0, evalFails = 0, refFails = 0;
const failures = [];
const log = { entries: 0, exits: 0 };
const machine = makeMachine(rules, { gate, onEntry: () => { log.entries++; }, onExit: () => { log.exits++; } });

for (const c of cases.filter((x) => x.supported)) {
  const jsd = decide(rules, c.named, gate);
  if (gate === 'on') {
    const bad = FIELDS.filter((k) => JSON.stringify(c.jq[k]) !== JSON.stringify(jsd[k]));
    if (bad.length) { evalFails++; failures.push(`${c.name}: the JS evaluator and eval.jq differ on ${bad.join(', ')}`); }
    if (c.reference && c.reference.state !== jsd.state) { refFails++; failures.push(`${c.name}: ${jsd.state}, the reference says ${c.reference.state}`); }
  }
  const want = jsd.state;
  const wantEntry = rules.states.find((s) => s.id === want).entry.length ? 1 : 0;
  for (const S of states) {
    for (let run = 0; run < 2; run++) {
      checks++;
      const actor = createActor(machine, { snapshot: machine.resolveState({ value: S, context: { facts: null, decision: null } }) });
      actor.start();
      log.entries = 0; log.exits = 0;
      actor.send({ type: 'FACTS', named: c.named });
      const got = actor.getSnapshot().value, e1 = log.entries, x1 = log.exits;
      actor.send({ type: 'FACTS', named: c.named });
      const again = actor.getSnapshot().value;
      const moved = S !== want ? 1 : 0;
      if (!(got === want && x1 === moved && e1 === (moved ? wantEntry : 0) && again === want && log.exits === x1)) {
        fails++;
        if (failures.length < 30) failures.push(`${c.name} from ${S}: got ${got} (want ${want}), exits ${x1}/${moved}, entries ${e1}, then ${again}`);
      }
      actor.stop();
    }
  }
}
const n = cases.filter((x) => x.supported).length;
console.log(`${manifest.id} gate=${gate}: ${n} cases × ${states.length} states × 2 runs = ${checks} settle checks, ${fails} failed`);
if (gate === 'on') console.log(`f(F): JS vs eval.jq ${evalFails} of ${n} differ; vs the reference (decide.jq) ${refFails} differ`);
for (const f of failures) console.log('  FAIL ' + f);
process.exit(fails + evalFails + refFails ? 1 : 0);
