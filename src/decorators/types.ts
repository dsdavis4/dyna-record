import type DynaRecord from "../DynaRecord.js";
import { type EntityAttributesOnly } from "../operations/types.js";
import type {
  NullableForeignKey,
  ForeignKey,
  Optional,
  ExtractForeignKeyTarget
} from "../types.js";

/**
 * Returns attributes on the provided model which are EntityAttributes of type ForeignKey
 */
export type ForeignEntityAttribute<T extends DynaRecord> = {
  [K in keyof T]: T[K] extends ForeignKey
    ? K
    : T[K] extends NullableForeignKey
      ? Optional<K>
      : never;
}[keyof EntityAttributesOnly<T>];

/**
 * The foreign key attributes of `T` that can reference `Parent`: those whose
 * declared target includes `Parent`. A bare `ForeignKey`, whose target is
 * `DynaRecord`, can reference any entity; a polymorphic foreign key can
 * reference each of its targets.
 *
 * A parent's `@HasOne` and `@HasMany` name one of these, so a relationship
 * cannot point at a foreign key that references some other entity.
 *
 * @typeParam T - The child entity declaring the foreign key.
 * @typeParam Parent - The parent entity declaring the relationship.
 *
 * @example
 * ```typescript
 * @Entity
 * class Listing extends MyTable {
 *   declare readonly type: "Listing";
 *
 *   // ForeignKeyTo<Image, Listing> is "ownerId": it references Listing among its targets
 *   @HasMany(() => Image, { foreignKey: "ownerId" })
 *   public readonly images: Image[];
 *
 *   // Compile error: Order.storeId references Store, never a Listing
 *   @HasMany(() => Order, { foreignKey: "storeId" })
 *   public readonly orders: Order[];
 * }
 * ```
 */
export type ForeignKeyTo<T extends DynaRecord, Parent extends DynaRecord> = {
  [K in keyof EntityAttributesOnly<T>]-?: K extends keyof T
    ? NonNullable<T[K]> extends ForeignKey | NonNullable<NullableForeignKey>
      ? [Parent] extends [ExtractForeignKeyTarget<T[K]>]
        ? K
        : never
      : never
    : never;
}[keyof EntityAttributesOnly<T>];

/**
 * Represents the properties of an attribute that are configurable via the attribute decorators (EX: {@link StringAttribute}, {@link NumberAttribute}).
 */
export interface AttributeOptions {
  /**
   * An optional alias for the attribute as represented in the database table.
   *
   * This alias is used as the column name in the database table corresponding to
   * the entity. If omitted, the ORM defaults to using the attribute's key as defined
   * within the entity model. Specifying an alias allows for mapping between the
   * entity's attribute names in the code and their respective column names in
   * the database, providing flexibility in naming conventions and supporting
   * scenarios where column names in the database differ from attribute names in the code.
   *
   * The resulting table attribute name must be unique within the entity: no
   * other attribute, foreign key or type field of the entity, and none of
   * its table's keys or default fields, may be stored under it. Metadata
   * initialization throws when two properties share one.
   */
  alias?: string;

  /**
   * Whether or not the attribute is nullable. Defaults to false
   */
  nullable?: boolean;
}

/**
 * Attribute options for attributes which are not nullable
 */
export type NonNullAttributeOptions = Omit<AttributeOptions, "nullable">;

/**
 * Do not allow ForeignKey or NullableForeignKey types when using the Attribute decorator
 */
export type NotForeignKey<T> = T extends ForeignKey | NullableForeignKey
  ? never
  : T;

export type AttributeDecoratorContext<
  T extends DynaRecord,
  K,
  P extends AttributeOptions
> = ClassFieldDecoratorContext<T, P["nullable"] extends true ? Optional<K> : K>;
