// The machine, from a registry entry: the generated XState config with its implementations, generic over any
// rules.json in the declared format. The evaluator is engine/evaluator.mjs, the one agree.mjs tests.
import { setup, assign, createActor } from 'xstate';
import { decide } from '../../engine/evaluator.mjs';

export { decide };

// hooks.onEntry(state, decision) / hooks.onExit(state, decision): every entry and exit action, as it fires.
export function makeMachine(def, hooks) {
  return setup({
    guards: { isTarget: ({ context }, p) => context.decision != null && context.decision.state === p.target },
    actions: {
      assignFacts: assign(({ event }) => ({ facts: event.named, decision: decide(def.rules, event.named) })),
      announce: ({ context }, p) => hooks.onEntry?.(p.state, context.decision, 'announce'),
      left: ({ context }, p) => hooks.onExit?.(p.state, context.decision, 'left'),
    },
  }).createMachine(def.config);
}

// Feed a list of named-fact snapshots into a fresh machine; return every move (pure: a replay has no side effects).
export function replay(def, snapshots) {
  const fired = [];
  const machine = makeMachine(def, {
    onEntry: (s, d, a) => fired.push(`entry ${a}(${s})`),
    onExit: (s, d, a) => fired.push(`exit ${a}(${s})`),
  });
  const actor = createActor(machine).start();
  const moves = [];
  let prev = null;
  snapshots.forEach((named, i) => {
    fired.length = 0;
    const from = actor.getSnapshot().value;
    actor.send({ type: 'FACTS', named });
    const snap = actor.getSnapshot();
    moves.push({ i, from, to: snap.value, moved: from !== snap.value, decision: snap.context.decision,
                 actions: [...fired], changed: diffFacts(prev?.facts, named.facts) });
    prev = named;
  });
  actor.stop();
  return moves;
}

export function diffFacts(a, b) {
  if (!a) return Object.entries(b).map(([k, v]) => ({ k, from: undefined, to: v }));
  return Object.keys(b).filter((k) => a[k] !== b[k]).map((k) => ({ k, from: a[k], to: b[k] }));
}
