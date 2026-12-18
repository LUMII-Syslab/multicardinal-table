import { ArgEditor } from "../common/ArgEditor";
import type { ConstraintEditViewProps } from "../types";
import type { EqualsConstraint } from "./types";

export default function EqualsEditView({
  constraint,
  onConstraintChange,
}: ConstraintEditViewProps<EqualsConstraint>) {
  return (
    <>
      <ArgEditor
        title="Target item"
        arg={constraint.target}
        onArgChange={(target) => onConstraintChange({ ...constraint, target })}
        suggestionTarget={{
          kind: "constraintArg",
          constraintId: constraint.id,
          subType: constraint.subType,
          arg: "target",
        }}
        literalPlaceholder="Enter property or URI"
      />
      <ArgEditor
        title="Expected value"
        arg={constraint.value}
        onArgChange={(value) => onConstraintChange({ ...constraint, value })}
        suggestionTarget={{
          kind: "constraintArg",
          constraintId: constraint.id,
          subType: constraint.subType,
          arg: "value",
        }}
        literalPlaceholder="Enter URI or text"
      />
    </>
  );
}
