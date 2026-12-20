/**
 * builtin-skills 的「antt」部分（12-20，与 rattle 技能同轮接入）。
 *
 * 来源：anthropics/rattle 的 skills/antt/SKILL.md，许可 Apache-2.0；正文逐字保留，
 * 文件头的「使用边界（本应用）」是本地适应说明。
 */
export const ANTT_SKILL = `---
name: antt
description: AnTT 证明助手（Rattle 契约语言）：定义、证明目标、错误与证明库参考；本机无检查器。
license: Apache-2.0
---

# 使用边界（本应用）

- ⛔ 本应用**不随包 AnTT 证明检查器**，也不能在本机执行 \`cargo build --release -p antt\`；本技能只作语法、证明目标与错误排查参考。
- 写 Rattle 程序、契约与证明的整体流程见内置技能 \`rattle\`；要真跑检查，只能由用户在 x86-64 Linux 的 Rattle 仓库里自建。
- 上游：anthropics/rattle 的 \`skills/antt/SKILL.md\`（Apache-2.0）；正文逐字保留，未做改写（见 THIRD_PARTY_NOTICES.md）。

# 官方技能正文：AnTT

# AnTT

AnTT is a proof checker: dependent types, Agda-like syntax, a cubical core. A proof is a term. There are no tactic scripts: \`rw\`, \`simp\`, \`omega\` and \`grind\` are terms that stand where a proof is expected. Lean and Agda habits give wrong text often, so read the tables below before writing. Paths here are relative to the AnTT folder, written \`ANTT\`. Build the checker there with \`cargo build --release -p antt\`.

## Project and loop

\`antt-project.json\`, beside a folder \`src/\` whose root module is \`src/Lib.antt\`:

\`\`\`json
{"name": "demo", "mounts": {"std": "ANTT/lib", "native": "ANTT/lib/native"}, "native-extensions": ["nat"]}
\`\`\`

A file is a module only if its parent names it: \`pub mod Foo\` in \`src/Lib.antt\` makes \`src/Foo.antt\` the module \`demo.Foo\`. A sibling is imported through the library's name, \`from demo.Foo use f\`, and sees only what is \`pub\`. \`omega\` and \`grind\` need the extension \`nat\`.

\`\`\`
antt check --allow-holes src/Foo.antt   # while working: goals and errors of one file
antt check src                          # to finish: exit 0 means no hole and no error
antt info src/Foo.antt:12:7             # goal of a hole, type of a name, where it is defined
antt type src/Foo.antt NAME             # also an imported name or a path: std.List.map
antt nf src/Foo.antt NAME               # evaluate a definition
antt fmt src/Foo.antt                   # format, sort imports
\`\`\`

1. Write the signature and \`f x y = ?goal\`, with the binders on the left. Check, and read the context and the line after \`⊢\`.
2. Fill in from the outside, leaving named holes. \`{! e !}\` tries \`e\` at a goal; \`rw e ?\` and \`simp L ?\` show what is left.
3. Read the first sentence of a refusal: it mostly says what to write, such as a \`use\` line, an \`unfolding\` line or a missing clause.
4. Finish with \`antt check src\`. A check of \`src/Lib.antt\` skips the children that it does not import.

Exit status: 0 accepted, 1 refused, 2 wrong call, 3 a limit was met. A \`Parse\` or \`Layout\` error voids the whole file and hides every other error, so fix it first. The cache is trusted; for a verdict on someone else's text, add \`--no-cache\` and read \`antt print --standalone FILE THEOREM\`.

In a Rattle crate there is no project file: \`bazel run //PACKAGE:NAME.dev\` stands for \`antt check --allow-holes\`, and the step limit can't be raised. The \`rattle\` skill has the rest.

## A worked file

\`\`\`antt
from Prim.Native.Nat use suc, zero, ℕ, ◌+◌, ◌<◌, ◌≤◌
from native.Bool use leb
from native.Nat use add_assoc, zero-add
from std.Bool use Bool, cond, false, true
from std.List use List, [], ◌++◌, ◌∷◌
from std.Logic use inl, inr, ◌⊎◌
from std.Path use ap, refl, sym, ◌∙◌, ◌≡◌

data Tree {ℓ} (A : Type ℓ) : Type ℓ where
  leaf : Tree A
  node : Tree A → A → Tree A → Tree A

-- A function by clauses. Levels stand after the name, in the signature only.
size {ℓ} : {A : Type ℓ} → Tree A → ℕ
size leaf = 0
size (node l x r) = suc (size l + size r)

mirror {ℓ} : {A : Type ℓ} → Tree A → Tree A
mirror leaf = leaf
mirror (node l x r) = node (mirror r) x (mirror l)

-- Induction is recursion. \`unfolding\` opens definitions, also those of this file.
mirror-mirror {ℓ} : {A : Type ℓ} (t : Tree A) → mirror (mirror t) ≡ t
unfolding mirror
mirror-mirror leaf = refl
mirror-mirror (node l x r) = rw (mirror-mirror l, mirror-mirror r) refl

-- No tactic does induction: list the recursive calls as facts.
size-mirror {ℓ} : {A : Type ℓ} (t : Tree A) → size (mirror t) ≡ size t
unfolding size mirror
size-mirror leaf = refl
size-mirror (node l x r) = omega (size-mirror l, size-mirror r)

-- \`elim\` is the match expression. \`(r → ih)\` names the induction hypothesis.
sum : List ℕ → ℕ
sum = elim [ [] ↦ 0 | x ∷ (r → ih) ↦ x + ih ]

sum-append : (xs ys : List ℕ) → sum (xs ++ ys) ≡ sum xs + sum ys
unfolding sum
sum-append [] ys = sym (zero-add (sum ys))
sum-append (x ∷ xs) ys = simp (sum-append xs ys, add_assoc)

record Span : Type 0 where
  lo : ℕ
  hi : ℕ
  ordered : lo ≤ hi

widen : Span → Span
widen s = record s { hi = s.hi + 1; ordered = omega s.ordered }

-- Σ is \`×\` with a binder. It is flat: the fields are .0 .1 .2
between : (a b : ℕ) → a + 2 ≤ b → (m : ℕ) × (a < m) × (m < b)
between a b h = (a + 1, omega, omega)

-- \`grind\` joins arithmetic, equations and case splits.
larger : ℕ → ℕ → ℕ
larger a b = cond (leb a b) b a

larger_is : (a b : ℕ) → (a ≤ larger a b) × (b ≤ larger a b)
unfolding larger
larger_is a b = grind

-- To split on a computed value and keep the equation, pass it and \`refl\` to a helper.
zero_or_suc : (f : ℕ → ℕ) (n : ℕ) → (f n ≡ 0) ⊎ ((m : ℕ) × (f n ≡ suc m))
zero_or_suc f n = go (f n) refl
  where
    go : (k : ℕ) → f n ≡ k → (f n ≡ 0) ⊎ ((m : ℕ) × (f n ≡ suc m))
    go zero e = inl e
    go (suc m) e = inr (m, e)

-- A hole shows its goal, here what \`rw\` left.
todo : (a b : ℕ) → a ≡ b → a + a ≡ b + b
todo a b p = rw p ?rest
\`\`\`

## Definitions are shut

A definition does not compute for its users, not even in its own file. \`twice 2 ≡ 4\` by \`refl\` is refused until the line \`unfolding twice\` stands under the signature, at the signature's column. Tactics obey it too: to \`omega\` and \`grind\` a shut call is an unknown, and \`simp f\` opens nothing.

- \`unfolding f g\` opens them in the body, never in the signature. \`unfold f in e\` opens them for one term, also in a signature.
- \`abbrev f : …\` unfolds everywhere. Use it for what a type must compute with, such as a function into \`Type 0\`, and for instances.
- Outside its module and those below it, \`f\` can be opened only if it is \`unfoldable pub\` or \`abbrev pub\`. Otherwise use its lemmas.
- A goal says what a stuck call waits for. Split on that variable.
- Open little. A shut call is compared by its arguments, which is cheap and lets \`_\` be solved.

## Two kinds of ℕ

| | native, \`Prim.Native.Nat\` | unary, \`std.Nat\` |
|---|---|---|
| use it for | programs, arithmetic, large numerals | types of \`std\` that count in it |
| \`omega\` and \`grind\` arithmetic | yes | no |
| computes | closed terms: \`2 * 3 + 1 ≡ 7\` by \`refl\` | \`n + 0\` and \`n + suc m\`; not \`0 + n\` |
| stuck | \`n + 0\`, \`n + 1\`, \`suc m + n\` | large numerals are slow |
| laws | \`native.Nat\`, \`native.Numerals\`, \`native.Bits\` | \`std.Nat\` |
| \`length\`, \`take\`, \`drop\` | \`native.List\`, with the sets \`lengths\`, \`elements\` | \`std.List\` |

Prefer the native one. Match on \`zero\` and \`suc n\` in both. Write an index as \`suc n\`, never \`n + 1\`. \`n < m\` is \`suc n ≤ m\`. Subtraction stops at 0, and \`n / 0\` is 0. Decide with \`dec_le\`, \`dec_lt\`, \`ℕ_discrete\` (\`native.Decide\`), or test with \`leb\`, \`ltb\`, \`eqb\` (\`native.Bool\`).

## Habits to drop

| Lean or Agda | AnTT |
|---|---|
| \`by omega\`, \`by simp [a, b]\` | \`omega\`, \`simp (a, b)\`; the list is all that \`simp\` uses |
| \`rw [a, ← b]; t\`, \`rw [a] at h\` | \`rw (a, ← b) t\`, \`rw a at h\` (a term); \`rw a\` ends in \`refl\` |
| \`sorry\`, \`{!!}\` | \`?name\`; \`_\` is no hole, it asks AnTT to infer |
| \`a+b\`, \`[1, 2]\` | \`a + b\`, \`[ 1, 2 ]\`; without spaces \`a+b\` is one name, and \`[1\` is a \`Parse\` error |
| \`->\`, \`∀ x\`, \`fun x => e\`, \`λ x → e\` | \`→\`, \`(x : A) → B\`, \`λ x. e\` |
| \`_+_\`, \`import\`, \`open import\` | \`◌+◌\`; \`from M use a, ◌+◌\`; operators, \`refl\` and constructors are imported too |
| \`Prop\`, \`Set\`, \`Type\`, \`Type u\` | \`Type 0\`, \`Type ℓ\`; no cumulativity |
| \`=\`, \`rfl\`, \`symm\`, \`trans\`, \`cong\`, \`funext\` | \`≡\`, \`refl\`, \`sym\`, \`p ∙ q\`, \`ap f p\`, \`fun_ext\` (\`std.Path\`) |
| \`∧\`, \`Σ\`, \`∃\`, \`∨\`, \`True\` | \`×\`, \`(x : A) × P x\`, that or \`∥ ((x : A) × P x) ∥₁\`, \`⊎\` or truncated \`∨₁\`, \`Unit {0}\` |
| \`>\`, \`≥\`, \`≠\`, \`∘\`, \`id\` | \`b < a\`, \`b ≤ a\`, \`≢\` (\`std.Logic\`), a \`λ\` |
| \`p.1\`, \`fst\`, \`⟨a, b, c⟩\` | \`p.0\`; \`(a, b, c)\`, nested exactly as the type is |
| \`f {ℕ}\`, \`@f\` | \`f {A = ℕ}\`; bare braces hold levels, \`f {0}\` |
| \`[Monoid A]\`, \`instance\` | a record, \`⦃m : Monoid A⦄\`, \`instance abbrev nat_add : Monoid ℕ\` |
| \`(e : T)\` | \`let x : T = e in …\` |
| \`match\`, \`with\`, \`cases\` | clauses, or \`elim e [ p ↦ a \\| q ↦ b ]\` |
| \`if c then a else b\` | \`cond c a b\` (\`std.Bool\`), \`ite d a b\` for a \`Dec\` |
| pattern \`0\`, \`n + 1\`, \`n@(suc m)\`, \`.x\` | \`zero\`, \`suc n\`; no as-patterns or dot patterns |
| absurd pattern \`()\` | \`f i = elim i [ ]\`, or \`absurd h\` for \`h : ⊥\` |
| matching \`refl\`, \`subst h\` | \`rw p t\`, \`subst P p x\`, \`path_j\` |
| \`f {A : Type 0} : A → A\` | \`f : {A : Type 0} → A → A\`; only levels follow the name |
| \`elim f x [ … ]\`, two scrutinees | \`elim (f x) [ … ]\`; one scrutinee, so use a helper with clauses for two |
| \`data pub T\`, use before definition | \`pub data T\`, \`abbrev pub f\`; a name is visible only below its declaration |
| \`variable\`, \`section\` | \`mod _ {A : Type 0} (f : A → A) where\`, indented |
| \`termination_by\` | structural recursion only: add fuel, or \`WellFounded.fix\` |
| \`example\`, \`theorem\`, \`def\` | a named signature, then clauses |
| \`postulate\` | \`axiom\`, refused unless the project lists it under \`"axioms"\` |

Slips that AnTT may accept with another meaning:

- A pattern name that is no constructor in scope binds a variable and matches everything: a typo, a constructor not imported, a defined constant, \`refl\`. Read the warnings. \`yes\` and \`no\` are constructors, so don't use them as variables.
- \`elim t [ … ]\` does not refine the goal. For a goal that names \`t\` use clauses, the function form \`elim [ … ]\`, or \`elim t as (λ x. M x) [ … ]\`.
- In nested \`elim\`s, give each case's variables new names, since a reused one hides the outer value.
- \`A × B × C\` is one triple, not nested pairs. \`(x : A) × P x → Q\` is \`((x : A) × P x) → Q\`.
- \`search\` and \`grind\` may make up data. Write witnesses and sides yourself: \`(a, refl, inl omega)\`.

## Which tactic

Each takes a list \`(lemma, h x)\`. \`omega\`, \`grind\`, \`grind_qf\`, \`cc\`, \`search\` and \`hlevel\` also read the hypotheses in scope, and \`only (…)\` keeps those out. \`rw\`, \`simp\` and \`grw\` go by their list alone, and take no \`only\`. As an argument, put a call with a list in parentheses: \`f (omega h) x\`.

| goal | call |
|---|---|
| order or equation of native numbers, linear or after multiplying out | \`omega\` |
| any goal from clashing numbers | \`absurd omega\` |
| numbers with equations, functions, cases, \`%\`, products | \`grind\`; lemmas are listed bare |
| code that branches on \`Bool\`, enums, \`Option\` | \`grind_qf\`, under \`unfolding\`; lemmas with their arguments |
| a test as a fact, \`ltb a b ≡ true\` | \`grind\` |
| \`a ≡ b\` from equations; constructors apart or injective | \`cc\` |
| rewrite once, or until nothing fits | \`rw L t\`, \`simp L t\` |
| apply lemmas backward; a record of easy facts | \`search L\` |
| \`IsProp T\`, \`IsSet T\`, \`Discrete T\` | \`hlevel\`, \`hlevel le_prop\` (\`native.Bridge\`) |
| rewrite under \`≤\` | \`grw (le_trans, h) t\` |
| several tries | \`first_of (assumption, omega)\`, cheap calls first |
| ring, field, linarith | functions of \`lib/solver\`; see the last section of \`lib/README.md\` |

Try \`omega\`, then \`grind\`, before a proof by hand. In an induction, split by clauses and list the recursive call. "The goal does not follow" comes with values that break it: look there for the missing fact. \`omega\` treats \`f (i + 1)\` and \`f (suc i)\` as two unknowns; \`grind\` or \`ap f omega\` joins them. If \`simp\` rewrites too much in an induction step, use \`rw\` with the same list and leave out commutativity. To rewrite one occurrence, write \`ap (λ x. …) p\`.

## Finding a lemma

There is no \`exact?\`. Search the mounted sources, then ask for the type:

\`\`\`
rg -L -n '^\\s*((instance|unfoldable|abbrev|pub) )*\\S*append\\S*( \\{[^}]*\\})? :' ANTT/lib/src ANTT/lib/native/src
antt type src/Foo.antt std.List.length-append
\`\`\`

Names follow Lean's, respelled: snake case, and a dash between two names. So \`add_comm\` and \`le_refl\`, but \`zero-add\`, \`length-append\`, \`to_list\`. Writing a guess is cheap: a \`Scope\` error offers \`use\` lines or a near name; pick the module of your type. A lemma that states \`A ↔ B\` is a pair: \`.0\` is \`A → B\`. \`lib/README.md\` lists the modules. For Mathlib, mount it as \`mathlib/GUIDE.md\` says and use \`mathlib/tools/find.py\`.

## Common errors

| message | fix |
|---|---|
| "does not unfold here" | add the \`unfolding\` line that it names; in a signature, make it \`abbrev\` |
| \`TypeMismatch\` at native \`n + 1\` or \`n + 0\` | \`omega\`, or \`simp unary_clauses t\` (\`native.Numerals\`) |
| expected \`ℕ\`, found \`std.Nat.ℕ\` | the two kinds are mixed: take the function or lemma from \`native\` |
| \`unsolved ?k\` | write what "to decide it" shows: \`f {x = e}\`, or the term for \`_\` |
| \`CannotInfer\`, \`ExpectedRecord\`, \`ExpectedFunctionType\` | a numeral, tuple, \`λ\`, \`elim\` or tactic has no type: use a typed \`let\`, \`zero\` for \`0\`, or \`◌≡◌ {A = ℕ} 1 1\` |
| a tactic's goal "is not yet determined" | write the \`_\` or implicit around the call; a tactic never chooses it |
| \`ImplicitNotDetermined\` | make the argument explicit |
| "(not in scope)" in a context | bind it on the left: \`f {A} ⦃m⦄ x = …\` |
| \`ConstructorOfWrongType\` at \`refl\` | import \`refl\` from \`std.Path\` |
| \`NotStructural\` | recurse on a part of the pattern, written in the call and not through a \`let\` |
| \`MissingCases\` | paste the clause that it prints |
| \`IndexEquationNotSolved\` | write \`suc n\` for \`n + 1\`; else make the index a variable and pass an equation |
| \`RewriteNoOccurrence\` | look at the goal with \`?\`; reorder the list, give arguments, or unfold |
| \`Scope\`: private in a \`pub\` signature | mark the type, and a record's fields, \`pub\` |
| \`DependsOnUnadmitted\` | fix the declaration that it names |

A \`where\` helper needs a signature, takes no \`unfolding\` line or \`abbrev\`, and cannot call the function above it: pass the recursive call in.

## At a limit

\`ResourceLimit\` (exit 3) says nothing against the text. The limit is 50,000,000 steps for each declaration.

1. If the refusal shows a \`?N\`, write that argument.
2. Read the two types that it was comparing. If they should be equal, prove it as a lemma at variables and rewrite: \`refl\` computes both sides.
3. Shorten the \`unfolding\` line, and move long \`where\` helpers to the top level.
4. If a tactic "broke off" or "stopped at its own limit", give it less: \`only (…)\`, lemmas with arguments, a step stated as a lemma. No flag changes its budget; \`steps n\` at the end of the call does. Only raise it: below the default, the call drops its last tries.
5. Raise \`--step-limit N\` only if the cost grows in proportion to the input. It rechecks the imports.
6. Don't compute on an indexed value that \`subst\` or \`rw\` has moved.

## Where to read more

Search by heading, \`rg -n '^#' docs/primer*.md\`, and read only that section.

| for | open |
|---|---|
| syntax, implicits, classes, records, \`data\`, modules | \`docs/primer.md\` §4, then \`docs/primer-language.md\` |
| goals, holes, an error's exact meaning | \`docs/primer.md\` §2, \`docs/primer-goals.md\` |
| what a tactic reads and why it refused | \`docs/primer-tactics.md\` |
| paths, \`IsProp\`, \`IsSet\`, truncations | \`docs/primer.md\` §5 |
| arithmetic, bits, bytes, native lists | \`docs/primer.md\` §6.3, §6.4, §6.10; \`lib/native/src/OmegaExamples.antt\` |
| squares, \`hcom\`, higher inductive types | \`docs/primer-cubes.md\` |
| slow checks | \`docs/slow-checks.md\`, \`docs/primer-pitfalls.md\` |
| checked examples to copy | \`docs/primer/src/Snippets.antt\`, \`Toy.antt\` |
| what a verdict means | \`docs/what-accepted-says.md\` |
`;
