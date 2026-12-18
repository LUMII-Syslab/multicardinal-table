import type {
  BlankNodePseudoKey,
  KeyValue,
  PseudoKey,
  UnboundPseudoKey,
} from "@/multi-cardinal-table-util";

export const blankNodePseudoKey: BlankNodePseudoKey = { type: "pseudo-key", kind: "bnode" };

export const unboundPseudoKey: UnboundPseudoKey = { type: "pseudo-key", kind: "unbound" };

export function isPseudoKey(value: KeyValue | undefined): value is PseudoKey {
  return value?.type === "pseudo-key";
}

export function isBlankNodePseudoKey(value: KeyValue | undefined): value is BlankNodePseudoKey {
  return isPseudoKey(value) && value.kind === "bnode";
}

export function isUnboundPseudoKey(value: KeyValue | undefined): value is UnboundPseudoKey {
  return isPseudoKey(value) && value.kind === "unbound";
}

const xsdString = "http://www.w3.org/2001/XMLSchema#string";

/**
 * Representation of a key value that does not depend on property order or on whether optional
 * fields are present, so that keys from different queries can be compared.
 */
export function keyValueId(value: KeyValue | undefined): unknown {
  if (!value) return null;
  if (isPseudoKey(value)) return ["pseudo-key", value.kind];
  if (value.type === "literal") {
    const lang = value["xml:lang"] ?? null;
    // NOTE: Engines differ in whether they state the implicit datatypes of simple and language
    // tagged literals
    const datatype = lang || value.datatype === xsdString ? null : (value.datatype ?? null);
    return [value.type, value.value, lang, datatype];
  }
  return [value.type, value.value];
}

/**
 * Var that cell queries bind to `blankPseudoKeyMarker` when `idVar` is a blank node pseudo-key. The
 * id var itself is not projected then, so DISTINCT does not tell its blank nodes apart.
 */
export function pseudoKeyVar(idVar: string): string {
  return `__pseudoKey_${idVar}`;
}

export const blankPseudoKeyMarker = "blank";
