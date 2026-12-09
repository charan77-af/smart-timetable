# Smart Timetable Solver

Generates clash-free weekly timetables for one or many divisions that **share teachers and rooms**.
Built and tested on a real timetable (3AIML10, Parul University) stored in `data/3aiml10.json`.

## Run it

```bash
npm install
npm run dev         # website at http://localhost:3000
npm test            # 22 tests
npm run solve       # solves the real 3AIML10 data and prints the week
npm run benchmark   # scaling table for 1..15 synthetic divisions
```

## The website

Type in subjects, teachers, rooms and blocked periods (Code Chef, Library), then press **Generate timetable**.
The solver runs in the browser, so there is no server to host. You get the week as a colour-coded grid,
a **by-teacher** view, CSV download and Print / Save as PDF. The **Demo** buttons generate 4, 8 or 10 made-up
divisions that share teachers and rooms.

## How it works

A constraint-satisfaction problem solved by depth-first backtracking with:

- **Most-constrained-first** branching: always place the class with the fewest legal options.
- **Forward checking**: if any unplaced class has zero legal options, abandon the branch immediately.
- **Exact-fill pruning**: when a division has exactly as many classes as free slots, every free slot must stay usable.
- **Symmetry breaking**: classes of the same subject are placed in ascending slot order, so identical arrangements are not explored twice.
- **Randomized restarts** with a growing node budget, so one unlucky branch cannot stall the search (seeded, so results are reproducible).
- **Soft-rule scoring** (repeated subject on a day, gaps, room changes); extra restarts keep the best-scoring timetable.

### Hard rules
No teacher, room or batch is double-booked; theory uses theory rooms and labs use lab rooms; labs occupy a whole
2-period block and every lab block holds one lab per batch (different subjects); fixed slots (Code Chef, Library)
are untouched; weekly counts per subject are met; per-day limits hold.

`validate()` re-checks every hard rule independently of the solver, so a wrong answer cannot slip through.

## Results

Synthetic divisions share teachers (65% average teacher utilization), every division is 100% full, like the real one.

| Divisions | Sessions | Time | Violations |
|----------:|---------:|-----:|-----------:|
| 1 (real 3AIML10) | 27 | ~60 ms | 0 |
| 4 | 108 | ~50 ms | 0 |
| 8 | 216 | ~130 ms | 0 |
| 10 | 270 | ~2.3 s | 0 |

Times are from one machine and one seed; re-run `npm run benchmark` for yours. Around 15 fully packed divisions the
solver does not finish within 20 s yet (see "Next").

## Layout

```
src/types.ts      data model
src/solver.ts     the search
src/validate.ts   validator + soft-rule score
src/generate.ts   synthetic multi-division problems
src/formModel.ts web form <-> solver problem
src/io.ts         load JSON, print a timetable grid
app/              the Next.js website
data/3aiml10.json the real division
tests/            vitest suite
scripts/          solve + benchmark
```

## Next

- Web UI (Next.js) for entering data and editing the result
- Stronger propagation (teacher capacity per day) to push past ~10 packed divisions
- Soft preferences per teacher, PDF/Excel export
