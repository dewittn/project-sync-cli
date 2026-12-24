import { expect, test } from "bun:test";
import { findAllItems, type ThingsItem } from "../things/find-items-client.ts";
import { withFakeThings } from "../things/test-support.ts";
import {
  AREAS,
  listedProjects,
  SCENARIOS,
  THINGS_CASES,
  type ThingsProject,
} from "./scenarios.ts";

const THINGS_ID = /^[1-9A-HJ-NP-Za-km-z]{21,22}$/;

function fromItem({ id, attributes }: ThingsItem): Partial<ThingsProject> {
  const area = Object.entries(AREAS).find(
    ([, areaId]) => areaId === attributes["area-id"],
  )?.[0];
  const status = attributes.completed
    ? "completed"
    : attributes.canceled
      ? "canceled"
      : "open";
  return {
    id,
    title: attributes.title as string,
    status,
    when: attributes.when as ThingsProject["when"],
    notes: attributes.notes as string,
    area: area as ThingsProject["area"],
    tags: attributes.tags as ThingsProject["tags"],
    completionDate: attributes["completion-date"] as string,
    repeats: attributes.repeat ? true : undefined,
    trashed: attributes.trashed as boolean,
  };
}

test("the list holds the four first scenarios with their expected results", () => {
  expect(
    SCENARIOS.map(({ name, things, records, expected }) => [
      name,
      things.length,
      records.length,
      expected,
    ]),
  ).toEqual([
    ["exact match", 1, 1, "update"],
    ["renamed project", 1, 1, "update"],
    ["two projects with the same title", 2, 1, "raise an issue"],
    ["record without a Things project", 0, 1, "create project"],
  ]);
});

test("the fake Things server holds exactly the listed projects", async () => {
  await withFakeThings({}, async ({ session }) => {
    const items = await findAllItems(session, {
      types: ["project"],
      status: ["open", "completed", "canceled"],
    });
    expect(items.map(fromItem)).toEqual(listedProjects());
  });
});

test("each scenario's record fits its projects the way its name says", () => {
  const [exact, renamed, sameTitle, unlinked] = SCENARIOS.map(
    ({ things, records }) => ({
      titles: things.map(({ title }) => title),
      ids: things.map(({ id }) => id),
      record: records[0]!,
    }),
  );
  expect(exact!.record["Project Name"]).toBe(exact!.titles[0]!);
  expect(exact!.record).not.toHaveProperty("Things UUID");

  expect(renamed!.record["Things UUID"]).toBe(renamed!.ids[0]);
  expect(renamed!.titles).not.toContain(renamed!.record["Project Name"]);

  const { record, titles } = sameTitle!;
  expect(titles).toEqual([record["Project Name"], record["Project Name"]]);
  expect(record).not.toHaveProperty("Things UUID");

  expect(unlinked!.record.Status).toBe("Potential Projects");
  expect(unlinked!.record).not.toHaveProperty("Things UUID");
  const allTitles = listedProjects().map(({ title }) => title);
  expect(allTitles).not.toContain(unlinked!.record["Project Name"]);
});

test.each<[string, (project: ThingsProject) => unknown]>([
  [
    "ordinary open",
    ({ status, when, repeats, trashed }) =>
      status === "open" && when === "anytime" && !repeats && !trashed,
  ],
  ["in Someday", ({ when }) => when === "someday"],
  ["repeating", ({ repeats }) => repeats],
  ["completed", ({ status }) => status === "completed"],
  ["canceled", ({ status }) => status === "canceled"],
  ["trashed", ({ trashed }) => trashed],
  [
    "awkward title",
    ({ title }) => ["|", ",", '"'].every((mark) => title.includes(mark)),
  ],
  [
    "long notes with an emoji",
    ({ notes }) =>
      notes?.includes("\n") && /\p{Extended_Pictographic}/u.test(notes),
  ],
  [
    "two status tags",
    ({ tags }) => tags?.includes("Backlog") && tags.includes("2) Stones"),
  ],
  ["no area", ({ area }) => !area],
  [
    "same title",
    ({ id, title }) =>
      listedProjects().some(
        (other) => other.title === title && other.id !== id,
      ),
  ],
])("the list has a project that is: %s", (_, isCase) => {
  expect(listedProjects().filter(isCase)).not.toBeEmpty();
});

test("ids look like Things ids and are used once", () => {
  const ids = [
    ...listedProjects().map(({ id }) => id),
    ...Object.values(AREAS),
  ];
  ids.forEach((id) => expect(id).toMatch(THINGS_ID));
  expect(new Set(ids).size).toBe(ids.length);
  expect(THINGS_CASES).not.toBeEmpty();
});
