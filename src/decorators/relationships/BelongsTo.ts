import Metadata from "../../metadata/index.js";
import registerOnce from "../registerOnce.js";
import { isPolymorphicTargetList } from "../../metadata/utils.js";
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
 * rejects a BelongsTo whose classes differ from its foreign key's, a listed
 * class that declares no `@HasOne` or `@HasMany` back through the foreign key,
 * since that parent's link would have no shape to be written in, and a parent
 * that declares a `uniDirectional` `@HasMany` through the same foreign key,
 * since this BelongsTo keeps a copy of the parent in this entity's partition.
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
 * The parent must declare a `@HasOne` or `@HasMany` back to this entity
 * through the same foreign key: it gives the link a BelongsTo writes into the
 * parent's partition its shape.
 * Metadata initialization throws when the parent declares neither, naming both
 * entities. To reference a parent without the links and copies, declare the
 * foreign key alone, with no BelongsTo; its existence is still checked on
 * every write.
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
    registerOnce(context, function (this: DynaRecord) {
      const target = getTarget();
      const propertyName = context.name as keyof DynaRecord;
      const foreignKey = props.foreignKey as ForeignKeyProperty;

      if (isPolymorphicTargetList(target)) {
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

export default BelongsTo;
