import type { DivisionDef, Problem } from "./types";

/**
 * Builds a synthetic problem with N divisions that SHARE teachers and rooms,
 * shaped like the real 3AIML10 week (same fixed slots, same theory/lab mix).
 * Used for benchmarks and tests; teachers are the real bottleneck here.
 * `utilization` is the average share of a teacher's 27 free slots that gets booked;
 * teaching load is spread evenly so no single teacher is over-booked.
 */
export function generateProblem(nDivisions: number, utilization = 0.65): Problem {
  const days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const codes = ["S1", "S2", "S3", "S4", "S5", "S6"];
  const theory = [3, 3, 3, 3, 3, 2];
  const labs: Record<string, number> = { S1: 1, S2: 2, S3: 1, S4: 1 };

  const bs = 2;
  const theoryTotal = theory.reduce((a, b) => a + b, 0);
  const labPeriods = Object.values(labs).reduce((a, b) => a + b, 0) * bs * 2; // 2 batches
  const demand = nDivisions * (theoryTotal + labPeriods);
  const poolSize = Math.max(6, Math.ceil(demand / (27 * utilization)));
  const teachers = Array.from({ length: poolSize }, (_, i) => `T${i + 1}`);

  // Hand each class to the currently least-loaded teacher, so loads stay balanced.
  const load: number[] = new Array(poolSize).fill(0);
  const assign = (periods: number): string => {
    let best = 0;
    for (let t = 1; t < poolSize; t++) if (load[t] < load[best]) best = t;
    load[best] += periods;
    return teachers[best];
  };

  const divisions: DivisionDef[] = [];
  for (let i = 0; i < nDivisions; i++) {
    const batches = ["B1", "B2"];
    divisions.push({
      name: `DIV${i + 1}`,
      batches,
      subjects: codes.map((code, j) => ({
        code,
        theoryTeacher: assign(theory[j]),
        labTeacher: labs[code]
          ? { B1: assign(labs[code] * bs), B2: assign(labs[code] * bs) }
          : undefined,
      })),
      weeklyRequirements: {
        theoryPeriods: Object.fromEntries(codes.map((c, j) => [c, theory[j]])),
        labBlocksPerBatch: labs,
      },
      fixedSlots: [
        { day: "Wed", periods: [0, 1, 2, 3, 4, 5], label: "CODE CHEF" },
        { day: "Thu", periods: [4, 5], label: "LIBRARY" },
        { day: "Sat", periods: [4], label: "LIBRARY" },
      ],
      rules: { maxLabBlocksPerDay: 1, maxTheoryPerSubjectPerDay: 2 },
    });
  }

  return {
    days,
    periodsPerDay: 6,
    blockSize: 2,
    teachers,
    rooms: {
      theory: Array.from({ length: nDivisions + 1 }, (_, i) => `NB-${100 + i}`),
      lab: Array.from({ length: nDivisions * 2 + 2 }, (_, i) => `L-${500 + i}`),
    },
    divisions,
  };
}
