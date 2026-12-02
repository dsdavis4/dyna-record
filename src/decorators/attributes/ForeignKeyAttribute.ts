import { z } from "zod";
import type DynaRecord from "../../DynaRecord.js";
import Metadata from "../../metadata/index.js";
import type {
  EntityClass,
  EntityType,
  Equals,
  ForeignKey,
  NullableForeignKey,
  PolymorphicTargetClasses,
  PolymorphicTargets
} from "../../types.js";
import type { AttributeDecoratorContext, AttributeOptions } from "../types.js";

/**
 * The properties of `T` that can hold the type field of the polymorphic
 * foreign key `FK`: those declared exactly as {@link EntityType} of `Targets`
 * for `FK`, optional or not.
 *
 * It is the type of {@link PolymorphicForeignKeyOptions.discriminator}, so the
 * decorator accepts only a property declared for this foreign key and these
 * targets. A type field declared for another foreign key, or over other
 * targets, is a compile error.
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
 *   @ForeignKeyAttribute(() => [Listing, Store], { discriminator: "ownerType" })
 *   public readonly ownerId: ForeignKey<Listing | Store>;
 *
 *   // PolymorphicTypeFieldKey<Image, "ownerId", Listing | Store> is "ownerType"
 *   declare readonly ownerType: EntityType<Listing | Store, "ownerId">;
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
    EntityType<Targets, FK>
  > extends true
    ? K
    : never;
}[keyof T];

/**
 * The error a polymorphic foreign key presents when its declared targets do
 * not equal the classes its decorator lists.
 *
 * Never written by hand: it is the type the decorator's options take when the
 * property's declaration and the listed classes disagree, so the compile error
 * quotes its message. Declare the foreign key as `ForeignKey` of exactly the
 * listed classes, or `NullableForeignKey` of them when it is nullable.
 *
 * @example
 * ```typescript
 * @Entity
 * class Image extends MyTable {
 *   declare readonly type: "Image";
 *
 *   // Compile error naming this surface: Order is not one of the listed classes
 *   @ForeignKeyAttribute(() => [Listing, Store], { discriminator: "ownerType" })
 *   public readonly ownerId: ForeignKey<Listing | Order>;
 *
 *   declare readonly ownerType: EntityType<Listing | Store, "ownerId">;
 * }
 * ```
 */
