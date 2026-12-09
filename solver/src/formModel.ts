import type { Problem } from "./types";

export const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export const PERIODS_PER_DAY = 6;
export const BLOCK_SIZE = 2;

/** One row of the "subjects" table in the web form. */
export interface SubjectRow {
  code: string;
  theoryTeacher: string;
  /** theory periods per week */
  theory: number;
  /** lab blocks per week, for each batch */
  labBlocks: number;
  labB1: string;
  labB2: string;
  /** optional second teacher who can also take this subject's labs */
  altLab: string;
}

export interface FixedRow {
  day: string;
  /** human text, 1-based, e.g. "1,2" or "1-6" */
  periods: string;
  label: string;
}

export interface FormState {
  division: string;
  subjects: SubjectRow[];
  /** comma separated */
  theoryRooms: string;
  labRooms: string;
  fixed: FixedRow[];
  maxLabPerDay: number;
  maxTheoryPerDay: number;
}

/** "1,2" / "1-3" / "1, 4-5"  ->  [0,1] / [0,1,2] / [0,3,4]  (0-based, sorted, unique) */
export function parsePeriods(text: string, periodsPerDay = PERIODS_PER_DAY): number[] {
  const out = new Set<number>();
  for (const part of text.split(",")) {
    const t = part.trim();
    if (!t) continue;
    const range = /^(\d+)\s*-\s*(\d+)$/.exec(t);
    if (range) {
      for (let p = +range[1]; p <= +range[2]; p++) out.add(p - 1);
    } else if (/^\d+$/.test(t)) {
      out.add(+t - 1);
    }
  }
  return [...out].filter((p) => p >= 0 && p < periodsPerDay).sort((a, b) => a - b);
}

const splitList = (s: string): string[] =>
  [...new Set(s.split(",").map((x) => x.trim()).filter(Boolean))];

export type FormResult = { ok: true; problem: Problem } | { ok: false; error: string };

export function formToProblem(f: FormState): FormResult {
  const name = f.division.trim();
  if (!name) return { ok: false, error: "Please enter a division name." };

  const subjects = f.subjects.filter((s) => s.code.trim());
  if (subjects.length === 0) return { ok: false, error: "Add at least one subject." };

  const codes = subjects.map((s) => s.code.trim());
  if (new Set(codes).size !== codes.length) {
    return { ok: false, error: "Each subject code must be different." };
  }

  const theoryRooms = splitList(f.theoryRooms);
  const labRooms = splitList(f.labRooms);
  if (theoryRooms.length === 0) return { ok: false, error: "Add at least one theory room." };
  if (subjects.some((s) => s.labBlocks > 0) && labRooms.length < 2) {
    return { ok: false, error: "Add at least two lab rooms (one per batch)." };
  }

  const teachers = new Set<string>();
  const theoryPeriods: Record<string, number> = {};
  const labBlocksPerBatch: Record<string, number> = {};

  const defs = [];
  for (const s of subjects) {
    const code = s.code.trim();
    const theory = Math.max(0, Math.floor(Number(s.theory) || 0));
    const labs = Math.max(0, Math.floor(Number(s.labBlocks) || 0));
    const tt = s.theoryTeacher.trim();
    if (theory > 0 && !tt) {
      return { ok: false, error: `${code}: enter a theory teacher.` };
    }
    if (tt) teachers.add(tt);
    if (theory > 0) theoryPeriods[code] = theory;

    let labTeacher: Record<string, string> | undefined;
    let alt: string | undefined;
    if (labs > 0) {
      const b1 = s.labB1.trim() || tt;
      const b2 = s.labB2.trim() || tt;
      if (!b1 || !b2) return { ok: false, error: `${code}: enter lab teachers for B1 and B2.` };
      labTeacher = { B1: b1, B2: b2 };
      teachers.add(b1);
      teachers.add(b2);
      alt = s.altLab.trim() || undefined;
      if (alt) teachers.add(alt);
      labBlocksPerBatch[code] = labs;
    }
    defs.push({
      code,
      theoryTeacher: tt || "(none)",
      ...(labTeacher ? { labTeacher } : {}),
      ...(alt ? { altLabTeacher: alt } : {}),
    });
  }

  const fixedSlots = [];
  for (const r of f.fixed) {
    const periods = parsePeriods(r.periods);
    if (periods.length === 0) continue;
    fixedSlots.push({ day: r.day, periods, label: r.label.trim() || "BLOCKED" });
  }

  return {
    ok: true,
    problem: {
      days: DAYS,
      periodsPerDay: PERIODS_PER_DAY,
      blockSize: BLOCK_SIZE,
      teachers: [...teachers],
      rooms: { theory: theoryRooms, lab: labRooms },
      divisions: [
        {
          name,
          batches: ["B1", "B2"],
          subjects: defs,
          weeklyRequirements: { theoryPeriods, labBlocksPerBatch },
          fixedSlots,
          rules: {
            maxLabBlocksPerDay: Math.max(1, Math.floor(f.maxLabPerDay) || 1),
            maxTheoryPerSubjectPerDay: Math.max(1, Math.floor(f.maxTheoryPerDay) || 1),
          },
        },
      ],
    },
  };
}

/** Fills the web form from the first division of a problem (used for the built-in example). */
export function problemToForm(p: Problem): FormState {
  const div = p.divisions[0];
  return {
    division: div.name,
    subjects: div.subjects.map((s) => ({
      code: s.code,
      theoryTeacher: s.theoryTeacher,
      theory: div.weeklyRequirements.theoryPeriods[s.code] ?? 0,
      labBlocks: div.weeklyRequirements.labBlocksPerBatch[s.code] ?? 0,
      labB1: s.labTeacher?.B1 ?? "",
      labB2: s.labTeacher?.B2 ?? "",
      altLab: s.altLabTeacher ?? "",
    })),
    theoryRooms: p.rooms.theory.join(", "),
    labRooms: p.rooms.lab.join(", "),
    fixed: div.fixedSlots.map((f) => ({
      day: f.day,
      periods: f.periods.map((x) => x + 1).join(","),
      label: f.label,
    })),
    maxLabPerDay: div.rules?.maxLabBlocksPerDay ?? 1,
    maxTheoryPerDay: div.rules?.maxTheoryPerSubjectPerDay ?? 2,
  };
}
