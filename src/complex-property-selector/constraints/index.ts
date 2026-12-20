import { equalsConstraint, type EqualsConstraint } from "./equals";
import { langEqualsConstraint, type LangEqualsConstraint } from "./lang-equals";
import { langMatchesConstraint, type LangMatchesConstraint } from "./lang-matches";
import { regexConstraint, type RegexConstraint } from "./regex";
import type { ConstraintDefinition } from "./types";

export type { EqualsConstraint } from "./equals";
export type { LangEqualsConstraint } from "./lang-equals";
export type { LangMatchesConstraint } from "./lang-matches";
export type { RegexConstraint } from "./regex";
export type * from "./types";

/**
 * Every constraint that a selection can hold, discriminated by `subType`.
 *
 * NOTE: To add a constraint kind, create a folder next to this file (see `equals/`), add its type
 * to this union and its definition to `constraintDefinitions`.
 */
export type Constraint =
  | EqualsConstraint
  | LangEqualsConstraint
  | LangMatchesConstraint
  | RegexConstraint;

export type ConstraintSubType = Constraint["subType"];

type ConstraintDefinitions = {
  [K in ConstraintSubType]: ConstraintDefinition<Extract<Constraint, { subType: K }>>;
};

export const constraintDefinitions: ConstraintDefinitions = {
  equals: equalsConstraint,
  langEquals: langEqualsConstraint,
  langMatches: langMatchesConstraint,
  regex: regexConstraint,
};

/** Constraint kinds in the order they are offered to the user. */
export const constraintSubTypes: readonly ConstraintSubType[] = [
  "equals",
  "langEquals",
  "langMatches",
  "regex",
];

/**
 * Definition of the constraint's kind.
 *
 * NOTE: The return type is widened so that the definition can be used with any constraint. It is
 * only ever called with the constraint whose `subType` it was looked up by.
 */
export function definitionOf<C extends Constraint>(constraint: C): ConstraintDefinition<C> {
  return constraintDefinitions[constraint.subType] as unknown as ConstraintDefinition<C>;
}
