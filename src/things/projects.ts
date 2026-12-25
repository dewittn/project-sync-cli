export type RoundOf = { of: string; createdAt: string; closedAt?: string };

export type OpenProject = {
  id: string;
  title: string;
  notes: string;
  area: string | null;
  tags: string[];
  round?: RoundOf;
};

export type ClosedProject = OpenProject & {
  state: "completed" | "canceled";
  closedOn: string;
};

export type SetAsideProject = {
  id: string;
  title: string;
  reason: "repeating" | "trashed";
  round?: RoundOf;
};

export type ThingsProjects = {
  open: OpenProject[];
  closed: ClosedProject[];
  setAside: SetAsideProject[];
  areas: string[];
};
