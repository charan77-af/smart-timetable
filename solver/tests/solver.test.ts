import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { generateProblem } from "../src/generate";
import { loadProblem, referenceTimetable } from "../src/io";
import { solve } from "../src/solver";
import { scoreTimetable, validate } from "../src/validate";

const real = loadProblem(fileURLToPath(new URL("../data/3aiml10.json", import.meta.url)));

describe("validator", () => {
  it("accepts the real hand-made 3AIML10 timetable", () => {
    expect(validate(real, referenceTimetable(real))).toEqual([]);
  });

  it("catches a teacher double-booking", () => {
    const tt = structuredClone(referenceTimetable(real));
    // make Tuesday P3 (OS, HN) and Tuesday P4 (FCS, PC) share a teacher at the same time
    const fcs = tt.find((e) => e.day === "Tue" && e.period === 3)!;
    fcs.period = 2;
    fcs.teacher = "HN";
    const rules = validate(real, tt).map((v) => v.rule);
    expect(rules).toContain("teacher-clash");
    expect(rules).toContain("division-clash");
  });

  it("catches a class placed in a fixed slot", () => {
    const tt = structuredClone(referenceTimetable(real));
    tt.find((e) => e.type === "theory")!.day = "Wed";
    expect(validate(real, tt).map((v) => v.rule)).toContain("fixed-slot");
  });

  it("catches a missing class (requirement not met)", () => {
    const tt = referenceTimetable(real).slice(1);
    expect(validate(real, tt).map((v) => v.rule)).toContain("requirement");
  });

  it("catches a lab that does not start on a block boundary", () => {
    const tt = structuredClone(referenceTimetable(real));
    tt.filter((e) => e.type === "lab" && e.day === "Mon").forEach((e) => (e.period = 3));
    expect(validate(real, tt).map((v) => v.rule)).toContain("lab-alignment");
  });
});

describe("solver on the real 3AIML10 data", () => {
  it("builds a valid timetable with no violations", () => {
    const r = solve(real, { seed: 1 });
    expect(r.ok).toBe(true);
    expect(validate(real, r.timetable)).toEqual([]);
  });

  it("works for many different seeds", () => {
    for (let seed = 1; seed <= 25; seed++) {
      const r = solve(real, { seed });
      expect(r.ok).toBe(true);
      expect(validate(real, r.timetable)).toEqual([]);
    }
  });

  it("is reproducible: same seed gives the same timetable", () => {
    expect(solve(real, { seed: 7 }).timetable).toEqual(solve(real, { seed: 7 }).timetable);
  });

  it("restarts never make the result worse", () => {
    const one = solve(real, { seed: 3, restarts: 1 });
    const many = solve(real, { seed: 3, restarts: 30 });
    expect(many.score).toBeLessThanOrEqual(one.score);
    expect(validate(real, many.timetable)).toEqual([]);
  });
});

describe("clear failures", () => {
  it("rejects a division that needs more periods than are free", () => {
    const p = structuredClone(real);
    p.divisions[0].weeklyRequirements.theoryPeriods.JP = 12;
    const r = solve(p);
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/free/);
  });

  it("reports when no lab teacher is defined", () => {
    const p = structuredClone(real);
    delete p.divisions[0].subjects.find((s) => s.code === "JP")!.labTeacher;
    const r = solve(p);
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/lab teacher/);
  });

  it("explains an over-booked teacher instead of searching forever", () => {
    const p = generateProblem(2);
    // one teacher for every subject of both divisions: far more periods than slots
    for (const d of p.divisions) for (const s of d.subjects) s.theoryTeacher = "T1";
    const r = solve(p);
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/Teacher T1/);
  });

  it("proves infeasibility by exhaustive search when the cause is subtle", () => {
    // Both batches need the same lab subject, taught by the same single teacher, in the
    // same block. Per-teacher totals look fine, but the two labs can never run together.
    const p = generateProblem(1);
    const d = p.divisions[0];
    d.weeklyRequirements.labBlocksPerBatch = { S1: 5 };
    d.subjects[0].labTeacher = { B1: "T1", B2: "T1" };
    const r = solve(p, { timeLimitMs: 15000 });
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/exhausted/);
  });
});

describe("multi-division with shared teachers and rooms", () => {
  for (const n of [2, 4, 6]) {
    it(`schedules ${n} divisions with zero clashes`, () => {
      const p = generateProblem(n);
      const r = solve(p, { seed: 1, timeLimitMs: 15000 });
      expect(r.ok).toBe(true);
      expect(validate(p, r.timetable)).toEqual([]);
      expect(r.timetable.length).toBe(n * 27);
    });
  }

  it("soft score is computed and non-negative", () => {
    const r = solve(real);
    expect(scoreTimetable(real, r.timetable)).toBeGreaterThanOrEqual(0);
  });
});
