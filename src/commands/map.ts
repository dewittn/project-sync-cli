import { Failure } from "../failure.ts";
import { RequestError } from "../nocodb/request-error.ts";
import type { Table } from "../nocodb/table.ts";
import { confirm, Prompter } from "../prompts/prompter.ts";
import { checkMappedFields, type Session } from "../session.ts";
import {
  type Config,
  type FieldMappings,
  loadConfig,
  saveConfig,
} from "../settings/config.ts";
import type { Command } from "./command.ts";
import {
  isValidMapping,
  renderListing,
  THINGS_PROPERTIES,
} from "./map-listing.ts";

const COMMON_FIELDS: Record<string, string[]> = {
  title: ["Title", "Project Name", "project_name"],
  id: ["Things UUID", "things_uuid", "UUID"],
  notes: ["Goal", "goal", "Notes", "notes", "Description"],
  area: ["Area", "area"],
  status: ["Status", "status"],
};

const HELP = `Usage: prjsync map [options]

Without options, asks which Things property each field of the table maps to.

  -l, --list             Show the field mappings as a diagram
  -a, --add <mapping>    Add a mapping, written as nocodb_field:things_property
  -r, --remove <field>   Remove a mapping
  --reset                Remove every mapping
  --auto                 Map the common field names that the table has
  --clean                Remove mappings to a Things property that does not exist

Things properties: ${THINGS_PROPERTIES.join(", ")}

A new mapping replaces the one that its Things property already had.`;

export const mapCommand: Command = {
  summary: "Choose which Things property goes to which NocoDB field",
  help: HELP,
  options: {
    list: { type: "boolean", short: "l" },
    add: { type: "string", short: "a" },
    remove: { type: "string", short: "r" },
    reset: { type: "boolean" },
    auto: { type: "boolean" },
    clean: { type: "boolean" },
  },
  async run(session, { list, add, remove, reset, auto, clean }) {
    const config = await loadConfig(session.home);
    if (list) return showListing(session, config);
    if (reset) return resetMappings(session, config);
    if (add !== undefined) return addMapping(session, config, String(add));
    if (remove !== undefined)
      return removeMapping(session, config, String(remove));
    if (auto) return generateMappings(session, config);
    if (clean) return cleanMappings(session, config);
    return askForMappings(session, config);
  },
};

async function showListing(session: Session, config: Config): Promise<void> {
  const mappings = config.fieldMappings;
  const table = await openTableIfPossible(session, config);
  if (table) checkMappedFields(table, config);
  for (const [field, property] of Object.entries(mappings).filter(
    (mapping) => !isValidMapping(mapping),
  ))
    await session.report.logWarning(
      `The mapping of "${field}" to "${property}" stops every sync, because Things has no such property.`,
    );
  session.report.result(renderListing(mappings, table?.fields));
}

async function openTableIfPossible(
  session: Session,
  config: Config,
): Promise<Table | undefined> {
  const settings = session.resolve(config);
  if (!settings.nocodbUrl || !settings.nocodbToken || !settings.tableId)
    return undefined;
  try {
    return await session.openTable(settings);
  } catch (error) {
    if (!(error instanceof RequestError)) throw error;
    await session.report.warn(
      `The table's fields could not be read. ${error.message}`,
      error.details,
    );
    return undefined;
  }
}

async function saveMappings(
  session: Session,
  config: Config,
  fieldMappings: FieldMappings,
  message: string,
): Promise<void> {
  const changed = { ...config, fieldMappings };
  await saveConfig(session.home, changed);
  session.report.result(message);
  try {
    await showListing(session, changed);
  } catch (error) {
    if (!(error instanceof Failure)) throw error;
    await session.report.warn(
      `The change is saved. ${error.message}`,
      error.details,
    );
  }
}

