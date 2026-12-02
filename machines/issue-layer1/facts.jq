# spike/idea24/facts.jq — raw facts (collect.sh's document) → named facts, for the declared machine.
#
# The first of the two functions (idea 24, question 4: named Boolean facts): this file owns
#   raw facts → named facts   (each predicate computed once, here, in jq)
# and nothing else decides: the order of the rules, the state, the action and who are rules.json's,
# evaluated by eval.jq (or the generated XState machine).
#
# Output: {key, kind, facts: {name: true|false|null}, text: {name: string}, params: {…}}
#   facts   three-valued: true, false, or null = unknown (a read that was incomplete). A fact is null only when
#           the read it depends on was incomplete; it is never false for that reason.
#   text    the reason strings, built from the facts (presentation, not decision): a rule names one.
#   params  the values a rule or the answer copies (a stop's code, rows, moves, branch, behind…).
#
# Layer 1 only (one key's PR set, kind single). Copied from machine/decide.jq at 2dc60ea: the helpers and the
# per-repo views are the same code; only the if-chains that decided are gone (they are rules.json now).
# Called as `jq -f facts.jq facts.json`.

def andjoin: if length == 0 then "" elif length == 1 then .[0] else (.[:-1] | join(", ")) + " and " + .[-1] end;
def short: if . == null then "-" else .[0:12] end;
def rlabel($r): (if $r.role == "root" then ($r.slug | split("/") | last) else $r.repo end);
def prlabel($r; $p): "\(rlabel($r))#\($p.number)";

