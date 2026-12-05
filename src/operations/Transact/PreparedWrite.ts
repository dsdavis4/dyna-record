import type DynaRecord from "../../DynaRecord.js";
import type { EntityClass } from "../../types.js";
import type { WriteTurn } from "../utils/index.js";

/**
 * What the transaction committing a prepared write needs from it
 *
 * @property {EntityClass} entity - The entity class whose table the write is on. For a JoinTable write, one of the two entities it links, which share a table
 * @property {string} label - Names the write in errors, such as `Order.create`
 * @property {Function} run - Reads and builds the write in its turn of the transaction, then resolves to the write's result once the transaction commits
 */
export interface PreparedWriteDetails<Result> {
  entity: EntityClass<DynaRecord>;
  label: string;
  run: (turn: WriteTurn) => Promise<Result>;
}

/**
 * A write described but not sent: a create, update or delete that commits
 * with others, in one transaction, when passed to the table class's
 * `transact`. Only `prepare()` makes one, on an entity class, an entity
 * instance or a JoinTable class; it takes exactly the arguments of the write
 * it prepares.
 *
 * Preparing a write reads and sends nothing, so prepared writes can be built,
 * stored and combined before any transaction runs. The write's attributes are
 * validated when it is prepared, as the write validates them when called; its
 * write condition is validated by `transact`, and the write reads what it
 * needs there.
 *
 * @typeParam T - The entity the write is for, which places it on that entity's table. For a JoinTable write, the first entity it links.
 * @typeParam Result - What `transact` resolves to in the write's position: what the write resolves to on its own, or `undefined` for a write that resolves to nothing.
 *
 * @example
 * ```typescript
 * const writes = [
 *   Order.prepare().update("order-1", { status: "shipped" }),
 *   Customer.prepare().update("customer-1", { phone: null })
 * ];
 * ```
 */
class PreparedWrite<T extends DynaRecord, Result> {
  /**
   * Carries the write's entity and result types. It holds no value at run
   * time
   */
  declare readonly __brand: {
    kind: "PreparedWrite";
    entity: T;
    result: Result;
  };

  readonly #details: PreparedWriteDetails<Result>;

  private constructor(details: PreparedWriteDetails<Result>) {
    this.#details = details;
    Object.freeze(this);
  }

  /**
   * Describes a write without sending it
   * @param details - What the transaction committing the write needs from it
   * @returns The prepared write, frozen
   */
  public static from<T extends DynaRecord, Result>(
    details: PreparedWriteDetails<Result>
  ): PreparedWrite<T, Result> {
    return new PreparedWrite<T, Result>(details);
  }

  /**
   * What the transaction committing a prepared write needs from it
   * @param write - The prepared write
   * @returns The write's details
   */
  public static detailsOf<Result>(
    write: PreparedWrite<DynaRecord, Result>
  ): PreparedWriteDetails<Result> {
    return write.#details;
  }

  /**
   * Whether a value is a write `prepare()` made. Only those carry the private
   * details, so a look-alike object or a write's promise is not one
   * @param value - The value to check
   * @returns true when the value is a prepared write
   */
  public static isPreparedWrite(
    value: unknown
  ): value is PreparedWrite<DynaRecord, unknown> {
    return typeof value === "object" && value !== null && #details in value;
  }
}

export default PreparedWrite;
