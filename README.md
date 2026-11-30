# mkfn-rubiks_solver

[![bounty](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129) [![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/aditisstillalive/mkfn-rubiks_solver/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129) [![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/aditisstillalive/mkfn-rubiks_solver/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)

Entry for the make.fun bounty [Build the best Rubik's Cube solver](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129):
`main.ts` (plain JavaScript, Node 22, no dependencies) reads `/input/iNNN/cube.txt` and writes the shortest
half-turn-metric solution it finds to `/output/iNNN/solution.txt`.

## How it works

* **Cube model.** The stickers' 3D positions define the 18 face turns, the 16 symmetries that keep the UD axis and the
  120° turn that cycles the axes, so moves and symmetries come from one geometry; cubies are read off sticker permutations (mirror images included).
* **Tables built at start-up (about 2 s).**
  * Phase 1: exact distance to the subgroup `<U, D, R2, L2, F2, B2>` over twist × flip × UD-slice, reduced by the 16
    symmetries that keep the UD axis (64,430 classes × 2,187 twists, 141 MB), exact to 8 moves.
  * Corners: corner permutation × twist, reduced the same way (2,768 classes × 2,187), exact to 8 moves.
  * Phase 2: corner permutation × slice permutation and edge permutation × slice permutation, exact.
* **Search.** A complete two-phase search in six views of the cube (each axis, of the cube and of its inverse). A
  solution's trailing moves inside the subgroup are its phase 2, the rest phase 1, so trying every phase-1 length
  up to the target finds every solution. Phase 1 is pruned by its own axis, and the whole remaining solution by
  the other two axes and the corner table; a move changes each of these distances by at most one, so a child whose
  inherited bound already passes skips the table. Each find lowers the target by one.
* **Budget.** Work is counted in search nodes, never by the clock, so both executions write the same bytes. The set
  shares 23 M nodes (about 21 s on a 2016 laptop core). A first pass gives every cube an even share of 70%; the rest
  goes to cubes still over 18 moves (surely above their scramble's length), then to every cube not yet finished.
  A cube's search stops and resumes exactly where it was. A solution of 14 moves or fewer earns full marks whatever
  the par, so the search stops there.

## Local results

`node tools/bench.mjs [sets] [first-seed]` draws sets with the kit's generator, runs `main.ts` and scores it with the
kit's scorer (`--practice` uses the kit's practice set). `node cli/makefun.mjs grade-local` (docker, two executions)
gives the practice score below and reproduces byte for byte.

| | practice | 20 drawn sets, seeds 101-120 (mean) |
|---|---|---|
| house baseline (two-phase 1.0.0) | 564,967 | 586,238 |
| this entry | 822,408 | 790,395 |

Over those 200 cubes, solution length minus scramble length: -4: 1, -3: 2, -2: 5, -1: 19, 0: 84, +1: 47, +2: 26,
+3: 16. Run time: mean 21.3 s, at most 24.3 s per set; peak memory 251 MB.

## Licence

MIT, see [LICENSE](LICENSE).
