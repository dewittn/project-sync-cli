export type OpenProject = {
  id: string;
  title: string;
  notes: string;
  area: string | null;
  tags: string[];
};

export type ClosedProject = OpenProject & {
  state: "completed" | "canceled";
  closedOn: string;
};

export type SetAsideProject = {
  id: string;
  title: string;
  reason: "repeating" | "trashed";
};

export type ThingsProjects = {
  open: OpenProject[];
  closed: ClosedProject[];
  setAside: SetAsideProject[];
  areas: string[];
};
