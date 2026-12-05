import { TransactWriteBuilder } from "../../dynamo-utils/index.js";
import { ValidationError } from "../../errors.js";
import Metadata, { type TableMetadata } from "../../metadata/index.js";
import type { WriteTurn } from "../utils/index.js";
import PreparedWrite, { type PreparedWriteDetails } from "./PreparedWrite.js";

/**
 * A prepared write placed in the transaction
 *
 * @property {number} index - The write's position in the array passed to `transact`
 * @property {PreparedWriteDetails} details - What the transaction needs from the write
 */
interface PlacedWrite {
  index: number;
  details: PreparedWriteDetails<unknown>;
}

/**
 * Names what a value is, for an error about a value that is not a prepared
 * write
 * @param value - The value received
 * @returns A short description, such as `an object`
 */
const describeValue = (value: unknown): string => {
  if (value === null) return "null";
  if (Array.isArray(value)) return "an array";

  const type = typeof value;
  if (type === "undefined") return "undefined";
  return `${type === "object" ? "an" : "a"} ${type}`;
};

/**
 * Whether a value is a promise or another thenable, such as the promise a
 * write returns when it is called without `prepare()`
 * @param value - The value received
 * @returns true for a thenable
 */
const isThenable = (value: unknown): value is PromiseLike<unknown> =>
  typeof value === "object" &&
  value !== null &&
  "then" in value &&
  typeof value.then === "function";

/**
 * Commits a set of prepared writes on one table in one DynamoDB transaction.
 *
 * **What it does:**
 * - Checks that it was called on a table class, that every value is a write
 *   `prepare()` made, and that every write is on that table. Nothing is read
 *   or sent when a check fails.
 * - Starts every write at once, in array order, through its own view of one
 *   shared transaction. Each write queues what needs no read and starts its
 *   reads, so the writes read concurrently.
 * - Lets each write build from its read only after the write before it has
 *   built, so the transaction's items, placeholders and the order of its
 *   errors are the same on every run.
 * - When every write has built, commits the transaction once and resolves to
 *   each write's result, by position. When any write fails first, waits for
 *   every write to finish reading or building and throws the error of the
 *   earliest position, without sending the transaction.
 */
class Transact {
  readonly #className: string;

  /**
   * @param className - The name of the class `transact` was called on
   */
  constructor(className: string) {
    this.#className = className;
  }

  /**
   * Commits the writes in one transaction
   * @param writes - The prepared writes, as passed to `transact`
   * @returns Each write's result, by position
   * @throws {ValidationError} Before anything is read or sent, when the class is not a table class, a value is not a prepared write, or a write is on another table. Also when two writes overlap on a row, before the transaction is sent
   */
  public async run(writes: unknown): Promise<unknown[]> {
    // Copied densely, so a hole in a sparse array is checked as undefined
    // rather than skipped
    const values = Array.isArray(writes)
      ? Array.from<unknown>(writes)
      : undefined;

    // Every promise among the values is absorbed before any check can throw,
    // so a write sent on its own by mistake cannot reject unhandled; its own
    // call still reports its outcome
    values?.filter(isThenable).forEach(promise => {
      Promise.resolve(promise).catch(() => undefined);
    });

    const table = this.tableMetadata();

    if (values === undefined) {
      throw new ValidationError(
        `${this.#className}.transact takes an array of prepared writes, received ${describeValue(writes)}`
      );
    }

    const placed = this.placeWrites(values, table);

    if (placed.length === 0) return [];

    return await this.commit(placed, table);
  }

  /**
   * The metadata of the table class `transact` was called on
   * @returns The table's metadata
   * @throws {ValidationError} When the class is not a table class: an entity, or a class not decorated with `@Table`
   */
  private tableMetadata(): TableMetadata {
    const name = this.#className;

    if (Metadata.hasTable(name)) return Metadata.getTable(name);

    if (Metadata.hasEntity(name)) {
      const { tableClassName } = Metadata.getEntity(name);
      throw new ValidationError(
        `transact is called on a table class, not an entity: call ${tableClassName}.transact instead of ${name}.transact`
      );
    }

    throw new ValidationError(
      `transact is called on a table class, decorated with @Table: ${name} is not one`
    );
  }

  /**
   * Checks every value and places each prepared write in the transaction
   * @param writes - The values passed to `transact`, with no holes
   * @param table - The table `transact` was called on
   * @returns The writes, with their positions
   * @throws {ValidationError} For the earliest value that is not a prepared write, or is a write on another table
   */
  private placeWrites(writes: unknown[], table: TableMetadata): PlacedWrite[] {
    return writes.map((write, index) => {
      if (isThenable(write)) {
        throw new ValidationError(
          `The value at index ${String(index)} is a promise, not a prepared write: a write called without prepare() is sent on its own. Prepare it, such as Entity.prepare().create(...), to commit it in this transaction`
        );
      }

      if (!PreparedWrite.isPreparedWrite(write)) {
        throw new ValidationError(
          `The value at index ${String(index)} is not a prepared write: transact takes only writes made by prepare(), and received ${describeValue(write)}`
        );
      }

      const details = PreparedWrite.detailsOf(write);
      const { tableClassName } = Metadata.getEntity(details.entity.name);

      if (Metadata.getTable(tableClassName) !== table) {
        throw new ValidationError(
          `The write at index ${String(index)} (${details.label}) is on table ${tableClassName}, not ${this.#className}: a transaction commits writes on one table`
        );
      }

      return { index, details };
    });
  }

  /**
   * Builds every write into one transaction and commits it
   * @param placed - The writes, with their positions
   * @param table - The table the writes are on
   * @returns Each write's result, by position
   */
  private async commit(
    placed: PlacedWrite[],
    table: TableMetadata
  ): Promise<unknown[]> {
    const transactionBuilder = new TransactWriteBuilder(table.dynamo, {
      keyAttributes: [
        table.partitionKeyAttribute.alias,
        table.sortKeyAttribute.alias
      ]
    });
    const committed = Promise.withResolvers<undefined>();

    // Each write is started now, in array order, so what it queues before
    // its first read lands in the same order on every run. Its build waits
    // for the write before it to have built
    let previousBuilt: Promise<undefined> = Promise.resolve(undefined);
    const started = placed.map(({ index, details }) => {
      const built = Promise.withResolvers<undefined>();
      const readyToBuild = previousBuilt;
      const turn: WriteTurn = {
        transactionBuilder: transactionBuilder.forWrite({
          index,
          label: details.label
        }),
        readyToBuild: async () => {
          await readyToBuild;
        },
        commitTransaction: async () => {
          built.resolve(undefined);
          await committed.promise;
        }
      };

      const result = details.run(turn);
      // A write that fails before its commit has not built. Its result is
      // awaited only once the transaction commits, so its rejection is
      // absorbed here and reported through its build
      void result.then(() => {
        built.resolve(undefined);
      }, built.reject);
      previousBuilt = built.promise;

      return { built: built.promise, result };
    });

    // Rejects the shared commit, so every write waiting on it settles, and
    // rethrows the reason
    const abort = (reason: unknown): never => {
      committed.reject(reason);
      void committed.promise.catch(() => undefined);
      throw reason;
    };

    const builds = await Promise.allSettled(started.map(({ built }) => built));
    const failed = builds.find(build => build.status === "rejected");

    if (failed !== undefined) abort(failed.reason);

    try {
      await transactionBuilder.executeTransaction();
    } catch (error) {
      abort(error);
    }

    committed.resolve(undefined);

    return await Promise.all(started.map(({ result }) => result));
  }
}

export default Transact;
