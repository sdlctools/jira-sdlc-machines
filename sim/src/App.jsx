// The simulator: pick a machine from the registry, drive it by facts (three-way switches), by cases (each with
// whether the browser machine agrees with jq's f(F)) or by a trace (the shadow driver's snapshots, stepped).
// Every move is logged with its exit and entry actions and the facts that caused it.

import { useEffect, useMemo, useRef, useState } from 'react';
import { createActor } from 'xstate';
import { useSelector } from '@xstate/react';
import { makeMachine, decide, diffFacts } from './engine.js';
import Diagram from './Diagram.jsx';
import LayeredDiagram from './LayeredDiagram.jsx';

const FIELDS = ['state', 'action', 'who', 'code', 'reason', 'notice'];
const show = (v) => (v === true ? 'true' : v === false ? 'false' : v === null ? 'unknown' : String(v));

function agrees(def, c) {
  if (!c.supported) return null;
  const js = decide(def.rules, c.named);
  const bad = FIELDS.filter((k) => JSON.stringify(js[k]) !== JSON.stringify(c.jq[k]));
  return { ok: bad.length === 0, bad, refOk: !c.reference || c.reference.state === js.state };
}

export default function App() {
  const [registry, setRegistry] = useState(null);
  const [machineId, setMachineId] = useState(null);
  const [def, setDef] = useState(null);
  useEffect(() => { fetch('/registry.json').then((r) => r.json()).then((r) => { setRegistry(r); setMachineId(r.machines[0]?.id); }); }, []);
  useEffect(() => { if (machineId) fetch(`/machines/${machineId}.json`).then((r) => r.json()).then(setDef); }, [machineId]);
  if (!registry || !def) return <div className="loading">loading…</div>;
  return (
    <div className="app">
      <header>
        <h1>Settle</h1><span className="muted">machine simulator</span>
        <select value={machineId} onChange={(e) => { setDef(null); setMachineId(e.target.value); }}>
          {registry.machines.map((m) => <option key={m.id} value={m.id}>{m.title}</option>)}
        </select>
        <span className="muted">{def.rules.states.length} states · {def.rules.layers.map((l) => `${l.id}: ${l.rules.length} rules`).join(' · ')} · {def.facts.length} facts · xstate 5.32.3</span>
      </header>
      <Sim key={def.id} def={def} />
    </div>
  );
}

