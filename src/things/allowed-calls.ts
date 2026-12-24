import { NotSentError } from "./errors.ts";
import { isObject, isText, isTextList, type JsonObject } from "./values.ts";

type Check = (value: unknown) => boolean;

export const NEW_PROJECT_ID = "prjsync-new-project";

const LISTS = ["anytime", "someday"];

const isFilledText: Check = (value) => isText(value) && value.trim() !== "";
const isList: Check = (value) => LISTS.includes(value as string);

const UPDATE_FIELDS: Record<string, Check> = {
  tags: isTextList,
  notes: isText,
};
const CREATE_FIELDS: Record<string, Check> = {
  title: isFilledText,
  notes: isText,
  "area-id": isFilledText,
  when: isList,
  tags: isTextList,
};

export function checkCall(tool: unknown, args: unknown): void {
  if (tool === "FindItems") return;
  if (tool !== "CreateOrUpdateItems")
    throw refused(`the tool ${String(tool)} is not one prjsync may use`);
  const { items, ...otherArguments } = objectOr(args, "the arguments");
  refuseOthers(otherArguments, "the argument");
  if (!Array.isArray(items) || items.length !== 1)
    throw refused("a call must hold exactly one project");
  checkItem(objectOr(items[0], "the item"));
}

function checkItem({
  type,
  operation,
  id,
  attributes,
  ...others
}: JsonObject): void {
  refuseOthers(others, "the item's field");
  if (type !== "project") throw refused("the item is not a project");
  const fields = objectOr(attributes, "the attributes");
  if (operation === "update") return checkUpdate(id, fields);
  if (operation === "create") return checkCreate(id, fields);
  throw refused("the operation is neither update nor create");
}

function checkUpdate(id: unknown, fields: JsonObject): void {
  if (!isFilledText(id)) throw refused("the project to update has no id");
  checkFields(fields, UPDATE_FIELDS);
  if (Object.keys(fields).length !== 1)
    throw refused("an update must set either the tags or the notes");
}

function checkCreate(id: unknown, fields: JsonObject): void {
  if (id !== undefined && id !== NEW_PROJECT_ID)
    throw refused("a new project may not be given an id of its own");
  checkFields(fields, CREATE_FIELDS);
  if (!("title" in fields)) throw refused("a new project needs a title");
}

function checkFields(fields: JsonObject, allowed: Record<string, Check>): void {
  for (const [name, value] of Object.entries(fields)) {
    if (!Object.hasOwn(allowed, name))
      throw refused(`the field "${name}" may not be set`);
    if (!allowed[name]!(value))
      throw refused(`the field "${name}" has a value it may not have`);
  }
}

function refuseOthers(others: JsonObject, kind: string): void {
  const [name] = Object.keys(others);
  if (name !== undefined) throw refused(`${kind} "${name}" is not allowed`);
}

function objectOr(value: unknown, name: string): JsonObject {
  if (isObject(value)) return value;
  throw refused(`${name} must be an object`);
}

function refused(reason: string): NotSentError {
  return new NotSentError(
    `prjsync refused a call to Things: ${reason}. Nothing was sent.`,
  );
}
