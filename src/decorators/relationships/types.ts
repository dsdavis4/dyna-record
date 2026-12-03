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
 *
 * Never written by hand: it is the type `foreignKey` takes in that case, so the
 * compile error quotes its message. A polymorphic foreign key's parent may be
 * any of its targets, so the BelongsTo lists every one of them.
 *
 * @example
 * ```typescript
 * // Compile error naming this surface: ownerId targets Listing and Store
 * @BelongsTo(() => Store, { foreignKey: "ownerId" })
 * public readonly owner: Store;
 *
 * // List every target instead
 * @BelongsTo(() => [Listing, Store], { foreignKey: "ownerId" })
 * public readonly owner: Listing | Store;
 * ```
 */
export interface PolymorphicBelongsToTargetError {
  __belongsToError: "This foreign key is polymorphic: list every class it targets, as the foreign key does";
}

/**
 * The error a polymorphic BelongsTo presents when its classes differ from its
 * foreign key's targets.
 *
 * Never written by hand: it is the type the relationship's props take when the
 * two lists disagree, so the compile error quotes its message.
 *
 * @example
 * ```typescript
 * // ownerId: ForeignKey<Listing | Store>
 * // Compile error naming this surface: Order is not a target of ownerId
 * @BelongsTo(() => [Listing, Order], { foreignKey: "ownerId" })
 * public readonly owner: Listing | Order;
 * ```
 */
export interface PolymorphicBelongsToTargetsMismatchError {
  __belongsToError: "List exactly the classes the foreign key targets";
}

/**
 * `FK` when it references a single entity, so a single-class BelongsTo can
 * name it; otherwise {@link PolymorphicBelongsToTargetError}, which a
 * polymorphic foreign key presents there.
 *
 * It is the type of `foreignKey` in a single-class {@link BelongsTo}.
 *
 * @typeParam T - The entity declaring the relationship.
 * @typeParam FK - The foreign key the relationship names.
 *
 * @example
 * ```typescript
 * // SingleTargetForeignKey<Listing, "storeId"> is "storeId"
 * @BelongsTo(() => Store, { foreignKey: "storeId" })
 * public readonly store: Store;
 *
 * // SingleTargetForeignKey<Image, "ownerId"> is PolymorphicBelongsToTargetError
 * ```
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
 * exactly the listed classes, or the props present
 * {@link PolymorphicBelongsToTargetsMismatchError}.
 *
 * @typeParam T - The entity declaring the relationship.
 * @typeParam FK - The polymorphic foreign key the relationship names.
 * @typeParam Classes - The classes the relationship lists.
 *
 * @example
 * ```typescript
 * @Entity
 * class Image extends MyTable {
 *   declare readonly type: "Image";
 *
 *   @ForeignKeyAttribute(() => [Listing, Store])
 *   public readonly ownerId: ForeignKey<Listing | Store>;
 *
 *   @TypeFieldAttribute({ foreignKey: "ownerId" })
 *   public readonly ownerType: TypeField<Listing | Store, "ownerId">;
 *
 *   // { foreignKey: "ownerId" } is PolymorphicBelongsToProps<Image, "ownerId", [typeof Listing, typeof Store]>
 *   @BelongsTo(() => [Listing, Store], { foreignKey: "ownerId" })
 *   public readonly owner: Listing | Store;
 * }
 * ```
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
 * Requires the `Name` property of `T` to be declared exactly as `V`, resolving
 * to `never` otherwise. A decorator's context alone accepts a property
 * declared narrower than its value type.
 *
 * A polymorphic {@link BelongsTo} uses it so its property is declared as the
 * union of every target, never as one of them.
 *
 * @typeParam T - The entity declaring the property.
 * @typeParam Name - The property's name.
 * @typeParam V - The type the property must be declared as.
 *
 * @example
 * ```typescript
 * @BelongsTo(() => [Listing, Store], { foreignKey: "ownerId" })
 * public readonly owner: Listing | Store; // accepted
 *
 * @BelongsTo(() => [Listing, Store], { foreignKey: "ownerId" })
 * public readonly owner: Store; // compile error: declared narrower than Listing | Store
 * ```
 */
export type ExactPropertyType<T, Name, V> = Name extends keyof T
  ? Equals<T[Name], V> extends true
    ? unknown
    : never
  : unknown;
