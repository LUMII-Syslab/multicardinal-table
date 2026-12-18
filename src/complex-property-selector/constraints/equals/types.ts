import type { BinaryConstraint } from "../common/binary";

/** The target item equals the expected value. */
export interface EqualsConstraint extends BinaryConstraint {
  subType: "equals";
}

export const EQUALS_LABEL = "Equals";
export const EQUALS_OPERATOR = "=";
