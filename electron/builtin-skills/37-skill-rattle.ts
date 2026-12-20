/**
 * builtin-skills 的「rattle」部分（12-20，用户选定：Rattle 以知识/技能层接入，不装编译器）。
 *
 * 来源：anthropics/rattle 的 skills/rattle/SKILL.md（正文）+ references/errors.md、large.md、lemmas.md，
 * 许可 Apache-2.0（研究预览：未做安全审计、有已知漏洞，不能用于生产验证）。正文与参考逐字保留，
 * 文件头的「使用边界（本应用）」是本地适应说明（本应用不随包编译器、本机不能编译运行）。
 * ⛔ 上游更新时按 THIRD_PARTY_NOTICES.md 的口径重新抓取并同步 sha256。
 */
export const RATTLE_SKILL = `---
name: rattle
description: Rattle 验证型语言与 AnTT 证明：写契约、补证明、修目标；本机不能编译运行，仅作审查设计参考。
license: Apache-2.0
---

# 使用边界（本应用）

- ⛔ 本应用**不随包 Rattle 编译器 / AnTT 检查器**，也没有 \`rattle_cli\` 工具：上游只提供从源码构建的 x86-64 Linux 版本（需 Bazel、rustup、约 32 GiB 内存，bootstrap 4~6 小时），Windows / macOS 与普通桌面用户不适用。
- 本技能用于：读懂与编写 \`.rt\` 代码、\`requires\` / \`ensures\` 契约、循环不变量、AnTT 证明与证明目标；评审已验证程序与验证方案。
- ⛔ 不要声称在本机跑过 \`bazel run\` / \`cargo build\` / 证明通过；需要真编译时让用户在 x86-64 Linux 上按上游 \`rattle/README.md\` 自建。
- ⛔ Rattle 不是 3D 建模软件；要 3D 建模 / 渲染请用 Sculta、Blender（本应用「3D 建模」板块）。
- 本应用只收录官方技能正文与三份 references（\`errors.md\` / \`large.md\` / \`lemmas.md\`），未收录 \`rattle/docs/GUIDE.md\` 等整仓文档；AnTT 语法与证明细节见内置技能 \`antt\`。
- 上游：anthropics/rattle（Apache-2.0，研究预览）；正文与参考文档逐字保留，未做改写（见 THIRD_PARTY_NOTICES.md）。

# 官方技能正文：Writing and proving Rattle

# Writing and proving Rattle

Rattle looks like Rust, but contracts and proofs are written in AnTT, a proof assistant like Agda. Paths here start at the root of Rattle's repository, which holds \`rattle/\` and \`antt/\`. From another Bazel module, the \`local_path_override\` in \`MODULE.bazel\` names the \`rattle/\` folder.

Read \`rattle/docs/GUIDE.md\` once (5,000 tokens). This page adds what the guide leaves you to find out. For AnTT's syntax and tactics, use the \`antt\` skill. Search the long documents by heading, and don't read them whole.

## The loop

1. Write the spec, the code and its contracts. Put the default tactic's line in \`proofs/Lib.antt\`.
2. From your Bazel module's root, run \`bazel run //PACKAGE:NAME.dev\`, adding \`-- --only PREFIX\` for some functions. A small crate takes seconds, so run it after each edit.
3. The output names each open goal, the facts that it may use, and the text to paste. Never guess a name: copy it. For long output, first filter with \`grep -E '^error|^    goal'\`.
4. Give every loop its invariant first. Then see what the tactic leaves.
5. For each goal that is left, ask whether it is true from the printed facts. If not, strengthen an invariant or a callee's \`ensures\`, since a caller never sees a body. If so, add a lemma to the tactic's rule set, or answer that one goal.
6. You are done when \`bazel build\` exits with 0. \`.dev\` gives no verdict, and leaves tests to \`NAME.tests.dev\`.

Open goals are normal, and most proofs come to a few short lemmas by induction. A missing library lemma is no dead end: state it and prove it. Close goals one at a time, and expect twenty runs or more. Under a time limit, read the clock with \`date\` instead of guessing, and use the time that is left.

Never get a pass by weakening a contract, strengthening a \`requires\`, or adding \`proved = False\`, \`unproved\` or \`axioms\`, unless you were asked to. If a claim can't be proved, say which goal is open and why.

## A whole crate

\`BUILD.bazel\`. \`Vec\` and \`Box\` come with \`std\`.

\`\`\`
load("@rattle//bazel:rules.bzl", "rattle_library")

rattle_library(name = "sift", deps = ["@rattle//library/std"])
\`\`\`

\`src/lib.rt\`. Without the first line, each goal also has to hold for a 32-bit \`usize\`.

\`\`\`rattle
#![targets("x86_64-linux")]

ghost { from native.List use get_elem? as item_at };

#[total]
pub fn small(items: &[u32], limit: u32) -> Vec<u32>
    ensures { result ≡ specs.below limit items.now }
{
    let mut kept = Vec::new();
    for &x in items {
        if x < limit {
            kept.push(x);
        }
    }
    kept
}

#[total]
pub fn find(items: &[u32], key: u32) -> Option<usize>
    ensures hit { (i : ℕ) → result ≡ Some i → item_at items.now i ≡ Some key }
    ensures miss { result ≡ None → (i : ℕ) → item_at items.now i ≢ Some key }
{
    let mut i = 0;
    while i < items.len() {
        if items[i] == key {
            return Some(i);
        }
        i += 1;
    }
    None
}
\`\`\`

An AnTT file imports nothing by itself, not even \`ℕ\`, \`≡\` or \`<\`. Missing imports are the most common error and unused ones are harmless, so paste this whole block into each file below, above all definitions. Drop or rename (\`as\`) a name that clashes with yours. \`×\`, \`→\`, \`⊥\`, \`¬\`, \`tt\` and \`absurd\` are built in.

\`\`\`antt
from Prim.Native.Nat use suc, zero
from RattleGenerated.Prelude use
    Bool, Err, List, None, Ok, Option, Result, Some, [], bit_and, bit_or, bit_xor, cond, drop, eqb, false,
    inl, inr, leb, length, ltb, max, min, not, pos, refl, take, true, ℕ, ℤ, ⊤, ◌%◌, ◌&&◌, ◌*◌, ◌*ℤ◌, ◌++◌,
    ◌+◌, ◌+ℤ◌, ◌-◌, ◌-ℤ◌, ◌/◌, ◌<◌, ◌<ℤ◌, ◌>◌, ◌^◌, ◌||◌, ◌↔◌, ◌∷◌, ◌≡◌, ◌≢◌, ◌≤◌, ◌≤ℤ◌, ◌≥◌, ◌⊎◌
from Rattle.core.specs.Lemmas.Unsafe.Elements use
    at_back, at_bound, at_front, at_set, at_set_other, at_set_same, at_take, drop_next, has_some,
    swap_permutes, take_next
from native.List use
    elements, get_elem?, get_elem?-eq-get_or, get_elem?-eq-none, get_or, lengths, replicate, set
from std.List use Perm, append-nil, append_assoc, map, reverse
use std.List.Perm
from std.Path use ap, subst, sym, ◌∙◌
\`\`\`

\`specs/Lib.antt\`. Write \`abbrev pub\`, also for recursive definitions, so that clauses can name it and tactics see inside. A predicate's type ends in \`Type 0\`.

\`\`\`antt
-- the imports above

abbrev pub below : ℕ → List ℕ → List ℕ
below _ [] = []
below limit (x ∷ rest) = cond (ltb x limit) [ x ] [] ++ below limit rest
\`\`\`

\`proofs/Invariants.antt\`

\`\`\`antt
from RattleGenerated.Prelude use ThisTarget
mod invariants ⦃this_target : ThisTarget⦄ where

from Rattle.sift.crate.given use find-given, small-given
from Rattle.sift.specs use below
-- the imports above

abbrev pub small {𝓁} : small-given {𝓁, _}
small = record {
  loop-x = λ now. now.kept ++ below now.limit now.x-iterator ≡ below now.limit now.items.now;
}

abbrev pub find {𝓁} : find-given {𝓁, _}
find = record {
  loop-i = λ now. (j : ℕ) → j < now.i → get_elem? now.items.now j ≢ Some now.key;
  loop-i-measure = λ now. length now.items - now.i;
}
\`\`\`

\`proofs/Lib.antt\`

\`\`\`antt
from RattleGenerated.Prelude use ThisTarget
mod proofs ⦃this_target : ThisTarget⦄ where

from Rattle.core.specs.Lemmas.Auto use auto
from Rattle.sift.crate.needs use find-returns-clause-miss-goal
-- the imports above

pub ruleset default_tactic = (auto, append-nil, append_assoc)

pub find-returns-clause-miss {𝓁} : find-returns-clause-miss-goal {𝓁}
find-returns-clause-miss known _ i found = grind (elements, known.loop-i.invariant i)
\`\`\`

The guide's \`pub from .. use auto as default_tactic\` is the same as a rule set of just \`auto\`. A clause in \`.rt\` sees only the names of \`RattleGenerated.Prelude\`, \`specs.NAME\`, \`types.NAME\` and what a \`ghost { from .. use .. };\` brings.

## How clauses see values

| Code | In a clause or spec |
|---|---|
| \`u8\` to \`u64\`, \`usize\` | \`ℕ\`, where \`-\` stops at 0 |
| \`i32\` | \`ℤ\`: \`x <ℤ pos 100\`, \`x +ℤ pos 1\` |
| \`bool\` | \`Bool\`, which isn't a proposition: write \`b ≡ true\` or \`result ≡ ltb a 3\` |
| \`Vec<T>\`, \`[T; N]\` | \`List T\`. \`xs[i]\` gives \`get_elem? xs i ≡ Some v\`, and a write gives \`set xs i v\`. On a \`Vec\`, these go through the step \`deref\` or \`deref_mut\`, whose \`ensures\` says that the slice is the same list. |
| \`f64\` | \`Float\`, which the default tactic doesn't know |
| \`&str\`, \`String\`, \`char\` | The list of its bytes, and \`ℕ\` |
| \`x: &T\` | \`x.now\` |
| \`x: &mut T\` | \`x.old\` and \`x.new\` |
| \`(A, B)\`, \`P × Q × R\` | Flat, with \`.0\`, \`.1\` and \`.2\` |
| \`Box<T>\` | Just \`T\` |
| \`enum E\` or a constant \`K\` | \`types.Variant\`, \`types.K\`. Specs import \`from Rattle.CRATE.types use E, Variant\`, and \`m-E\` if it is in module \`m\`. |
| \`a & b\`, \`x << k\`, \`x >> k\`, \`!x\` on \`u32\` | \`bit_and a b\`, \`x * 2 ^ k % 2 ^ 32\`, \`x / 2 ^ k\`, \`2 ^ 32 - 1 - x\` |
| \`f(a, b)\`, \`xs.len()\` | \`f a b\`, \`length xs.now\`. Put spaces around every operator. |

## Invariants

- A loop is named after its \`for\` variable, or the first variable in its condition. A label names it instead: \`'scan: while\` gives the field \`scan\`.
- Over a slice or a \`Vec\`, \`now.x-iterator\` is the list of what \`for x in\` has left. Such loops are the easiest to prove, with a spec that recurs on the list. Over \`a..b\` there are \`now.i\` and \`now.i-end\`. For loops over indices, a spec in terms of \`get_or\` or \`take i\` fits better.
- In total code, a \`while\` or a \`loop\` also needs \`loop-i-measure\`. A \`for\` usually doesn't.
- A \`&\` variable is \`now.xs.now\` in an invariant, but \`now.xs\` in a measure. For a \`&mut\`, \`now.v.old\` is its current value, \`now.args.v.old\` its value on entry to the function, and a measure sees \`now.v\`.
- A loop keeps only what its invariant says. Include bounds such as \`now.low ≤ now.high\`, lengths that stay the same, and a changed struct's own invariant.
- If \`self\`'s type has a \`Model\`, its fields are \`now.fields_of-self.n\`. The model's \`λ\` names every field, in order. A method's names start with \`impl-TYPE-\`.
- A total recursive \`f\` needs \`abbrev pub f-size\` here. To drop a recursive type in total code, mark it \`#[derive(Drop)] #[total]\` and give \`T-impl-Drop-drop-size\`. Copy \`rattle/tests/programs/separate/c\`.
- A generic function takes its generics first: \`abbrev pub f {𝓁} : (g : _) → f-given {𝓁, _} g\`.

## Answering goals

- Answer only what the tactic leaves, one \`f-GOAL\` at a time. A record for \`f-needs\` has to fill every field.
- Facts are \`known.STEP.FIELD\`, as printed: \`known.requires\` (with several clauses, \`.NAME\` or \`.unnamed-2\`), \`known.loop-i.invariant\`, \`known.push.ensures.value\` (or the clause's name), \`known.element-xs.is\`, \`known.i.is\`.
- In the output, a goal may use the facts that are printed above it. A wrong field, such as \`known.zzz\`, lists them all.
- The modules \`needs\`, \`given\`, \`goals\`, \`contracts\` and \`types\` are generated, and no file has their text, so don't search for it. Errors show their names: \`record { zzz = tt }\` lists a record's fields, and importing \`f-zzz\` lists names that begin alike.
- A \`pub\` lemma with a function's name counts as its answer, so name lemmas apart.
- After an \`if\` or a \`match\` joins, split on it: \`elim known.if-x-y.branch [ inl way ↦ .. | inr way ↦ .. ]\`, or \`known.match-e.branch\`. An arm's own facts are \`way.STEP.FIELD\`. Indent the arms if they take several lines.
- Tactics do no induction. Prove the fact about your spec as a lemma, by cases and a recursive call, and add it to \`default_tactic\`. It has to be \`pub\`, and above that line:

\`\`\`antt
pub below-append : (limit : ℕ) (xs ys : List ℕ) → below limit (xs ++ ys) ≡ below limit xs ++ below limit ys
below-append _ [] _ = refl
below-append limit (x ∷ xs) ys = grind (append_assoc, below-append limit xs ys)
\`\`\`

- If \`grind\` stops at its own limit, that says nothing of the goal. Cut it into typed steps, each with just its facts: \`let step : a ≡ b = grind_qf only (known.push.ensures.value) in grind only (step, ..)\`. Give lemmas and quantified facts their arguments yourself.
- If \`grind_qf\` or \`omega\` prints values that break the goal, read them (\`grind_qf\` prints none under \`only\`). Real values mean a bug or a weak invariant, and impossible ones mean that a fact is missing.
- \`suc i\` and \`i + 1\` aren't equal by \`refl\`. \`grind\` joins them, and so does \`let next : i + 1 ≡ suc i = omega in ap (λ n. take n xs) next ∙ ..\`.
- To split on numbers, let \`omega\` prove the cases: \`let cases : (i < k) ⊎ (k ≤ i) = omega in elim cases [ inl lt ↦ .. | inr ge ↦ .. ]\`.
- State a fact that many goals need once, by \`prove! { .. };\` in the body.
- Longer lemmas go in \`proofs/NAME.antt\`, with \`pub mod NAME\` in \`proofs/Lib.antt\` (not for \`Invariants\`). Import them \`from Rattle.CRATE.crate.proofs.NAME\`. Such a file needs the two header lines, with \`mod NAME\`, only if it cites a goal.

| For | Add to the rule set, or to a call of \`grind\` | From |
|---|---|---|
| \`get_or\`, push and pop, \`==\` on slices | \`with_elements\`, \`with_lists\` | \`Rattle.core.specs.Lemmas.Auto\` |
| \`1 << k\` | \`with_powers\` | The same |
| \`get_or\` of \`++\`, \`take\`, \`drop\`, \`set\` | \`elements\`, \`lengths\` | \`native.List\` |
| \`get_elem?\` of those, loops over indices, swaps | \`at_front\`, \`at_back\`, \`at_take\`, \`at_set_same\`, \`at_set_other\`, \`take_next\`, \`drop_next\`, \`swap_permutes\` | The imports above |
| One bit of a word (\`test_bit\`), masks | \`digit_laws\`, \`bit_laws\` | \`native.Bits\` |
| Iterator adapters and \`collect\` | \`with_iterators\` | \`Rattle.alloc.specs.Lemmas.Collecting\` |
| Hash maps | \`with_maps\` | \`Rattle.std.specs.Lemmas.Lookups\` |
| SIMD lanes | \`lanes\` | \`Rattle.core.specs.Lemmas.Numbers.Simd\` |
| Signed division | \`signed\` | \`Rattle.core.specs.Lemmas.Numbers.Integers.Signed\` |

Look for a lemma before you prove one. [references/lemmas.md](references/lemmas.md) lists those on lists, bits and floats, and this finds others:

\`\`\`sh
grep -RnE -A2 '^ *((abbrev|unfoldable) )?pub [^ ]*WORD' antt/lib/native/src antt/lib/src/List* rattle/library/*/specs rattle/logic/{floats,sep}/src/Proofs
\`\`\`

A library function's contract is in its source, as in \`grep -Rn -A6 'fn swap' rattle/library/core/src/slice\`. Many rarer methods have none yet. \`Rattle.core.specs.X\` is \`rattle/library/core/specs/X.antt\`, \`native\` is \`antt/lib/native/src\`, \`std\` is \`antt/lib/src\`, and a name like \`RattleSep\` is a folder of \`rattle/logic\`, with \`RattleIeee\` and \`RattleIntegers\` under \`semantics\`. Search only there, and with \`grep -R\` or \`rg -L\`, since many files are links.

## Rust habits that fail

- A struct, an enum, a type parameter, a closure parameter or a \`dyn\` can't go out of scope unless it is \`Drop\` or \`Copy\`. Write \`#[derive(Drop)]\`, \`T: Drop\`, \`impl Fn(u8) + Drop\` and \`Box<dyn S + Drop>\`.
- \`+\`, \`[i]\`, \`as\` and float operators are goals, and nothing checks them at run time.
- Iterator chains, closures that capture \`&mut\`, \`dyn\`, \`Cell\` and match guards are hard to prove things about. Use \`for\` loops, generics, \`&mut\` and plain arms.
- Raw pointers need a proof by hand, which is much more work. Where you can choose, use indices, \`split_at_mut\`, \`Simd\`, \`std::slot\` (\`Slot\`, and \`Slots\` on the heap) or the library's collections. Where you can't, label one block and give \`f-LABEL\` in \`Invariants.antt\`, since a label alone does nothing.
- An impl can't add clauses. Put them on the trait, over a \`ghost\` member.
- \`println!\` needs \`#[unconfined]\`, and then \`main\` can promise nothing. Put the contract on a function that it calls, or copy \`cat\` below.
- A name in a clause's pattern binds a variable, so \`Some LIMIT ↦ ..\` matches anything. Write \`result ≡ Some types.LIMIT\`.

A contract can be too weak and still prove. Cover each case of the result and the new state, then break the body on purpose and check that the build refuses it.

## What to copy

| Task | Start from |
|---|---|
| Claims about standard input and output | \`rattle/tests/programs/cat\`, and \`cp\` or \`save\` beside it for files |
| Recursive enums, parsers, compilers | \`rattle/examples/exprc\`, \`rattle/tests/programs/set\` |
| A type with an invariant and a model | \`rattle/tests/programs/set\`, \`rattle/tests/programs/by_hand/slots\` |
| Searching and sorting in place | \`rattle/library/core/src/slice\` and \`rattle/library/core/proofs/Sequences\` |
| Floats | \`rattle/tests/programs/quadratic/roots\`, and Floats in [references/lemmas.md](references/lemmas.md) |
| SIMD | \`rattle/tests/prover/vectors\`, \`rattle/tests/library/simd\` |
| Threads and locks | \`rattle/tests/programs/counter\`, \`rattle/tests/programs/forks\` |
| Trait laws | \`rattle/tests/programs/orders\`, \`rattle/tests/dialect/earliest\` |
| Raw pointers | \`rattle/docs/BY_HAND.md\`, then the nearest folder of \`rattle/tests/programs/by_hand\`. For writes through a \`&mut [T]\`, \`rattle/library/core/proofs/Sequences/Sort/Swapping.antt\`. |
| Existing Rust code | \`rattle/tests/dialect/README.md\` |

## Where to read more

| For | Read |
|---|---|
| A message that you don't understand | [references/errors.md](references/errors.md) |
| A large program, or fast code under a simple spec | [references/large.md](references/large.md), before you write code |
| How goals and facts are named | \`rattle/compiler/proving/derivation/README.md\`: Goals, Answers, What a goal knows |
| Each clause, traits, hidden parts, levels | \`rattle/docs/REFERENCE.md\`, then \`rattle/compiler/proving/statements/README.md\` |
| "no proof can be generated yet" | \`rattle/compiler/proving/proof-terms/README.md\`: What is unsupported |
| What a verdict claims, and contracts that mislead | \`rattle/docs/THREAT_MODEL.md\`, \`rattle/docs/THREAT_MODEL_DETAILS.md\` |


# 参考：Messages and open goals（官方 references/errors.md）

# Messages and open goals

Search this page for a few plain words of what you see, since names that a message quotes have no marks here. "Open" means a goal that the default tactic leaves. The most common come first.

| Seen | Cause | Write |
|---|---|---|
| open \`loop-i-preserved\` and \`returns\` on an index loop over \`drop i xs\`; open \`v.new ≡ v.old ++ [ a, b ]\` after two pushes | \`auto\` has only lengths, integers and bit bounds. It has no \`drop\`, \`++\` or \`get_or\` laws. | \`pub ruleset default_tactic = (auto, drop_next, drop_of_length-le, append_assoc)\`, with \`from Rattle.core.specs.Lemmas.Unsafe.Elements use drop_next\`, \`from native.List use drop_of_length-le\`, \`from std.List use append_assoc\`. Or loop \`for &x in xs\` and state the invariant on \`now.x-iterator\`, which \`auto\` closes alone. |
| \`is for whatever some types hide, so a definition that cites it has to take those too\`, then \`which nothing here can pass to it, so remove that binder\` | An answer that cites a goal mentioning \`String\`, \`HashMap\` or another hidden type binds exactly the listed instances. A \`-given\` that sees only values takes none. | Paste the listed imports. Put the binder before the generics: \`pub f {𝓁} : ⦃h : string-String-read-Hidden {𝓁}⦄ → (g : _) → needs.f-needs {𝓁} g\`. Leave it out of Invariants.antt unless the message asks for it. |
| open \`returns\` whose \`args\` shows only \`self : RefValue S-Value\` | A modeled type's invariant is known only after the body uses a field. \`let _ = self.n;\` doesn't count. | \`let _ = &self.n;\` or \`let _n = self.n;\` |
| open goal in a caller that needs another module's or crate's invariant | An invariant behind a \`Model\` reaches callers only through an \`ensures\`. | Repeat it on the accessor: \`ensures value { result ≡ self.now } ensures small { result < 10 }\` |
| \`loop-i is not a field of record count-given\`; \`record needs.f-known-0 has no field g\` | Names come from the code's shape. \`n > i\` makes \`loop-n\`, \`let b = g(a)\` makes \`g-b\`, and repeats get \`-2\` or the arm's name. | Label loops (\`'scan: while\` gives the field \`scan\`) and name clauses. \`f = record { zzz = tt }\` lists all of f's goals. \`?\` prints the goal without its facts, so remove the answer to see them. |
| open \`s-ends\`/\`s-allowed\` with \`CallsEnd this-call\`; \`no proof can be generated yet for a dyn whose ghost members nothing gives\` | A \`dyn\` loses totality, and a \`dyn\` in a field loses its trait's ghost members. | Make it generic, \`fn g<B: S>(b: &mut B)\` or \`struct H<B: S>\`, and cite \`B-S.v h.now.b\`. Or use an enum of the impls. |
| open \`returns\` after \`.filter(..).count()\`; open \`sum-allowed\` under \`#![total]\` | An adapter's contract is a relation that the tactic can't fold. | A \`for\` loop with an invariant, such as \`loop-x = λ now. now.n + length now.x-iterator ≤ length now.xs.now\` |
| open \`returns : ⟦result ≡ specs.f a⟧\` for an obviously true spec | A plain \`pub f\` is opaque outside its file, and no default tactic opens an \`unfoldable\` one. | \`abbrev pub f\`. For \`unfoldable\`: put the line \`unfolding f\` under the answer's signature, or prove \`f_eq : (x : ℕ) → f x ≡ x\` once (\`unfolding f\`, \`refl\`) and add it to the ruleset. |
| \`cannot be unfolded here: take it out of this unfolding\` | The name was imported through \`specs/Lib.antt\`'s \`pub from A use *\`. | Import from the defining file: \`from Rattle.CRATE.specs.A use f\` |
| open \`result ≡ get_or xs.now i 0\`, \`a == b\` on slices, or \`1 << k ≡ 2 ^ k\` | An index gives \`get_elem? xs i ≡ Some v\`. The bridging lemmas are in bigger sets. | \`pub from Rattle.core.specs.Lemmas.Auto use with_elements as default_tactic\` (it includes \`with_lists\`, for slice and \`str\` \`==\`). Use \`with_powers\` for shifts. |
| \`.n projects from a record, but this has type M-Value\` | Clauses, invariants and measures see a modeled \`self\` as its model, even in private methods. | In Invariants.antt: \`now.fields_of-self.n\`. In a clause: move the step to a free function on the field, \`fn bump(n: &mut u8) requires { n.old < 24 }\`. |
| \`loop-i-init\`, \`-preserved\` and \`returns\` all open for a loop that writes through \`v: &mut\` | In an invariant, \`now.v.old\` is the current value and \`now.v.new\` the final one. | \`length now.v.old ≡ length now.args.v.old + now.i\` |
| open \`invariant_of-self\` after a loop that sets a field | A loop keeps only what its own invariant says, not the type's. | Restate it: \`loop-i = λ now. now.self.old.lo ≤ now.self.old.hi\` |
| \`record …f-plain_parameters has no field b\` | A call's ghost arguments see only the caller's parameters, not its locals. | Wrap the call in a helper whose parameter is that value: \`fn via(b: u8) { below(b) }\`, with \`via = record { below-ghosts = λ args. record { limit = args.b + 1 } }\` |
| \`mark the function #[unconfined]\`, then \`an unconfined main may exit with any status, so it can't promise anything\` | \`println!\` needs \`#[unconfined]\`, which rules out an \`ensures\` or \`#[total]\` on \`main\`. | \`#[unconfined] #[partial] fn main()\` with no clause, and the contract on a function that it calls. For claims about output, copy \`rattle/tests/programs/cat\`. |
| no error, and a verdict for wrong code | A name in a pattern binds a fresh variable, so \`Some K ↦ ⊤\` matches any \`Some\`. \`a - b\` on ℕ stops at 0. An impossible \`requires\` proves anything. | \`result ≡ Some types.K\`, or \`Some k ↦ k ≡ types.K\`. Break the body on purpose and check that the build refuses it. |
| open \`overflow_…\` in \`f-closure-1-FnMut-call_mut\`; open \`returns\` after \`o.map(\\|x\\| v.push(*x))\` | Closures for \`map\` and \`filter\` must hold at any argument, and a captured \`&mut\` is lost. A \`for x in xs\` also lacks per-index facts without an invariant. | \`for i in 0..xs.len() { … xs[i] … }\`, or \`if let Some(x) = o { … }\` |
| \`omega\`: \`the goal does not follow from what it read\`, at \`address_space known.target * ((known.loop-i.i + 1) / …\` | The next counter of \`for i in a..b\` is \`(i + 1) % address_space target\`. | \`grind_qf\` or the default tactic, not \`omega\` |
| \`expected a type, but f-given {𝓁, ?ℓ0} has type (f-contract {𝓁}).Generics → Type\` | A generic function's \`-needs\` and \`-given\` take its generics. | \`pub f {𝓁} : (g : _) → needs.f-needs {𝓁} g\`, \`f _ = …\`; \`abbrev pub f {𝓁} : (g : _) → f-given {𝓁, _} g\`. A single \`-goal\` has no such binder in its type: \`f-GOAL generics known = …\` |
| \`rw\`: \`no part of the goal f-ensures-as-written …\` \`is an instance of\` | The goal speaks of \`v.new\`, and the lemma of \`old ++ [ x ]\`. | Rewrite by the call's fact first: \`rw known.push.ensures.value (sum-snoc _ _)\` |
| \`list a lemma about the terms that it did not look into — grind found no proof\` | \`grind\` does no induction. The same message appears when the code is wrong. | Cases and a recursive call: \`lem [] x = grind_qf\`, \`lem (y ∷ l) x = grind_qf (lem l x)\` |
| \`(expected) and record {value : Path …} (found)\` | A call's first unnamed \`ensures\` is a record field. | \`known.g-b.ensures.value\`. A lone unnamed \`requires\` is just \`known.requires\`. |
| \`computed as far as they go, the two types are List … (expected) and RattleOwnership.References.RefValue (List ℕ) (found)\` | A \`&\` parameter was used without \`.now\`. | \`length xs.now\`. A measure takes \`length now.xs\`, with no \`.now\`. |
| \`omega\`: \`the goal is not yet determined\`; \`replace the _ at …\` | \`length\`, \`take\`, \`drop\`, \`get_or\` and your own \`abbrev\`s compute away, so \`_\` isn't solved. | Write the argument: \`weaken l omega\` |
| open \`drop-value-field-0-ends\` after giving \`T-impl-Drop-drop-size\`; \`the call size t is not structural\` | A type that recurs through \`Vec<Self>\` gets no total derived drop from the tactic, and \`types\` sees the field as \`T-list\`, not \`List T\`. | \`#[derive(Drop)] #[partial] #[never_panics]\` on the type and on functions that drop it. Recur in specs with \`abbrev mutual\` over \`T-list-nil\` and \`T-list-cons\`. Recursion through \`Box\` just needs the size. |
| \`module Rattle.app.types has no E that can be named from here\`; \`E.A: no module, record or data type E is in scope\` | Types are named by module path with dashes, and clauses reach them through \`types\`. | In specs: \`from Rattle.CRATE.types use m-E as E\`. In a clause: \`types.A a\` or \`types.m-E.A\`. |
| \`module Rattle.app.specs has no Sizes that can be named from here\` | \`pub mod Sizes\` doesn't export to clauses. | In specs/Lib.antt: \`pub from Sizes use *\` for \`specs.id\`, or \`pub use Rattle.CRATE.specs.Sizes as sizes\` for \`specs.sizes.id\` |
| \`expected type ℕ, but this has type ℤ\`; \`expected type Type ?ℓ0, but this has type Bool\`; \`expected type Bool, but this has type Type 0\`; \`List std.Nat.ℕ\` | Signed integers have their own operators, \`Bool\` isn't a proposition, and specs must use the prelude's ℕ and \`length\`. An untyped \`let mut i = 0\` may be an \`i32\`. | \`x <ℤ pos 100\`, \`pos 0 -ℤ pos 5\`; \`result ≡ true ↔ a < 3\` or \`result ≡ ltb a 3\`; \`from RattleGenerated.Prelude use List, length, ℕ\` |
| \`a value that can't be dropped is lost here\` on \`Box<dyn S>\`, \`impl Fn\` or \`Some(_) => unreachable!()\`; open \`g-requires : pre self.now arguments\` | These are linear too, and calling a closure parameter owes its \`requires\`. | \`Box<dyn S + Drop>\`; \`impl Fn(u8) -> u8 + Drop + Unconditional\` (\`use std::marker::Unconditional\`); \`Some(_x) => unreachable!()\` |
| \`an impl's method takes its ghost, requires and ensures clauses from its trait\`; open \`is_clone self.now result\` | Impls can't add clauses, and a written \`Clone\` says nothing by default. | In the trait: \`ghost v: { Self → ℕ };\` and \`ensures { result ≡ v self.now }\`. In the impl: \`ghost v = { λ it. .. };\`. For clones: \`ghost is_clone = { λ a b. b ≡ a };\`, and in generic code \`requires { IsEquality T-Clone.is_clone }\` (from \`Rattle.core.specs.Traits.Clone\`). |
| \`no proof can be generated yet for a function whose proof exceeds antt's step or memory limit\` | A very large function, such as a \`match\` of 200 arms that join | \`=> return x\` in each arm, or split the function. |
| open \`assert_eq!abort-…-allowed\`, in \`build\` only | Tests are proved and inherit \`#![total]\`, and \`dev\` skips them. | \`#[partial]\` on the test. |
| \`this impl owes PartialEq's laws\` | The message names the files but not the forms. | specs/Impls.antt: \`abbrev pub impl-PartialEq-for-A-eq : A → A → Bool\` as \`eqb x.field-0 y.field-0\`. proofs/Impls.antt: \`pub impl-PartialEq-for-A-laws : cmp.IsPartialEquivalence impl-PartialEq-for-A-eq\` by \`grind\`, with \`use Rattle.core.specs.Traits.Cmp as cmp\`. |
| \`can't infer a level that is written as a blank\` at \`f-given {𝓁, _}\`; \`expected type Type 0, but this has type Type 𝓁\` | Invariants must be \`abbrev pub\`. The arms of an \`elim\` mix levels when one cites a bound's member. | \`abbrev pub f {𝓁} : …\`; \`None ↦ Lift ⊤\` |
| Rust habits in a clause: \`a tuple is checked against ℕ\` (\`max(a, b)\`), \`has no field now[0]\`, \`expected an expression, found )\` (\`xs.len()\`), \`the text "ab" is checked against List ℕ\`, \`this is applied to an argument but has type ℕ\` | A clause is AnTT. The last one is a parameter called \`length\` hiding the prelude's. | \`max a b\`; \`get_elem? xs.now 0 ≡ Some result\` after \`ghost { from native.List use get_elem? };\`; \`length xs.now\`; \`bytes "ab"\` after \`ghost { from text.TextBytes use bytes };\`; rename the parameter |
| open \`keep-allowed\` although \`keep\` calls no bound method; open \`result ≡ 3\` after \`c.set(3); c.get()\`; open \`not_nan_mul-result\`; open \`a.len() + b.len()\` on \`&[T]\` | \`#[never_panics]\` on a generic function assumes every bound method, contracts don't see inside a \`Cell\`, a float argument may be a NaN, and generic slices may be of zero-sized items. | \`panics_only_if { ⊥ }\` in place of the mark; pass \`&mut\`; \`MaybeNan<f64>\`; \`requires { length a.now + length b.now < 2 ^ 32 }\` |


# 参考：From a simple spec to a fast, proved program（官方 references/large.md）

# From a simple spec to a fast, proved program

Work in this order. Redoing proofs after a change of design is the largest avoidable cost.

1. **Settle the claim.** Ask what a lazy or hostile program could return and still meet it, such as one that ignores an IO error. Note what it leaves free: order, algorithm, layout and rounding.
2. **Run, test and time before proving.** Add a second \`rattle_binary\` for this, with \`proved = False\`, \`o3 = True\` and \`whole_program = True\`. Test against an independent implementation, and test each inner contract that you plan. Such a build checks no index or overflow. Edits rename goals, so prove once the design holds still.
3. **Write the plain version first.** It follows the spec function by function, and gives you lemmas and an oracle. The fast version gets the same contract text. Give each of its stages a contract on what its result means, and not on how it is stored.
4. **Keep heuristics out of the proof.** A search, an ordering or a schedule needs only bounds and termination. Pass its result through a narrow function whose \`requires\` asks for validity, or check each guess at run time and fall back to a slow path. Give a structure that is only for speed a \`Model\` that forgets it.
5. **Put the mathematics in AnTT lemmas that cite no goal,** so that answers are a line or two. A crate's \`lemmas/\` can be imported by other crates.
6. **Shape code for proofs.** Write small functions with named clauses, since \`#[inline(always)]\` usually removes the call. Put wide loads, stores and lane types in one small crate. Label loops, and \`return\` in the arms of a large \`match\`.
7. **Keep checks short.** A build reproves the whole of an edited crate, so split at about a thousand lines. Each declaration has a step limit that can't be raised. Cut a long answer into lemmas over \`needs.f-at-GOAL\`, the type of that goal's \`known\`, and make large definitions \`unfoldable\` instead of \`abbrev\`.
8. **Look for speed in this order:** algorithm and data layout, allocation, branches, SIMD, threads, assembly. Measure each trick alone, and drop what is within noise before proving it. \`std::thread::join\` over disjoint slices costs few proof lines.
9. **Read O3's notes and the disassembly.** A function that O3 declines isn't optimized, and only a note says so. Keep a hot loop in a function of its own, move cold paths out, and copy fields to locals. On \`Simd\`, casts from or to floats, integer division, and swizzles whose indices aren't literals go a lane at a time.
10. **For floats, budget the error on paper first,** and test extreme inputs. Prove one lemma for each operation, that its result is near a real value, and compose them. Let the cases of a branch overlap by a margin, so that either rounding is allowed. \`Simd\` and \`MaybeNan\` have no goals about NaN.
11. **Use \`asm fn\` last,** for whole loops. It is never inlined, and an unproved build runs its reference body, so time it from a proved one. See \`rattle/logic/assembly/README.md\`.
12. **Finish by planting bugs,** and see each proof fail. Time inputs that you didn't tune on, both large and tiny.

Keep a short file of notes: the contracts that are settled, the goals that are open, and the lemmas that you have. \`rattle/examples/zlib\` and \`rattle/examples/ray_tracer\` have a plain version and a fast one, and \`rattle/examples/exprc\` has contracts by stage. Their READMEs explain how.


# 参考：Lemmas to import（官方 references/lemmas.md）

# Lemmas to import

A clause's lists and numbers are those of \`native.List\` and \`Prim.Native.Nat\`. \`some\` and \`none\` below are the prelude's \`Some\` and \`None\`.

## \`native.List\`

\`\`\`antt
abbrev length : List A → ℕ
abbrev get_or : List A → ℕ → A → A
abbrev get_elem? : List A → ℕ → Option A
abbrev take : ℕ → List A → List A
abbrev drop : ℕ → List A → List A
abbrev set : List A → ℕ → A → List A
unfoldable replicate : ℕ → A → List A
length-eq-zero_iff : (l : List A) → (length l ≡ 0) ↔ (l ≡ [])
length-append : (s t : List A) → length (s ++ t) ≡ length s + length t
length-take : (i : ℕ) (l : List A) → length (take i l) ≡ min i (length l)
length-take_of_le : (i : ℕ) (l : List A) → i ≤ length l → length (take i l) ≡ i
length-drop : (i : ℕ) (l : List A) → length (drop i l) ≡ length l - i
length-set : (l : List A) (i : ℕ) (a : A) → length (set l i a) ≡ length l
length-replicate : (n : ℕ) (a : A) → length (replicate n a) ≡ n
length-reverse : (l : List A) → length (reverse l) ≡ length l
take-nil : (n : ℕ) → Path (List A) (take n []) []
drop-nil : (n : ℕ) → Path (List A) (drop n []) []
take-append-drop : (i : ℕ) (l : List A) → take i l ++ drop i l ≡ l
take_of_length-le : (l : List A) {i : ℕ} → length l ≤ i → take i l ≡ l
drop_of_length-le : (l : List A) {i : ℕ} → length l ≤ i → drop i l ≡ []
take-length : (l : List A) → take (length l) l ≡ l
drop-length : (l : List A) → drop (length l) l ≡ []
take-take : (m n : ℕ) (l : List A) → take m (take n l) ≡ take (min m n) l
drop-drop : (m n : ℕ) (l : List A) → drop m (drop n l) ≡ drop (n + m) l
take-add : (n m : ℕ) (l : List A) → take (n + m) l ≡ take n l ++ take m (drop n l)
drop-take : (m n : ℕ) (l : List A) → drop m (take n l) ≡ take (n - m) (drop m l)
take-append : (n : ℕ) (s t : List A) → take n (s ++ t) ≡ take n s ++ take (n - length s) t
drop-append : (n : ℕ) (s t : List A) → drop n (s ++ t) ≡ drop n s ++ drop (n - length s) t
take-append_of_le : (n : ℕ) (s t : List A) → n ≤ length s → take n (s ++ t) ≡ take n s
drop-append_of_le : (n : ℕ) (s t : List A) → n ≤ length s → drop n (s ++ t) ≡ drop n s ++ t
take_left : (s t : List A) → take (length s) (s ++ t) ≡ s
drop_left : (s t : List A) → drop (length s) (s ++ t) ≡ t
take-suc : (l : List A) (j : ℕ) (d : A) → j < length l → take (suc j) l ≡ take j l ++ [ get_or l j d ]
drop-eq-get_or-cons : (l : List A) (j : ℕ) (d : A) → j < length l → drop j l ≡ get_or l j d ∷ drop (suc j) l
get_or-eq_default : (l : List A) (d : A) {n : ℕ} → length l ≤ n → get_or l n d ≡ d
get_or_irrel : (l : List A) (d e : A) {n : ℕ} → n < length l → get_or l n d ≡ get_or l n e
get_elem?-eq-get_or : (l : List A) (d : A) {n : ℕ} → n < length l → get_elem? l n ≡ some (get_or l n d)
get_elem?-eq-none : (l : List A) {n : ℕ} → length l ≤ n → get_elem? l n ≡ none
get_or-append : (s t : List A) (d : A) (n : ℕ) → n < length s → get_or (s ++ t) n d ≡ get_or s n d
get_or-append_right : (s t : List A) (d : A) (n : ℕ) → length s ≤ n → get_or (s ++ t) n d ≡ get_or t (n - length s) d
get_or-take : (n : ℕ) (l : List A) (i : ℕ) (d : A) → i < n → get_or (take n l) i d ≡ get_or l i d
get_or-drop : (n : ℕ) (l : List A) (i : ℕ) (d : A) → get_or (drop n l) i d ≡ get_or l (n + i) d
get_or-replicate : (a d : A) {i : ℕ} (n : ℕ) → i < n → get_or (replicate n a) i d ≡ a
get_or-reverse : (l : List A) (i : ℕ) (d : A) → i < length l → get_or (reverse l) i d ≡ get_or l (length l - 1 - i) d
get_or-mem : (l : List A) (d : A) {n : ℕ} → n < length l → Mem (get_or l n d) l
mem_of_mem-take : {a : A} (n : ℕ) (l : List A) → Mem a (take n l) → Mem a l
mem_of_mem-drop : {a : A} (n : ℕ) (l : List A) → Mem a (drop n l) → Mem a l
ext_get_or : (d : A) (s t : List A) → length s ≡ length t → ((i : ℕ) → i < length s → get_or s i d ≡ get_or t i d) → s ≡ t
get_or-set_same : (l : List A) (i : ℕ) (a d : A) → i < length l → get_or (set l i a) i d ≡ a
get_or-set-ne : (l : List A) (i j : ℕ) (a d : A) → i ≢ j → get_or (set l i a) j d ≡ get_or l j d
set-get_or : (l : List A) (i : ℕ) (d : A) → set l i (get_or l i d) ≡ l
set-set : (l : List A) (i : ℕ) (a b : A) → set (set l i a) i b ≡ set l i b
set_comm : (l : List A) (i j : ℕ) (a b : A) → i ≢ j → set (set l i a) j b ≡ set (set l j b) i a
set_of_length-le : (l : List A) (i : ℕ) (a : A) → length l ≤ i → set l i a ≡ l
set-eq-take-append-cons-drop : (l : List A) (i : ℕ) (a : A) → i < length l → set l i a ≡ take i l ++ a ∷ drop (suc i) l
take-set : (n : ℕ) (l : List A) (i : ℕ) (a : A) → take n (set l i a) ≡ set (take n l) i a
take-set_of_le : (n : ℕ) (l : List A) (i : ℕ) (a : A) → n ≤ i → take n (set l i a) ≡ take n l
drop-set_of_lt : (n : ℕ) (l : List A) (i : ℕ) (a : A) → i < n → drop n (set l i a) ≡ drop n l
drop-set-add : (n : ℕ) (l : List A) (i : ℕ) (a : A) → drop n (set l (n + i) a) ≡ set (drop n l) i a
replicate-append-replicate : (n m : ℕ) (a : A) → replicate n a ++ replicate m a ≡ replicate (n + m) a
take-replicate : (m n : ℕ) (a : A) → take m (replicate n a) ≡ replicate (min m n) a
drop-replicate : (m n : ℕ) (a : A) → drop m (replicate n a) ≡ replicate (n - m) a
length-map : (l : List A) (f : A → B) → length (map f l) ≡ length l
get_or-map : (l : List A) (d : A) (n : ℕ) (f : A → B) → get_or (map f l) n (f d) ≡ f (get_or l n d)
get_or-map_of_lt : (l : List A) (d : A) (e : B) (n : ℕ) (f : A → B) → n < length l → get_or (map f l) n e ≡ f (get_or l n d)
map-take : (f : A → B) (n : ℕ) (l : List A) → map f (take n l) ≡ take n (map f l)
map-drop : (f : A → B) (n : ℕ) (l : List A) → map f (drop n l) ≡ drop n (map f l)
map-set : (f : A → B) (l : List A) (i : ℕ) (a : A) → map f (set l i a) ≡ set (map f l) i (f a)
get_or-map_same {ℓ} : {A : Type ℓ} (l : List A) (d : A) (n : ℕ) (f : A → A) → n < length l → get_or (map f l) n d ≡ f (get_or l n d)
length-zip_with {ℓ κ μ} : {A : Type ℓ} {B : Type κ} {C : Type μ} (f : A → B → C) (s : List A) (t : List B) → length (zip_with f s t) ≡ min (length s) (length t)
\`\`\`

## \`Rattle.core.specs.Lemmas.Unsafe.Elements\`

These are stated with \`get_elem?\`, as an index's fact is, so they suit loops over indices. Safe code may use them.

\`\`\`antt
same_or_not : (k i : ℕ) → (k ≡ i) ⊎ (k ≢ i)
at_bound : (list : List A) (i : ℕ) {x : A} → get_elem? list i ≡ some x → i < length list
has_some : (list : List A) (i : ℕ) → i < length list → (x : A) × (get_elem? list i ≡ some x)
same_elements : (one other : List A) → ((i : ℕ) → get_elem? one i ≡ get_elem? other i) → one ≡ other
drop_at : (list : List A) (i : ℕ) {x : A} → get_elem? list i ≡ some x → drop i list ≡ x ∷ drop (suc i) list
at_set_same : (list : List A) (i : ℕ) (v : A) → i < length list → get_elem? (set list i v) i ≡ some v
at_set_other : (list : List A) (i k : ℕ) (v : A) → k ≢ i → get_elem? (set list i v) k ≡ get_elem? list k
at_set : (list : List A) (i k : ℕ) (v : A) {x : A} → get_elem? (set list i v) k ≡ some x → ((k ≡ i) × (x ≡ v)) ⊎ ((k ≢ i) × (get_elem? list k ≡ some x))
at_take : (list : List A) (n i : ℕ) → i < n → get_elem? (take n list) i ≡ get_elem? list i
at_drop : (list : List A) (n : ℕ) → get_elem? (drop n list) 0 ≡ get_elem? list n
at_front : (front back : List A) (i : ℕ) → i < length front → get_elem? (front ++ back) i ≡ get_elem? front i
at_back : (front back : List A) (i j : ℕ) → i ≡ length front + j → get_elem? (front ++ back) i ≡ get_elem? back j
at_end : (front : List A) (x : A) → get_elem? (front ++ [ x ]) (length front) ≡ some x
at_reverse : (list : List A) (i j : ℕ) → i + j + 1 ≡ length list → get_elem? (reverse list) i ≡ get_elem? list j
with_last : (list : List A) (n : ℕ) {x : A} → length list ≤ suc n → get_elem? list n ≡ some x → list ≡ take n list ++ [ x ]
set_permutes : (list : List A) (i : ℕ) (v : A) {x : A} → get_elem? list i ≡ some x → Perm (x ∷ set list i v) (v ∷ list)
swap_permutes : (list : List A) (i j : ℕ) {x y : A} → get_elem? list i ≡ some x → get_elem? list j ≡ some y → Perm (set (set list i y) j x) list
take_at : (list : List A) (i : ℕ) {x : A} → get_elem? list i ≡ some x → take (suc i) list ≡ take i list ++ [ x ]
take_written : (list : List A) (i : ℕ) (x : A) → i < length list → take (suc i) (set list i x) ≡ take i list ++ [ x ]
take_next : (list : List A) (i : ℕ) {x : A} → get_elem? list i ≡ some x → take (i + 1) list ≡ take i list ++ [ x ]
written_next : (list : List A) (i : ℕ) (x : A) → i < length list → take (i + 1) (set list i x) ≡ take i list ++ [ x ]
drop_next : (list : List A) (i : ℕ) {x : A} → get_elem? list i ≡ some x → drop i list ≡ x ∷ drop (i + 1) list
is_nil : (list : List A) → length list ≡ 0 → list ≡ []
\`\`\`

## \`Rattle.core.specs.Lemmas.Lists\`

\`\`\`antt
map_same : (f : A → A) (xs : List A) → ((x : A) → f x ≡ x) → map f xs ≡ xs
all-append : (front back : List A) (test : A → Bool) → all (front ++ back) test ≡ (all front test && all back test)
at_replicate : (count i : ℕ) (x : A) → i < count → get_elem? (replicate count x) i ≡ some x
before_pushed : (list more : List A) (count : ℕ) → count ≡ length list → take count (list ++ more) ≡ list
at_pushed : (list : List A) (x : A) (i : ℕ) → i ≡ length list → get_elem? (list ++ [ x ]) i ≡ some x
\`\`\`

## \`std.List\`

\`\`\`antt
append-nil : (l : List A) → l ++ [] ≡ l
append_assoc : (l₁ l₂ l₃ : List A) → l₁ ++ l₂ ++ l₃ ≡ l₁ ++ (l₂ ++ l₃)
reverse-cons : (x : A) (l : List A) → reverse (x ∷ l) ≡ reverse l ++ [ x ]
reverse-append : (s t : List A) → reverse (s ++ t) ≡ reverse t ++ reverse s
reverse-reverse : (l : List A) → reverse (reverse l) ≡ l
map-map : (g : B → C) (f : A → B) (l : List A) → map g (map f l) ≡ map (λ x. g (f x)) l
\`\`\`

For \`Perm.refl\`, \`Perm.symm\`, \`Perm.trans\`, \`Perm.cons\`, \`Perm.swap\` and \`Perm.append\`, add the line \`use std.List.Perm\`. This module's own \`length\`, \`take\`, \`drop\`, \`get_or\` and \`get_elem?\` count in unary and don't fit a clause.

## Numbers and bits

\`omega\` proves linear facts, also with \`/\` and \`%\` by a numeral, so few need a lemma. The rest are in \`antt/lib/native/src\`: \`Nat.antt\`, \`DivMod.antt\` and \`Bits.antt\`. To show that two words are equal, or what one bit of a word is, use \`test_bit\`:

\`\`\`antt
eq_of_test_bit-eq_of_lt : (w a b : ℕ) → a < 2 ^ w → b < 2 ^ w → ((i : ℕ) → i < w → test_bit a i ≡ test_bit b i) → a ≡ b
test_bit-bit_and : (a b i : ℕ) → test_bit (bit_and a b) i ≡ (test_bit a i && test_bit b i)
test_bit-div-two-pow : (k n i : ℕ) → test_bit (n / 2 ^ k) i ≡ test_bit n (k + i)
\`\`\`

What \`count_ones\`, \`rotate_left\` and their kin mean is in \`rattle/library/core/specs/Numbers/Bits.antt\`.

## Floats

A clause sees an \`f64\` as a \`Float\` of \`RattleIeee.Float\`, compares by \`le x y ≡ true\` from \`RattleIeee.Compare\`, and computes by \`add binary64 x y\`, with \`add\` from \`RattleIeee.Arithmetic\`. \`RattleFloats.Ieee\` gathers these names for one import. The default tactic knows no float laws, and \`grind\` runs out of steps if it unfolds an operation. Cite lemmas instead. Each file has a line on what it holds, under its license.

| For | Folder | Start with |
|---|---|---|
| No NaN, order and bounds | \`rattle/logic/sep/src/Proofs/Ieee\`, as \`RattleSep.Proofs.Ieee\` | \`Nan\`, \`Order\`, \`Chain\`, \`Exact\` |
| Values as reals, and rounding errors | \`rattle/logic/floats/src/Proofs\`, as \`RattleFloats.Proofs\` | \`FloatOps\`, \`Rounding\`, \`Bounds\` |

To bound a result, work with the rational \`val x\` of \`RattleFloats.Value\`. \`add_val\` and \`div_val\` (\`FloatOps\`) say that a result is finite and is \`fl\` of the exact value, given \`in_range\` (\`ErrorFree\`). \`fl_mono\`, \`fl_nonneg\` (\`Rounding\`) and \`fl-nat\` (\`RoundRat\`) bound \`fl\`, \`of_int_exact\` (\`Whole\`) reads a cast, and \`le_iff\` (\`Compare\`) goes back to \`le\`. \`lin (p & q) (reify atom) unfold follows in tt\`, from \`RattleFloats.Solve.Rat\`, proves linear facts on rationals from at least one fact.

## The library's own

The last section of \`rattle/library/core/README.md\` and of \`rattle/library/std/README.md\` lists each file of lemmas. A library's \`proofs/\` can't be imported, but they are good examples to copy from.

`;
