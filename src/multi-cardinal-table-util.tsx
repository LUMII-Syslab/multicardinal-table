import { type RdfTerm } from "@/sparql_queries";

/**
 * Key value that stands for every blank node of a key variable. Blank nodes are not distinguished
 * from each other, so all rows whose key is some blank node are grouped under this one key.
 */
export interface BlankNodePseudoKey {
  type: "pseudo-key";
  kind: "bnode";
}

/**
 * Key value that stands for an unbound key variable. Unlike `null`, it constrains the variable to
 * be unbound, so rows in which the variable has a value do not belong to this key.
 */
export interface UnboundPseudoKey {
  type: "pseudo-key";
  kind: "unbound";
}

export type PseudoKey = BlankNodePseudoKey | UnboundPseudoKey;

export type KeyValue = RdfTerm | PseudoKey | null;

// NOTE: This closely resembles official sparql json for familiarity
export interface MulticardinalTableData {
  /**
   * Column names that are marked as id.
   */
  idCols: string[];
  /**
   * Remaining column names.
   */
  restCols: string[];
  rows: {
    /**
     * Id column values.
     *
     * A pseudo-key stands for a group of values (including the absence of a value), see
     * `PseudoKey`. If the value is null, the value is unknown and the variable is not
     * constrained.
     */
    idValues: { [name: string]: KeyValue };
    /**
     * Remaining column values.
     */
    restValues: { [name: string]: RdfTerm[] };
  }[];
}
