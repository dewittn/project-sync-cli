import { expect, test } from "bun:test";
import { applyPlan, type SaveText } from "../../dev/planning/apply-plan.ts";
import {
  openProject,
  planningInput,
  tableRecord,
} from "../../dev/planning/planning-data.ts";
import {
  generateInput,
  seededRandom,
  shuffle,
} from "../../dev/planning/generate.ts";
import type { PlanningInput } from "./input.ts";
import { makePlan } from "./make-plan.ts";
import type { Plan } from "./plan.ts";
import { cleanText, haveSameWords, isSameText } from "./texts.ts";

const SEED = 20261224;
const RUNS = 4000;
const WRITTEN = ["unchanged", "update", "link"];
const SAVED_NOTES: SaveText[] = [
  (text) => text,
  (text) => `${text}\n`,
  (text) => text.replaceAll("\n", "\r\n"),
  (text) => text.normalize("NFD"),
];

const generated = (() => {
  const random = seededRandom(SEED);
  return Array.from({ length: RUNS }, () => {
    const input = deepFreeze(generateInput(random));
    return { input, plan: makePlan(input) };
  });
})();

function deepFreeze<T>(value: T): T {
  if (typeof value !== "object" || value === null) return value;
  Object.values(value).forEach(deepFreeze);
  return Object.freeze(value);
}

function countWrites({ projects, newThingsProjects, issues }: Plan) {
  return {
    changed: projects.filter(
      ({ recordChanges, note, tags }) => recordChanges.length || note || tags,
    ),
    created: newThingsProjects,
    merges: issues.filter(({ kind }) => kind === "notes_merged"),
  };
}

function rowOf({ records }: PlanningInput, id: unknown) {
  return records.find((record) => record.Id === id)!;
}

test("the generated inputs reach every decision, issue and report entry", () => {
  const plans = generated.map(({ plan }) => plan);
  const decisions = plans.flatMap(({ projects }) =>
    projects.map(({ decision }) => decision),
  );
  expect([...new Set(decisions)].toSorted()).toEqual([
    "create",
    "issue",
    "leave alone",
    "link",
    "unchanged",
    "update",
  ]);
  const kinds = plans.flatMap(({ issues }) => issues.map(({ kind }) => kind));
  expect([...new Set(kinds)].toSorted()).toEqual([
    "ambiguous_match",
    "invalid_value",
    "notes_merged",
    "project_completed",
    "unmatched_project",
    "uuid_conflict",
  ]);
  const causes = plans.flatMap(({ report }) =>
    report.heldBack.map(({ cause }) => cause),
  );
  expect(new Set(causes).size).toBe(4);
  const states = plans.flatMap(({ report }) =>
    report.goneProjects.map(({ state }) => state),
  );
  expect(new Set(states).size).toBe(4);
  expect(plans.some((plan) => plan.newThingsProjects.length)).toBeTrue();
});

test.each(SAVED_NOTES.map((save, index) => [index, save] as const))(
  "a plan that was applied leaves nothing to plan, with way %i of saving notes",
  (_, save) => {
    for (const { input, plan } of generated) {
      const after = applyPlan(input, plan, save);
      const nothing = { changed: [], created: [], merges: [] };
      expect(countWrites(makePlan(after))).toEqual(nothing);
      const elsewhere = { ...after, lastSynced: input.lastSynced };
      expect(countWrites(makePlan(elsewhere))).toEqual(nothing);
    }
  },
);

test("One side saved the text differently: a note that Things rewrites on saving is never copied back or merged", () => {
  const rewrites: SaveText[] = [
    (text) => text.replaceAll("- ", "* "),
    (text) => text.slice(0, 8),
  ];
  for (const rewrite of rewrites)
    for (const { input, plan } of generated) {
      const next = makePlan(applyPlan(input, plan, rewrite));
      expect(countWrites(next).merges).toEqual([]);
      expect(countWrites(next).changed).toEqual([]);
    }
});

function endStateOf(input: PlanningInput) {
  const rows = input.records.map(({ Id: _id, ...row }) =>
    JSON.stringify(row, (_, value) =>
      typeof value === "string" ? cleanText(value) : (value as unknown),
    ),
  );
  const projects = input.things.open.map((project) =>
    JSON.stringify({
      ...project,
      notes: cleanText(project.notes),
      tags: project.tags.toSorted(),
    }),
  );
  return { rows: rows.toSorted(), projects: projects.toSorted() };
}

