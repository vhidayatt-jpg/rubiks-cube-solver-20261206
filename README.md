# Rubik's Cube solver — rubiks-cube-solver-01-run-20261206 (make.fun)

Kociemba two-phase solver, written from scratch for this run. Reads
`/input/<id>/cube.txt`, writes `/output/<id>/solution.txt` (10 cubes per
set, half-turn metric). Node 22, standard library only.

## Approach

- **Cube model**: cubies (corner/edge permutation + orientation), parsed
  from Kociemba facelet strings.
- **Coordinates**: twist (2187), flip (2048), slice FRtoBR (11880),
  URFtoDLF / URtoDF (20160), URtoUL / UBtoDF (1320), plus a 336×336 merge
  table — all built at runtime, with BFS pruning tables.
- **Search**: phase 1 by iterative deepening into the subgroup
  `<U, D, R2, F2, L2, B2>`, phase 2 inside it. Run over **six views** of
  each cube (original, inverse, two whole-cube rotations + inverses),
  keeping the shortest solution.
- **Budget (the fix vs the previous run)**: work is capped by counting
  search nodes, never by the clock, so two runs are byte-identical.
  Phase A 3M nodes (9M fallback at length 24), phase B 2.5M nodes per
  view. The previous run's solver timed out in the final at ~15 s with
  5M nodes/view; this one finishes in ~8.5 s with the same practice
  score.

## Measured results (kit scorer, real runs)

| set | score | answered | time |
| --- | --- | --- | --- |
| practice (kit) | 700,906 | 10/10 | 8.5 s |
| fresh seed 1 | 735,267 | 10/10 | 8.2 s |
| fresh seed 2 | 696,422 | 10/10 | 8.3 s |
| fresh seed 3 | 665,076 | 10/10 | 8.3 s |
| fresh seed 4 | 722,034 | 10/10 | 8.3 s |
| fresh seed 5 | 765,546 | 10/10 | 8.5 s |
| fresh seed 6 | 704,304 | 10/10 | 8.6 s |

Fresh-set range 665,076–765,546 (mean ~714,775). Worst-case bound:
every cube exhausting its full node budget costs ≈ 9.6 s on this VM
(≈ 13.7 s if the phase-A fallback fired on all ten, which it never did
in 70 cubes); at a 3× slower grading sandbox that is still ≈ 29 s,
inside the 60 s wall. `makefun check` passes; `grade-local` (process
driver) confirms the score and determinism.

## Files

- `main.ts` — the whole solver.
- `LICENSE` — MIT (identical to the kit starter's).
