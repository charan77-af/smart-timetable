"use client";

import { useState } from "react";
import example from "../data/3aiml10.json";
import {
  DAYS,
  formToProblem,
  problemToForm,
  type FixedRow,
  type FormState,
  type SubjectRow,
} from "../src/formModel";
import { generateProblem } from "../src/generate";
import { solve } from "../src/solver";
import type { Problem, Timetable } from "../src/types";
import { validate } from "../src/validate";

/* ------------------------------------------------------------------ */
/*  Types and helpers                                                  */
/* ------------------------------------------------------------------ */
interface Output {
  problem: Problem;
  tt: Timetable;
  ok: boolean;
  reason?: string;
  ms: number;
  attempts: number;
  score: number;
  violations: string[];
  title: string;
}

type CellData =
  | { kind: "skip" }
  | { kind: "empty" }
  | { kind: "fixed"; label: string; span: number }
  | { kind: "cls"; span: number; hue: number; lines: { head: string; sub: string }[] };

const EXAMPLE = problemToForm(example as unknown as Problem);
const LAB_HUE = 170;

function hueOf(code: string): number {
  let h = 0;
  for (const ch of code) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return h;
}

const lengthOf = (problem: Problem, e: Timetable[number]) =>
  e.type === "lab" ? (e.blockPeriods ?? problem.blockSize) : 1;

function divisionCell(problem: Problem, tt: Timetable, division: string, d: number, p: number): CellData {
  const day = problem.days[d];
  const def = problem.divisions.find((x) => x.name === division)!;
  const here = tt
    .filter((e) => e.division === division && e.day === day && e.period <= p && p < e.period + lengthOf(problem, e))
    .sort((a, b) => (a.batch ?? "").localeCompare(b.batch ?? ""));

  if (here.length > 0) {
    const first = here[0];
    if (first.period !== p) return { kind: "skip" };
    if (first.type === "theory") {
      return {
        kind: "cls",
        span: 1,
        hue: hueOf(first.subject),
        lines: [{ head: first.subject, sub: `${first.teacher} · ${first.room}` }],
      };
    }
    return {
      kind: "cls",
      span: lengthOf(problem, first),
      hue: LAB_HUE,
      lines: here.map((e) => ({ head: `${e.batch} · ${e.subject} lab`, sub: `${e.teacher} · ${e.room}` })),
    };
  }

  const fixed = def.fixedSlots.find((f) => f.day === day && f.periods.includes(p));
  if (fixed) {
    const sameAt = (q: number) =>
      def.fixedSlots.some((f) => f.day === day && f.label === fixed.label && f.periods.includes(q));
    if (p > 0 && sameAt(p - 1)) return { kind: "skip" };
    let span = 1;
    while (p + span < problem.periodsPerDay && sameAt(p + span)) span++;
    return { kind: "fixed", label: fixed.label, span };
  }
  return { kind: "empty" };
}

function teacherCell(problem: Problem, tt: Timetable, teacher: string, d: number, p: number): CellData {
  const day = problem.days[d];
  const e = tt.find(
    (x) => x.teacher === teacher && x.day === day && x.period <= p && p < x.period + lengthOf(problem, x),
  );
  if (!e) return { kind: "empty" };
  if (e.period !== p) return { kind: "skip" };
  return {
    kind: "cls",
    span: lengthOf(problem, e),
    hue: e.type === "lab" ? LAB_HUE : hueOf(e.subject),
    lines: [
      { head: e.type === "lab" ? `${e.subject} lab · ${e.batch}` : e.subject, sub: `${e.division} · ${e.room}` },
    ],
  };
}