test("a run stopped after any part of its plan, and planned again, ends like a complete run", () => {
  const random = seededRandom(SEED);
  const isDone = () => random() < 0.5;
  for (const { input, plan } of generated) {
    const complete = endStateOf(applyPlan(input, plan));
    for (let attempt = 0; attempt < 3; attempt++) {
      const part: Plan = {
        ...plan,
        projects: plan.projects
          .filter(({ decision }) => decision !== "create" || isDone())
          .map((decided) => ({
            ...decided,
            recordChanges:
              isDone() || decided.decision === "create"
                ? decided.recordChanges
                : [],
            note: isDone() ? decided.note : null,
            tags: isDone() ? decided.tags : null,
            texts: null,
          })),
        newThingsProjects: plan.newThingsProjects.filter(isDone),
      };
      const stopped = applyPlan(input, part, undefined, isDone);
      const next = makePlan(stopped);
      expect(endStateOf(applyPlan(stopped, next))).toEqual(complete);
    }
  }
});

test.each([
  ["records without projects", [], ["Garden shed", "Garden shed roof"]],
  ["projects without records", ["Garden shed", "Garden shed roof"], []],
])(
  "two similar %s both get a partner, also after a stop between them",
  (_, titles, names) => {
    const input = planningInput({
      open: titles.map((title, index) => openProject(`P${index + 1}`, title)),
      records: names.map((name, index) => tableRecord(index + 1, name)),
    });
    const plan = makePlan(input);
    for (const isLinkWritten of [true, false])
      for (const index of [0, 1]) {
        const part = {
          ...plan,
          projects: plan.projects.filter((__, place) => place === index),
          newThingsProjects: plan.newThingsProjects.filter(
            (__, place) => place === index,
          ),
        };
        const stopped = applyPlan(input, part, undefined, () => isLinkWritten);
        const after = applyPlan(stopped, makePlan(stopped));
        expect(after.things.open).toHaveLength(2);
        const uuids = after.records.map((row) => row["Things UUID"]);
        expect(uuids.toSorted()).toEqual(
          after.things.open.map(({ id }) => id).toSorted(),
        );
      }
  },
);

test.each([
  ["projects", ["P1", "P2"], [1], []],
  ["records", ["P1"], [1, 2], []],
  ["projects without records", ["P1", "P2"], [], []],
  ["records without projects", [], [1, 2], []],
  ["projects, one already paired", ["P1", "P2"], [1], ["P1"]],
  ["records, one already paired", ["P1"], [1, 2], ["P1"]],
])(
  "two %s with the same letters: every stop ends like the complete run, without a creation",
  (_, projectIds, recordIds, uuids) => {
    const titles = ["Build a birdhouse", "Build a bird house"];
    const input = planningInput({
      open: projectIds.map((id, index) => openProject(id, titles[index]!)),
      records: recordIds.map((id, index) =>
        tableRecord(id, titles[index]!, {
          "Things UUID": uuids[index] ?? null,
        }),
      ),
    });
    const plan = makePlan(input);
    const complete = applyPlan(input, plan);
    expect(complete.records).toHaveLength(recordIds.length);
    expect(complete.things.open).toHaveLength(projectIds.length);
    for (const index of [0, 1]) {
      const part = {
        ...plan,
        projects: plan.projects.filter((__, place) => place === index),
      };
      const stopped = applyPlan(input, part);
      const after = applyPlan(stopped, makePlan(stopped));
      expect(endStateOf(after)).toEqual(endStateOf(complete));
    }
  },
);

test(
  "200 projects and 200 records with long titles are planned in seconds",
  () => {
    const random = seededRandom(SEED);
    const letters = "etaoinshrdlucmwfgyp";
    const makeWord = () =>
      Array.from({ length: 3 + Math.floor(random() * 7) }, () =>
        letters.charAt(Math.floor(random() * letters.length)),
      ).join("");
    const makeTitle = () => Array.from({ length: 14 }, makeWord).join(" ");
    const ids = Array.from({ length: 200 }, (_, index) => index + 1);
    const input = planningInput({
      open: ids.map((id) => openProject(`P${id}`, makeTitle())),
      records: ids.map((id) => tableRecord(id, makeTitle())),
    });
    const start = performance.now();
    makePlan(input);
    expect(performance.now() - start).toBeLessThan(20_000);
  },
  { timeout: 300_000 },
);

