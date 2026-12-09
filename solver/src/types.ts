export interface SubjectDef {
  code: string;
  theoryTeacher: string;
  /** batch name -> teacher who takes that batch's lab */
  labTeacher?: Record<string, string>;
  /** optional second teacher who can also take this subject's labs */
  altLabTeacher?: string;
}

export interface FixedSlot {
  day: string;
  periods: number[];
  label: string;
}

export interface DivisionRules {
  /** max lab blocks per day for this division (default 1) */
  maxLabBlocksPerDay?: number;
  /** max theory periods of one subject per day (default 2) */
  maxTheoryPerSubjectPerDay?: number;
}

export interface Entry {
  division: string;
  day: string;
  /** 0-based period; for labs this is the first period of the block */
  period: number;
  type: "theory" | "lab";
  /** labs only: how many periods the lab lasts */
  blockPeriods?: number;
  /** labs only */
  batch?: string;
  subject: string;
  teacher: string;
  room: string;
}

export type Timetable = Entry[];

export interface DivisionDef {
  name: string;
  batches: string[];
  subjects: SubjectDef[];
  weeklyRequirements: {
    /** subject -> theory periods per week */
    theoryPeriods: Record<string, number>;
    /** subject -> lab blocks per week, for EACH batch */
    labBlocksPerBatch: Record<string, number>;
  };
  fixedSlots: FixedSlot[];
  rules?: DivisionRules;
  /** hand-made timetable, used only as a reference (never read by the solver) */
  currentTimetable?: Entry[];
}

export interface Problem {
  days: string[];
  periodsPerDay: number;
  /** labs start at a multiple of blockSize and last blockSize periods */
  blockSize: number;
  teachers: string[];
  rooms: { theory: string[]; lab: string[] };
  divisions: DivisionDef[];
}

export interface SolveOptions {
  /** seed for the random value ordering (same seed = same result) */
  seed?: number;
  /** how many different solutions to generate and compare; the best-scoring one is kept (default 1) */
  restarts?: number;
  /** search nodes allowed in the first attempt; the budget grows after each abandoned attempt (default 20000) */
  nodeLimit?: number;
  /** hard cap on attempts, including abandoned ones (default 5000) */
  maxAttempts?: number;
  /** total wall-clock budget in ms (default 10000) */
  timeLimitMs?: number;
}

export interface SolveStats {
  nodes: number;
  backtracks: number;
  restartsRun: number;
  solutionsFound: number;
  ms: number;
}

export interface SolveResult {
  ok: boolean;
  timetable: Timetable;
  /** lower is better; 0 means no soft-rule penalties */
  score: number;
  stats: SolveStats;
  reason?: string;
}

export interface Violation {
  rule: string;
  message: string;
}