function Sim({ def }) {
  const fired = useRef([]);
  const machine = useMemo(() => makeMachine(def, {
    onEntry: (s, d, a) => fired.current.push(`entry ${a}(${s})`),
    onExit: (s, d, a) => fired.current.push(`exit ${a}(${s})`),
  }), [def]);
  const [actor, setActor] = useState(() => createActor(machine).start());
  const value = useSelector(actor, (s) => s.value);
  const decision = useSelector(actor, (s) => s.context.decision);
  const [named, setNamed] = useState(null);
  const [log, setLog] = useState([]);
  const [caseN, setCaseN] = useState(null);
  const [filter, setFilter] = useState('');
  const [trace, setTrace] = useState(null);
  const [step, setStep] = useState(-1);
  const [playing, setPlaying] = useState(false);
  const [view, setView] = useState('layered');
  const [edgeMode, setEdgeMode] = useState('here');
  const [direction, setDirection] = useState('RIGHT');
  const last = log[0];

  // send one snapshot of named facts; record the move with what fired and what changed
  function send(next, source, a = actor, prevNamed = named) {
    fired.current = [];
    const from = a.getSnapshot().value;
    a.send({ type: 'FACTS', named: next });
    const s = a.getSnapshot();
    const entry = { id: Math.random(), source, from, to: s.value, moved: from !== s.value, rule: s.context.decision.rule,
                    action: s.context.decision.action, actions: [...fired.current], changed: diffFacts(prevNamed?.facts, next.facts) };
    setNamed(next);
    return entry;
  }

  function loadCase(c) {
    if (!c.supported) return;
    setTrace(null); setStep(-1); setPlaying(false);
    setCaseN(c.n);
    const e = send(c.named, `case ${c.n}`);
    setLog((l) => [e, ...l].slice(0, 200));
  }
  useEffect(() => { const first = def.cases.find((c) => c.supported); if (first) loadCase(first); }, []); // eslint-disable-line

  function setFact(k, v) {
    if (!named) return;
    const next = { ...named, facts: { ...named.facts, [k]: v } };
    const e = send(next, `fact ${k} = ${show(v)}`);
    setLog((l) => [e, ...l].slice(0, 200));
  }

  // the player: a fresh actor fed snapshots 0..i (pure: stepping back is replaying less)
  function goTo(t, i) {
    const a = createActor(machine).start();
    const entries = [];
    let prev = null;
    for (let j = 0; j <= i; j++) { entries.unshift(send(t.snapshots[j], `${t.id} #${j + 1}`, a, prev)); prev = t.snapshots[j]; }
    setActor(a); setStep(i); setLog(entries);
  }
  function pickTrace(id) {
    const t = def.traces.find((x) => x.id === id) ?? null;
    setTrace(t); setPlaying(false); setCaseN(null);
    if (t) goTo(t, 0);
  }
  useEffect(() => {
    if (!playing || !trace) return;
    if (step >= trace.snapshots.length - 1) { setPlaying(false); return; }
    const h = setTimeout(() => goTo(trace, step + 1), 900);
    return () => clearTimeout(h);
  }, [playing, step, trace]); // eslint-disable-line

  const results = useMemo(() => def.cases.map((c) => agrees(def, c)), [def]);
  const supported = def.cases.filter((c) => c.supported).length;
  const agreed = results.filter((r) => r?.ok).length;

  return (
    <main>
      <section className="cases">
        <h2>Cases <span className="muted">{agreed}/{supported} agree with jq</span></h2>
        <input placeholder="filter" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <ol>
          {def.cases.filter((c) => c.name.toLowerCase().includes(filter.toLowerCase())).map((c) => {
            const r = results[c.n - 1];
            return (
              <li key={c.n} className={`${c.supported ? '' : 'unsupported'} ${caseN === c.n ? 'picked' : ''}`} onClick={() => loadCase(c)} title={c.supported ? `jq: ${c.jq.state} / ${c.jq.action}` : c.why}>
                <span className={`badge ${r == null ? 'na' : r.ok && r.refOk ? 'ok' : 'bad'}`}>{r == null ? '–' : r.ok && r.refOk ? '✓' : '✗'}</span>
                <span className="n">{c.n}</span> {c.name}
                {r && !r.ok && <div className="why">differs on {r.bad.join(', ')}</div>}
                {!c.supported && <div className="why">{c.why}</div>}
              </li>
            );
          })}
        </ol>
      </section>

      <section className="center">
        <div className="views">
          <b>View</b>
          <button className={view === 'layered' ? 'on' : ''} onClick={() => setView('layered')}>statechart (layered)</button>
          <button className={view === 'ring' ? 'on' : ''} onClick={() => setView('ring')}>ring</button>
          {view === 'layered' && <>
            <span className="muted">edges</span>
            <select value={edgeMode} onChange={(e) => setEdgeMode(e.target.value)}>
              <option value="here">from here: what one fact changes</option>
              <option value="one-fact">every one-fact move, labelled</option>
              <option value="seen">the moves seen in the log</option>
            </select>
            <select value={direction} onChange={(e) => setDirection(e.target.value)}>
              <option value="RIGHT">left → right</option>
              <option value="DOWN">top → down</option>
            </select>
          </>}
        </div>
        {view === 'ring'
          ? <Diagram def={def} current={value} last={last} />
          : <LayeredDiagram def={def} current={value} last={last} log={log} mode={edgeMode} direction={direction} />}
        <div className="decision">
          <div><b>{value}</b> {decision && <>· action <b>{decision.action}</b> · who <b>{decision.who}</b> · code {decision.code} · rule <code>{decision.rule}</code></>}</div>
          {decision && <div className="reason">{decision.reason}</div>}
        </div>
        <div className="player">
          <b>Player</b>
          <select value={trace?.id ?? ''} onChange={(e) => pickTrace(e.target.value)}>
            <option value="">(a trace: the shadow driver's snapshots)</option>
            {def.traces.map((t) => <option key={t.id} value={t.id}>{t.id} ({t.snapshots.length})</option>)}
          </select>
          {trace && <>
            <button onClick={() => goTo(trace, 0)} disabled={step <= 0}>⏮</button>
            <button onClick={() => goTo(trace, step - 1)} disabled={step <= 0}>◀ back</button>
            <button onClick={() => setPlaying((p) => !p)}>{playing ? '⏸ pause' : '▶ play'}</button>
            <button onClick={() => goTo(trace, step + 1)} disabled={step >= trace.snapshots.length - 1}>forward ▶</button>
            <span className="muted">snapshot {step + 1} of {trace.snapshots.length}</span>
          </>}
        </div>
        <h2>Move log <span className="muted">newest first</span></h2>
        <ol className="log">
          {log.map((e) => (
            <li key={e.id} className={e.moved ? 'moved' : ''}>
              <div><span className="muted">{e.source}</span> · {e.moved ? <><b>{e.from} → {e.to}</b></> : <>stays <b>{e.to}</b></>} · rule <code>{e.rule}</code> · action {e.action}</div>
              {e.actions.length > 0 && <div className="fired">{e.actions.join(' · ')}</div>}
              {e.changed.length > 0 && e.changed.length < 25 && <div className="changed">{e.changed.map((c) => `${c.k}: ${show(c.from)} → ${show(c.to)}`).join(' · ')}</div>}
              {e.changed.length >= 25 && <div className="changed">first snapshot: {e.changed.length} facts set</div>}
            </li>
          ))}
        </ol>
      </section>

      <section className="facts">
        <h2>Facts <span className="muted">click to set; the machine settles</span></h2>
        {named && def.facts.map((k) => (
          <div key={k} className="fact">
            <span className="fname">{k}</span>
            {[true, false, null].map((v) => (
              <button key={String(v)} className={`tri ${named.facts[k] === v ? 'on' : ''} v-${show(v)}`} onClick={() => setFact(k, v)}>{show(v)}</button>
            ))}
          </div>
        ))}
        <p className="muted small">Reasons come with a case's facts (they are text built from the raw facts in jq); after a switch they can be stale. The decision itself is recomputed.</p>
      </section>
    </main>
  );
}
