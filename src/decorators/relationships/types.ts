import type DynaRecord from "../../DynaRecord.js";
import type {
  Equals,
  ExtractForeignKeyTarget,
  IsUnion,
  Optional,
  PolymorphicTargetClasses,
  PolymorphicTargets
} from "../../types.js";
import type { ForeignEntityAttribute } from "../types.js";

export interface BelongsToProps<
  T extends DynaRecord,
  FK extends ForeignEntityAttribute<T>
> {
  foreignKey: FK;
}

export type BelongsToTarget<
  T extends DynaRecord,
  FK extends ForeignEntityAttribute<T>
> = FK extends keyof T ? ExtractForeignKeyTarget<T[FK]> : never;

/**
 * If the relationship is linked by a NullableForeignKey then it allows the field to be optional, otherwise it ensures that it is not optional
 */
export type BelongsToField<
  T extends DynaRecord,
  FK extends ForeignEntityAttribute<T>
> = FK extends keyof T
  ? BelongsToTarget<T, FK> extends never
    ? never
    : undefined extends T[FK]
      ? Optional<BelongsToTarget<T, FK>>
      : BelongsToTarget<T, FK>
  : never;

/**
 * The error a BelongsTo presents when it names a polymorphic foreign key with
 * a single target class.
 */
export interface PolymorphicBelongsToTargetError {
  __belongsToError: "This foreign key is polymorphic: list every class it targets, as the foreign key does";
}

/**
 * The error a polymorphic BelongsTo presents when its classes differ from its
 * foreign key's targets.
 */
export interface PolymorphicBelongsToTargetsMismatchError {
  __belongsToError: "List exactly the classes the foreign key targets";
}

/**
 * `FK` when it references a single entity, so a single-class BelongsTo can
 * name it; otherwise the error a polymorphic foreign key presents there.
 */
export type SingleTargetForeignKey<
  T extends DynaRecord,
  FK extends ForeignEntityAttribute<T>
> = FK extends keyof T
  ? true extends IsUnion<BelongsToTarget<T, FK>>
    ? PolymorphicBelongsToTargetError
    : FK
  : FK;

/**
 * Props for a polymorphic {@link BelongsTo}: the foreign key, which must target
 * exactly the listed classes.
 */
export type PolymorphicBelongsToProps<
  T extends DynaRecord,
  FK extends ForeignEntityAttribute<T>,
  Classes extends PolymorphicTargetClasses
> = BelongsToProps<T, FK> &
  (FK extends keyof T
    ? Equals<PolymorphicTargets<Classes>, BelongsToTarget<T, FK>> extends true
      ? unknown
      : PolymorphicBelongsToTargetsMismatchError
    : unknown);

/**
 * Requires the `Name` property of `T` to be declared exactly as `V`. A
 * decorator's context alone accepts a property declared narrower than its
 * value type.
 */
export type ExactPropertyType<T, Name, V> = Name extends keyof T
  ? Equals<T[Name], V> extends true
    ? unknown
    : never
  : unknown;
