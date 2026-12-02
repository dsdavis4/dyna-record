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
 * Each parent declares an ordinary `@HasOne` or `@HasMany` through the foreign
 * key, and different parents may use different kinds. Metadata initialization
 * rejects a BelongsTo whose classes differ from its foreign key's, and a
 * parent that declares a `uniDirectional` `@HasMany` through the same foreign
 * key, since this BelongsTo keeps a copy of the parent in this entity's
 * partition.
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
 * Declares that this entity belongs to another entity, through a foreign key
 * declared on this entity.
 *
 * The property is optional exactly when the foreign key is a
 * `NullableForeignKey`, and required otherwise. A BelongsTo also keeps a copy
 * of the parent in this entity's partition, so the parent can be included
 * when this entity is read.
 *
 * @typeParam Source - The entity the decorator is applied to.
 * @typeParam FK - The foreign key property on `Source`.
 * @param getTarget - Returns the parent entity class. A function, so classes can reference each other.
 * @param props - The foreign key on this entity that references the parent.
 * @returns A class field decorator for a property typed as the parent entity.
 *
 * @example
 * ```typescript
 * @Entity
 * class Listing extends MyTable {
 *   declare readonly type: "Listing";
 *
 *   @ForeignKeyAttribute(() => Store, { alias: "StoreId" })
 *   public readonly storeId: ForeignKey<Store>;
 *
 *   @BelongsTo(() => Store, { foreignKey: "storeId" })
 *   public readonly store: Store; // required: the foreign key is not nullable
 *
 *   @ForeignKeyAttribute(() => Brand, { alias: "BrandId", nullable: true })
 *   public readonly brandId?: NullableForeignKey<Brand>;
 *
 *   @BelongsTo(() => Brand, { foreignKey: "brandId" })
 *   public readonly brand?: Brand; // optional: the foreign key is nullable
 * }
 * ```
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
