import { generateProblem } from "../src/generate";
import { solve } from "../src/solver";
import { validate } from "../src/validate";

const sizes = process.argv.slice(2).map(Number).filter(Boolean);
const list = sizes.length ? sizes : [1, 2, 4, 6, 8, 10, 15];

console.log("divisions | sessions | solved | time ms | nodes   | attempts | backtracks | violations");
for (const n of list) {
  const problem = generateProblem(n);
  const r = solve(problem, { seed: 1, timeLimitMs: 20000 });
  const v = r.ok ? validate(problem, r.timetable).length : "-";
  console.log(
    `${String(n).padStart(9)} | ${String(r.timetable.length).padStart(8)} | ${String(r.ok).padEnd(6)} | ` +
      `${String(r.stats.ms).padStart(7)} | ${String(r.stats.nodes).padStart(7)} | ${String(r.stats.restartsRun).padStart(8)} | ${String(r.stats.backtracks).padStart(10)} | ${v}` +
      (r.ok ? "" : `   (${r.reason})`),
  );
}
