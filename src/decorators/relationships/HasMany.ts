import Metadata from "../../metadata/index.js";
import type DynaRecord from "../../DynaRecord.js";
import type { EntityClass, ForeignKeyProperty } from "../../types.js";
import { type ForeignKeyTo } from "../types.js";

interface HasManyProps<T extends DynaRecord, K extends DynaRecord> {
  /**
   * The foreign key on the target entity that references this entity. It must
   * be declared to reference this entity: as `ForeignKey<ThisEntity>`, a
   * polymorphic foreign key listing it, or a bare `ForeignKey`.
   */
  foreignKey: ForeignKeyTo<T, K>;

  /**
   * Specifies whether the relationship is unidirectional. When set to `true`, the relationship supports access patterns in only one direction, reducing denormalized data.
   * This is useful when bidirectional access patterns are unnecessary.
   *
   * @default false
   */
  uniDirectional?: boolean;
}

/**
 * Declares that this entity has many entities of another type: each target
 * entity's foreign key references this entity.
 *
 * `foreignKey` names that foreign key on the target entity, and it must be
 * declared to reference this entity: `ForeignKey<ThisEntity>` (or
 * `NullableForeignKey<ThisEntity>`), a polymorphic foreign key that lists this
 * entity, or a bare `ForeignKey`. dyna-record writes a foreign key's links only
 * into the partitions of the entities it references, so a relationship
 * through a foreign key to another entity could never be populated: the types
 * reject it, and metadata initialization logs a warning for it (or fails, for
 * a polymorphic foreign key) when types are bypassed.
 *
 * Set `uniDirectional: true` to keep the children in this entity's partition
 * without copying this entity into each child's partition.
 *
 * @typeParam T - The target entity, which declares the foreign key.
 * @typeParam K - The entity the decorator is applied to.
 * @param getTarget - Returns the target entity class. A function, so classes can reference each other.
 * @param props - The target's foreign key that references this entity, and whether the relationship is uni-directional.
 * @returns A class field decorator for a property typed as an array of the target entity.
 *
 * @example
 * ```typescript
 * @Entity
 * class Store extends MyTable {
 *   declare readonly type: "Store";
 *
 *   @HasMany(() => Listing, { foreignKey: "storeId" })
 *   public readonly listings: Listing[];
 * }
 *
 * @Entity
 * class Listing extends MyTable {
 *   declare readonly type: "Listing";
 *
 *   @ForeignKeyAttribute(() => Store)
 *   public readonly storeId: ForeignKey<Store>;
 *
 *   @BelongsTo(() => Store, { foreignKey: "storeId" })
 *   public readonly store: Store;
 * }
 * ```
 *
 * @example A parent of a polymorphic child
 * ```typescript
 * // Image.ownerId is ForeignKey<Listing | Store>, so Listing can name it
 * @Entity
 * class Listing extends MyTable {
 *   declare readonly type: "Listing";
 *
 *   @HasMany(() => Image, { foreignKey: "ownerId" })
 *   public readonly images: Image[];
 * }
 * ```
 */
function HasMany<T extends DynaRecord, K extends DynaRecord>(
  getTarget: () => EntityClass<T>,
  props: HasManyProps<T, K>
) {
  return (_value: undefined, context: ClassFieldDecoratorContext<K, T[]>) => {
    context.addInitializer(function (this: K) {
      const target = getTarget();

      if (props.uniDirectional === true) {
        Metadata.addEntityRelationship(target.name, {
          type: "OwnedBy",
          propertyName: props.foreignKey as keyof DynaRecord,
          foreignKey: props.foreignKey as ForeignKeyProperty,
          target: this.constructor as EntityClass<K>
        });
      }

      Metadata.addEntityRelationship(this.constructor.name, {
        type: "HasMany",
        propertyName: context.name as keyof DynaRecord,
        target,
        foreignKey: props.foreignKey as ForeignKeyProperty,
        uniDirectional: props.uniDirectional
      });
    });
  };
}

export default HasMany;
