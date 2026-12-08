import { Errors } from "./app-error";

export interface CursorPosition {
  at: Date;
  id: string;
}

/** Opaque keyset cursor over (timestamp DESC, id DESC). */
export function encodeCursor(position: CursorPosition): string {
  return Buffer.from(JSON.stringify([position.at.toISOString(), position.id])).toString("base64url");
}

export function decodeCursor(cursor: string | undefined): CursorPosition | undefined {
  if (cursor === undefined) return undefined;
  try {
    if (cursor.length > 512) throw Error();
    const value = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    if (!Array.isArray(value) || value.length !== 2) throw Error();
    const [at, id] = value;
    const date = new Date(at);
    if (typeof at !== "string" || Number.isNaN(date.getTime()) || typeof id !== "string" || id.length > 128)
      throw Error();
    return { at: date, id };
  } catch {
    throw Errors.invalidCursor();
  }
}

/** Mongo filter for rows strictly after the cursor in (field DESC, id DESC) order. */
export function afterCursor(field: string, cursor: CursorPosition | undefined): Record<string, unknown> {
  if (!cursor) return {};
  return {
    $or: [{ [field]: { $lt: cursor.at } }, { [field]: cursor.at, id: { $lt: cursor.id } }],
  };
}

export function page<T>(rows: T[], limit: number, position: (row: T) => CursorPosition) {
  const items = rows.slice(0, limit);
  const nextCursor = rows.length > limit && items.length ? encodeCursor(position(items[items.length - 1])) : null;
  return { items, nextCursor };
}
