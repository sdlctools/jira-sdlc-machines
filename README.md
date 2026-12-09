# Settle

Declared state machines for jira-sdlc: ordered rules over named facts, their JavaScript engine, the XState and
SCXML generators, the agreement test, and a simulator to see them move.

A member of the jira-sdlc workspace (`sdlctools/jira-sdlc`), next to `jira-sdlc-plugin/` and `jira-sdlc-web/`.
Born from the idea-24 spike (plugin branch `spike/idea24-declared-machine`, report in the workspace's
`backlog/spike-idea24-report.md`). Not built yet into the plugin or the app: the machines here are the spike's.

## The idea in one paragraph

A machine is a **declaration**: States (id, parent, entry and exit actions, exit code), Actions (id, owner, policy)
and ordered rule lists whose conditions are `all`/`any`/`not` over **named facts**. The facts are computed once, in
jq, by the plugin (`facts.jq`: Jira, GitHub, git → `pr.merged`, `review.all_success`, …; each true, false or
unknown). The state is `f(F)`: the first rule whose condition holds (Kleene: an unknown that could change the answer
gives `unknown`). In the app the machine also **remembers** (design C): one `FACTS` event per sync, then it
*settles* where the rules say (`settle(S, F) = f(F)`), firing exit and entry actions only on a real move.

## What's here

| Path | What |
| -- | -- |
| `machines/<id>/` | a machine: `machine.json` (its manifest), `rules.json`, `facts.jq` and `eval.jq` (the jq side, the plugin's), `cases.json` (recorded), `traces/` (named-fact snapshots from the shadow driver) |
| `engine/evaluator.mjs` | the generic evaluator `f(F)` in JavaScript (rule order, Kleene, layers, annotations) |
| `engine/gen-xstate.mjs`, `machine.mjs` | the generated XState v5 machine (C pattern: every state to every other, guarded "T is f(F)", never to itself) |
| `engine/gen-scxml.mjs` | the same machine as SCXML (W3C), an export |
| `engine/cases.mjs` | records a machine's cases from the plugin's fixtures through jq (`cases.json`) |
| `engine/agree.mjs` | the agreement test: JS = jq = the reference on every case; `settle(S, F) = f(F)` for every state × case |
| `engine/driver.mjs` | a shadow driver: reads an issue through the plugin's `repos.sh next`, feeds the machine, logs what it *would* do; never acts |
| `sim/` | the simulator (Vite + React + xstate + elkjs): cases with agreement, a layered statechart and a ring, three-way fact switches, a trace player, a move log |

## Use

```bash
npm ci && (cd sim && npm ci)
npm run check            # the agreement test (gate on and off), the XState config, the SCXML export
npm run sim              # the simulator on http://127.0.0.1:8890
npm run cases            # re-record cases.json (needs jq and the plugin: SETTLE_PLUGIN_ROOT, else ../jira-sdlc-plugin)
node engine/driver.mjs poll JSW-102     # shadow-read an issue (from the workspace; read-only)
node engine/driver.mjs replay JSW-102   # rebuild its move history from the saved snapshots
```

Pinned: `xstate` 5.32.3 (v6 is in beta; v5 snapshots don't load in v6). Nothing external at run time.

## Status

- `issue-layer1`: the issue lifecycle (layer 1), 63 of the plugin's 103 machine fixtures (the others are stories and
  features, layer 2): identical to the plugin's `decide.jq`; 1,260 settle checks, 0 failed.
- Next: layer 2 (a story's own rules over its features' layer-1 states; features as spawned actors), the per-repo
  stops as their own rule list, and the definitions moving into the plugin (then `machine.json` points there).

## License

[Apache License 2.0](LICENSE) (SPDX `Apache-2.0`), covering the whole repo; see also [NOTICE](NOTICE).

Copyright 2026 The sdlctools authors
