import { binaryConstraintText, defaultBinaryArgs } from "../common/binary";
import type { ConstraintDefinition } from "../types";
import EditView from "./EditView";
import MainView from "./MainView";
import { equalsExpression } from "./query";
import { EQUALS_LABEL, EQUALS_OPERATOR, type EqualsConstraint } from "./types";

export type { EqualsConstraint } from "./types";

export const equalsConstraint: ConstraintDefinition<EqualsConstraint> = {
  subType: "equals",
  label: EQUALS_LABEL,
  description: "Target item equals the expected value.",
  create: ({ id, selection }) => ({ subType: "equals", id, ...defaultBinaryArgs(selection) }),
  ...binaryConstraintText<EqualsConstraint>({ label: EQUALS_LABEL, operator: EQUALS_OPERATOR }),
  expression: equalsExpression,
  MainView,
  EditView,
};
