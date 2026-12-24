import { ThingsError } from "./errors.ts";
import type { ToolCaller } from "./mcp-session.ts";
import { isObject, isText, type JsonObject } from "./values.ts";

export type ThingsItem = {
  type: string;
  id: string;
  attributes: JsonObject;
};

export type FindItemsFilter = {
  types?: string[];
  status?: string[];
  ids?: string[];
};

export async function findAllItems(
  session: ToolCaller,
  filter: FindItemsFilter,
): Promise<ThingsItem[]> {
  const found = new Map<string, ThingsItem>();
  const seenCursors = new Set<string>();
  let page = await session.callTool("FindItems", filter);
  while (true) {
    for (const item of itemsOf(page)) {
      if (found.has(item.id))
        throw new ThingsError(
          `Things returned the ${item.type} ${item.id} twice in one read. Run the command again.`,
        );
      found.set(item.id, item);
    }
    const { nextCursor } = page;
    if (nextCursor === undefined) return [...found.values()];
    if (!isText(nextCursor) || seenCursors.has(nextCursor))
      throw new ThingsError(
        'An answer from Things has a "nextCursor" that leads nowhere.',
      );
    seenCursors.add(nextCursor);
    page = await session.callTool("FindItems", { cursor: nextCursor });
  }
}

function itemsOf({ items }: JsonObject): ThingsItem[] {
  if (!Array.isArray(items))
    throw new ThingsError('An answer from Things lacks the field "items".');
  return items.map(toItem);
}

function toItem(value: unknown): ThingsItem {
  const { type, id, attributes } = isObject(value) ? value : {};
  if (!isText(type)) throw lacks("An item", "type");
  if (!isText(id) || id === "") throw lacks(`A ${type}`, "id");
  if (!isObject(attributes)) throw lacks(`The ${type} ${id}`, "attributes");
  return { type, id, attributes };
}

export function lacks(owner: string, field: string): ThingsError {
  return new ThingsError(
    `${owner} in the answer from Things lacks the field "${field}".`,
  );
}
