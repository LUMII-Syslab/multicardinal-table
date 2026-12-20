import { binaryConstraintText, defaultBinaryArgs } from "../common/binary";
import type { ConstraintDefinition } from "../types";
import EditView from "./EditView";
import MainView from "./MainView";
import { regexExpression } from "./query";
import { REGEX_LABEL, regexOperator, type RegexConstraint } from "./types";

export type { RegexConstraint } from "./types";

const caseSensitiveText = binaryConstraintText<RegexConstraint>({
  label: REGEX_LABEL,
  operator: regexOperator({ caseInsensitive: false }),
});
const caseInsensitiveText = binaryConstraintText<RegexConstraint>({
  label: REGEX_LABEL,
  operator: regexOperator({ caseInsensitive: true }),
});

export const regexConstraint: ConstraintDefinition<RegexConstraint> = {
  subType: "regex",
  label: REGEX_LABEL,
  description: "Text of the target item matches a regular expression.",
  create: ({ id, selection }) => ({ subType: "regex", id, ...defaultBinaryArgs(selection) }),
  ...caseSensitiveText,
  describe: (constraint, ctx) =>
    (constraint.caseInsensitive ? caseInsensitiveText : caseSensitiveText).describe(
      constraint,
      ctx,
    ),
  expression: regexExpression,
  MainView,
  EditView,
};
