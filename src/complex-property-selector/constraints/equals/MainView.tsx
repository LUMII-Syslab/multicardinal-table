import { BinaryConstraintSummary } from "../common/ArgChip";
import type { ConstraintMainViewProps } from "../types";
import { EQUALS_LABEL, EQUALS_OPERATOR, type EqualsConstraint } from "./types";

export default function EqualsMainView({ constraint }: ConstraintMainViewProps<EqualsConstraint>) {
  return (
    <BinaryConstraintSummary
      label={EQUALS_LABEL}
      operator={EQUALS_OPERATOR}
      target={constraint.target}
      value={constraint.value}
    />
  );
}
