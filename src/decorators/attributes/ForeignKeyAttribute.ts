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
 * @typeParam T - The entity declaring the foreign key.
 * @typeParam FK - The foreign key property's name.
 * @typeParam Targets - The foreign key's target entities, as a union.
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
 * @typeParam T - The entity declaring the foreign key.
 * @typeParam FK - The foreign key property's name.
 * @typeParam Targets - The foreign key's target entities, as a union.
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
 * A decorator for annotating class fields as foreign keys within the context of a single-table design entity, aimed at establishing and managing relationships between different entities in a relational manner. This decorator enables the clear and explicit declaration of foreign key relationships, contributing to the ORM's ability to navigate and resolve these associations efficiently.
 *
 * The entity can belong to its associated entity has a {@link HasOne} or {@link HasMany}
 *
 * Does not allow property to be optional.
 *
 * Supplying the target entity enables DynaRecord to enforce referential integrity for the foreign key even when no relationship decorators are defined (for example when a foreign key is used purely for validation without denormalising related records).
 *
 * @template T The entity the decorator is applied to.
 * @template K The entity that the foreign key references.
 * @param getTarget A function returning the constructor for the entity referenced by the foreign key. This allows deferred resolution to avoid circular dependency issues.
 * @param props An optional object of {@link AttributeOptions}, including configuration options such as metadata attributes. These options allow for additional customization of the foreign key attribute, including aliasing and metadata tagging.
 * @returns A class field decorator function that targets and initializes the class's prototype to register the foreign key with the ORM's metadata system. This registration is crucial for enabling the ORM to correctly interpret and manage the relationships between entities.
 *
 * Usage example:
 * ```typescript
 * class Order extends TableClass {
 *   @ForeignKeyAttribute(() => User, { alias: 'UserID' })
 *   public userId: ForeignKey<User>; // Foreign key to the User entity. Cannot be optional.
 *
 *   @BelongsTo(() => User, { foreignKey: "userId" })
 *   public readonly user: User; // Cannot be optional
 *
 *   @ForeignKeyAttribute(() => Profile, { alias: 'ProfileId', nullable: true })
 *   public profileId?: NullableForeignKey<Profile>; // Set to optional. Nullable foreign key to another entity (e.g., UserProfile)
 *
 *   @BelongsTo(() => Profile, { foreignKey: "profileId" })
 *   public readonly profile?: Profile; // Set to optional because its linked via a NullableForeignKey
 * }
 * ```
 *
 * Here, `@ForeignKeyAttribute` decorates `userId` of `Order`, designating it as a foreign key that references the `User` entity. This decoration not only clarifies the nature of the relationship but also empowers the ORM to enforce relational integrity and facilitate entity association operations.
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
