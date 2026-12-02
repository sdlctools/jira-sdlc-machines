// The statechart as the old XState visualizer drew it: states as boxes (a header with the state's name, its
// entry and exit actions under it), compound states as containers, transitions as routed arrows with their
// labels, laid out in layers left to right by ELK (elkjs' "layered" algorithm, the engine that visualizer used).
// Our own code, not the old package. Generic: it reads the rules' states (and parents) and an edge set.
//
// In the C pattern every state can reach every other (90 generated transitions), which no layout makes readable.
// The drawn graph is the "one fact" graph: S → T when changing one named fact of a case in S settles in T (computed
// with the evaluator over the machine's cases): what can move it, one fact at a time. ELK lays it out once (stable
// positions while the machine moves); then the mode picks what is lit and labelled:
//   here      — the current state's ways out, each labelled with the facts that take it there (default)
//   one-fact  — every edge labelled
//   seen      — the moves in the move log (this session: cases, switches, trace steps)
// The last move is always drawn bold.

import { useEffect, useMemo, useState } from 'react';
import ELK from 'elkjs/lib/elk.bundled.js';
import { decide } from './engine.js';

const elk = new ELK();
const NODE_W = 168, HEAD_H = 26, ROW_H = 16, CHAR_W = 6.4;
const show = (v) => (v === true ? 'true' : v === false ? 'false' : 'unknown');

function oneFactEdges(def) {
  const edges = new Map();
  for (const c of def.cases.filter((x) => x.supported)) {
    const from = decide(def.rules, c.named).state;
    for (const k of def.facts) {
      for (const v of [true, false, null]) {
        if (c.named.facts[k] === v) continue;
        const to = decide(def.rules, { ...c.named, facts: { ...c.named.facts, [k]: v } }).state;
        if (to === from) continue;
        const key = `${from}→${to}`;
        if (!edges.has(key)) edges.set(key, { from, to, labels: new Set() });
        edges.get(key).labels.add(`${k}=${show(v)}`);
      }
    }
  }
  return [...edges.values()].map((e) => ({ ...e, labels: [...e.labels].sort() }));
}

function nodeRows(s) {
  const rows = [];
  for (const a of s.entry ?? []) rows.push(`entry / ${a}`);
  rows.push('exit / left');
  if (s.exit) rows.push(`exit code ${s.exit}`);
  return rows;
}

