---
name: lib-research
description: 'Procedure for choosing a library, framework, or tool for a cross-cutting concern (eval harness, prompt library, vision utilities, observability, SEO, schema validation, auth, queueing, etc). Use before writing any new utility, harness, or library from scratch, or whenever comparing two or more third-party options. Triggers: "which library should I use for X", "compare X and Y", "is there an existing tool for this", "build vs buy", "what should we use for [cross-cutting concern]".'
---

# Library and tool selection

Do not recreate what already exists. Before writing a utility, harness, or library, check for an existing one that solves it.

## Search order

1. **Tried-and-true.** Is there a standard library or established pattern that does this? Use it. This wins most of the time — default to it.
2. **New-and-popular.** Is there a newer library with real traction worth evaluating?
3. **First-principles.** Does the conventional approach actually apply here? Only write custom code if the situation is genuinely different — and document WHY before writing it. If this produces a genuine insight contradicting conventional wisdom, log it as a note in the commit or a design doc.

## How to evaluate candidates

Narrow to at most 3-4 candidates worth checking at all before fetching anything — name them from
what you already know plus one broad search, don't fetch your way to the shortlist. Grep GitHub in
parallel for those. Rank by:

- Stars
- Recency of last commit
- Issue responsiveness
- Real user feedback (HN, Reddit, production write-ups)

One fetch per candidate is enough for the first three signals — a repo/npm page carries stars, last
commit, and open-issue activity together. Only spend a second fetch on a candidate that's a live
contender for the recommendation, to check real user feedback specifically. Don't repeat this depth
for a candidate you can already rule out on the first signal (e.g. last commit 2+ years ago) — name
it as rejected and move on.

## How to report back

Return the best option with reasoning, not a list. Format:

> "For [concern], use X because [stars, last commit N weeks ago, N issues closed in last month]. Second choice Y. Rejected Z because [last commit 14 months ago]."

If two options are equally viable, name the trade-off explicitly and ask Abhishek — this is a Confusion Protocol stop, not a coin flip.
