import Metadata from "../../metadata/index.js";
import type DynaRecord from "../../DynaRecord.js";
import type {
  EntityClass,
  ForeignKeyProperty,
  PolymorphicTargetClasses
} from "../../types.js";
import type {
  BelongsToField,
  BelongsToProps,
  BelongsToTarget,
  PolymorphicBelongsToProps,
  SingleTargetForeignKey,
  ExactPropertyType
} from "./types.js";
import type { ForeignEntityAttribute } from "../types.js";

/**
 * A "BelongsTo" relationship through a polymorphic foreign key: the parent is
 * any one of several entities. List the same classes as the foreign key, and
 * type the property as their union. Narrow an included parent on its `type`.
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
 *
 *   @BelongsTo(() => [Listing, Store], { foreignKey: "ownerId" })
 *   public readonly owner: Listing | Store;
 * }
 * ```
 */
function BelongsTo<
  Source extends DynaRecord,
  FK extends ForeignEntityAttribute<Source>,
  Classes extends PolymorphicTargetClasses,
  Name extends string
>(
  getTargets: () => Classes,
  props: PolymorphicBelongsToProps<Source, FK, Classes>
): (
  _value: undefined,
  context: ClassFieldDecoratorContext<Source, BelongsToField<Source, FK>> & {
    readonly name: Name;
  } & ExactPropertyType<Source, Name, BelongsToField<Source, FK>>
) => void;
/**
 * A decorator for defining a "BelongsTo" relationship between entities in a single-table design using DynaRecord. This relationship indicates that the decorated field is a reference to another entity, effectively establishing a parent-child linkage. The decorator dynamically enforces the presence or optionality of this reference based on the nature of the foreign key, enhancing type safety and relationship integrity within the ORM model.
 *
 * The decorator must reference a foreign key defined on the model.
 *
 * IMPORTANT - If referenced through a {@link NullableForeignKey} then set the belongs to attribute to optional.
 *
 * The decorator takes into consideration whether the relationship is defined by a `NullableForeignKey`, allowing the field to be optional if so, otherwise ensuring it is not optional. This behavior aligns with relational database design principles, where a foreign key can either strictly enforce a relationship or allow for its absence.
 *
 * @template T The source entity type, from which the relationship originates.
 * @template K The target entity type, to which the relationship points.
 * @template FK The type of the foreign key attribute within the source entity, used to establish the relationship. Must be defined on the model.
 * @param getTarget A function returning the class (constructor function) of the target entity. This enables late binding and avoids circular dependency issues.
 * @param props Configuration object for the relationship, including the name of the foreign key attribute.
 * @returns A class field decorator function that initializes the source entity's class prototype, registering the relationship with the ORM's metadata system. This registration process includes specifying the relationship type as "BelongsTo", along with detailing the target entity and foreign key.
 *
 * Usage example:
 * ```typescript
 * class Order extends TableClass {
 *   @ForeignKeyProperty({ alias: "UserId" })
 *   public readonly userId: ForeignKey<User>;
 *
 *   @BelongsTo(() => User, { foreignKey: 'userId' })
 *   public user: User;
 * }
 * ```
 * In this example, `@BelongsTo` decorates the `user` field of the `Order` entity, establishing a "BelongsTo" relationship with the `User` entity via the `userId` foreign key. This decoration signifies that each `Order` instance is related to a specific `User` instance.
 */
function BelongsTo<
  Source extends DynaRecord,
  FK extends ForeignEntityAttribute<Source>
>(
  getTarget: () => EntityClass<BelongsToTarget<Source, FK>>,
  props: BelongsToProps<Source, FK> & {
    foreignKey: SingleTargetForeignKey<Source, FK>;
  }
): (
  _value: undefined,
  context: ClassFieldDecoratorContext<Source, BelongsToField<Source, FK>>
) => void;
function BelongsTo(
  getTarget: () => EntityClass<DynaRecord> | PolymorphicTargetClasses,
  props: { foreignKey: unknown }
) {
  return function (
    _value: undefined,
    context: ClassFieldDecoratorContext<DynaRecord>
  ) {
    context.addInitializer(function (this: DynaRecord) {
      const target = getTarget();
      const propertyName = context.name as keyof DynaRecord;
      const foreignKey = props.foreignKey as ForeignKeyProperty;

      if (isTargetList(target)) {
        Metadata.addEntityRelationship(this.constructor.name, {
          type: "BelongsTo",
          polymorphic: true,
          propertyName,
          foreignKey,
          targets: target
        });
        return;
      }

      Metadata.addEntityRelationship(this.constructor.name, {
        type: "BelongsTo",
        propertyName,
        target,
        foreignKey
      });
    });
  };
}

/**
 * Whether a relationship's target function returned a list of classes, which
 * makes it polymorphic. `Array.isArray` does not narrow a readonly tuple.
 */
const isTargetList = (
  target: EntityClass<DynaRecord> | PolymorphicTargetClasses
): target is PolymorphicTargetClasses => Array.isArray(target);

export default BelongsTo;
