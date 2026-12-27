import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";

// Reading a JSON document's syntax tree, which still has a shape while the JSON does not parse.

export type JsonTree = ReturnType<typeof syntaxTree>;
export type JsonNode = JsonTree["topNode"];

const VALUE_NODES = new Set(["Object", "Array", "String", "Number", "True", "False", "Null"]);

/** The whole document's tree, parsed now if the background parse has not got there yet. */
export function completeTree(state: EditorState): JsonTree {
  return ensureSyntaxTree(state, state.doc.length, 50) ?? syntaxTree(state);
}

/** The values directly in an object property or a list. */
export function values(node: JsonNode): JsonNode[] {
  const found: JsonNode[] = [];
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (VALUE_NODES.has(child.name)) found.push(child);
  }
  return found;
}

/** A property's key, or `null` while it is still being typed. */
export function propertyName(text: string, property: JsonNode): string | null {
  const name = property.getChild("PropertyName");
  if (!name) return null;
  try {
    const key: unknown = JSON.parse(text.slice(name.from, name.to));
    return typeof key === "string" ? key : null;
  } catch {
    return null;
  }
}

/** The `"key": value` node of `key` in an object node. */
export function findProperty(text: string, object: JsonNode, key: string): JsonNode | null {
  return (
    object.getChildren("Property").find((candidate) => propertyName(text, candidate) === key) ??
    null
  );
}

/** The value of `key` in an object node. */
export function propertyValue(text: string, object: JsonNode, key: string): JsonNode | null {
  const property = findProperty(text, object, key);
  return property ? (values(property)[0] ?? null) : null;
}

/** What a finished value holds; `undefined` while it does not parse. */
export function readValue(text: string, node: JsonNode): unknown {
  try {
    return JSON.parse(text.slice(node.from, node.to));
  } catch {
    return undefined;
  }
}
