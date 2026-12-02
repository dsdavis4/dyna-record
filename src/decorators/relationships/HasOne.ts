import Metadata from "../../metadata/index.js";
import type DynaRecord from "../../DynaRecord.js";
import type { EntityClass, ForeignKeyProperty, Optional } from "../../types.js";
import { type ForeignKeyTo } from "../types.js";

interface HasOneProps<T extends DynaRecord, K extends DynaRecord> {
  /**
   * The foreign key on the target entity that references this entity. It must
   * be declared to reference this entity: as `ForeignKey<ThisEntity>`, a
   * polymorphic foreign key listing it, or a bare `ForeignKey`.
   */
  foreignKey: ForeignKeyTo<T, K>;
}

/**
 * Declares that this entity has at most one entity of another type: the
 * target entity's foreign key references this entity.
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
 * Creating a second target entity for the same parent fails with an
 * "already has an associated" error.
 *
 * @typeParam T - The target entity, which declares the foreign key.
 * @typeParam K - The entity the decorator is applied to.
 * @param getTarget - Returns the target entity class. A function, so classes can reference each other.
 * @param props - The target's foreign key that references this entity.
 * @returns A class field decorator for an optional property typed as the target entity.
 *
 * @example
 * ```typescript
 * @Entity
 * class Store extends MyTable {
 *   declare readonly type: "Store";
 *
 *   @HasOne(() => StoreSettings, { foreignKey: "storeId" })
 *   public readonly settings?: StoreSettings;
 * }
 *
 * @Entity
 * class StoreSettings extends MyTable {
 *   declare readonly type: "StoreSettings";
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
 * // Image.ownerId is ForeignKey<Listing | Store>, so Store can name it
 * @Entity
 * class Store extends MyTable {
 *   declare readonly type: "Store";
 *
 *   @HasOne(() => Image, { foreignKey: "ownerId" })
 *   public readonly logo?: Image;
 * }
 * ```
 */
function HasOne<T extends DynaRecord, K extends DynaRecord>(
  getTarget: () => EntityClass<T>,
  props: HasOneProps<T, K>
) {
  return function (
    _value: undefined,
    context: ClassFieldDecoratorContext<K, Optional<T>>
  ) {
    context.addInitializer(function (this: K) {
      Metadata.addEntityRelationship(this.constructor.name, {
        type: "HasOne",
        propertyName: context.name as keyof DynaRecord,
        target: getTarget(),
        foreignKey: props.foreignKey as ForeignKeyProperty
      });
    });
  };
}

export default HasOne;
