import { z } from "zod";
import type DynaRecord from "../../DynaRecord.js";
import Metadata from "../../metadata/index.js";
import registerOnce from "../registerOnce.js";
import { isPolymorphicTargetList } from "../../metadata/utils.js";
import type {
  EntityClass,
  TypeField,
  Equals,
  ForeignKey,
  NullableForeignKey,
  PolymorphicTargetClasses,
  PolymorphicTargets,
  WithoutIdAttribute
} from "../../types.js";
import type { AttributeDecoratorContext, AttributeOptions } from "../types.js";

/**
 * The properties of `T` that can hold the type field of the polymorphic
 * foreign key `FK`: those declared exactly as {@link TypeField} of `Targets`
 * for `FK`, optional or not.
 *
 * A polymorphic foreign key requires one, so the decorator rejects, at compile
 * time, a foreign key whose entity declares none (see
 * {@link PolymorphicForeignKeyTypeFieldError}).
 *
 * @typeParam T - The entity declaring the foreign key.
 * @typeParam FK - The foreign key property's name.
 * @typeParam Targets - The foreign key's target entities, as a union.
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
 *   // PolymorphicTypeFieldKey<Image, "ownerId", Listing | Store> is "ownerType"
 *   @TypeFieldAttribute({ foreignKey: "ownerId" })
 *   public readonly ownerType: TypeField<Listing | Store, "ownerId">;
 * }
 * ```
 */
export type PolymorphicTypeFieldKey<
  T,
  FK extends string,
  Targets extends DynaRecord
> = {
  [K in keyof T]-?: Equals<
    NonNullable<T[K]>,
    TypeField<Targets, FK>
  > extends true
    ? K
    : never;
}[keyof T];

/**
 * The error a polymorphic foreign key presents when its declared targets do
 * not equal the classes its decorator lists.
 *
 * Never written by hand: it is the type the decorator's target function takes
 * when the property's declaration and the listed classes disagree, so the
 * compile error quotes it. Declare the foreign key as `ForeignKey` of exactly
 * the listed classes, or `NullableForeignKey` of them when it is nullable.
 *
 * @example
 * ```typescript
 * @Entity
 * class Image extends MyTable {
 *   declare readonly type: "Image";
 *
 *   // Compile error naming this surface: Order is not one of the listed classes
 *   @ForeignKeyAttribute(() => [Listing, Store])
 *   public readonly ownerId: ForeignKey<Listing | Order>;
 * }
 * ```
 */
export interface PolymorphicForeignKeyTargetsError {
  __foreignKeyError: "The foreign key must be declared as ForeignKey (or NullableForeignKey) of exactly the classes the decorator lists";
}

/**
 * The error a polymorphic foreign key presents when its entity declares no
 * type field for it.
 *
 * Never written by hand: it is the type the decorator's target function takes
 * when no property of the entity is declared as {@link TypeField} of the listed
 * classes for this foreign key, so the compile error quotes it. Declare one,
 * decorated with {@link TypeFieldAttribute}.
 *
 * @example
 * ```typescript
 * @Entity
 * class Image extends MyTable {
 *   declare readonly type: "Image";
 *
 *   // Compile error naming this surface: Image declares no type field for ownerId
 *   @ForeignKeyAttribute(() => [Listing, Store])
 *   public readonly ownerId: ForeignKey<Listing | Store>;
 * }
 * ```
 */
export interface PolymorphicForeignKeyTypeFieldError {
  __foreignKeyError: 'A polymorphic foreign key needs a type field: declare a property as TypeField<Targets, "<this foreign key>"> decorated with @TypeFieldAttribute({ foreignKey: "<this foreign key>" })';
}

/**
 * Whether the `FK` property of `T` is declared as a foreign key to exactly
 * `Targets`: `ForeignKey<Targets>`, or `NullableForeignKey<Targets>` when the
 * foreign key is nullable.
 */
type DeclaresExactTargets<
  T,
  FK extends string,
  Targets extends DynaRecord,
  Nullable
> = FK extends keyof T
  ? Equals<
      WithoutIdAttribute<T[FK]>,
      // Not distributed: options left out make Nullable `boolean | undefined`,
      // which declares a required foreign key
      [Nullable] extends [true]
        ? NullableForeignKey<Targets>
        : ForeignKey<Targets>
    >
  : false;

/**
 * The compile-time checks on a polymorphic foreign key, applied to its
 * decorator's target function: the foreign key is declared over exactly the
 * listed classes, and the entity declares its type field.
 *
 * @typeParam T - The entity declaring the foreign key.
 * @typeParam FK - The foreign key property's name.
 * @typeParam Targets - The listed classes' entities, as a union.
 * @typeParam Nullable - The decorator's `nullable` option.
 */
type PolymorphicForeignKeyChecks<
  T,
  FK extends string,
  Targets extends DynaRecord,
  Nullable
> =
  DeclaresExactTargets<T, FK, Targets, Nullable> extends true
    ? [PolymorphicTypeFieldKey<T, FK, Targets>] extends [never]
      ? PolymorphicForeignKeyTypeFieldError
      : unknown
    : PolymorphicForeignKeyTargetsError;