export default function LayeredDiagram({ def, current, last, log, mode, direction }) {
  const factEdges = useMemo(() => oneFactEdges(def), [def]);
  const [layout, setLayout] = useState(null);
  useEffect(() => {
    const byParent = new Map();
    for (const s of def.rules.states) {
      const p = s.parent ?? null;
      if (!byParent.has(p)) byParent.set(p, []);
      byParent.get(p).push(s);
    }
    const mk = (s) => ({ id: s.id, width: NODE_W, height: HEAD_H + nodeRows(s).length * ROW_H + 8 });
    const children = [
      ...(byParent.get(null) ?? []).map(mk),
      ...[...byParent.keys()].filter((p) => p !== null).map((p) => ({
        id: `parent:${p}`, layoutOptions: { 'elk.padding': '[top=30,left=12,bottom=12,right=12]' }, children: byParent.get(p).map(mk),
      })),
    ];
    const graph = {
      id: 'root',
      layoutOptions: {
        'elk.algorithm': 'layered',
        'elk.direction': direction,
        'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
        'elk.edgeRouting': 'SPLINES',
        'elk.layered.spacing.nodeNodeBetweenLayers': '90',
        'elk.spacing.nodeNode': '40',
        'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
        'elk.layered.cycleBreaking.strategy': 'MODEL_ORDER',
      },
      children,
      edges: factEdges.map((e, i) => ({ id: `e${i}`, sources: [e.from], targets: [e.to] })),
    };
    let alive = true;
    elk.layout(graph).then((g) => { if (alive) setLayout(g); }).catch((err) => console.error('elk', err));
    return () => { alive = false; };
  }, [def, factEdges, direction]);

  if (!layout) return <div className="layered-empty">laying out…</div>;
  const nodes = [];
  const walk = (n, ox, oy) => { for (const c of n.children ?? []) { const x = ox + c.x, y = oy + c.y; nodes.push({ ...c, ax: x, ay: y }); walk(c, x, y); } };
  walk(layout, 0, 0);
  const at = Object.fromEntries(nodes.map((n) => [n.id, n]));
  const routes = {};
  layout.edges.forEach((e, i) => {
    const sec = e.sections?.[0];
    if (!sec) return;
    const pts = [sec.startPoint, ...(sec.bendPoints ?? []), sec.endPoint];
    routes[`${factEdges[i].from}→${factEdges[i].to}`] = pts;
  });
  const center = (id) => ({ x: at[id].ax + at[id].width / 2, y: at[id].ay + at[id].height / 2 });
  const pathOf = (from, to) => {
    const pts = routes[`${from}→${to}`];
    if (pts) {
      if (pts.length === 2) return { d: `M${pts[0].x},${pts[0].y} L${pts[1].x},${pts[1].y}`, mid: { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 } };
      // ELK's spline points: a cubic Bézier through the control points
      let d = `M${pts[0].x},${pts[0].y}`;
      for (let i = 1; i + 2 < pts.length + 1 && i + 2 <= pts.length - 1 + 1; i += 3) {
        const [a, b, c] = [pts[i], pts[i + 1] ?? pts[pts.length - 1], pts[i + 2] ?? pts[pts.length - 1]];
        d += ` C${a.x},${a.y} ${b.x},${b.y} ${c.x},${c.y}`;
      }
      return { d, mid: pts[Math.floor(pts.length / 2)] };
    }
    if (!at[from] || !at[to]) return null;   // a move the one-fact graph doesn't have: an arc above the nodes
    const p = { x: center(from).x, y: at[from].ay }, q = { x: center(to).x, y: at[to].ay };
    const top = Math.min(p.y, q.y) - 60 - Math.abs(q.x - p.x) * 0.08;
    return { d: `M${p.x},${p.y} C${p.x},${top} ${q.x},${top} ${q.x},${q.y}`, mid: { x: (p.x + q.x) / 2, y: top + 15 } };
  };

  const seen = new Map();
  for (const e of log.filter((x) => x.moved)) {
    const k = `${e.from}→${e.to}`;
    if (!seen.has(k)) seen.set(k, { from: e.from, to: e.to, labels: new Set() });
    seen.get(k).labels.add(e.rule);
  }
  const lit = mode === 'one-fact' ? factEdges
    : mode === 'seen' ? [...seen.values()].map((e) => ({ ...e, labels: [...e.labels] }))
    : factEdges.filter((e) => e.from === current);
  const litKeys = new Set(lit.map((e) => `${e.from}→${e.to}`));
  const lastKey = last?.moved ? `${last.from}→${last.to}` : null;
  const label = (labels) => (labels.length > 3 ? `${labels.slice(0, 3).join(' · ')} · +${labels.length - 3}` : labels.join(' · '));
  const W = layout.width + 40, H = layout.height + 40;

  return (
    <div className="layered-wrap">
      <svg width={W} height={H} viewBox={`-20 -20 ${W} ${H}`} className="layered" role="img" aria-label="layered statechart">
        <defs>
          <marker id="l-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" className="l-head" /></marker>
          <marker id="l-arrow-lit" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" className="l-head-lit" /></marker>
          <marker id="l-arrow-last" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" className="l-head-last" /></marker>
        </defs>
        {nodes.filter((n) => n.id.startsWith('parent:')).map((n) => (
          <g key={n.id} className="l-parent"><rect x={n.ax} y={n.ay} width={n.width} height={n.height} rx={10} /><text x={n.ax + 10} y={n.ay + 18}>{n.id.slice(7)}</text></g>
        ))}
        {factEdges.filter((e) => !litKeys.has(`${e.from}→${e.to}`) && `${e.from}→${e.to}` !== lastKey).map((e) => {
          const p = pathOf(e.from, e.to);
          return p && <path key={`f-${e.from}-${e.to}`} d={p.d} className="l-faint" markerEnd="url(#l-arrow)"><title>{`${e.from} → ${e.to}\n${e.labels.join('\n')}`}</title></path>;
        })}
        {lit.filter((e) => `${e.from}→${e.to}` !== lastKey).map((e) => {
          const p = pathOf(e.from, e.to);
          return p && <path key={`l-${e.from}-${e.to}`} d={p.d} className="l-lit" markerEnd="url(#l-arrow-lit)"><title>{`${e.from} → ${e.to}\n${e.labels.join('\n')}`}</title></path>;
        })}
        {lastKey && (() => { const p = pathOf(last.from, last.to); return p && <path d={p.d} className="l-last" markerEnd="url(#l-arrow-last)" />; })()}
        {nodes.filter((n) => !n.id.startsWith('parent:')).map((n) => {
          const s = def.rules.states.find((x) => x.id === n.id);
          return (
            <g key={n.id} className={`l-node ${n.id === current ? 'current' : ''} ${last?.moved && n.id === last.from ? 'prev' : ''}`}>
              <rect x={n.ax} y={n.ay} width={n.width} height={n.height} rx={8} className="l-box" />
              <path d={`M${n.ax},${n.ay + HEAD_H} h${n.width}`} className="l-sep" />
              <text x={n.ax + 10} y={n.ay + 18} className="l-title">{n.id}</text>
              {nodeRows(s).map((r, i) => <text key={r} x={n.ax + 10} y={n.ay + HEAD_H + 14 + i * ROW_H} className="l-row">{r}</text>)}
            </g>
          );
        })}
        {lit.map((e) => {
          const p = pathOf(e.from, e.to);
          if (!p) return null;
          const text = label(e.labels);
          const w = Math.min(300, text.length * CHAR_W + 12);
          const isL = `${e.from}→${e.to}` === lastKey;
          return (
            <g key={`t-${e.from}-${e.to}`} className={`l-label ${isL ? 'last' : ''}`}>
              <rect x={p.mid.x - w / 2} y={p.mid.y - 9} width={w} height={18} rx={9} />
              <text x={p.mid.x} y={p.mid.y + 4} textAnchor="middle">{text}</text>
              <title>{`${e.from} → ${e.to}\n${e.labels.join('\n')}`}</title>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
