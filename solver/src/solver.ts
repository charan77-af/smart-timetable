import type { DivisionDef, Problem, SolveOptions, SolveResult, SolveStats, Timetable } from "./types";
import { labTeacherCandidates, scoreTimetable } from "./validate";

/* ------------------------------------------------------------------ */
/*  Seeded PRNG so results are reproducible                            */
/* ------------------------------------------------------------------ */
function mulberry32(seed: number): () => number {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ------------------------------------------------------------------ */
/*  Candidate placements                                               */
/* ------------------------------------------------------------------ */
interface TheoryCand {
  kind: "theory";
  div: number;
  subject: string;
  slot: number;
  teacher: number;
  room: number;
  cost: number;
}
interface LabItem {
  batch: string;
  subject: string;
  teacher: number;
  room: number;
}
interface LabCand {
  kind: "lab";
  div: number;
  start: number;
  items: LabItem[];
  cost: number;
}
type Cand = TheoryCand | LabCand;

interface DivState {
  def: DivisionDef;
  maxLabPerDay: number;
  maxTheoryPerDay: number;
  busy: Uint8Array; // slot occupied for this division
  roomAt: Int16Array; // theory room used in a slot, -1 otherwise
  theoryLeft: Map<string, number>;
  theoryOnDay: Map<string, number[]>;
  lastTheory: Map<string, number>; // symmetry breaking: same-subject theory goes in ascending slot order
  labLeft: Map<string, number>[]; // per batch: subject -> lab blocks still to place
  labBlocksLeft: number;
  labsOnDay: number[];
  lastLab: number; // symmetry breaking: lab blocks go in ascending slot order
}

/* ------------------------------------------------------------------ */
/*  Pre-checks that give clear error messages before searching         */
/* ------------------------------------------------------------------ */
function precheck(problem: Problem): string | null {
  const P = problem.periodsPerDay;
  const bs = problem.blockSize;
  if (P % bs !== 0) return "periodsPerDay must be a multiple of blockSize";

  // teacher -> periods they must teach, and the slots they could possibly teach in
  const teacherLoad = new Map<string, { demand: number; slots: Set<number> }>();
  const loadOf = (t: string) => {
    if (!teacherLoad.has(t)) teacherLoad.set(t, { demand: 0, slots: new Set() });
    return teacherLoad.get(t)!;
  };

  for (const div of problem.divisions) {
    const req = div.weeklyRequirements;
    const codes = new Set(div.subjects.map((s) => s.code));
    for (const s of Object.keys(req.theoryPeriods)) {
      if (!codes.has(s)) return `${div.name}: theory requirement for unknown subject ${s}`;
    }
    for (const s of Object.keys(req.labBlocksPerBatch)) {
      if (!codes.has(s)) return `${div.name}: lab requirement for unknown subject ${s}`;
      for (const b of div.batches) {
        if (labTeacherCandidates(div, s, b).length === 0) {
          return `${div.name}: no lab teacher defined for ${s} / ${b}`;
        }
      }
    }

    const fixed = new Set<number>();
    for (const f of div.fixedSlots) {
      const d = problem.days.indexOf(f.day);
      if (d < 0) return `${div.name}: fixed slot on unknown day ${f.day}`;
      for (const p of f.periods) fixed.add(d * P + p);
    }
    const totalSlots = problem.days.length * P;
    const free = totalSlots - fixed.size;

    const freeSlots: number[] = [];
    for (let sl = 0; sl < totalSlots; sl++) if (!fixed.has(sl)) freeSlots.push(sl);
    for (const sd of div.subjects) {
      const periods = req.theoryPeriods[sd.code] ?? 0;
      if (periods > 0) {
        const l = loadOf(sd.theoryTeacher);
        l.demand += periods;
        freeSlots.forEach((sl) => l.slots.add(sl));
      }
      const blocks = req.labBlocksPerBatch[sd.code] ?? 0;
      if (blocks > 0) {
        for (const b of div.batches) {
          const cands = labTeacherCandidates(div, sd.code, b);
          for (const t of cands) freeSlots.forEach((sl) => loadOf(t).slots.add(sl));
          if (cands.length === 1) loadOf(cands[0]).demand += blocks * bs;
        }
      }
    }
    const theory = Object.values(req.theoryPeriods).reduce((a, b) => a + b, 0);
    const labBlocks = Object.values(req.labBlocksPerBatch).reduce((a, b) => a + b, 0);
    const need = theory + labBlocks * bs;
    if (need > free) {
      return `${div.name}: needs ${need} periods per week but only ${free} are free`;
    }

    const maxLab = div.rules?.maxLabBlocksPerDay ?? 1;
    let labCapacity = 0;
    for (let d = 0; d < problem.days.length; d++) {
      let freeBlocks = 0;
      for (let b = 0; b < P / bs; b++) {
        let ok = true;
        for (let i = 0; i < bs; i++) if (fixed.has(d * P + b * bs + i)) ok = false;
        if (ok) freeBlocks++;
      }
      labCapacity += Math.min(freeBlocks, maxLab);
    }
    if (labBlocks > labCapacity) {
      return `${div.name}: needs ${labBlocks} lab blocks but only ${labCapacity} can fit`;
    }
  }

  for (const [t, l] of teacherLoad) {
    if (l.demand > l.slots.size) {
      return `Teacher ${t} is assigned ${l.demand} periods per week but only ${l.slots.size} slots are available to them`;
    }
  }
  return null;
}

/* ------------------------------------------------------------------ */
/*  The search                                                         */
/* ------------------------------------------------------------------ */
class Search {
  readonly P: number;
  readonly D: number;
  readonly S: number;
  readonly bs: number;

  nodes = 0;
  backtracks = 0;
  aborted = false;

  private teacherIdx = new Map<string, number>();
  private teacherNames: string[] = [];
  private roomIdx = new Map<string, number>();
  private roomNames: string[] = [];
  private theoryRooms: number[] = [];
  private labRooms: number[] = [];
  private tBusy: Uint8Array[] = [];
  private rBusy: Uint8Array[] = [];
  private divs: DivState[] = [];
  private placed: Cand[] = [];

  constructor(
    private problem: Problem,
    private rng: () => number,
    private nodeLimit: number,
    private deadline: number,
  ) {
    this.P = problem.periodsPerDay;
    this.D = problem.days.length;
    this.S = this.D * this.P;
    this.bs = problem.blockSize;

    for (const t of problem.teachers) this.teacherId(t);
    for (const r of problem.rooms.theory) this.theoryRooms.push(this.roomId(r));
    for (const r of problem.rooms.lab) this.labRooms.push(this.roomId(r));

    for (const def of problem.divisions) {
      const busy = new Uint8Array(this.S);
      for (const f of def.fixedSlots) {
        const d = problem.days.indexOf(f.day);
        for (const p of f.periods) busy[d * this.P + p] = 1;
      }
      const theoryLeft = new Map(Object.entries(def.weeklyRequirements.theoryPeriods));
      const theoryOnDay = new Map<string, number[]>();
      for (const s of theoryLeft.keys()) theoryOnDay.set(s, new Array(this.D).fill(0));
      const labLeft = def.batches.map(
        () => new Map(Object.entries(def.weeklyRequirements.labBlocksPerBatch)),
      );
      const labBlocksLeft = Object.values(def.weeklyRequirements.labBlocksPerBatch).reduce(
        (a, b) => a + b,
        0,
      );
      this.divs.push({
        def,
        maxLabPerDay: def.rules?.maxLabBlocksPerDay ?? 1,
        maxTheoryPerDay: def.rules?.maxTheoryPerSubjectPerDay ?? 2,
        busy,
        roomAt: new Int16Array(this.S).fill(-1),
        theoryLeft,
        theoryOnDay,
        lastTheory: new Map(),
        labLeft,
        labBlocksLeft,
        labsOnDay: new Array(this.D).fill(0),
        lastLab: -1,
      });
    }
  }

  private teacherId(name: string): number {
    let id = this.teacherIdx.get(name);
    if (id === undefined) {
      id = this.teacherNames.length;
      this.teacherIdx.set(name, id);
      this.teacherNames.push(name);
      this.tBusy.push(new Uint8Array(this.S));
    }
    return id;
  }

  private roomId(name: string): number {
    let id = this.roomIdx.get(name);
    if (id === undefined) {
      id = this.roomNames.length;
      this.roomIdx.set(name, id);
      this.roomNames.push(name);
      this.rBusy.push(new Uint8Array(this.S));
    }
    return id;
  }

  private teacherFree(t: number, slot: number, n: number): boolean {
    const b = this.tBusy[t];
    for (let i = 0; i < n; i++) if (b[slot + i]) return false;
    return true;
  }

  private roomFree(r: number, slot: number, n: number): boolean {
    const b = this.rBusy[r];
    for (let i = 0; i < n; i++) if (b[slot + i]) return false;
    return true;
  }

  private pickRoom(list: number[], slot: number, n: number, pref: number, exclude: number[]): number {
    if (pref >= 0 && list.includes(pref) && !exclude.includes(pref) && this.roomFree(pref, slot, n)) {
      return pref;
    }
    for (const r of list) {
      if (!exclude.includes(r) && this.roomFree(r, slot, n)) return r;
    }
    return -1;
  }

  /* ---------------- candidate generation ---------------- */

  private theoryCands(ds: DivState, div: number, subject: string): TheoryCand[] {
    const out: TheoryCand[] = [];
    const sd = ds.def.subjects.find((s) => s.code === subject)!;
    const teacher = this.teacherId(sd.theoryTeacher);
    const perDay = ds.theoryOnDay.get(subject)!;
    for (let slot = (ds.lastTheory.get(subject) ?? -1) + 1; slot < this.S; slot++) {
      if (ds.busy[slot]) continue;
      const d = Math.floor(slot / this.P);
      if (perDay[d] >= ds.maxTheoryPerDay) continue;
      if (this.tBusy[teacher][slot]) continue;
      const pref = slot % this.P > 0 ? ds.roomAt[slot - 1] : -1;
      const room = this.pickRoom(this.theoryRooms, slot, 1, pref, []);
      if (room < 0) continue;
      out.push({ kind: "theory", div, subject, slot, teacher, room, cost: perDay[d] * 5 });
    }
    // Same-subject classes are placed in ascending slot order, so a candidate is only
    // useful if enough later candidates remain for the units still to place.
    const left = ds.theoryLeft.get(subject)!;
    if (out.length < left) return [];
    out.length = out.length - (left - 1);
    return out;
  }

  private labCands(ds: DivState, div: number): { cands: LabCand[]; size: number } {
    const out: LabCand[] = [];
    const starts = new Set<number>();
    const days = new Set<number>();
    const { bs, P } = this;
    const blocksPerDay = P / bs;
    const nb = ds.def.batches.length;

    for (let d = 0; d < this.D; d++) {
      if (ds.labsOnDay[d] >= ds.maxLabPerDay) continue;
      for (let b = 0; b < blocksPerDay; b++) {
        const start = d * P + b * bs;
        if (start <= ds.lastLab) continue;
        let free = true;
        for (let i = 0; i < bs; i++) if (ds.busy[start + i]) free = false;
        if (!free) continue;

        const chosen: LabItem[] = [];
        const usedSubjects = new Set<string>();
        const usedTeachers: number[] = [];
        const usedRooms: number[] = [];
        const rec = (bi: number): void => {
          if (bi === nb) {
            out.push({ kind: "lab", div, start, items: chosen.map((c) => ({ ...c })), cost: 0 });
            return;
          }
          const batch = ds.def.batches[bi];
          for (const [subject, left] of ds.labLeft[bi]) {
            if (left <= 0 || usedSubjects.has(subject)) continue;
            for (const tName of labTeacherCandidates(ds.def, subject, batch)) {
              const t = this.teacherId(tName);
              if (usedTeachers.includes(t) || !this.teacherFree(t, start, bs)) continue;
              const room = this.pickRoom(this.labRooms, start, bs, -1, usedRooms);
              if (room < 0) continue;
              usedSubjects.add(subject);
              usedTeachers.push(t);
              usedRooms.push(room);
              chosen.push({ batch, subject, teacher: t, room });
              rec(bi + 1);
              chosen.pop();
              usedRooms.pop();
              usedTeachers.pop();
              usedSubjects.delete(subject);
            }
          }
        };
        const before = out.length;
        rec(0);
        if (out.length > before) {
          starts.add(start);
          days.add(d);
        }
      }
    }
    // Each remaining lab block needs its own day (up to maxLabPerDay per day).
    if (days.size * ds.maxLabPerDay < ds.labBlocksLeft) return { cands: [], size: 0 };
    return { cands: out, size: starts.size };
  }

  /* ---------------- placing and un-placing ---------------- */

  private apply(c: Cand): () => void {
    const ds = this.divs[c.div];
    this.placed.push(c);

    if (c.kind === "theory") {
      const d = Math.floor(c.slot / this.P);
      const prevLast = ds.lastTheory.get(c.subject) ?? -1;
      ds.busy[c.slot] = 1;
      this.tBusy[c.teacher][c.slot] = 1;
      this.rBusy[c.room][c.slot] = 1;
      ds.roomAt[c.slot] = c.room;
      ds.theoryLeft.set(c.subject, ds.theoryLeft.get(c.subject)! - 1);
      ds.theoryOnDay.get(c.subject)![d]++;
      ds.lastTheory.set(c.subject, c.slot);
      return () => {
        ds.busy[c.slot] = 0;
        this.tBusy[c.teacher][c.slot] = 0;
        this.rBusy[c.room][c.slot] = 0;
        ds.roomAt[c.slot] = -1;
        ds.theoryLeft.set(c.subject, ds.theoryLeft.get(c.subject)! + 1);
        ds.theoryOnDay.get(c.subject)![d]--;
        ds.lastTheory.set(c.subject, prevLast);
        this.placed.pop();
      };
    }

    const d = Math.floor(c.start / this.P);
    const prevLastLab = ds.lastLab;
    for (let i = 0; i < this.bs; i++) {
      ds.busy[c.start + i] = 1;
      for (const it of c.items) {
        this.tBusy[it.teacher][c.start + i] = 1;
        this.rBusy[it.room][c.start + i] = 1;
      }
    }
    c.items.forEach((it, bi) => ds.labLeft[bi].set(it.subject, ds.labLeft[bi].get(it.subject)! - 1));
    ds.labBlocksLeft--;
    ds.labsOnDay[d]++;
    ds.lastLab = c.start;
    return () => {
      for (let i = 0; i < this.bs; i++) {
        ds.busy[c.start + i] = 0;
        for (const it of c.items) {
          this.tBusy[it.teacher][c.start + i] = 0;
          this.rBusy[it.room][c.start + i] = 0;
        }
      }
      c.items.forEach((it, bi) => ds.labLeft[bi].set(it.subject, ds.labLeft[bi].get(it.subject)! + 1));
      ds.labBlocksLeft++;
      ds.labsOnDay[d]--;
      ds.lastLab = prevLastLab;
      this.placed.pop();
    };
  }

  /**
   * Exact-fill check. When a division has exactly as many classes left as free slots,
   * every free slot must still be usable by something; if one is not, this branch is dead.
   */
  private hasDeadSlot(ds: DivState): boolean {
    let remaining = ds.labBlocksLeft * this.bs;
    for (const v of ds.theoryLeft.values()) remaining += v;
    let free = 0;
    for (let s = 0; s < this.S; s++) if (!ds.busy[s]) free++;
    if (remaining < free) return false; // slack: an empty period is allowed

    const { P, bs } = this;
    for (let s = 0; s < this.S; s++) {
      if (ds.busy[s]) continue;
      const d = Math.floor(s / P);
      let usable = false;
      for (const [subject, left] of ds.theoryLeft) {
        if (left <= 0 || ds.theoryOnDay.get(subject)![d] >= ds.maxTheoryPerDay) continue;
        const sd = ds.def.subjects.find((x) => x.code === subject)!;
        if (this.tBusy[this.teacherId(sd.theoryTeacher)][s]) continue;
        if (this.pickRoom(this.theoryRooms, s, 1, -1, []) < 0) continue;
        usable = true;
        break;
      }
      if (!usable && ds.labBlocksLeft > 0 && ds.labsOnDay[d] < ds.maxLabPerDay) {
        const start = s - (s % bs);
        let blockFree = true;
        for (let i = 0; i < bs; i++) if (ds.busy[start + i]) blockFree = false;
        usable = blockFree;
      }
      if (!usable) return true;
    }
    return false;
  }

  /* ---------------- depth-first search ---------------- */

  run(): boolean {
    return this.dfs();
  }

  private dfs(): boolean {
    this.nodes++;
    if (this.nodes > this.nodeLimit || ((this.nodes & 255) === 0 && Date.now() > this.deadline)) {
      this.aborted = true;
      return false;
    }

    // Most-constrained-first: pick the unit with the fewest legal placements.
    // If any unit has zero legal placements, this branch is dead (forward checking).
    let best: Cand[] | null = null;
    let bestSize = Infinity;
    for (let di = 0; di < this.divs.length; di++) {
      const ds = this.divs[di];
      if (this.hasDeadSlot(ds)) return false;
      if (ds.labBlocksLeft > 0) {
        const { cands, size } = this.labCands(ds, di);
        if (cands.length === 0) return false;
        if (size < bestSize || (size === bestSize && this.rng() < 0.5)) {
          best = cands;
          bestSize = size;
        }
      }
      for (const [subject, left] of ds.theoryLeft) {
        if (left <= 0) continue;
        const c = this.theoryCands(ds, di, subject);
        if (c.length === 0) return false;
        if (c.length < bestSize || (c.length === bestSize && this.rng() < 0.5)) {
          best = c;
          bestSize = c.length;
        }
      }
    }
    if (!best) return true; // everything placed

    // Value ordering: cheapest first, with random jitter so seeds differ.
    for (const c of best) c.cost += this.rng() * 2;
    best.sort((a, b) => a.cost - b.cost);

    for (const c of best) {
      const undo = this.apply(c);
      if (this.dfs()) return true;
      undo();
      if (this.aborted) return false;
      this.backtracks++;
    }
    return false;
  }

  /* ---------------- result ---------------- */

  timetable(): Timetable {
    const P = this.P;
    const out: Timetable = [];
    for (const c of this.placed) {
      const division = this.divs[c.div].def.name;
      if (c.kind === "theory") {
        out.push({
          division,
          day: this.problem.days[Math.floor(c.slot / P)],
          period: c.slot % P,
          type: "theory",
          subject: c.subject,
          teacher: this.teacherNames[c.teacher],
          room: this.roomNames[c.room],
        });
      } else {
        for (const it of c.items) {
          out.push({
            division,
            day: this.problem.days[Math.floor(c.start / P)],
            period: c.start % P,
            type: "lab",
            blockPeriods: this.bs,
            batch: it.batch,
            subject: it.subject,
            teacher: this.teacherNames[it.teacher],
            room: this.roomNames[it.room],
          });
        }
      }
    }
    const divOrder = new Map(this.problem.divisions.map((d, i) => [d.name, i]));
    const dayOrder = new Map(this.problem.days.map((d, i) => [d, i]));
    out.sort(
      (a, b) =>
        divOrder.get(a.division)! - divOrder.get(b.division)! ||
        dayOrder.get(a.day)! - dayOrder.get(b.day)! ||
        a.period - b.period ||
        (a.batch ?? "").localeCompare(b.batch ?? ""),
    );
    return out;
  }
}

/* ------------------------------------------------------------------ */
/*  Public API                                                         */
/* ------------------------------------------------------------------ */
export function solve(problem: Problem, opts: SolveOptions = {}): SolveResult {
  const t0 = Date.now();
  const seed = opts.seed ?? 1;
  const wanted = Math.max(1, opts.restarts ?? 1); // how many different solutions to compare
  const maxAttempts = opts.maxAttempts ?? 5000;
  let nodeLimit = opts.nodeLimit ?? 20_000; // per attempt; grows after every failed attempt
  const deadline = t0 + (opts.timeLimitMs ?? 10_000);

  const stats: SolveStats = { nodes: 0, backtracks: 0, restartsRun: 0, solutionsFound: 0, ms: 0 };

  const bad = precheck(problem);
  if (bad) {
    return { ok: false, timetable: [], score: Infinity, stats, reason: bad };
  }

  let best: Timetable | null = null;
  let bestScore = Infinity;
  let exhausted = false;

  // Randomized restarts: a search that wanders into a bad region is abandoned after
  // `nodeLimit` nodes and retried with a new seed and a slightly larger budget.
  for (let a = 0; a < maxAttempts && stats.solutionsFound < wanted; a++) {
    if (Date.now() > deadline) break;
    const search = new Search(problem, mulberry32(seed + a * 7919), Math.round(nodeLimit), deadline);
    const ok = search.run();
    stats.nodes += search.nodes;
    stats.backtracks += search.backtracks;
    stats.restartsRun++;
    if (ok) {
      stats.solutionsFound++;
      const tt = search.timetable();
      const sc = scoreTimetable(problem, tt);
      if (sc < bestScore) {
        best = tt;
        bestScore = sc;
      }
      if (bestScore === 0) break;
    } else if (!search.aborted) {
      exhausted = true; // the whole search space was explored: no solution exists
      break;
    } else {
      nodeLimit *= 1.25;
    }
  }

  stats.ms = Date.now() - t0;
  if (!best) {
    return {
      ok: false,
      timetable: [],
      score: Infinity,
      stats,
      reason: exhausted
        ? "No valid timetable exists for these constraints (search space exhausted)"
        : "No timetable found within the time limit",
    };
  }
  return { ok: true, timetable: best, score: bestScore, stats };
}
