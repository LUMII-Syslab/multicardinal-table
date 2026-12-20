import { ItemCard, SegmentedToggle } from "../../components/primitives";
import { ArgEditor } from "../common/ArgEditor";
import type { ConstraintEditViewProps } from "../types";
import { patternError, type RegexConstraint } from "./types";

type CaseMode = "sensitive" | "insensitive";

export default function RegexEditView({
  constraint,
  onConstraintChange,
}: ConstraintEditViewProps<RegexConstraint>) {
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
        title="Pattern"
        arg={constraint.value}
        onArgChange={(value) => onConstraintChange({ ...constraint, value })}
        suggestionTarget={{
          kind: "constraintArg",
          constraintId: constraint.id,
          subType: constraint.subType,
          arg: "value",
        }}
        literalPlaceholder="Enter regular expression, e.g. ^Ann?a$"
        error={patternError(constraint.value)}
      />
      <ItemCard
        title="Letter case"
        actions={
          <SegmentedToggle<CaseMode>
            ariaLabel="Letter case"
            value={constraint.caseInsensitive ? "insensitive" : "sensitive"}
            onValueChange={(mode) =>
              onConstraintChange({ ...constraint, caseInsensitive: mode === "insensitive" })
            }
            options={[
              { value: "sensitive", label: "Match case" },
              { value: "insensitive", label: "Ignore case" },
            ]}
          />
        }
      />
    </>
  );
}
