import type { BinaryConstraint } from "../common/binary";

/** The text of the target item matches the regular expression in `value`. */
export interface RegexConstraint extends BinaryConstraint {
  subType: "regex";
  /** Whether letter case is ignored (the `i` flag). */
  caseInsensitive?: boolean;
}

export const REGEX_LABEL = "Regex";

export function regexOperator(constraint: Pick<RegexConstraint, "caseInsensitive">): string {
  return constraint.caseInsensitive ? "matches (ignore case)" : "matches";
}

/**
 * Error message of a literal pattern, `null` when it is valid or not a literal.
 *
 * NOTE: SPARQL uses XPath regular expressions, which mostly agree with JavaScript ones. This is a
 * best-effort check that catches the common mistakes (e.g. unbalanced parentheses).
 */
export function patternError(pattern: RegexConstraint["value"]): string | null {
  if (pattern.kind !== "literal" || pattern.value === "") return null;
  try {
    new RegExp(pattern.value, "u");
    return null;
  } catch {
    return "This does not look like a valid regular expression.";
  }
}
