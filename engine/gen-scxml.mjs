// engine/gen-scxml.mjs — a machine's rules.json → the same C machine as SCXML (machines/<machine>/out/machine.scxml), an export.
//
// ECMAScript datamodel: `facts` and `decision` in the datamodel; FACTS, handled at the top (a targetless
// transition in a wrapping state, so no state is left), assigns them, the decision computed by f(), a script the
// export includes by reference (evaluator.mjs: the same rules); each state's eventless transitions go to every
// other state T, cond "decision.state == 'T'", in document order. SCXML's transitions are external by default and
// eventless ones are taken while their cond holds: a transition to the state itself would loop, which is why none
// is generated.
//
//   node engine/gen-scxml.mjs [machine]   → machines/<machine>/out/machine.scxml, checked well-formed (python3's XML parser)

import { writeFileSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { loadMachine } from './lib.mjs';

const { dir: here, rules, manifest } = loadMachine(process.argv[2] ?? 'issue-layer1');
const ids = rules.states.map((s) => s.id);
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

const out = [];
out.push('<?xml version="1.0" encoding="UTF-8"?>');
out.push(`<!-- Generated from machines/${manifest.id}/rules.json (layers: ${rules.layers.map((l) => l.id).join(', ')}): do not edit. -->`);
out.push(`<scxml xmlns="http://www.w3.org/2005/07/scxml" version="1.0" datamodel="ecmascript" initial="issue" name="${manifest.id}">`);
out.push('  <datamodel><data id="facts" expr="null"/><data id="decision" expr="null"/></datamodel>');
out.push('  <script src="evaluator.js"/>  <!-- f(named, rules): evaluator.mjs, bundled -->');
out.push('  <state id="issue" initial="unknown">');
out.push('    <transition event="FACTS" type="internal">');
out.push('      <assign location="facts" expr="_event.data.named"/>');
out.push('      <assign location="decision" expr="f(facts, RULES)"/>');
out.push('    </transition>');
for (const s of rules.states) {
  out.push(`    <state id="${esc(s.id)}">`);
  if (s.entry.length) out.push(`      <onentry>${s.entry.map((a) => `<send event="action.${esc(a)}" target="#_parent"><param name="state" expr="'${esc(s.id)}'"/><param name="decision" expr="decision"/></send>`).join('')}</onentry>`);
  out.push(`      <onexit><log label="left" expr="'${esc(s.id)}'"/></onexit>`);
  for (const t of ids.filter((t) => t !== s.id)) out.push(`      <transition cond="decision != null &amp;&amp; decision.state == '${esc(t)}'" target="${esc(t)}"/>`);
  out.push('    </state>');
}
out.push('  </state>');
out.push('</scxml>');
mkdirSync(join(here, 'out'), { recursive: true });
const file = join(here, 'out', 'machine.scxml');
writeFileSync(file, out.join('\n') + '\n');
execFileSync('python3', ['-c', 'import sys, xml.dom.minidom as m; d = m.parse(sys.argv[1]); print("well-formed:", len(d.getElementsByTagName("state")), "states,", len(d.getElementsByTagName("transition")), "transitions")', file], { stdio: 'inherit' });
