import type { KnownRound, PlanningInput } from "../../src/planning/input.ts";
import type { RoundOf } from "../../src/things/projects.ts";
import { generateInput, type Random } from "./generate.ts";

const TEMPLATES = ["Tone", "Ttwo"];
const FAMILY_TITLES = ["Garden shed", "Learn to juggle"];

export function generateRounds(random: Random): PlanningInput {
  const input = generateInput(random);
  const { things } = input;
  let made = 0;
  const pickRound = (): { template: number; round: RoundOf } | undefined => {
    if (random() < 0.3) return undefined;
    const template = Math.floor(random() * TEMPLATES.length);
    const day = String(1 + Math.floor(random() * 28)).padStart(2, "0");
    const second = String(made++).padStart(2, "0");
    return {
      template,
      round: {
        of: TEMPLATES[template]!,
        createdAt: `2026-03-${day}T06:00:${second}.000Z`,
      },
    };
  };
  const asRound = <T extends { title: string | null }>(item: T): T => {
    const picked = pickRound();
    if (!picked) return item;
    const title = random() < 0.8 ? FAMILY_TITLES[picked.template]! : item.title;
    const notes =
      "state" in item && random() < 0.5 ? { notes: "Six boards." } : {};
    return { ...item, ...notes, title, round: picked.round };
  };
  const withRounds = {
    ...input,
    things: {
      ...things,
      open: things.open.map(asRound),
      closed: things.closed.map(asRound),
      setAside: things.setAside.map((item) =>
        item.reason === "trashed" ? asRound(item) : item,
      ),
    },
    records: input.records.map((row) => {
      const template = Math.floor(random() * 5);
      return template < TEMPLATES.length
        ? { ...row, "Project Name": FAMILY_TITLES[template] }
        : row;
    }),
  };
  return { ...withRounds, knownRounds: rememberSome(withRounds, random) };
}

function rememberSome(
  { things, records }: PlanningInput,
  random: Random,
): KnownRound[] {
  const pick = <T>(items: readonly T[]): T =>
    items[Math.floor(random() * items.length)]!;
  const all = [...things.open, ...things.closed, ...things.setAside];
  const statuses = records.map(
    ({ Status }) => (Status ?? null) as string | null,
  );
  return records.flatMap((row): KnownRound[] => {
    const at = all.find(({ id }) => id === row["Things UUID"]);
    if (!at?.round || random() < 0.3) return [];
    const { of } = at.round;
    const others = all.filter(
      ({ id, round }) => round?.of === of && id !== at.id,
    );
    const closed = things.closed.find(({ id }) => id === at.id);
    const isEnd = closed?.state === "completed" && random() < 0.7;
    const status =
      random() < 0.7 ? statuses[records.indexOf(row)]! : pick(statuses);
    const from = isEnd && random() < 0.5 ? at : pick([...others, { id: "" }]);
    return [
      {
        projectId: at.id,
        repeating: of,
        recordId: row.Id as number,
        end: isEnd ? pick(["written", "unclear"] as const) : null,
        endedAt: isEnd ? pick([closed.closedOn, "2020-01-01"]) : null,
        move: {
          before: { projectId: from.id, status: pick(statuses) },
          status,
        },
      },
    ];
  });
}
