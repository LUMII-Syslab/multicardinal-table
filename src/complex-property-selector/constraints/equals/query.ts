import type { ConstraintArg } from "../../shared";
import type { ConstraintQueryContext, LiteralTermKind } from "../types";
import type { EqualsConstraint } from "./types";

/** Scheme of an absolute IRI, e.g. `http:` or `urn:`. */
const iriSchemeRe = /^[a-z][a-z0-9+.-]*:/i;

/** A literal is written as an IRI when it looks like an absolute IRI, otherwise as a string literal. */
function literalKindOf(arg: ConstraintArg): LiteralTermKind {
  return arg.kind === "literal" && iriSchemeRe.test(arg.value) ? "iri" : "string";
}

/**
 * `?target = ?value`. A literal argument is an IRI when it looks like one (e.g.
 * `http://example.org/Person`), otherwise a string literal.
 *
 * To check the type of an item, select its `rdf:type` as a property and compare that property with
 * the expected type.
 *
 * NOTE: A property variable may be unbound (optional properties). Comparing an unbound variable is
 * an error, which `!` would keep as an error, so each property argument is guarded with BOUND and
 * the expression is false instead.
 */
export function equalsExpression(
  constraint: EqualsConstraint,
  { term }: ConstraintQueryContext,
): string | null {
  const target = term(constraint.target, literalKindOf(constraint.target));
  const value = term(constraint.value, literalKindOf(constraint.value));
  if (target === null || value === null) return null;

  const guards = (
    [
      [constraint.target, target],
      [constraint.value, value],
    ] as [ConstraintArg, string][]
  )
    .filter(([arg]) => arg.kind === "property")
    .map(([, it]) => `BOUND(${it})`);
  return [...new Set(guards), `${target} = ${value}`].join(" && ");
}
