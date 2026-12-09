import type { DivisionDef, Entry, Problem, Timetable, Violation } from "./types";

export function labTeacherCandidates(
  div: DivisionDef,
  subject: string,
  batch: string,
): string[] {
  const sd = div.subjects.find((s) => s.code === subject);
  if (!sd) return [];
  const out: string[] = [];
  const main = sd.labTeacher?.[batch];
  if (main) out.push(main);
  if (sd.altLabTeacher && !out.includes(sd.altLabTeacher)) out.push(sd.altLabTeacher);
  return out;
}

function coveredPeriods(problem: Problem, e: Entry): number {
  return e.type === "lab" ? (e.blockPeriods ?? problem.blockSize) : 1;
}

/**
 * Checks a timetable against every hard rule, independently of the solver.
 * Returns an empty array when the timetable is valid.
 */
export function validate(problem: Problem, tt: Timetable): Violation[] {
  const v: Violation[] = [];
  const P = problem.periodsPerDay;
  const bs = problem.blockSize;
  const dayIdx = new Map(problem.days.map((d, i) => [d, i]));
  const divs = new Map(problem.divisions.map((d) => [d.name, d]));

  const teacherAt = new Map<string, number>();
  const roomAt = new Map<string, number>();
  const theoryAt = new Map<string, number>(); // division@slot
  const labAt = new Map<string, number>(); // division|batch@slot
  const bump = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);

  const theoryCount = new Map<string, number>(); // division|subject
  const labCount = new Map<string, number>(); // division|batch|subject
  const theoryPerDay = new Map<string, number>(); // division|subject|day
  const labBlocks = new Map<string, Entry[]>(); // division|day|start

  for (const e of tt) {
    const div = divs.get(e.division);
    const where = `${e.division} ${e.day} P${e.period + 1} ${e.subject}`;
    if (!div) {
      v.push({ rule: "unknown-division", message: `${where}: unknown division` });
      continue;
    }
    const d = dayIdx.get(e.day);
    if (d === undefined) {
      v.push({ rule: "unknown-day", message: `${where}: unknown day` });
      continue;
    }
    const n = coveredPeriods(problem, e);
    if (e.period < 0 || e.period + n > P) {
      v.push({ rule: "out-of-range", message: `${where}: runs outside the day` });
      continue;
    }
    const subj = div.subjects.find((s) => s.code === e.subject);
    if (!subj) {
      v.push({ rule: "unknown-subject", message: `${where}: unknown subject` });
      continue;
    }

    // fixed slots
    for (const f of div.fixedSlots) {
      if (f.day !== e.day) continue;
      for (let i = 0; i < n; i++) {
        if (f.periods.includes(e.period + i)) {
          v.push({ rule: "fixed-slot", message: `${where}: overlaps fixed slot "${f.label}"` });
        }
      }
    }

    if (e.type === "theory") {
      if (e.teacher !== subj.theoryTeacher) {
        v.push({ rule: "wrong-teacher", message: `${where}: ${e.teacher} does not teach this subject` });
      }
      if (!problem.rooms.theory.includes(e.room)) {
        v.push({ rule: "room-type", message: `${where}: ${e.room} is not a theory room` });
      }
      bump(theoryCount, `${div.name}|${e.subject}`);
      bump(theoryPerDay, `${div.name}|${e.subject}|${e.day}`);
      bump(theoryAt, `${div.name}@${d * P + e.period}`);
    } else {
      if (!e.batch || !div.batches.includes(e.batch)) {
        v.push({ rule: "unknown-batch", message: `${where}: unknown batch` });
        continue;
      }
      if (n !== bs || e.period % bs !== 0) {
        v.push({ rule: "lab-alignment", message: `${where}: lab must start at a multiple of ${bs} and last ${bs} periods` });
      }
      if (!labTeacherCandidates(div, e.subject, e.batch).includes(e.teacher)) {
        v.push({ rule: "wrong-teacher", message: `${where} ${e.batch}: ${e.teacher} cannot take this lab` });
      }
      if (!problem.rooms.lab.includes(e.room)) {
        v.push({ rule: "room-type", message: `${where}: ${e.room} is not a lab room` });
      }
      bump(labCount, `${div.name}|${e.batch}|${e.subject}`);
      for (let i = 0; i < n; i++) bump(labAt, `${div.name}|${e.batch}@${d * P + e.period + i}`);
      const bk = `${div.name}|${e.day}|${e.period}`;
      if (!labBlocks.has(bk)) labBlocks.set(bk, []);
      labBlocks.get(bk)!.push(e);
    }

    for (let i = 0; i < n; i++) {
      const slot = d * P + e.period + i;
      bump(teacherAt, `${e.teacher}@${slot}`);
      bump(roomAt, `${e.room}@${slot}`);
    }
  }

  const slotName = (slot: number) =>
    `${problem.days[Math.floor(slot / P)]} P${(slot % P) + 1}`;

  for (const [k, c] of teacherAt) {
    if (c > 1) {
      const [t, s] = k.split("@");
      v.push({ rule: "teacher-clash", message: `Teacher ${t} is booked ${c} times on ${slotName(+s)}` });
    }
  }
  for (const [k, c] of roomAt) {
    if (c > 1) {
      const [r, s] = k.split("@");
      v.push({ rule: "room-clash", message: `Room ${r} is booked ${c} times on ${slotName(+s)}` });
    }
  }
  for (const [k, c] of theoryAt) {
    if (c > 1) {
      const [dv, s] = k.split("@");
      v.push({ rule: "division-clash", message: `${dv} has ${c} theory classes on ${slotName(+s)}` });
    }
  }
  for (const [k, c] of labAt) {
    if (c > 1) {
      const [dv, s] = k.split("@");
      v.push({ rule: "division-clash", message: `${dv} has ${c} labs on ${slotName(+s)}` });
    }
  }
  for (const k of labAt.keys()) {
    const [left, s] = k.split("@");
    const dv = left.split("|")[0];
    if (theoryAt.has(`${dv}@${s}`)) {
      v.push({ rule: "division-clash", message: `${dv} has theory and lab together on ${slotName(+s)}` });
    }
  }

  // every lab block must host all batches, with different subjects
  for (const [bk, es] of labBlocks) {
    const div = divs.get(bk.split("|")[0])!;
    const batches = new Set(es.map((e) => e.batch));
    const subjects = new Set(es.map((e) => e.subject));
    if (batches.size !== div.batches.length || es.length !== div.batches.length) {
      v.push({ rule: "lab-sync", message: `${bk}: lab block must have exactly one lab per batch` });
    } else if (subjects.size !== es.length) {
      v.push({ rule: "lab-sync", message: `${bk}: batches must run different subjects in the same lab block` });
    }
  }

  // weekly requirements and per-day rules
  for (const div of problem.divisions) {
    const maxLab = div.rules?.maxLabBlocksPerDay ?? 1;
    const maxTheory = div.rules?.maxTheoryPerSubjectPerDay ?? 2;
    for (const [subj, need] of Object.entries(div.weeklyRequirements.theoryPeriods)) {
      const got = theoryCount.get(`${div.name}|${subj}`) ?? 0;
      if (got !== need) {
        v.push({ rule: "requirement", message: `${div.name} ${subj} theory: need ${need}, got ${got}` });
      }
    }
    for (const batch of div.batches) {
      for (const [subj, need] of Object.entries(div.weeklyRequirements.labBlocksPerBatch)) {
        const got = labCount.get(`${div.name}|${batch}|${subj}`) ?? 0;
        if (got !== need) {
          v.push({ rule: "requirement", message: `${div.name} ${batch} ${subj} lab: need ${need}, got ${got}` });
        }
      }
    }
    for (const day of problem.days) {
      const blocks = [...labBlocks.keys()].filter((k) => k.startsWith(`${div.name}|${day}|`)).length;
      if (blocks > maxLab) {
        v.push({ rule: "lab-per-day", message: `${div.name} has ${blocks} lab blocks on ${day} (max ${maxLab})` });
      }
      for (const s of div.subjects) {
        const c = theoryPerDay.get(`${div.name}|${s.code}|${day}`) ?? 0;
        if (c > maxTheory) {
          v.push({ rule: "theory-per-day", message: `${div.name} ${s.code} has ${c} theory periods on ${day} (max ${maxTheory})` });
        }
      }
    }
  }

  return v;
}

