export type ThingsProject = {
  id: string;
  title: string;
  status: "open" | "completed" | "canceled";
  when?: "anytime" | "someday";
  notes?: string;
  area?: AreaName;
  tags?: TagName[];
  completionDate?: string;
  repeats?: boolean;
  roundOf?: string;
  createdOn?: string;
  trashed?: boolean;
};

export type NocoRecord = {
  "Project Name": string;
  Goal?: string;
  Area?: string;
  Status: string;
  "Things UUID"?: string;
};

export type ExpectedResult =
  | "update"
  | "create record"
  | "create project"
  | "raise an issue"
  | "leave alone";

export type Scenario = {
  name: string;
  things: ThingsProject[];
  records: NocoRecord[];
  expected: ExpectedResult;
  alsoRaises?: string[];
};

export type ThingsCase = {
  name: string;
  project: ThingsProject;
};

type AreaName = keyof typeof AREAS;
type TagName = keyof typeof TAGS;

export const AREAS = {
  Personal: "Ar3aPersonaLxYzQwErTyU",
  Authoring: "Ar3aAuthoringXyZqWeRtY",
};

export const TAGS = {
  "Potential Projects": "TagPotentiaLxYzQwErTyU",
  Backlog: "TagBackLogxYzQwErTyUpA",
  "On Deck": "TagonDeckxYzQwErTyUpAs",
  "2) Stones": "TagStonesxYzQwErTyUpAs",
  Outdoors: "TagoutdoorsYzQwErTyUpA",
};

export const SCENARIOS: Scenario[] = [
  {
    name: "exact match",
    things: [
      {
        id: "ScnExactMatchqWeRtYuP1",
        title: "Build a cedar birdhouse",
        status: "open",
        when: "anytime",
        notes: "Six boards and a tin roof.",
        area: "Personal",
        tags: ["Backlog", "Outdoors"],
      },
    ],
    records: [
      {
        "Project Name": "Build a cedar birdhouse",
        Goal: "Six boards.",
        Area: "Personal",
        Status: "Backlog",
      },
    ],
    expected: "update",
    alsoRaises: ["notes_merged"],
  },
  {
    name: "renamed project",
    things: [
      {
        id: "ScnRenamedqWeRtYuPaSd2",
        title: "Write the lighthouse field guide",
        status: "open",
        when: "anytime",
        notes: "Twelve short chapters.",
        area: "Authoring",
        tags: ["On Deck"],
      },
    ],
    records: [
      {
        "Project Name": "Lighthouse notes",
        Goal: "Twelve short chapters.",
        Area: "Authoring",
        Status: "On Deck",
        "Things UUID": "ScnRenamedqWeRtYuPaSd2",
      },
    ],
    expected: "update",
  },
  {
    name: "two projects with the same title",
    things: [
      {
        id: "ScnSameTitLeqWeRtYuPa3",
        title: "Sort the seed box",
        status: "open",
        when: "anytime",
        area: "Personal",
      },
      {
        id: "ScnSameTitLeqWeRtYuPa4",
        title: "Sort the seed box",
        status: "open",
        when: "anytime",
        area: "Authoring",
      },
    ],
    records: [
      {
        "Project Name": "Sort the seed box",
        Area: "Personal",
        Status: "Potential Projects",
      },
    ],
    expected: "raise an issue",
  },
  {
    name: "record without a Things project",
    things: [],
    records: [
      {
        "Project Name": "Design a paper lantern",
        Goal: "Rice paper and bamboo.",
        Area: "Personal",
        Status: "Potential Projects",
      },
    ],
    expected: "create project",
  },
];

export const THINGS_CASES: ThingsCase[] = [
  {
    name: "in Someday",
    project: {
      id: "CaseSomedayqWeRtYuPaS1",
      title: "Learn to juggle",
      status: "open",
      when: "someday",
      area: "Personal",
    },
  },
  {
    name: "repeating",
    project: {
      id: "CaseRepeatingqWeRtYuP2",
      title: "Water the ferns",
      status: "open",
      area: "Personal",
      repeats: true,
    },
  },
  {
    name: "completed",
    project: {
      id: "CaseCompLetedqWeRtYuP3",
      title: "Paint the garden gate",
      status: "completed",
      when: "anytime",
      notes: "Two coats of green.",
      area: "Personal",
      tags: ["Outdoors"],
      completionDate: "2026-05-04T15:30:00Z",
    },
  },
  {
    name: "canceled",
    project: {
      id: "CaseCanceLedqWeRtYuPa4",
      title: "Restore the rowing boat",
      status: "canceled",
      when: "anytime",
      area: "Personal",
      completionDate: "2026-06-11T09:00:00Z",
    },
  },
  {
    name: "trashed",
    project: {
      id: "CaseTrashedqWeRtYuPaS5",
      title: "Collect bottle caps",
      status: "open",
      when: "anytime",
      area: "Personal",
      trashed: true,
    },
  },
  {
    name: "title with awkward characters",
    project: {
      id: "CaseAwkwardqWeRtYuPaS6",
      title: 'Soup | stew, and "other" broths',
      status: "open",
      when: "anytime",
      area: "Authoring",
    },
  },
  {
    name: "notes with several lines and an emoji",
    project: {
      id: "CaseNotesqWeRtYuPaSdF7",
      title: "Plan the kite festival",
      status: "open",
      when: "anytime",
      notes: "Bring string.\nCheck the wind.\n\n🪁 Fly the red one first.",
      area: "Personal",
    },
  },
  {
    name: "two status tags",
    project: {
      id: "CaseTwoTagsqWeRtYuPaS8",
      title: "Map the old orchard",
      status: "open",
      when: "anytime",
      area: "Personal",
      tags: ["Backlog", "2) Stones"],
    },
  },
  {
    name: "no area",
    project: {
      id: "CaseNoAreaqWeRtYuPaSd9",
      title: "Fold a thousand paper cranes",
      status: "open",
      when: "anytime",
    },
  },
];

