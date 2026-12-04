import type { ConnectorId, ConnectorPlan, FilterKey, Filters, ParityClause } from "./types";

export const EMPTY_FILTERS: Filters = {
  title: "",
  location: "",
  department: "",
  postedWithinDays: null,
  remote: "any",
  compFloor: null,
  visa: "any",
};

const LABELS: Record<FilterKey, string> = {
  title: "Title",
  location: "Location",
  postedWithinDays: "Posted within",
  remote: "Remote",
  department: "Department",
  compFloor: "Pay floor",
  visa: "Visa sponsorship",
};

type ClauseCopy = Record<FilterKey, Pick<ParityClause, "parity" | "detail">>;

const GREENHOUSE_COPY: ClauseCopy = {
  title: {
    parity: "approximate",
    detail:
      "The board list has no search parameter. The app downloads the board and keeps titles that contain your words.",
  },
  location: {
    parity: "approximate",
    detail: "Matched against the location text. The board has no mile radius.",
  },
  postedWithinDays: {
    parity: "exact",
    detail:
      "Uses the date Greenhouse first published the post. A row with no publish date is left out. An edit does not refresh this date.",
  },
  remote: {
    parity: "approximate",
    detail:
      "Reads the words remote and hybrid in the location name. Hybrid does not count as remote.",
  },
  department: {
    parity: "dropped",
    detail:
      "The board list has no department. The job detail endpoint does, and this connector does not call it once per role.",
  },
  compFloor: {
    parity: "dropped",
    detail:
      "The public board list has no pay field. Those rows stay in the results and are marked pay unchecked.",
  },
  visa: {
    parity: "dropped",
    detail:
      "The public board list has no sponsorship field. Those rows stay in the results and are marked visa unchecked.",
  },
};

const MANUAL_COPY: ClauseCopy = {
  title: {
    parity: "exact",
    detail: "Case-insensitive substring on the title you entered.",
  },
  location: {
    parity: "exact",
    detail: "Case-insensitive substring on the location you entered.",
  },
  postedWithinDays: {
    parity: "approximate",
    detail: "Uses the posted date you typed. A manual role with no date is left out.",
  },
  remote: {
    parity: "exact",
    detail: "Matches the remote field you set.",
  },
  department: {
    parity: "exact",
    detail: "Matches the full department name you entered, ignoring case.",
  },
  compFloor: {
    parity: "exact",
    detail: "Compares the yearly pay floor you entered. A manual role with no pay number is left out.",
  },
  visa: {
    parity: "exact",
    detail: "Matches the sponsorship field you set. Unknown is left out.",
  },
};

function activeKeys(filters: Filters): FilterKey[] {
  const keys: FilterKey[] = [];
  if (filters.title.trim()) keys.push("title");
  if (filters.location.trim()) keys.push("location");
  if (filters.postedWithinDays != null && filters.postedWithinDays > 0) keys.push("postedWithinDays");
  if (filters.remote !== "any") keys.push("remote");
  if (filters.department.trim()) keys.push("department");
  if (filters.compFloor != null && filters.compFloor > 0) keys.push("compFloor");
  if (filters.visa !== "any") keys.push("visa");
  return keys;
}

function clausesFor(copy: ClauseCopy, keys: FilterKey[]): ParityClause[] {
  return keys.map((filter) => ({
    filter,
    label: LABELS[filter],
    parity: copy[filter].parity,
    detail: copy[filter].detail,
  }));
}

export function buildPlan(
  filters: Filters,
  connectors: { id: ConnectorId; enabled: boolean }[],
  boardCount: number,
): ConnectorPlan[] {
  const keys = activeKeys(filters);
  const manualOn = connectors.find((item) => item.id === "manual")?.enabled ?? false;
  const greenhouseOn = connectors.find((item) => item.id === "greenhouse")?.enabled ?? false;
  const idle = keys.length === 0;

  const manualNote = !manualOn
    ? "Off. Roles that exist only as manual records are hidden."
    : idle
      ? "On. No filters yet, so every manual role stays in the list."
      : "On. Filters run against the fields you typed.";

  let greenhouseNote: string;
  if (!greenhouseOn) {
    greenhouseNote = "Off. Roles that exist only on a Greenhouse board are hidden.";
  } else if (boardCount === 0) {
    greenhouseNote = "On, and no board slug is saved, so a run has nothing to fetch.";
  } else if (idle) {
    greenhouseNote = "On. A run downloads each saved board and lists every role it still publishes.";
  } else {
    greenhouseNote = "On. A run downloads each saved board, then applies the filters below.";
  }

  return [
    {
      connectorId: "manual",
      label: "Manual",
      enabled: manualOn,
      clauses: clausesFor(MANUAL_COPY, keys),
      note: manualNote,
    },
    {
      connectorId: "greenhouse",
      label: "Greenhouse",
      enabled: greenhouseOn,
      clauses: clausesFor(GREENHOUSE_COPY, keys),
      note: greenhouseNote,
    },
  ];
}
