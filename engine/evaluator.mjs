// engine/evaluator.mjs — eval.jq's generic evaluator, in JavaScript: named facts → the decision.
//
// The second evaluator the C design needs (the app's side): it reads the same rules.json and the same named
// facts (facts.jq's output: the predicates are computed once, in jq, and never here). What is ported is only the
// generic part: the order of the rules, Kleene's all/any/not, the layers and `use`, the annotations. agree.mjs
// checks it against eval.jq case by case (recorded in each machine's cases.json).

const kAll = (vs) => (vs.some((v) => v === false) ? false : vs.some((v) => v === null) ? null : true);
const kAny = (vs) => (vs.some((v) => v === true) ? true : vs.some((v) => v === null) ? null : false);
const kNot = (v) => (v === null ? null : !v);

export function cond(c, facts, layers) {
  if (typeof c === 'boolean') return c;
  if (typeof c === 'string') {
    if (!(c in facts)) throw new Error(`unknown fact: ${c}`);
    return facts[c];
  }
  if ('all' in c) return kAll(c.all.map((x) => cond(x, facts, layers)));
  if ('any' in c) return kAny(c.any.map((x) => cond(x, facts, layers)));
  if ('not' in c) return kNot(cond(c.not, facts, layers));
  if ('layer' in c) {
    const l = layers[c.layer];
    if (!l) throw new Error(`layer ${c.layer} not evaluated yet`);
    return l.state === 'unknown' && l.unknown_rule != null ? null : l.state === c.is;
  }
  throw new Error(`bad condition: ${JSON.stringify(c)}`);
}

function unknowns(c, facts) {
  if (typeof c === 'string') return facts[c] === null ? [c] : [];
  if (c && typeof c === 'object') {
    if ('layer' in c) return [`${c.layer}.state`];
    const xs = c.all ?? c.any ?? ('not' in c ? [c.not] : []);
    return xs.flatMap((x) => unknowns(x, facts));
  }
  return [];
}

function param(v, params, layers) {
  if (typeof v === 'string' && v.startsWith('$l1.')) return layers.l1[v.slice(4)];
  if (typeof v === 'string' && v.startsWith('$')) return params[v.slice(1)];
  return v;
}

function runList(list, named, layers, gate) {
  for (const r of list.rules) {
    if (gate !== 'on' && r.id === 'unknown') continue;
    const v = cond(r.when, named.facts, layers);
    if (v === true) {
      if (r.use) return { ...layers[r.use], rule: `${r.id}→${layers[r.use].rule}` };
      return {
        state: r.target, rule: r.id, action: r.action ?? '-', who: r.who ?? '-',
        code: param(r.code ?? '-', named.params, layers), from: param(r.from ?? '-', named.params, layers),
        reason: named.text[r.reason] ?? '', notice: r.notice ?? '-', unknown_rule: null,
      };
    }
    if (v === null) {
      return {
        state: 'unknown', rule: r.id, action: 'retry', who: '-', code: '-', from: '-', notice: '-', unknown_rule: r.id,
        reason: `can't tell whether ${r.id} holds: ${unknowns(r.when, named.facts).join(', ')} unknown`,
      };
    }
  }
  throw new Error(`no rule matched in ${list.id}`);
}

// f(F): the decision for one issue's named facts.
export function decide(rules, named, gate = 'on') {
  const layers = {};
  for (const l of rules.layers) layers[l.id] = runList(l, named, layers, gate);
  let d = { ...layers[rules.result] };
  for (const a of rules.annotations ?? []) {
    if (cond(a.when, named.facts, {}) === true && !(a.unless_state ?? []).includes(d.state)) {
      d.reason += named.text[a.append_reason];
    }
  }
  const st = rules.states.find((s) => s.id === d.state);
  return { ...d, exit: st ? st.exit : 0, l1: layers.l1?.state };
}
