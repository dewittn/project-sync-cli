import { styleText } from "node:util";
import { REQUIRED } from "../planning/mapping.ts";
import type { FieldMappings } from "../settings/config.ts";

const RULE = "─".repeat(70);
const LABELS: Record<string, string> = {
  title: "title (Project Title)",
  id: "id (UUID)",
  notes: "notes",
  area: "area",
  status: "status",
};
const ARROWS: Record<string, string> = {
  title: "────→",
  id: "────→",
  notes: "←───→",
  area: "────→",
  status: "←────",
};

export const THINGS_PROPERTIES = Object.keys(LABELS);

type Group = { property: string; fields: string[] };

export function isValidMapping([, property]: [string, string]): boolean {
  return THINGS_PROPERTIES.includes(property);
}

export function renderListing(
  mappings: FieldMappings,
  tableFields: string[] = [],
): string {
  const active = Object.fromEntries(
    Object.entries(mappings).filter(isValidMapping),
  );
  const invalid = Object.entries(mappings).filter(
    (mapping) => !isValidMapping(mapping),
  );
  const groups = THINGS_PROPERTIES.map((property) => ({
    property,
    fields: Object.keys(active).filter((field) => active[field] === property),
  }));
  return [
    "",
    styleText("bold", "🗺️  Project Field Mapping"),
    RULE,
    "",
    ...renderDiagram(groups),
    "",
    RULE,
    ...renderActive(groups),
    ...renderMissing(groups),
    ...renderInvalid(invalid),
    ...renderTableFields(Object.keys(active), tableFields),
    "",
    styleText("bold", "ℹ️  Sync direction"),
    "  title, id and area go from Things to NocoDB, status from NocoDB to Things.",
    "  notes go both ways: an edit on one side goes to the other, and edits on both are merged.",
  ].join("\n");
}

function renderDiagram(groups: Group[]): string[] {
  const rows = groups.flatMap(({ property, fields }) => {
    const [first = styleText("yellow", "(not mapped)"), ...others] = fields;
    const label = LABELS[property]!.padEnd(16);
    return [
      `  │ ${label} │ ${ARROWS[property]} │ ${first.padEnd(16)} │`,
      ...others.map(
        (field) =>
          `  │${" ".repeat(18)}│ ${ARROWS[property]} │ ${field.padEnd(16)} │`,
      ),
    ];
  });
  return [
    styleText("bold", "  Things Project Field    →    NocoDB Table Field"),
    "  ┌──────────────────┐        ┌──────────────────┐",
    ...rows,
    "  └──────────────────┘        └──────────────────┘",
  ];
}

function renderActive(groups: Group[]): string[] {
  const rows = groups.flatMap(({ property, fields }) => {
    const label = property === "title" ? LABELS.title! : property;
    return fields.map(
      (field) =>
        `  Things.${label.padEnd(20)} ${ARROWS[property]} NocoDB.${field}`,
    );
  });
  return ["", styleText("bold", "Active Mappings:"), ...rows];
}

function renderMissing(groups: Group[]): string[] {
  const problems = groups.flatMap(({ property, fields }) => {
    if (fields.length > 1)
      return [
        `  ${property} is mapped to ${fields.length} fields. Remove all but one with 'prjsync map --remove <field>'.`,
      ];
    if (fields.length || !REQUIRED.some((name) => name === property)) return [];
    return [
      `  ${property} is not mapped. Add it with 'prjsync map --add <field>:${property}'.`,
    ];
  });
  if (!problems.length) return [];
  return [
    "",
    styleText("bold", "⚠️  No sync runs until this is corrected:"),
    ...problems,
  ];
}

function renderInvalid(invalid: [string, string][]): string[] {
  if (!invalid.length) return [];
  return [
    "",
    styleText("bold", "⚠️  Invalid Mappings (they stop every sync):"),
    styleText(
      "yellow",
      "  The following mappings use invalid Things properties. No sync runs until they are removed:",
    ),
    ...invalid.map(
      ([field, property]) =>
        `  Things.${styleText("red", property.padEnd(10))} → NocoDB.${field.padEnd(20)} ${styleText("red", "(invalid)")}`,
    ),
    "",
    styleText(
      "yellow",
      `  Valid Things properties: ${THINGS_PROPERTIES.join(", ")}`,
    ),
    styleText(
      "yellow",
      "  Use 'prjsync map --remove <field>' to remove invalid mappings.",
    ),
  ];
}

function renderTableFields(mapped: string[], tableFields: string[]): string[] {
  if (!tableFields.length) return [];
  const unmapped = tableFields.filter((field) => !mapped.includes(field));
  const lines = [
    "",
    styleText("bold", "📋 Available NocoDB Table Fields:"),
    "  The following fields are available in your NocoDB table for mapping:",
    "",
    "  Currently mapped:",
    ...mapped.toSorted().map((field) => `    • ${field} ✓`),
  ];
  if (!unmapped.length) return lines;
  return [
    ...lines,
    "",
    "  Available but not mapped:",
    ...unmapped.toSorted().map((field) => `    • ${field}`),
    "",
    '  Tip: Use "prjsync map --add <field>:<property>" to add mappings',
  ];
}
