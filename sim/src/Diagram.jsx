// The statechart, drawn: its states on a ring (grouped by parent when a state has one), every generated
// transition faint, the current state's way out lighter, the last move bold. Generic: it reads only the
// generated XState config and the rules' states.

const W = 560, H = 440, R = 170, NW = 104, NH = 34;

export default function Diagram({ def, current, last }) {
  const ids = def.rules.states.map((s) => s.id);
  const parents = [...new Set(def.rules.states.map((s) => s.parent).filter(Boolean))];
  const pos = {};
  ids.forEach((id, i) => {
    const a = (2 * Math.PI * i) / ids.length - Math.PI / 2;
    pos[id] = { x: W / 2 + R * 1.25 * Math.cos(a), y: H / 2 + R * Math.sin(a) };
  });
  const edges = [];
  for (const [from, s] of Object.entries(def.config.states)) {
    for (const t of s.always ?? []) edges.push({ from, to: t.target });
  }
  const isLast = (e) => last && last.moved && e.from === last.from && e.to === last.to;
  const line = (e, cls) => {
    const p = pos[e.from], q = pos[e.to];
    if (!p || !q) return null;
    const dx = q.x - p.x, dy = q.y - p.y, d = Math.hypot(dx, dy) || 1;
    const sx = p.x + (dx / d) * 30, sy = p.y + (dy / d) * 22, ex = q.x - (dx / d) * 34, ey = q.y - (dy / d) * 24;
    return <line key={`${cls}-${e.from}-${e.to}`} x1={sx} y1={sy} x2={ex} y2={ey} className={cls} markerEnd={cls === 'edge-last' ? 'url(#arrow-last)' : cls === 'edge-out' ? 'url(#arrow)' : undefined} />;
  };
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="diagram" role="img" aria-label="statechart">
      <defs>
        <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" className="arrowhead" /></marker>
        <marker id="arrow-last" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" className="arrowhead-last" /></marker>
      </defs>
      {edges.map((e) => line(e, 'edge'))}
      {edges.filter((e) => e.from === current && !isLast(e)).map((e) => line(e, 'edge-out'))}
      {edges.filter(isLast).map((e) => line(e, 'edge-last'))}
      {ids.map((id) => {
        const s = def.rules.states.find((x) => x.id === id);
        const p = pos[id];
        return (
          <g key={id} className={`node ${id === current ? 'node-current' : ''} ${last?.moved && id === last.from ? 'node-prev' : ''}`}>
            <rect x={p.x - NW / 2} y={p.y - NH / 2} width={NW} height={NH} rx={8} />
            <text x={p.x} y={p.y + 4} textAnchor="middle">{s.parent ? `${s.parent}.` : ''}{id}</text>
          </g>
        );
      })}
      <text x={8} y={H - 8} className="legend">
        {edges.length} generated transitions (C: every state to every other, guarded "T is f(F)"){parents.length ? ` · parents: ${parents.join(', ')}` : ''}
      </text>
    </svg>
  );
}
