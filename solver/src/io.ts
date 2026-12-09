import { readFileSync } from "node:fs";
import type { Problem, Timetable } from "./types";

/** Loads a problem JSON file (see data/3aiml10.json for the format). */
export function loadProblem(path: string): Problem {
  return JSON.parse(readFileSync(path, "utf8")) as Problem;
}

/** The hand-made timetables stored in the problem file, flattened. */
export function referenceTimetable(problem: Problem): Timetable {
  return problem.divisions.flatMap((d) => d.currentTimetable ?? []);
}

/** Pretty-prints one division's week as a text grid. */
export function formatDivision(problem: Problem, tt: Timetable, division: string): string {
  const P = problem.periodsPerDay;
  const div = problem.divisions.find((d) => d.name === division);
  if (!div) return "";
  const cell = (day: string, p: number): string => {
    const fixed = div.fixedSlots.find((f) => f.day === day && f.periods.includes(p));
    if (fixed) return fixed.label;
    const here = tt.filter(
      (e) =>
        e.division === division &&
        e.day === day &&
        e.period <= p &&
        p < e.period + (e.type === "lab" ? (e.blockPeriods ?? problem.blockSize) : 1),
    );
    if (here.length === 0) return "-";
    return here
      .map((e) => (e.type === "lab" ? `${e.batch}:${e.subject}(${e.teacher})` : `${e.subject}(${e.teacher})`))
      .join(" / ");
  };
  const width = 26;
  const pad = (s: string) => (s.length > width ? s.slice(0, width - 1) + "…" : s.padEnd(width));
  const lines = [`${division}`, "     " + problem.days.map(pad).join(" ")];
  for (let p = 0; p < P; p++) {
    lines.push(`P${p + 1}   ` + problem.days.map((d) => pad(cell(d, p))).join(" "));
  }
  return lines.join("\n");
}