export interface PolymorphicForeignKeyTargetsError {
  __foreignKeyError: "The foreign key must be declared as ForeignKey (or NullableForeignKey) of exactly the classes the decorator lists";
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
      T[FK],
      Nullable extends true ? NullableForeignKey<Targets> : ForeignKey<Targets>
    >
  : false;

/**
 * Options for {@link ForeignKeyAttribute} when it lists several target
 * entities: the {@link AttributeOptions} of any attribute, plus the property
 * that holds the type field.
 *
 * The type field records which target the foreign key points at. dyna-record
 * writes and reads it with the foreign key, as one pair: a create sets both,
 * an update sets both or clears both, and a parent's deletion clears both.
 *
 * @typeParam T - The entity declaring the foreign key.
 * @typeParam FK - The foreign key property's name.
 * @typeParam Targets - The foreign key's target entities, as a union.
 *
 * @example
 * ```typescript
 * @Entity
 * class Banner extends MyTable {
 *   declare readonly type: "Banner";
 *
 *   // A nullable polymorphic foreign key, with its type field stored as PlacementType
 *   @ForeignKeyAttribute(() => [Listing, Store], {
 *     alias: "PlacementId",
 *     nullable: true,
 *     discriminator: "placementType",
 *     discriminatorAlias: "PlacementType"
 *   })
 *   public readonly placementId?: NullableForeignKey<Listing | Store>;
 *
 *   declare readonly placementType?: EntityType<Listing | Store, "placementId">;
 * }
 * ```
 */
export interface PolymorphicForeignKeyOptions<
  T,
  FK extends string,
  Targets extends DynaRecord
> extends AttributeOptions {
  /**
   * The property that records which target the foreign key points at. It must
   * be declared on the entity as `EntityType<Targets, "fk">` for this foreign
   * key, with `declare readonly`.
   */
  discriminator: PolymorphicTypeFieldKey<T, FK, Targets>;
  /**
   * An optional alias for the type field as represented in the database
   * table. Defaults to the property name, like any attribute's alias.
   */
  discriminatorAlias?: string;
}

/**
 * A polymorphic foreign key: one that can point at any one of several target
 * entities. Its value is the target's id, and the type field named by
 * `discriminator` records which target it points at.
 *
 * The foreign key must be declared as `ForeignKey` (or, when nullable,
 * `NullableForeignKey`) of exactly the listed classes, and the type field as
 * `EntityType` of the same classes for this foreign key, with
 * `declare readonly`. `create` and `update` then take the foreign key and its
 * type field together.
 *
 * Metadata initialization rejects a polymorphic foreign key that names no type
 * field, names a type field that is also another attribute or a relationship,
 * or lists its own entity among its targets. Initialization also rejects a
 * parent's `@HasOne` or two-way `@HasMany` through the foreign key when this
 * entity declares no `@BelongsTo` through it, since nothing would write that
 * parent's links, and a `uniDirectional` `@HasMany` when it does. Each is an
 * error naming the entity and property, thrown on the first metadata access
 * and on every one after it.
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
 * @typeParam P - The options, which name the type field.
 * @param getTargets - A function returning the target classes, resolved lazily so entities can reference each other.
 * @param props - The {@link PolymorphicForeignKeyOptions}: any attribute option, plus `discriminator` naming the type field and an optional `discriminatorAlias` for its table attribute.
 * @returns The field decorator, which registers the foreign key and its type field.
 *
 * @example
 * ```typescript
 * @Entity
 * class Image extends MyTable {
 *   declare readonly type: "Image";
 *
 *   @ForeignKeyAttribute(() => [Listing, Store], { discriminator: "ownerType" })
 *   public readonly ownerId: ForeignKey<Listing | Store>;
 *
 *   declare readonly ownerType: EntityType<Listing | Store, "ownerId">;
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
  P extends PolymorphicForeignKeyOptions<T, FK, PolymorphicTargets<Classes>>
>(
  getTargets: () => Classes,
  props: P &
    (DeclaresExactTargets<
      T,
      FK,
      PolymorphicTargets<Classes>,
      P["nullable"]
    > extends true
      ? unknown
      : PolymorphicForeignKeyTargetsError)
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
  props?: AttributeOptions &
    Partial<{ discriminator: unknown; discriminatorAlias: string }>
) {
  return function (
    _value: undefined,
    context: ClassFieldDecoratorContext<DynaRecord>
  ) {
    const attributeName = context.name.toString();

    context.addInitializer(function (this: DynaRecord) {
      const target = getTarget();
      const entityName = this.constructor.name;

      if (!isTargetList(target)) {
        Metadata.addEntityAttribute(entityName, {
          attributeName,
          kind: "foreignKey",
          nullable: props?.nullable,
          type: z.string(),
          foreignKeyTarget: target,
          alias: props?.alias
        });
        return;
      }

      const typeField =
        typeof props?.discriminator === "string" && props.discriminator !== ""
          ? props.discriminator
          : undefined;

      Metadata.addEntityAttribute(entityName, {
        attributeName,
        kind: "foreignKey",
        nullable: props?.nullable,
        type: z.string(),
        foreignKeyTargets: target,
        typeField,
        alias: props?.alias
      });

      // Metadata initialization reports a polymorphic foreign key with no
      // type field
      if (typeField === undefined) return;

      const targetNames = target.map(cls => cls.name);
      const [first, ...rest] = targetNames;

      Metadata.addEntityAttribute(entityName, {
        attributeName: typeField,
        kind: "enum",
        nullable: props?.nullable,
        type: z.enum([first, ...rest]),
        enumValues: [first, ...rest],
        typeFieldFor: attributeName,
        alias: props?.discriminatorAlias
      });

      // The type field is declared with `declare`, which emits no property,
      // and reads only assign keys already present on the instance
      if (!Object.prototype.hasOwnProperty.call(this, typeField)) {
        Object.defineProperty(this, typeField, {
          value: undefined,
          writable: true,
          enumerable: true,
          configurable: true
        });
      }
    });
  };
}

/**
 * Whether a foreign key's target function returned a list of classes, which
 * makes it polymorphic. `Array.isArray` does not narrow a readonly tuple.
 */
const isTargetList = (
  target: EntityClass<DynaRecord> | PolymorphicTargetClasses
): target is PolymorphicTargetClasses => Array.isArray(target);

export default ForeignKeyAttribute;
