// sim/scripts/build-registry.mjs — registry.json → public/registry.json and public/machines/<id>.json.
//
// Each machine's folder as the page needs it: its rules, its fact names (read from the rules' conditions), its
// generated XState config (engine/gen-xstate.mjs: the generator the agreement test uses), its recorded cases
// (cases.json: named facts, jq's f(F), the reference answer; jq doesn't run in the browser) and its traces.
// Node only: no jq, no plugin checkout.

import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { machineConfig } from '../../engine/gen-xstate.mjs';

const sim = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const reg = JSON.parse(readFileSync(join(sim, 'registry.json'), 'utf8'));
mkdirSync(join(sim, 'public', 'machines'), { recursive: true });

function factNames(rules) {
  const names = new Set();
  const walk = (c) => {
    if (typeof c === 'string') names.add(c);
    else if (c && typeof c === 'object') {
      for (const k of ['all', 'any']) if (c[k]) c[k].forEach(walk);
      if ('not' in c) walk(c.not);
    }
  };
  for (const l of rules.layers) for (const r of l.rules) walk(r.when);
  for (const a of rules.annotations ?? []) walk(a.when);
  return [...names];
}

const index = [];
for (const rel of reg.machines) {
  const dir = resolve(sim, rel);
  const m = JSON.parse(readFileSync(join(dir, 'machine.json'), 'utf8'));
  const rules = JSON.parse(readFileSync(join(dir, m.rules), 'utf8'));
  const cases = existsSync(join(dir, 'cases.json')) ? JSON.parse(readFileSync(join(dir, 'cases.json'), 'utf8')).cases : [];
  const traces = [];
  const td = join(dir, m.traces ?? 'traces');
  if (existsSync(td)) {
    for (const key of readdirSync(td).sort()) {
      const files = readdirSync(join(td, key)).filter((f) => /^named-\d+\.json$/.test(f)).sort((a, b) => parseInt(a.slice(6)) - parseInt(b.slice(6)));
      if (files.length) traces.push({ id: key, snapshots: files.map((f) => JSON.parse(readFileSync(join(td, key, f), 'utf8'))) });
    }
  }
  const out = { id: m.id, title: m.title, rules, facts: factNames(rules), config: machineConfig(rules), cases, traces };
  writeFileSync(join(sim, 'public', 'machines', `${m.id}.json`), JSON.stringify(out));
  index.push({ id: m.id, title: m.title, states: rules.states.length, rules: rules.layers.reduce((a, l) => a + l.rules.length, 0), cases: cases.length, traces: traces.length });
  console.log(`${m.id}: ${rules.states.length} states, ${out.facts.length} facts, ${cases.filter((c) => c.supported).length}/${cases.length} cases, ${traces.length} traces`);
}
writeFileSync(join(sim, 'public', 'registry.json'), JSON.stringify({ machines: index }, null, 2));