/**
 * Soft-rule penalty (lower is better, 0 is perfect):
 *  +5 for each repeat of the same theory subject on one day
 *  +3 for each empty period between two classes (a gap)
 *  +1 for each room change between back-to-back theory periods
 */
export function scoreTimetable(problem: Problem, tt: Timetable): number {
  const P = problem.periodsPerDay;
  let score = 0;
  for (const div of problem.divisions) {
    const es = tt.filter((e) => e.division === div.name);

    const perDay = new Map<string, number>();
    for (const e of es) {
      if (e.type !== "theory") continue;
      const k = `${e.subject}|${e.day}`;
      perDay.set(k, (perDay.get(k) ?? 0) + 1);
    }
    for (const c of perDay.values()) if (c > 1) score += 5 * (c - 1);

    for (const day of problem.days) {
      const busy: boolean[] = new Array(P).fill(false);
      const room: string[] = new Array(P).fill("");
      for (const f of div.fixedSlots) {
        if (f.day === day) for (const p of f.periods) busy[p] = true;
      }
      for (const e of es) {
        if (e.day !== day) continue;
        const n = coveredPeriods(problem, e);
        for (let i = 0; i < n; i++) {
          busy[e.period + i] = true;
          if (e.type === "theory") room[e.period] = e.room;
        }
      }
      const first = busy.indexOf(true);
      const last = busy.lastIndexOf(true);
      if (first >= 0) {
        for (let p = first; p <= last; p++) if (!busy[p]) score += 3;
      }
      for (let p = 0; p + 1 < P; p++) {
        if (room[p] && room[p + 1] && room[p] !== room[p + 1]) score += 1;
      }
    }
  }
  return score;
}
