// engine/machine.mjs — a machine's generated config with its implementations: an XState v5 machine.
//
// makeMachine(rules, {onEntry, onExit, gate}) → the machine. onEntry(state, decision) is where a driver turns a
// move into an action (agree.mjs counts them; driver.mjs logs what it would do).

import { setup, assign } from 'xstate';
import { decide } from './evaluator.mjs';
import { machineConfig } from './gen-xstate.mjs';

export function makeMachine(rules, { onEntry = () => {}, onExit = () => {}, gate = 'on' } = {}) {
  return setup({
    guards: {
      isTarget: ({ context }, params) => context.decision != null && context.decision.state === params.target,
    },
    actions: {
      assignFacts: assign(({ event }) => ({ facts: event.named, decision: decide(rules, event.named, gate) })),
      announce: ({ context }, params) => onEntry(params.state, context.decision),
      left: ({ context }, params) => onExit(params.state, context.decision),
    },
  }).createMachine(machineConfig(rules));
}