test("the order of projects, records, tags and lists does not change the plan", () => {
  const random = seededRandom(SEED);
  for (const { input, plan } of generated) {
    const { things, table, ignored } = input;
    const mix = <T>(items: T[]) => shuffle(items, random);
    const mixed: PlanningInput = {
      ...input,
      things: {
        open: mix(things.open).map((one) => ({ ...one, tags: mix(one.tags) })),
        closed: mix(things.closed),
        setAside: mix(things.setAside),
        areas: mix(things.areas),
      },
      records: mix(input.records),
      lastSynced: mix(input.lastSynced),
      table: { ...table, fields: mix(table.fields) },
      fieldMappings: Object.fromEntries(
        mix(Object.entries(input.fieldMappings)),
      ),
      ignored: {
        projects: mix(ignored.projects),
        records: mix(ignored.records),
      },
    };
    expect(makePlan(mixed)).toEqual(plan);
  }
});

test("a plan is plain data that survives saving", () => {
  for (const { plan } of generated)
    expect(JSON.parse(JSON.stringify(plan))).toStrictEqual(plan);
});

test("every open project gets exactly one decision", () => {
  for (const { input, plan } of generated)
    expect(plan.projects.map(({ project }) => project.id)).toEqual(
      input.things.open.map(({ id }) => id).toSorted(),
    );
});

test("every issue has a key of its own, a reason and at least the choice to defer", () => {
  for (const { plan } of generated) {
    const keys = plan.issues.map(({ key }) => key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const { why, allowed } of plan.issues) {
      expect(why).not.toBe("");
      expect(allowed).toContain("defer");
    }
  }
});

test("no Goal and no note loses text that the other side does not get", () => {
  for (const { input, plan } of generated)
    for (const { project, record, recordChanges, note } of plan.projects) {
      const before = {
        note: input.things.open.find(({ id }) => id === project.id)!.notes,
        goal: record ? String(rowOf(input, record.id).Goal ?? "") : "",
      };
      const wasSynced = (side: "note" | "goal") =>
        input.lastSynced.some(
          (pair) =>
            pair.projectId === project.id &&
            pair.recordId === record?.id &&
            isSameText(pair[side], before[side]),
        );
      const goal = recordChanges.find(({ property }) => property === "notes");
      for (const [side, to] of [
        ["goal", goal?.to],
        ["note", note?.to],
      ] as const) {
        const old = before[side];
        if (to === undefined || !cleanText(old)) continue;
        expect(cleanText(to)).not.toBe("");
        const isKept = to
          .normalize("NFC")
          .includes(cleanText(old).normalize("NFC"));
        expect(isKept || wasSynced(side) || haveSameWords(old, to)).toBeTrue();
      }
    }
});

test("no plan replaces a UUID, and no record is given to two projects", () => {
  for (const { input, plan } of generated) {
    const given = [
      ...plan.projects
        .filter(({ decision }) => WRITTEN.includes(decision))
        .map(({ project, record }) => ({ id: record!.id, for: project.id })),
      ...plan.newThingsProjects.map(({ record }) => ({
        id: record.id,
        for: "",
      })),
    ];
    expect(new Set(given.map(({ id }) => id)).size).toBe(given.length);
    for (const { id, for: projectId } of given) {
      const uuid = String(rowOf(input, id)["Things UUID"] ?? "").trim();
      expect(["", projectId]).toContain(uuid);
    }
  }
});

test("a closed record is never written, and only a new record gets a Status", () => {
  for (const { input, plan } of generated)
    for (const { decision, record, recordChanges } of plan.projects) {
      const statuses = recordChanges.filter(
        ({ property }) => property === "status",
      );
      expect(statuses.map(({ to }) => to)).toEqual(
        decision === "create" ? ["Potential Projects"] : [],
      );
      const status = record && String(rowOf(input, record.id).Status);
      if (/^(Completed|Canceled|On Hold)/.test(status ?? ""))
        expect(recordChanges).toEqual([]);
    }
});
