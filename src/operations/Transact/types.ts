import type DynaRecord from "../../DynaRecord.js";
import type { CreateOperationOptions, CreateOptions } from "../Create/types.js";
import type { DeleteOperationOptions } from "../Delete/types.js";
import type {
  EntityAttributesInstance,
  EntityAttributesOnly
} from "../types.js";
import type { UpdateOperationOptions, UpdateOptions } from "../Update/types.js";
import type PreparedWrite from "./PreparedWrite.js";

/**
 * The prepared writes of an entity class, returned by its static `prepare()`.
 * Each takes exactly the arguments of the static write of the same name and
 * returns a {@link PreparedWrite} that commits when passed to the table
 * class's `transact`, with the result the write resolves to on its own.
 *
 * Attributes are validated when the write is prepared, throwing the
 * `ValidationError` the write throws; nothing is read or sent until
 * `transact`.
 *
 * @typeParam T - The entity class's entity.
 *
 * @example
 * ```typescript
 * const writes = [
 *   PaymentMethod.prepare().create({
 *     lastFour: "4242",
 *     customerId: "customer-1"
 *   }),
 *   Order.prepare().delete("order-2"),
 *   Customer.prepare().update(
 *     "customer-1",
 *     { status: "suspended" },
 *     { condition: { status: "active" } }
 *   )
 * ];
 * ```
 */
export interface PreparedEntityWrites<T extends DynaRecord> {
  /**
   * Prepares a create, as `Entity.create` takes it. In `transact`'s result,
   * its position holds the created entity.
   * @param attributes - Attributes of the entity to create
   * @param options - Optional operation options: the referentialIntegrityCheck flag and a write condition. See {@link CreateOperationOptions}
   * @returns The prepared create
   * @throws {@link ValidationError} When the attributes do not match the entity's schema, as the create throws.
   */
  create(
    attributes: CreateOptions<T>,
    options?: CreateOperationOptions<T>
  ): PreparedWrite<T, EntityAttributesOnly<T>>;

  /**
   * Prepares an update by id, as the static `Entity.update` takes it. In
   * `transact`'s result, its position holds `undefined`, as the update
   * resolves to nothing.
   * @param id - The id of the entity to update
   * @param attributes - Attributes to update
   * @param options - Optional operation options: the referentialIntegrityCheck flag, forceEmbed and a write condition. See {@link UpdateOperationOptions}
   * @returns The prepared update
   * @throws {@link ValidationError} When the attributes do not match the entity's schema, as the update throws.
   */
  update(
    id: string,
    attributes: UpdateOptions<T>,
    options?: UpdateOperationOptions<T>
  ): PreparedWrite<T, undefined>;

  /**
   * Prepares a delete by id, as `Entity.delete` takes it. In `transact`'s
   * result, its position holds `undefined`, as the delete resolves to
   * nothing.
   * @param id - The id of the entity to delete
   * @param options - Optional operation options: a write condition. See {@link DeleteOperationOptions}
   * @returns The prepared delete
   */
  delete(
    id: string,
    options?: DeleteOperationOptions<T>
  ): PreparedWrite<T, undefined>;
}

/**
 * The prepared writes of an entity instance, returned by its `prepare()`.
 * Each takes exactly the arguments of the instance write of the same name and
 * returns a {@link PreparedWrite} that commits when passed to the table
 * class's `transact`, with the result the write resolves to on its own.
 *
 * @typeParam T - The instance's entity.
 *
 * @example
 * ```typescript
 * const customer = await Customer.findById("customer-1");
 *
 * if (customer !== undefined) {
 *   const suspend = customer.prepare().update({ status: "suspended" });
 * }
 * ```
 */
export interface PreparedInstanceWrites<T extends DynaRecord> {
  /**
   * Prepares an update of the instance, as `entity.update` takes it. In
   * `transact`'s result, its position holds the updated instance, as the
   * update returns it.
   * @param attributes - Attributes to update
   * @param options - Optional operation options: the referentialIntegrityCheck flag, forceEmbed and a write condition. See {@link UpdateOperationOptions}
   * @returns The prepared update
   * @throws {@link ValidationError} When the attributes do not match the entity's schema, as the update throws.
   */
  update(
    attributes: UpdateOptions<T>,
    options?: UpdateOperationOptions<T>
  ): PreparedWrite<T, EntityAttributesInstance<T>>;
}

/**
 * The error surface presented when `transact` is called on an entity class
 * instead of its table class.
 *
 * Never written by hand: an entity class takes this type's place as
 * `transact`'s `this`, so the compile error quotes its message.
 *
 * @example
 * ```typescript
 * // Compile error naming this surface: call MyTable.transact
 * await Order.transact([Order.prepare().delete("order-1")]);
 * ```
 */
export interface TransactOnEntityError {
  __transactError: "transact is called on the table class, not an entity: call it on the class decorated with @Table";
}

/**
 * The class `transact` may be called on: a table class, whose instances `T`
 * every entity on the table extends.
 *
 * Every entity narrows `type` to its class name, while the table class leaves
 * it `string`, so an entity class resolves to {@link TransactOnEntityError}
 * and the call fails to compile.
 *
 * @typeParam T - The table class's instance type.
 */
export type TransactTableClass<T extends DynaRecord> = (abstract new () => T) &
  (string extends T["type"] ? typeof DynaRecord : TransactOnEntityError);

/**
 * What `transact` resolves to: each write's result, by position.
 *
 * For an array literal, each position is typed by its write: the created
 * entity for a create, the updated instance for an instance update, and
 * `undefined` for a static update, a delete and a JoinTable write. For an
 * array built at run time, whose positions are not known, it is an array of
 * the union of the writes' results.
 *
 * @typeParam Writes - The prepared writes passed to `transact`.
 *
 * @example
 * ```typescript
 * // [EntityAttributesOnly<PaymentMethod>, undefined, EntityAttributesInstance<Customer>]
 * const [paymentMethod, , suspended] = await MyTable.transact([
 *   PaymentMethod.prepare().create({ lastFour: "4242", customerId: "customer-1" }),
 *   Order.prepare().delete("order-2"),
 *   customer.prepare().update({ status: "suspended" })
 * ]);
 * ```
 */
export type TransactResults<
  Writes extends readonly PreparedWrite<DynaRecord, unknown>[]
> = {
  -readonly [I in keyof Writes]: Writes[I] extends PreparedWrite<
    DynaRecord,
    infer Result
  >
    ? Result
    : never;
};