async function addMapping(
  session: Session,
  config: Config,
  mapping: string,
): Promise<void> {
  const [field, property] = mapping.split(":");
  if (!field || !property)
    throw new Failure(
      "A mapping must look like --add 'nocodb_field:things_property'.",
    );
  if (!THINGS_PROPERTIES.includes(property))
    throw new Failure(
      `Things has no property "${property}". It must be one of: ${THINGS_PROPERTIES.join(", ")}.`,
    );
  const table = await session.openTable(session.resolve(config));
  if (!table.fields.includes(field))
    throw new Failure(`The table "${table.title}" has no field "${field}".`);
  await saveMappings(
    session,
    config,
    await replaceMapping(session, config.fieldMappings, field, property),
    `✓ Added mapping: Things.${property} → NocoDB.${field}`,
  );
}

async function replaceMapping(
  session: Session,
  mappings: FieldMappings,
  field: string,
  property: string,
): Promise<FieldMappings> {
  const replaced = Object.keys(mappings).find(
    (name) => mappings[name] === property && name !== field,
  );
  if (replaced !== undefined)
    await session.report.warn(
      `Things.${property} was mapped to "${replaced}" and now goes to "${field}".`,
    );
  const kept = Object.entries(mappings).filter(([name]) => name !== replaced);
  return { ...Object.fromEntries(kept), [field]: property };
}

async function removeMapping(
  session: Session,
  config: Config,
  field: string,
): Promise<void> {
  if (!Object.hasOwn(config.fieldMappings, field))
    throw new Failure(`The config has no mapping for the field "${field}".`);
  const kept = Object.entries(config.fieldMappings).filter(
    ([name]) => name !== field,
  );
  await saveMappings(
    session,
    config,
    Object.fromEntries(kept),
    `✓ Removed mapping for: ${field}`,
  );
}

async function resetMappings(session: Session, config: Config): Promise<void> {
  if (!(await confirm("Reset all field mappings?")))
    return session.report.result("Reset cancelled.");
  await saveMappings(session, config, {}, "✓ Field mappings reset");
}

async function generateMappings(
  session: Session,
  config: Config,
): Promise<void> {
  const { fields } = await session.openTable(session.resolve(config));
  const found = Object.entries(COMMON_FIELDS).flatMap(([property, names]) => {
    const field = names.find((name) => fields.includes(name));
    return field === undefined ? [] : [[field, property]];
  });
  await saveMappings(
    session,
    config,
    Object.fromEntries(found) as FieldMappings,
    "✓ Project field mappings generated",
  );
}

async function cleanMappings(session: Session, config: Config): Promise<void> {
  const mappings = Object.entries(config.fieldMappings);
  const valid = mappings.filter(isValidMapping);
  const removed = mappings.length - valid.length;
  if (!removed) return session.report.result("✓ No invalid mappings found");
  await saveMappings(
    session,
    config,
    Object.fromEntries(valid),
    `✓ Removed ${removed} invalid mapping(s)`,
  );
}

async function askForMappings(session: Session, config: Config): Promise<void> {
  const { fields } = await session.openTable(session.resolve(config));
  const mappings = await askForEach(session, fields, config.fieldMappings);
  await saveMappings(
    session,
    config,
    mappings,
    "✓ Project field mappings saved",
  );
}

async function askForEach(
  session: Session,
  fields: string[],
  current: FieldMappings,
): Promise<FieldMappings> {
  let mappings = current;
  using prompter = new Prompter();
  prompter.say(
    `Map Things properties to the table's fields. Press Enter to keep or skip a field.\nThings properties: ${THINGS_PROPERTIES.join(", ")}\n`,
  );
  for (const field of fields.toSorted()) {
    const hint = mappings[field] ? ` (current: ${mappings[field]})` : "";
    const property = await prompter.ask(
      `Which Things property should NocoDB field '${field}' map to?${hint}:`,
    );
    if (!property) continue;
    if (!THINGS_PROPERTIES.includes(property)) {
      await session.report.warn(
        `Things has no property "${property}", so "${field}" is left as it was.`,
      );
      continue;
    }
    mappings = await replaceMapping(session, mappings, field, property);
  }
  return mappings;
}