function downloadCsv(out: Output) {
  const rows = [["division", "day", "period (lab = first period)", "type", "batch", "subject", "teacher", "room"]];
  for (const e of out.tt) {
    rows.push([e.division, e.day, String(e.period + 1), e.type, e.batch ?? "", e.subject, e.teacher, e.room]);
  }
  const csv = rows.map((r) => r.map((c) => `"${c.replace(/"/g, '""')}"`).join(",")).join("\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = "timetable.csv";
  a.click();
  URL.revokeObjectURL(url);
}

/* ------------------------------------------------------------------ */
/*  Timetable grid                                                     */
/* ------------------------------------------------------------------ */
function Grid({ problem, cell }: { problem: Problem; cell: (d: number, p: number) => CellData }) {
  return (
    <div className="grid-scroll">
      <table className="tt">
        <thead>
          <tr>
            <th className="p" />
            {problem.days.map((d) => (
              <th key={d}>{d}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: problem.periodsPerDay }, (_, p) => (
            <tr key={p}>
              <th className="p">P{p + 1}</th>
              {problem.days.map((day, d) => {
                const c = cell(d, p);
                if (c.kind === "skip") return null;
                if (c.kind === "empty") {
                  return (
                    <td key={day} className="empty">
                      –
                    </td>
                  );
                }
                if (c.kind === "fixed") {
                  return (
                    <td key={day} className="fixed" rowSpan={c.span}>
                      {c.label}
                    </td>
                  );
                }
                return (
                  <td
                    key={day}
                    className="cls"
                    rowSpan={c.span}
                    style={{ background: `hsl(${c.hue} 80% 88%)`, borderColor: `hsl(${c.hue} 55% 65%)` }}
                  >
                    {c.lines.map((l, i) => (
                      <div key={i} className={c.lines.length > 1 ? "lab" : undefined}>
                        <b>{l.head}</b>
                        <small>{l.sub}</small>
                      </div>
                    ))}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Page                                                               */
/* ------------------------------------------------------------------ */
export default function Home() {
  const [form, setForm] = useState<FormState>(EXAMPLE);
  const [out, setOut] = useState<Output | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [seed, setSeed] = useState(1);
  const [view, setView] = useState<"division" | "teacher">("division");
  const [pickDiv, setPickDiv] = useState("");
  const [pickTeacher, setPickTeacher] = useState("");

  const setSubject = (i: number, patch: Partial<SubjectRow>) =>
    setForm((f) => ({ ...f, subjects: f.subjects.map((s, j) => (j === i ? { ...s, ...patch } : s)) }));
  const addSubject = () =>
    setForm((f) => ({
      ...f,
      subjects: [...f.subjects, { code: "", theoryTeacher: "", theory: 0, labBlocks: 0, labB1: "", labB2: "", altLab: "" }],
    }));
  const removeSubject = (i: number) => setForm((f) => ({ ...f, subjects: f.subjects.filter((_, j) => j !== i) }));

  const setFixed = (i: number, patch: Partial<FixedRow>) =>
    setForm((f) => ({ ...f, fixed: f.fixed.map((r, j) => (j === i ? { ...r, ...patch } : r)) }));
  const addFixed = () =>
    setForm((f) => ({ ...f, fixed: [...f.fixed, { day: "Mon", periods: "1", label: "BLOCKED" }] }));
  const removeFixed = (i: number) => setForm((f) => ({ ...f, fixed: f.fixed.filter((_, j) => j !== i) }));

  const run = (problem: Problem, title: string, restarts: number, timeLimitMs: number, seedValue: number) => {
    setBusy(true);
    setError("");
    // let the browser paint "Generating..." before the solver takes over the thread
    setTimeout(() => {
      const r = solve(problem, { seed: seedValue, restarts, timeLimitMs });
      const violations = r.ok ? validate(problem, r.timetable).map((v) => v.message) : [];
      setOut({
        problem,
        tt: r.timetable,
        ok: r.ok,
        reason: r.reason,
        ms: r.stats.ms,
        attempts: r.stats.restartsRun,
        score: r.score,
        violations,
        title,
      });
      setBusy(false);
    }, 30);
  };

  const generate = (seedValue: number) => {
    const res = formToProblem(form);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setView("division");
    run(res.problem, form.division, 20, 8000, seedValue);
  };

  const demo = (n: number) => {
    setView("division");
    run(generateProblem(n), `${n} demo divisions sharing teachers and rooms`, 1, 20000, 1);
  };

  const divisions = out ? out.problem.divisions.map((d) => d.name) : [];
  const teachers = out ? [...out.problem.teachers].sort() : [];
  const selDiv = divisions.includes(pickDiv) ? pickDiv : divisions[0];
  const selTeacher = teachers.includes(pickTeacher) ? pickTeacher : teachers[0];

  return (
    <div className="wrap">
      <header className="no-print">
        <h1>Smart Timetable Generator</h1>
        <p>Enter subjects, teachers and rooms. A constraint solver builds a clash-free week in your browser.</p>
      </header>

      <div className="layout">
        {/* ---------------- inputs ---------------- */}
        <div className="no-print">
          <div className="card">
            <h2>1. Division</h2>
            <label className="field">
              Division name
              <input value={form.division} onChange={(e) => setForm({ ...form, division: e.target.value })} />
            </label>
            <p className="hint">
              6 days (Mon–Sat), 6 periods a day. Labs take a 2-period block; the division splits into batches B1 and B2
              that run different labs at the same time.
            </p>
          </div>

          <div className="card">
            <h2>2. Subjects and teachers</h2>
            <p className="hint">
              Lab blocks = how many 2-period labs each batch has per week (0 = no lab). Leave a lab teacher empty to use
              the theory teacher.
            </p>
            <div className="table-scroll">
              <table className="inputs">
                <thead>
                  <tr>
                    <th>Code</th>
                    <th>Theory teacher</th>
                    <th>Theory/wk</th>
                    <th>Lab blocks</th>
                    <th>B1 lab teacher</th>
                    <th>B2 lab teacher</th>
                    <th>Alt lab teacher</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {form.subjects.map((s, i) => (
                    <tr key={i}>
                      <td><input value={s.code} onChange={(e) => setSubject(i, { code: e.target.value })} /></td>
                      <td><input value={s.theoryTeacher} onChange={(e) => setSubject(i, { theoryTeacher: e.target.value })} /></td>
                      <td><input type="number" min={0} value={s.theory} onChange={(e) => setSubject(i, { theory: Number(e.target.value) })} /></td>
                      <td><input type="number" min={0} value={s.labBlocks} onChange={(e) => setSubject(i, { labBlocks: Number(e.target.value) })} /></td>
                      <td><input value={s.labB1} onChange={(e) => setSubject(i, { labB1: e.target.value })} /></td>
                      <td><input value={s.labB2} onChange={(e) => setSubject(i, { labB2: e.target.value })} /></td>
                      <td><input value={s.altLab} onChange={(e) => setSubject(i, { altLab: e.target.value })} /></td>
                      <td><button className="small" onClick={() => removeSubject(i)} aria-label="Remove subject">✕</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="row" style={{ marginTop: 8 }}>
              <button className="small" onClick={addSubject}>+ Add subject</button>
            </div>
          </div>

          <div className="card">
            <h2>3. Rooms</h2>
            <label className="field">
              Theory rooms (comma separated)
              <input value={form.theoryRooms} onChange={(e) => setForm({ ...form, theoryRooms: e.target.value })} />
            </label>
            <label className="field">
              Lab rooms (comma separated)
              <input value={form.labRooms} onChange={(e) => setForm({ ...form, labRooms: e.target.value })} />
            </label>
          </div>

          <div className="card">
            <h2>4. Blocked periods</h2>
            <p className="hint">Things like Code Chef or Library that must not be scheduled over. Periods: 1,2 or 1-6.</p>
            {form.fixed.map((r, i) => (
              <div className="row" key={i} style={{ marginBottom: 6 }}>
                <select style={{ width: 80 }} value={r.day} onChange={(e) => setFixed(i, { day: e.target.value })}>
                  {DAYS.map((d) => (
                    <option key={d}>{d}</option>
                  ))}
                </select>
                <input style={{ width: 110 }} value={r.periods} onChange={(e) => setFixed(i, { periods: e.target.value })} />
                <input className="grow" value={r.label} onChange={(e) => setFixed(i, { label: e.target.value })} />
                <button className="small" onClick={() => removeFixed(i)} aria-label="Remove blocked period">✕</button>
              </div>
            ))}
            <button className="small" onClick={addFixed}>+ Add blocked period</button>
          </div>

          <div className="card">
            <h2>5. Rules</h2>
            <div className="row">
              <label className="field grow">
                Max lab blocks per day
                <input type="number" min={1} value={form.maxLabPerDay} onChange={(e) => setForm({ ...form, maxLabPerDay: Number(e.target.value) })} />
              </label>
              <label className="field grow">
                Max theory of one subject per day
                <input type="number" min={1} value={form.maxTheoryPerDay} onChange={(e) => setForm({ ...form, maxTheoryPerDay: Number(e.target.value) })} />
              </label>
            </div>
          </div>

          <div className="card">
            <div className="row">
              <button className="primary" disabled={busy} onClick={() => generate(seed)}>
                {busy ? "Generating…" : "Generate timetable"}
              </button>
              <button
                disabled={busy}
                onClick={() => {
                  setSeed(seed + 1);
                  generate(seed + 1);
                }}
              >
                Try another
              </button>
              <button disabled={busy} onClick={() => setForm(EXAMPLE)}>Load 3AIML10 example</button>
            </div>
            {error && <div className="error">{error}</div>}
            <p className="hint" style={{ marginTop: 14 }}>
              Want to see it handle a whole department? These use made-up divisions that share teachers and rooms:
            </p>
            <div className="row">
              {[4, 8, 10].map((n) => (
                <button key={n} className="small" disabled={busy} onClick={() => demo(n)}>
                  Demo: {n} divisions
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* ---------------- output ---------------- */}
        <div>
          <div className="card">
            {!out && <div className="empty-state">Your timetable will appear here. Press “Generate timetable”.</div>}

            {out && (
              <>
                <div className="badges">
                  <span className={`badge ${out.ok ? "ok" : "bad"}`}>{out.ok ? "Solved" : "No timetable"}</span>
                  <span className="badge">{out.title}</span>
                  {out.ok && (
                    <>
                      <span className="badge">{out.tt.length} sessions</span>
                      <span className="badge">{out.ms} ms</span>
                      <span className="badge">{out.attempts} attempt{out.attempts === 1 ? "" : "s"}</span>
                      <span className="badge">penalty {out.score}</span>
                      <span className={`badge ${out.violations.length === 0 ? "ok" : "bad"}`}>
                        {out.violations.length === 0 ? "0 clashes (verified)" : `${out.violations.length} problems`}
                      </span>
                    </>
                  )}
                </div>

                {!out.ok && <div className="error">{out.reason}</div>}
                {out.violations.slice(0, 5).map((v, i) => (
                  <div key={i} className="error">{v}</div>
                ))}

                {out.ok && (
                  <>
                    <div className="tabs no-print">
                      <button className={view === "division" ? "on" : ""} onClick={() => setView("division")}>By division</button>
                      <button className={view === "teacher" ? "on" : ""} onClick={() => setView("teacher")}>By teacher</button>
                    </div>

                    <div className="tabs no-print">
                      {(view === "division" ? divisions : teachers).map((name) => {
                        const on = view === "division" ? name === selDiv : name === selTeacher;
                        return (
                          <button
                            key={name}
                            className={on ? "on" : ""}
                            onClick={() => (view === "division" ? setPickDiv(name) : setPickTeacher(name))}
                          >
                            {name}
                          </button>
                        );
                      })}
                    </div>

                    {view === "division" && selDiv && (
                      <Grid problem={out.problem} cell={(d, p) => divisionCell(out.problem, out.tt, selDiv, d, p)} />
                    )}
                    {view === "teacher" && selTeacher && (
                      <Grid problem={out.problem} cell={(d, p) => teacherCell(out.problem, out.tt, selTeacher, d, p)} />
                    )}

                    <div className="row no-print" style={{ marginTop: 12 }}>
                      <button onClick={() => window.print()}>Print / Save as PDF</button>
                      <button onClick={() => downloadCsv(out)}>Download CSV</button>
                    </div>
                  </>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
