import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { formToProblem, parsePeriods, problemToForm } from "../src/formModel";
import { loadProblem } from "../src/io";
import { solve } from "../src/solver";
import { validate } from "../src/validate";

const real = loadProblem(fileURLToPath(new URL("../data/3aiml10.json", import.meta.url)));

describe("parsePeriods", () => {
  it("reads lists and ranges (1-based in, 0-based out)", () => {
    expect(parsePeriods("1,2")).toEqual([0, 1]);
    expect(parsePeriods("1-3")).toEqual([0, 1, 2]);
    expect(parsePeriods("5, 1-2, 2")).toEqual([0, 1, 4]);
  });
  it("ignores junk and out-of-range numbers", () => {
    expect(parsePeriods("abc, 9, 0, 3")).toEqual([2]);
    expect(parsePeriods("")).toEqual([]);
  });
});

describe("form <-> problem", () => {
  it("the real data survives a round trip and still solves with zero violations", () => {
    const form = problemToForm(real);
    const res = formToProblem(form);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const r = solve(res.problem, { seed: 1 });
    expect(r.ok).toBe(true);
    expect(validate(res.problem, r.timetable)).toEqual([]);
  });

  it("explains mistakes in plain words", () => {
    const form = problemToForm(real);
    expect(formToProblem({ ...form, division: " " })).toEqual({ ok: false, error: "Please enter a division name." });
    expect(formToProblem({ ...form, subjects: [] }).ok).toBe(false);
    const dup = { ...form, subjects: [form.subjects[0], form.subjects[0]] };
    expect(formToProblem(dup)).toMatchObject({ ok: false, error: expect.stringMatching(/different/) });
    const noTeacher = structuredClone(form);
    noTeacher.subjects[0].theoryTeacher = "";
    expect(formToProblem(noTeacher)).toMatchObject({ ok: false, error: expect.stringMatching(/theory teacher/) });
  });

  it("lab teacher falls back to the theory teacher when left empty", () => {
    const form = problemToForm(real);
    const jp = form.subjects.find((s) => s.code === "JP")!;
    jp.labB1 = "";
    jp.labB2 = "";
    const res = formToProblem(form);
    expect(res.ok).toBe(true);
    if (res.ok) {
      const sd = res.problem.divisions[0].subjects.find((s) => s.code === "JP")!;
      expect(sd.labTeacher).toEqual({ B1: "YJS", B2: "YJS" });
    }
  });
});
