import type { ConstraintArg } from "../../shared";
import type { ConstraintQueryContext } from "../types";
import type { RegexConstraint } from "./types";

/**
 * `REGEX(STR(?target), ?pattern)`, with the `"i"` flag when letter case is ignored. Literal
 * arguments are string literals. Variables are converted with STR, so that IRIs and typed literals
 * can be matched too.
 *
 * NOTE: As in `equals`, property arguments are guarded with BOUND, so that a negated constraint
 * keeps items without the property.
 */
export function regexExpression(
  constraint: RegexConstraint,
  { term }: ConstraintQueryContext,
): string | null {
  const target = term(constraint.target, "string");
  const pattern = term(constraint.value, "string");
  if (target === null || pattern === null) return null;

  const asString = (arg: ConstraintArg, it: string) => (arg.kind === "literal" ? it : `STR(${it})`);
  const args = [asString(constraint.target, target), asString(constraint.value, pattern)];
  if (constraint.caseInsensitive) args.push('"i"');

  const guards = (
    [
      [constraint.target, target],
      [constraint.value, pattern],
    ] as [ConstraintArg, string][]
  )
    .filter(([arg]) => arg.kind === "property")
    .map(([, it]) => `BOUND(${it})`);
  return [...new Set(guards), `REGEX(${args.join(", ")})`].join(" && ");
}
