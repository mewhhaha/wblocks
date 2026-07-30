import { Validation } from "@mewhhaha/typeclasses/validation";

export type FieldIssue = {
  readonly field: string;
  readonly message: string;
};

export const FieldValidation = Validation.with_semigroup<
  readonly FieldIssue[]
>({
  concat(left, right) {
    return [...left, ...right];
  },
});