const ROUND = {
  title: "Oil the garden gate",
  status: "open",
  when: "anytime",
  area: "Personal",
  roundOf: "RndTempLateqWeRtYuPaS1",
} as const;
const TEMPLATE: ThingsProject = {
  id: ROUND.roundOf,
  title: ROUND.title,
  status: "open",
  area: "Personal",
  repeats: true,
};
const MARCH: ThingsProject = {
  ...ROUND,
  id: "RndMarchqWeRtYuPaSdFg2",
  status: "completed",
  notes: "Two drops.",
  createdOn: "2026-03-01T06:00:00Z",
  completionDate: "2026-03-09T10:00:00Z",
};
const APRIL: ThingsProject = {
  ...ROUND,
  id: "RndApriLqWeRtYuPaSdFg3",
  notes: "Three drops.",
  createdOn: "2026-04-01T06:00:00Z",
};
const RECORD_OF_MARCH: NocoRecord = {
  "Project Name": ROUND.title,
  Goal: MARCH.notes,
  Area: "Personal",
  Status: "Completed: 2026",
  "Things UUID": MARCH.id,
};

export const ROUND_SCENARIOS: (Scenario & { status: string | null })[] = [
  {
    name: "a round without a record",
    things: [TEMPLATE, APRIL],
    records: [],
    expected: "create record",
    status: "Potential Projects",
  },
  {
    name: "a new round after a completed one",
    things: [TEMPLATE, MARCH, APRIL],
    records: [RECORD_OF_MARCH],
    expected: "update",
    status: "On Deck",
  },
  {
    name: "a new round of a repeating project that is gone",
    things: [MARCH, APRIL],
    records: [RECORD_OF_MARCH],
    expected: "update",
    status: "On Deck",
  },
  {
    name: "a new round of a repeating project in the Trash",
    things: [{ ...TEMPLATE, trashed: true }, MARCH, APRIL],
    records: [RECORD_OF_MARCH],
    expected: "update",
    status: "On Deck",
  },
  {
    name: "two open rounds",
    things: [
      TEMPLATE,
      { ...MARCH, status: "open", completionDate: undefined },
      APRIL,
    ],
    records: [{ ...RECORD_OF_MARCH, Status: "2) Stones" }],
    expected: "update",
    status: "2) Stones",
  },
  {
    name: "a completed round and no new one",
    things: [TEMPLATE, MARCH],
    records: [{ ...RECORD_OF_MARCH, Status: "On Deck" }],
    expected: "update",
    status: "Completed: 2026",
  },
  {
    name: "a canceled round and no new one",
    things: [TEMPLATE, { ...MARCH, status: "canceled" }],
    records: [{ ...RECORD_OF_MARCH, Status: "On Deck" }],
    expected: "leave alone",
    status: "On Deck",
  },
  {
    name: "a deleted round and the one before it",
    things: [TEMPLATE, MARCH, { ...APRIL, trashed: true }],
    records: [
      { ...RECORD_OF_MARCH, Status: "On Deck", "Things UUID": APRIL.id },
    ],
    expected: "update",
    status: "Completed: 2026",
  },
  {
    name: "a closed record that was never linked",
    things: [TEMPLATE, MARCH, APRIL],
    records: [{ ...RECORD_OF_MARCH, "Things UUID": undefined }],
    expected: "update",
    alsoRaises: ["notes_merged"],
    status: "On Deck",
  },
];

export function listedProjects(): ThingsProject[] {
  return [
    ...SCENARIOS.flatMap(({ things }) => things),
    ...THINGS_CASES.map(({ project }) => project),
  ];
}

export function listedRecords(): NocoRecord[] {
  return SCENARIOS.flatMap(({ records }) => records);
}
