import type DynaRecord from "../../DynaRecord.js";
import Metadata from "../../metadata/index.js";
import type { IdAttribute as IdAttributeMarker } from "../../types.js";

/**
 * Local alias so the decorator and the marker can share the exported
 * `IdAttribute` name — the single `export { IdAttribute }` below carries both
 * the value (decorator) and type (marker) meanings.
 */
type IdAttribute<T extends string = string> = IdAttributeMarker<T>;

/**
 * An optional decorator for marking class fields as the primary identifier (ID) within the context of a single-table design entity.
 *
 * By default, if no IdAttribute is specified on an entity, then a uuid is generated for each entity
 *
 * Use this decorator to specify the field you want to use as the id for each entity. For example, if you wanted a users email to be their id.
 *
 * This decorator registers the decorated field as the unique identifier for the entity, ensuring proper entity identity management within the ORM.
 *
 * IMPORTANT! - The ID field is a required field and must be a unique identifier for each entity instance. It cannot be applied to nullable attributes
 *
 * Declare the property with the {@link IdAttribute} type: applying the decorator to a property declared without it is a compile error. The type is what lets `update` refuse the id field: an id cannot change once the entity is created, so the id field and the entity's `id` always hold the same value. A payload that carries the id field is a compile error in `update`, including one spread from an entity, and a payload that bypasses the types throws a `ValidationError` before anything is sent. `create` takes it as a plain value.
 *
 * @template T The entity the decorator is applied to, extending {@link DynaRecord}.
 * @template K The type of the field being marked as the ID.
 * @param _value This parameter is unused but required for compatibility with the class field decorator structure.
 * @param context Provides metadata about the field being decorated, including its name and class.
 * @returns A class field decorator function that registers the decorated field as the entity's ID within the ORM metadata system.
 *
 * @example
 * ```typescript
 * @Entity
 * class Customer extends MyTable {
 *   declare readonly type: "Customer";
 *
 *   @IdAttribute
 *   @StringAttribute({ alias: "Email" })
 *   public readonly email: IdAttribute;
 * }
 *
 * const customer = await Customer.create({ email: "jane@example.com" });
 * customer.id; // "jane@example.com"
 *
 * // A compile error, and a ValidationError at runtime: an id cannot change
 * await Customer.update(customer.id, { email: "jane.smith@example.com" });
 * ```
 *
 * @example A foreign key as the id
 * ```typescript
 * @Entity
 * class StoreSettings extends MyTable {
 *   declare readonly type: "StoreSettings";
 *
 *   // One settings row per store, whose id is the store's id
 *   @IdAttribute
 *   @ForeignKeyAttribute(() => Store)
 *   public readonly storeId: IdAttribute<ForeignKey<Store>>;
 * }
 * ```
 */
function IdAttribute<T extends DynaRecord, K extends IdAttribute>(
  _value: undefined,
  context: ClassFieldDecoratorContext<T, K>
) {
  const registration = {};
  const register = function (this: T): void {
    Metadata.addEntityIdField(this.constructor.name, context.name.toString());
  };

  return function (this: T, value: K) {
    Metadata.registerOnce(this, registration, register);
    return value;
  };
}

export { IdAttribute };