def lander_moves_ok($F; $c):
  ($c.key // "") != ""
  and ([($c.moves // {}) | to_entries[] | .key as $m | .value as $s
        | ((($c.base // []) | index($m)) != null)
          or ([$F.repos[] | select(.repo == $m and .ok) | . as $r | .prs[]
               | select(.state == "MERGED" and .merge_oid == $s and .key == $c.key and (.cross | not)
                        and (if (($c.want // "-") | test("^(feature|hotfix)/")) then .base == $c.want else .base == $r.own_base end)
                        and .reach == "yes")] | length > 0)] | all);
def record_of($r; $rev):
  if ($rev.creator == $r.viewer and $r.viewer != "")
     and ($rev.description | test("^v1 (approved|changes requested) · reviewer · run (app:[0-9]+|session:[0-9a-f-]{36})( · kept over a clean refresh of [0-9a-f]{12})?$"))
     and (($rev.state == "success" and ($rev.description | startswith("v1 approved")))
          or ($rev.state == "failure" and ($rev.description | startswith("v1 changes requested"))))
  then (if $rev.state == "success" then "success" else "failure" end)
  else "invalid" end;
def review_of($r; $p):
  if $p.lander != null and $p.head_review != null then record_of($r; $p.head_review)
  elif $p.lander != null and ($p.lander_ok | not) then "invalid"
  elif $p.lander != null and $p.lander.base then "success"
  elif $p.review == null then "none"
  else record_of($r; $p.review) end;

# Kleene helpers: a fact that is null when its read was incomplete.
def known($ok; $v): if $ok then $v else null end;

(. as $F0 | .repos |= map(.prs |= map(if .lander != null
   then . + {lander_ok: ([.lander.chain[] | lander_moves_ok($F0; .)] | all)} else . end))) as $F
| ($F.jira.issues | map({(.key): .}) | add // {}) as $I
| ($F.key) as $k
| ($I[$k].done // false) as $done
| ($I[$k].summary // "") as $summary
| "single" as $kind
| ([$F.repos[] | select(.role == "member")] | length > 0) as $MEMBERS
| (if $F.jira.ok | not then $F.jira.reason
   else ([$F.repos[] | select(.ok | not) | .reason] | first) end) as $GLOBAL_UNKNOWN
| ($F.jira.ok and ([$F.repos[] | select(.ok | not)] | length == 0)) as $ALL_READ

| def expected($r): $r.base;
  def view($r):
    expected($r) as $exp
    | [$r.prs[] | select(.key == $k and (.cross | not))] as $p
    | {r: $r, exp: $exp,
       open: [$p[] | select(.state == "OPEN")],
       merged: ([$p[] | select(.state == "MERGED")] | sort_by(.number) | reverse),
       closed: ([$p[] | select(.state == "CLOSED")] | sort_by(.number) | reverse),
       branch: ([$r.branches[] | select(.key == $k)] | first)}
    | .eff = (.open[0] // .merged[0] // .closed[0])
    | .has_branch = (.branch != null and .branch.tip != null)
    | .part = (((.open + .merged + .closed) | length) > 0 or (.has_branch and ((.branch.ahead // 0) > 0)));
  def stale($p):
    ((($p.head_review // $p.review).created // "") | .[0:19]) as $seen
    | [($F.posted // [])[] | select(.sha == $p.last_oid and .context == "jsw/review" and (.created | .[0:19]) > $seen)] | first;
  def vunknown:
    .r as $r
    | ([.open[] | select(.head_oid != .last_oid) | "\(prlabel($r; .))'s head isn't its last commit yet (GitHub is still updating it): read again"]
       + [.open[] | . as $p | stale($p) | select(. != null)
          | "\(prlabel($r; $p)): the jsw/review status posted at \(.created) isn't visible yet (GitHub answered an older one): read again"]
       + [.merged[] | select(.reach == "unknown") | "\(prlabel($r; .))'s merge commit can't be checked against origin/\(.base): read again"]
       + [.merged[] | select(.landed == "unknown") | "\(prlabel($r; .))'s merge commit can't be checked against the workspace's pointer: read again"]
       + [.open[] | select((.ci // "") | startswith("unknown")) | "CI: \(.ci | sub("^unknown "; ""))"]
       + (if .branch.merge.result == "error" then ["\(rlabel($r)): \(.branch.merge.files)"] else [] end)) | first;
  # the per-repo stop classification (decide.jq's vstop): kept here, as a classification of one repo's PRs,
  # since its order is per repo then per code (a gap: per-repo rule lists, see the report).
  def vstop:
    .r as $r | .exp as $exp
    | if (.open | length) > 1 then {code: "several-open", reason: "\(.open | map(prlabel($r; .)) | andjoin) are all open: close all but one"}
      elif (.open | length) == 1 and .open[0].base != $exp
      then {code: "off-base", reason: "\(prlabel($r; .open[0])) targets \(.open[0].base), but its base is \($exp)"}
      elif (.open | length) > 0 and ([.merged[] | select(.base == $exp)] | length) > 0
      then {code: "reopened-after-merge", reason: "\(prlabel($r; .merged[0])) merged, and \(prlabel($r; .open[0])) is open from the same branch: a merged issue is final, a fix is a new issue"}
      elif ([.merged[] | select(.reach == "no" or .reach == "gone")] | length) > 0
      then ([.merged[] | select(.reach == "no" or .reach == "gone")] | first) as $m
           | {code: "merged-not-in-base", reason: "\(prlabel($r; $m)) merged, but its merge commit isn't on origin/\($m.base)\(if $m.reach == "gone" then " (the branch is gone)" else "" end)"}
      elif (.open | length) == 0 and (.merged | length) > 0 and ([.merged[] | select(.base == $exp)] | length) == 0
      then {code: "off-base", reason: "\(prlabel($r; .merged[0])) merged into \(.merged[0].base), but its base is \($exp)"}
      elif (.open | length) == 0 and (.merged | length) == 0 and (.closed | length) > 0
      then {code: "closed-pr", reason: "\(prlabel($r; .closed[0])) was closed without merging"}
      elif ([.open[] | select(review_of($r; .) == "invalid")] | length) > 0
      then {code: "record-invalid", reason: "the jsw/review status on \(prlabel($r; .open[0])) isn't one this machine posted"}
      else null end;

  [$F.repos[] | select(.ok) | view(.)] as $V
  | ($V | map(select(.r.role == "member" and .part))) as $mparts
  | ([$V[] | select(.r.role == "root")] | first) as $RV
  | (if ($mparts | length) > 0 then $mparts + (if ($RV != null and $RV.part) then [$RV] else [] end)
     else [$V[] | select(.r.role == "root")] end) as $P
  | ([$V[] | select(.has_branch) | .branch.name] | first) as $branch
  | ([$V[] | vunknown | select(. != null)] | first) as $unk
  | ([$V[] | vstop | select(. != null)] | first) as $stop
  | ([$P[] | select(.eff.state == "OPEN")]) as $open
  | ([$P[] | select(.eff.state == "MERGED")]) as $merged
  | ([$P[] | select(.eff == null and .part)]) as $bare
  | ([$P[] | .eff | select(. != null)] | length) as $withpr
  | ([$mparts[] | select(.eff.state == "MERGED")]) as $mmerged
  | ([$mmerged[] | .eff.landed] | all(. == "yes")) as $landed
  | ([$mmerged[] | .eff.landed] | any(. == "unknown")) as $landed_unknown
  | ([$mmerged[] | .eff.staged // "no"] | all(. == "yes")) as $staged
  | ([$mmerged[] | select(.eff.landed != "yes")
      | {repo: .r.repo, slug: .r.slug, sha: .eff.merge_oid, pr: prlabel(.r; .eff), base: .eff.base}]) as $moves
  | ([$open[] | select(.r.role == "root") | prlabel(.r; .eff)]) as $rootopen
  | (if ($rootopen | length) > 0 then ", then merge \($rootopen[0]) last" else "" end) as $rootlast
  | (($rootopen | length) > 0 and (($RV.branch.merge.result // "") == "gitlink")) as $reland
  | ([$V[] | select(.has_branch and (.eff.state // "") != "MERGED")
      | {l: rlabel(.r), m: (.branch.merge // {})}
      | select(.m.result == "conflict") | "\(.l): \(.m.files)"]) as $conflicts
  | ([$V[] | select(.has_branch and (.eff.state // "") != "MERGED") | .branch.merge.result // ""] | any(. == "error")) as $merge_error
  | ([$open[] | review_of(.r; .eff)]) as $rv
  # a review read is incomplete while a head isn't its last commit, or a posted status isn't visible yet
  | ([$open[] | select(.eff.head_oid != .eff.last_oid or (stale(.eff) != null))] | length == 0) as $review_read
  | ([$open[] | select((.eff.ci // "") | startswith("unknown"))] | length == 0) as $ci_read
  | ([$open[] | select(.eff.ci == "red") | prlabel(.r; .eff)]) as $red
  | ([$open[] | select(.eff.ci == "pending") | prlabel(.r; .eff)]) as $pend
  | ([$V[] | .merged[] | select(.reach == "unknown")] | length == 0) as $reach_read
  | (if (["no", "behind", "conflict", "gitlink"] | length) > 0 then
       ([$V[] | select(.has_branch and (.eff.state // "") != "MERGED") | .branch.merge.result // ""]
        | map(select(. == "behind" or . == "conflict" or . == "gitlink")) | length) > 0 else false end) as $is_behind
  | {
      key: $k, kind: $kind,
      facts: {
        # the gate (stories-spec: a read is complete or unknown): two-valued itself, never null
        "read.complete":      ($GLOBAL_UNKNOWN == null and $unk == null),
        # Kleene facts: null when the read they depend on was incomplete
        "stop.view":          (if $stop != null then true elif ($reach_read and $review_read) then false else null end),
        "issue.done":         known($F.jira.ok; $done),
        "set.no_pr":          known($ALL_READ; $withpr == 0),
        "set.has_branch":     known($ALL_READ; $branch != null),
        "set.bare":           known($ALL_READ; ($bare | length) > 0),
        "set.any_open":       known($ALL_READ; ($open | length) > 0),
        "set.any_merged":     known($ALL_READ; ($merged | length) > 0),
        "set.all_merged":     known($ALL_READ; ($merged | length) == ($P | length)),
        "set.landed":         known($ALL_READ and ($landed_unknown | not); $landed),
        "set.staged":         known($ALL_READ; $staged),
        "set.reland":         known($ALL_READ; $reland),
        "mem.any":            known($ALL_READ; ($mparts | length) > 0),
        "mem.all_merged":     known($ALL_READ; ($mmerged | length) == ($mparts | length)),
        "root.open":          known($ALL_READ; ($rootopen | length) > 0),
        "root.merged":        known($ALL_READ; (($RV.eff.state // "") == "MERGED")),
        "review.any_failure": known($ALL_READ and $review_read; ($rv | index("failure")) != null),
        "review.all_success": known($ALL_READ and $review_read; ($rv | all(. == "success"))),
        "ci.red":             known($ALL_READ and $ci_read; ($red | length) > 0),
        "conflict.any":       known($ALL_READ and ($merge_error | not); ($conflicts | length) > 0)
      },
      params: {
        stop_code: ($stop.code // "-"),
        branch: $branch, done: $done,
        behind: (if $branch == null then "-" elif $is_behind then "yes" else "no" end),
        moves: $moves, land_base: (if ($mmerged | length) > 0 then $mmerged[0].eff.base else null end),
        base: (([$F.repos[] | select(.role == "root") | .base] | first) // $F.config.base),
        rows: [$F.repos[] as $r
               | if ($r.ok | not) then {repo: $r.repo, slug: $r.slug, pr: "-", state: "error", base: "-", head: "-", review: "-", ci: "-"}
                 else view($r) as $v | $v.eff as $e
                 | if $e == null then {repo: $r.repo, slug: $r.slug, pr: "-", state: "none", base: "-", head: "-", review: "-", ci: "-"}
                   else {repo: $r.repo, slug: $r.slug, pr: ($e.number | tostring), state: $e.state, base: $e.base,
                         head: ($e.head_oid | short), review: review_of($r; $e),
                         ci: (if $e.state == "OPEN" and $r.ci_declared then ($e.ci // "-" | if startswith("unknown") then "-" else . end) else "-" end)}
                   end end]
      },
      text: {
        unknown: ($GLOBAL_UNKNOWN // $unk // ""),
        stop: ($stop.reason // ""),
        ready_single: "no branch yet: cut it (the assigner, or by hand: jira-api-reference.md §12)",
        no_pr: "\($branch), no PR yet",
        half_merged_root: (if $RV.eff != null then "\(prlabel($RV.r; $RV.eff)) merged before its members' pointers landed: no landing PR is left to carry them; the user decides: land them through a new landing PR (a branch off the base with each pointer at its PR's merge commit), so its checks run before they reach the base" else "" end),
        landing: ("every member PR merged (\($mparts | map(rlabel(.r)) | andjoin)): "
                  + (if $reland and $staged then "another landing moved a pointer of \($rootopen[0]) on its base: the lander re-lands it (repos.sh land \($k))"
                     elif $staged then "the pointers are on the root's branch, its landing PR to open (repos.sh land \($k))"
                     else "the workspace's pointers to land (repos.sh land \($k))\($rootlast)" end)),
        commits_no_pr: "\($bare | map(rlabel(.r)) | andjoin) has commits and no PR, while \(([$P[] | select(.eff != null) | prlabel(.r; .eff)]) | andjoin) has one: open the missing PR (repos.sh open-prs)",
        merged: "merged, and reachable from origin/\($P[0].exp // "")",
        merged_ready: "merged, and reachable from origin/\($P[0].exp // ""): ready for Done",
        merged_changes: "\($merged | map(prlabel(.r; .eff)) | andjoin) merged; changes requested on \([$open[] | select(review_of(.r; .eff) == "failure") | prlabel(.r; .eff)] | andjoin): the executor's turn",
        merging: ((if ($mparts | length) > 0 and ($mmerged | length) == ($mparts | length)
                   then "\($mmerged | map(prlabel(.r; .eff)) | andjoin) merged, their pointers on \($rootopen[0]): merge it last"
                   else "\($merged | map(prlabel(.r; .eff)) | andjoin) merged: merge \([$open[] | select(.r.role == "member") | prlabel(.r; .eff)] | andjoin)"
                        + (if $MEMBERS and ($mparts | length) > 0 then ", then land" else "" end) + $rootlast end)
                  + (if ($red | length) > 0 then "; CI is red on \($red | andjoin): fix it first"
                     elif ($pend | length) > 0 then "; CI pending on \($pend | andjoin): merge once it's green" else "" end)),
        half_merged_moved: "\($merged | map(prlabel(.r; .eff)) | andjoin) merged, \([$open[] | select(review_of(.r; .eff) != "success") | prlabel(.r; .eff)] | andjoin) open and its head moved since the approval",
        changes: "changes requested on \([$open[] | select(review_of(.r; .eff) == "failure") | prlabel(.r; .eff)] | andjoin): the executor's turn",
        approved_red: "approved, but CI is red on \($red | andjoin): fix it",
        approved: ("a jsw/review success covers every head: merge "
                   + (if $MEMBERS and ($mparts | length) > 0
                      then "\([$open[] | select(.r.role == "member") | prlabel(.r; .eff)] | andjoin), then land\($rootlast)"
                      else "\($open | map(prlabel(.r; .eff)) | andjoin)" end)
                   + (if ($pend | length) > 0 then "; CI pending on \($pend | andjoin): merge once it's green" else "" end)),
        in_review: "\($open | map(prlabel(.r; .eff)) | andjoin) open, no jsw/review success on \(if ($open | length) == 1 then "its head" else "their heads" end)",
        done_not_merged: "Done in Jira, nothing merged: take it out of the story, or reopen it",
        conflict: "refreshing from \($P[0].exp // "") conflicts in \($conflicts | join("; "))",
        done_early: " (Jira moved it to Done before the landing)"
      }
    }
