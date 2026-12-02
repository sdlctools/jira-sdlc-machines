# spike/idea24/eval.jq — the generic evaluator f(F) over rules.json: named facts → the decision.
#
# Knows nothing of issues, PRs or Jira: it reads the rule lists in order over the named facts (three-valued,
# Kleene) and returns the first rule whose condition is true. A condition that is unknown stops the list:
# state unknown, since that rule might have won (an unknown below the winner can't change the answer).
#
#   jq -f eval.jq --slurpfile rules rules.json [--arg gate on|off] [--arg view decision|answer] named.json
#
# named.json is facts.jq's output. --arg gate off drops the rules whose id is "unknown" (the gate on
# read.complete), to see what the Kleene evaluation alone decides. view answer: the decision put into
# decide.jq's answer shape for a single issue (presentation: answer.jq's job in a real build).

def kleene_all: if any(. == false) then false elif any(. == null) then null else true end;
def kleene_any: if any(. == true) then true elif any(. == null) then null else false end;
def kleene_not: if . == null then null else (. | not) end;

# cond($c; $facts; $layers) — true, false or null.
def cond($c; $facts; $layers):
  if ($c | type) == "boolean" then $c
  elif ($c | type) == "string" then
    (if ($facts | has($c)) then $facts[$c] else error("unknown fact: \($c)") end)
  elif ($c | has("all")) then [$c.all[] as $x | cond($x; $facts; $layers)] | kleene_all
  elif ($c | has("any")) then [$c.any[] as $x | cond($x; $facts; $layers)] | kleene_any
  elif ($c | has("not")) then cond($c.not; $facts; $layers) | kleene_not
  elif ($c | has("layer")) then
    ($layers[$c.layer] // error("layer \($c.layer) not evaluated yet")) as $l
    | if $l.state == "unknown" and $l.unknown_rule != null then null else ($l.state == $c.is) end
  else error("bad condition: \($c)") end;

# the unknown facts a condition reads (for the reason when a rule can't be decided)
def unknowns($c; $facts):
  if ($c | type) == "string" then (if $facts[$c] == null then [$c] else [] end)
  elif ($c | type) == "object" and ($c | has("layer")) then ["\($c.layer).state"]
  elif ($c | type) == "object" then [($c.all // $c.any // [$c.not // empty])[] as $x | unknowns($x; $facts)[]]
  else [] end;

def param($v; $params; $layers):
  if ($v | type) == "string" and ($v | startswith("$l1.")) then $layers.l1[$v | ltrimstr("$l1.")]
  elif ($v | type) == "string" and ($v | startswith("$")) then $params[$v | ltrimstr("$")]
  else $v end;

def outcome($r; $named; $layers):
  {state: $r.target, rule: $r.id,
   action: ($r.action // "-"), who: ($r.who // "-"),
   code: (param($r.code // "-"; $named.params; $layers)),
   from: (param($r.from // "-"; $named.params; $layers)),
   reason: ($named.text[$r.reason] // ""),
   notice: ($r.notice // "-"), unknown_rule: null};

# one rule list → its outcome
def run_list($list; $named; $layers; $gate):
  reduce ($list.rules[] | select($gate == "on" or .id != "unknown")) as $r ({done: false, out: null};
    if .done then .
    else cond($r.when; $named.facts; $layers) as $v
      | if $v == true then
          {done: true, out: (if $r.use then ($layers[$r.use] + {rule: "\($r.id)→\($layers[$r.use].rule)"}) else outcome($r; $named; $layers) end)}
        elif $v == null then
          {done: true, out: {state: "unknown", rule: $r.id, action: "retry", who: "-", code: "-", from: "-", notice: "-",
                             unknown_rule: $r.id,
                             reason: "can't tell whether \($r.id) holds: \(unknowns($r.when; $named.facts) | join(", ")) unknown"}}
        else . end
    end) | .out // error("no rule matched in \($list.id)");

def decide($rules; $named; $gate):
  reduce $rules.layers[] as $l ({}; . + {($l.id): run_list($l; $named; .; $gate)})
  | .l1.state as $l1state
  | .[$rules.result] as $d
  # annotations: appended reasons, by state
  | reduce ($rules.annotations // [])[] as $a ($d;
      .state as $s
      | if (cond($a.when; $named.facts; {}) == true) and ((($a.unless_state // []) | index($s)) == null)
      then .reason += $named.text[$a.append_reason] else . end)
  | . + {exit: ([$rules.states[] | select(.id == $d.state) | .exit] | first // 0), l1: $l1state};

($rules[0]) as $R
| ($ARGS.named.gate // "on") as $gate
| ($ARGS.named.view // "decision") as $view
| (. as $named | decide($R; $named; $gate)) as $d
| if $view == "decision" then $d
  else
    # decide.jq's answer for a single issue (machine/decide.jq's last branch), from the decision and the params
    {key: .key, kind: "single", story: "-", branch: (.params.branch // "-"), base: .params.base,
     state: $d.state, action: $d.action, who: $d.who, code: $d.code, from: $d.from, refresh: "at-gates",
     behind: (if ($d.state == "unknown" or $d.state == "landing" or $d.state == "merged" or $d.l1 == "merged") then "-" else .params.behind end),
     blocked_by: "-", reason: $d.reason, rows: .params.rows, notice: $d.notice,
     moves: .params.moves, land_base: .params.land_base, exit: $d.exit}
  end
