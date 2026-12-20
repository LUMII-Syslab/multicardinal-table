import { BinaryConstraintSummary } from "../common/ArgChip";
import type { ConstraintMainViewProps } from "../types";
import { REGEX_LABEL, regexOperator, type RegexConstraint } from "./types";

export default function RegexMainView({ constraint }: ConstraintMainViewProps<RegexConstraint>) {
  return (
    <BinaryConstraintSummary
      label={REGEX_LABEL}
      operator={regexOperator(constraint)}
      target={constraint.target}
      value={constraint.value}
    />
  );
}