/**
 * A polymorphic foreign key: one that can point at any one of several target
 * entities. Its value is the target's id, and its type field, a property
 * declared as {@link TypeField} and decorated with {@link TypeFieldAttribute},
 * records which target it points at.
 *
 * The foreign key must be declared as `ForeignKey` (or, when nullable,
 * `NullableForeignKey`) of exactly the listed classes, and the entity must
 * declare its type field: each is a compile error otherwise. `create` and
 * `update` then take the foreign key and its type field together.
 *
 * Metadata initialization rejects a polymorphic foreign key with no type field
 * (when the types are bypassed) or with two, or one that lists its own entity
 * among its targets. Initialization also rejects a parent's `@HasOne` or
 * two-way `@HasMany` through the foreign key when this entity declares no
 * `@BelongsTo` through it, since nothing would write that parent's links, and
 * a `uniDirectional` `@HasMany` when it does. When this entity does declare the
 * `@BelongsTo`, every target must declare a `@HasOne` or `@HasMany` back
 * through the foreign key, which gives its link a shape. Each is an error
 * naming the entity and property, thrown on the first metadata access and on
 * every one after it.
 *
 * A parent's id is unique only within its own type, so the same id can name a
 * Listing and a Store. dyna-record always resolves the parent from the pair,
 * never from the id alone. An `@IdAttribute` on a polymorphic foreign key
 * makes the child's id the parent's id, so two parents of different types
 * that share an id cannot both have such a child: the second create fails as
 * a duplicate.
 *
 * @typeParam Classes - The target entity classes, two or more.
 * @typeParam T - The entity the decorator is applied to.
 * @typeParam FK - The foreign key property's name.
 * @typeParam P - The attribute options.
 * @param getTargets - A function returning the target classes, resolved lazily so entities can reference each other.
 * @param props - The {@link AttributeOptions}, such as `alias` and `nullable`.
 * @returns The field decorator, which registers the foreign key.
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
 * }
 *
 * // The foreign key and its type field are written together
 * await Image.create({ ownerId: "store-1", ownerType: "Store", url: "logo.png" });
 * ```
 */
function ForeignKeyAttribute<
  Classes extends PolymorphicTargetClasses,
  T extends DynaRecord,
  FK extends string,
  P extends AttributeOptions
>(
  getTargets: (() => Classes) &
    PolymorphicForeignKeyChecks<
      T,
      FK,
      PolymorphicTargets<Classes>,
      P["nullable"]
    >,
  props?: P
): (
  _value: undefined,
  context: AttributeDecoratorContext<
    T,
    P["nullable"] extends true
      ? NullableForeignKey<PolymorphicTargets<Classes>>
      : ForeignKey<PolymorphicTargets<Classes>>,
    P
  > & { readonly name: FK }
) => void;
/**
 * Declares a foreign key: an attribute holding the id of another entity, its
 * target.
 *
 * A foreign key backs the relationships between the two entities: the child's
 * {@link BelongsTo}, and the parent's {@link HasOne} or {@link HasMany}, which
 * name it as their `foreignKey`. On its own, with no relationship, it still
 * links the two: `create` and `update` check in the same transaction that the
 * target it names exists, unless `referentialIntegrityCheck: false` is passed.
 *
 * Declare the property as `ForeignKey<Target>`. A nullable foreign key is
 * declared optional, as `NullableForeignKey<Target>`, with `nullable: true`;
 * deleting its target clears it, while deleting the target of a required one
 * fails with a `NullConstraintViolationError`. For a foreign key that can
 * reference one of several entities, list them all: see the polymorphic
 * overload.
 *
 * @typeParam TargetEntity - The entity the foreign key references.
 * @typeParam T - The entity the decorator is applied to.
 * @typeParam P - The attribute options.
 * @param getTarget - A function returning the target class, resolved lazily so entities can reference each other.
 * @param props - The {@link AttributeOptions}, such as `alias` and `nullable`.
 * @returns The field decorator, which registers the foreign key.
 *
 * @example
 * ```typescript
 * @Entity
 * class Order extends MyTable {
 *   declare readonly type: "Order";
 *
 *   // Required: an Order always has a Customer
 *   @ForeignKeyAttribute(() => Customer, { alias: "CustomerId" })
 *   public readonly customerId: ForeignKey<Customer>;
 *
 *   @BelongsTo(() => Customer, { foreignKey: "customerId" })
 *   public readonly customer: Customer;
 *
 *   // Nullable, and standalone: checked to exist, with no relationship
 *   @ForeignKeyAttribute(() => Store, { alias: "StoreId", nullable: true })
 *   public readonly storeId?: NullableForeignKey<Store>;
 * }
 * ```
 */
function ForeignKeyAttribute<
  TargetEntity extends DynaRecord,
  T extends DynaRecord,
  P extends AttributeOptions
>(
  getTarget: () => EntityClass<TargetEntity>,
  props?: P
): (
  _value: undefined,
  context: AttributeDecoratorContext<
    T,
    P["nullable"] extends true
      ? NullableForeignKey<TargetEntity>
      : ForeignKey<TargetEntity>,
    P
  >
) => void;
function ForeignKeyAttribute(
  getTarget: () => EntityClass<DynaRecord> | PolymorphicTargetClasses,
  props?: AttributeOptions
) {
  return function (
    _value: undefined,
    context: ClassFieldDecoratorContext<DynaRecord>
  ) {
    const attributeName = context.name.toString();

    registerOnce(context, function (this: DynaRecord) {
      const target = getTarget();

      // A polymorphic foreign key's type field is its own attribute, declared
      // with @TypeFieldAttribute and paired with the key at metadata
      // initialization
      Metadata.addEntityAttribute(this.constructor.name, {
        attributeName,
        kind: "foreignKey",
        nullable: props?.nullable,
        type: z.string(),
        ...(isPolymorphicTargetList(target)
          ? { foreignKeyTargets: target }
          : { foreignKeyTarget: target }),
        alias: props?.alias
      });
    });
  };
}

export default ForeignKeyAttribute;
