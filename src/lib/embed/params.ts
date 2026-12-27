import { normaliseParentOrigin } from "./protocol";

export interface EmbedContext {
  embed: boolean;
  parentOrigin: string | null;
  /** Query string to carry embed mode to the next page ("" when not embedded). */
  query: string;
}

type SearchParams = { [key: string]: string | string[] | undefined };

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** Reads ?embed=1&parent=<origin> from page search params. */
export function readEmbedContext(searchParams: SearchParams): EmbedContext {
  const embed = first(searchParams.embed) === "1";
  if (!embed) return { embed: false, parentOrigin: null, query: "" };
  const parentOrigin = normaliseParentOrigin(first(searchParams.parent));
  const params = new URLSearchParams({ embed: "1" });
  if (parentOrigin) params.set("parent", parentOrigin);
  return { embed: true, parentOrigin, query: params.toString() };
}
