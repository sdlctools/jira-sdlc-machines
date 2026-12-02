// engine/gen-xstate.mjs — rules.json → an XState v5 machine config in the C pattern (out/machine.json).
//
// The C pattern (idea 24): the facts are the context; one FACTS event, handled at the root without leaving any
// state, assigns them and the decision f(F) (evaluator.mjs, the same rules); every state carries an eventless
// (`always`) transition to each OTHER state T, guarded "T is f(F)". So a settle is at most one step, straight to
// f(F) (never through the states between), and no state has a transition to itself (that would loop for ever).
//
// The config is plain JSON (drawable in Stately): guards and actions are named, their implementations given by
// machine.mjs through setup().
//
//   node engine/gen-xstate.mjs <machine>   → machines/<machine>/out/machine.json

import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export function machineConfig(rules) {
  const ids = rules.states.map((s) => s.id);
  const states = {};
  for (const s of rules.states) {
    states[s.id] = {
      entry: s.entry.map((a) => ({ type: a, params: { state: s.id } })),
      exit: [{ type: 'left', params: { state: s.id } }],
      always: ids.filter((t) => t !== s.id).map((t) => ({ target: t, guard: { type: 'isTarget', params: { target: t } } })),
    };
  }
  return {
    id: 'layer1',
    // a fresh machine starts in unknown: nothing read yet, nothing decided, nothing written
    initial: 'unknown',
    context: { facts: null, decision: null },
    on: { FACTS: { actions: [{ type: 'assignFacts' }] } },
    states,
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { loadMachine } = await import('./lib.mjs');
  const { dir, rules } = loadMachine(process.argv[2] ?? 'issue-layer1');
  const ids = rules.states.map((s) => s.id);
  mkdirSync(join(dir, 'out'), { recursive: true });
  const cfg = machineConfig(rules);
  writeFileSync(join(dir, 'out', 'machine.json'), JSON.stringify(cfg, null, 2) + '\n');
  const n = Object.values(cfg.states).reduce((a, s) => a + s.always.length, 0);
  console.log(`out/machine.json: ${ids.length} states, ${n} generated always transitions, from ${rules.layers.map((l) => `${l.id} (${l.rules.length} rules)`).join(' + ')}`);
}
