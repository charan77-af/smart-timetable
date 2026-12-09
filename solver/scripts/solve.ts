import { fileURLToPath } from "node:url";
import { loadProblem, formatDivision } from "../src/io";
import { solve } from "../src/solver";
import { validate } from "../src/validate";

const problem = loadProblem(fileURLToPath(new URL("../data/3aiml10.json", import.meta.url)));
const result = solve(problem, { seed: 1, restarts: 50 });

if (!result.ok) {
  console.log("No timetable:", result.reason);
  process.exit(1);
}
const violations = validate(problem, result.timetable);
console.log(formatDivision(problem, result.timetable, problem.divisions[0].name));
console.log(
  `\nScheduled ${result.timetable.length} sessions in ${result.stats.ms} ms ` +
    `(${result.stats.restartsRun} attempts, ${result.stats.nodes} nodes, penalty ${result.score}, ` +
    `${violations.length} rule violations)`,
);
