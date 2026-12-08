import type DynamoClient from "./DynamoClient.js";
import {
  TransactionCanceledException,
  type CancellationReason
} from "@aws-sdk/client-dynamodb";
import { unmarshall, type NativeAttributeValue } from "@aws-sdk/util-dynamodb";
import {
  ConditionalCheckFailedError,
  TransactionWriteFailedError,
  WriteConditionFailedError,
  type WriteConditionGuard
} from "./errors.js";
import Logger from "../Logger.js";
import { ValidationError } from "../errors.js";
import { checkFailedError, type CheckFailureSpec } from "./checkFailure.js";
import { parenthesize } from "./conditionExpression.js";
import type {
  TransactWriteItems,
  ConditionCheck,
  Put,
  Update,
  Delete
} from "./types.js";

/**
 * Identifies one row of a table: the table and the row's full primary key,
 * under the table's key aliases (EX: `{ PK: "Customer#1", SK: "Customer" }`)
 */
export interface TransactRowKey {
  TableName: string;
  Key: Record<string, NativeAttributeValue>;
}

/**
 * The row a write-condition guard or library pin is merged onto
 *
 * @property {CheckFailureSpec} missingRowFailure - Reported when the row does not exist at commit: not-found for the entity's own row, a foreign-key or not-related failure for any other row. The first one given for a row is kept
 */
export interface TransactConditionRow extends TransactRowKey {
  missingRowFailure: CheckFailureSpec;
}

/**
 * A compiled condition expression with the names and values it references,
 * ready to AND onto a queued item. Its value placeholders must not be bound
 * to another value on the item it lands on — draw a fresh prefix from
 * {@link TransactionBuilder.nextPlaceholderPrefix} for every fragment
 */
export interface ConditionFragment {
  ConditionExpression: string;
  ExpressionAttributeNames?: Record<string, string>;
  ExpressionAttributeValues?: Record<string, NativeAttributeValue>;
}

/**
 * A consumer's write-condition guard on one row
 *
 * @property {string} entity - The name of the entity being written
 * @property {string} id - The id of the entity being written
 * @property {WriteConditionGuard} guard - Which guard this is, as the error names it
 * @property {ConditionFragment} condition - The compiled condition
 * @property {TransactRowKey} [pinnedBy] - The row carrying the library pin the guard's target was resolved through, when that pin sits on another row. A failed guard is not reported when its pin row fails a library check, because the guard may have been evaluated against the wrong row
 */
export interface ConsumerGuard {
  entity: string;
  id: string;
  guard: WriteConditionGuard;
  condition: ConditionFragment;
  pinnedBy?: TransactRowKey;
}

/**
 * A library pin on one row: the write only commits while the row's attribute
 * still holds the value the library read or resolved a guard through (EX: the
 * foreign key read before an update, or a child's foreign key pointing at its
 * parent), or, when no value is given, while the attribute is still absent
 * (EX: a nullable foreign key that was unset when read)
 *
 * @property {string} attribute - The table attribute name, which must be a valid expression token
 * @property {string} [value] - The value the attribute must hold. Omitted, the attribute must be absent
 * @property {boolean} [allowMissingRow] - The pin also holds when the row no longer exists (EX: a parent read for a create with `referentialIntegrityCheck: false`, which never requires the parent to exist). Such a pin never requires its row to exist; a guard or other pin on the same row still does
 * @property {CheckFailureSpec} failure - Reported when the row exists but the attribute no longer holds the value (or is no longer absent): a concurrent change or a not-related failure
 */
export interface LibraryPin {
  attribute: string;
  value?: string;
  allowMissingRow?: boolean;
  failure: CheckFailureSpec;
}

/**
 * One write of a combined transaction, as the builder's per-write view names
 * it in an overlap error
 *
 * @property {number} index - The write's position in the combined transaction
 * @property {string} label - The write's entity and operation (EX: `Order.update`)
 */
export interface TransactWrite {
  index: number;
  label: string;
}

/**
 * A consumer guard as tracked on the item it was merged onto
 */
interface TrackedGuard extends Pick<ConsumerGuard, "entity" | "id" | "guard"> {
  /**
   * The write of a combined transaction that added the guard
   */
  write?: TransactWrite;
  /**
   * The index of the item carrying the guard's pin, when it sits on another
   * item
   */
  pinIndex?: number;
}

/**
 * What a queued item's failed condition is attributed to
 */
interface TransactItemDescriptor {
  /**
   * What the item's own condition reports when it fails
   */
  failure?: CheckFailureSpec;
  /**
   * Reported when a guarded or pinned row does not exist
   */
  missingRowFailure?: CheckFailureSpec;
  /**
   * Whether the item is a guard-only ConditionCheck that does not yet
   * require its row to exist, because only pins that allow a missing row
   * landed on it
   */
  existenceOptional?: boolean;
  /**
   * Whether the item writes its row (a Put, Update or Delete), rather than
   * only checking it
   */
  writesRow?: boolean;
  /**
   * The write of a combined transaction that queued the item
   */
  owner?: TransactWrite;
  /**
   * The writes of a combined transaction with an item, pin or guard on the
   * item's row
   */
  touchedBy?: TransactWrite[];
  pins: LibraryPin[];
  guards: TrackedGuard[];
}

/**
 * How a builder is created
 *
 * @property {string[]} [keyAttributes] - The table's key attribute names, set for a combined transaction
 * @property {Object} [view] - The shared state and write of a per-write view, set only by {@link TransactionBuilder.forWrite}
 */
interface TransactionBuilderOptions {
  keyAttributes?: string[];
  view?: { core: TransactionCore; write: TransactWrite };
}

/**
 * The state one transaction's builders share: a standalone write's builder
 * has its own, and the per-write views of a combined transaction share one
 */
interface TransactionCore {
  items: TransactWriteItems;
  descriptors: Map<number, TransactItemDescriptor>;
  /**
   * The rows of the ConditionChecks added only to carry a guard or pin, which
   * no library item may share
   */
  guardOnlyRows: TransactRowKey[];
  placeholderPrefixCount: number;
  /**
   * The table's key attribute names, which identify a Put's row. Set for a
   * combined transaction, whose per-write views compare rows across writes
   */
  keyAttributes?: string[];
}

/**
 * Any operation a transaction item carries. Each holds its own condition,
 * names and values
 */
type TransactOperation = Put | Update | Delete | ConditionCheck;

/**
 * An item queued on a row and the operation it carries
 */
interface QueuedOperation {
  index: number;
  operation: TransactOperation;
}

/**
 * Returns the operation a transaction item carries
 * @param item - The transaction item
 * @returns The item's operation
 */
const operationOf = (
  item: TransactWriteItems[number]
): TransactOperation | undefined =>
  item.Put ?? item.Update ?? item.Delete ?? item.ConditionCheck;

/**
 * Whether a transaction item writes or checks the given row. A Put's key
 * sits inside its `Item`; every other operation carries a `Key`
 * @param item - The transaction item
 * @param row - The row to match
 * @returns Whether the item targets the row
 */
const targetsRow = (
  item: TransactWriteItems[number],
  row: TransactRowKey
): boolean => {
  const attributes =
    item.Put?.Item ??
    item.Update?.Key ??
    item.Delete?.Key ??
    item.ConditionCheck?.Key;
  const operation = operationOf(item);

  return (
    operation?.TableName === row.TableName &&
    attributes !== undefined &&
    Object.entries(row.Key).every(([name, value]) => attributes[name] === value)
  );
};

/**
 * Returns the bindings of a merged item: the item's own with the fragment's
 * added, in a fresh map, so a map the item shares with other items is never
 * written into
 * @param row - The row being merged onto, for the error message
 * @param existing - The item's bindings
 * @param added - The fragment's bindings
 * @returns The merged bindings, or undefined when the fragment binds nothing
 * @throws When a placeholder already on the item would be bound to a different value
 */
const mergeBindings = <V>(
  row: TransactRowKey,
  existing: Record<string, V> | undefined,
  added: Record<string, V> | undefined
): Record<string, V> | undefined => {
  if (added === undefined || Object.keys(added).length === 0) return undefined;

  for (const [placeholder, value] of Object.entries(added)) {
    if (
      existing !== undefined &&
      placeholder in existing &&
      existing[placeholder] !== value
    ) {
      throw new Error(
        `Write condition merge would rebind '${placeholder}' on the item for key ${JSON.stringify(row.Key)} to a different value`
      );
    }
  }

  return { ...existing, ...added };
};

/**
 * Returns a key attribute of a row, which proves whether the row exists,
 * since every item holds its whole primary key
 * @param row - The row
 * @returns The attribute name (EX: `PK`)
 */
const keyAttributeOf = (row: TransactRowKey): string => {
  const [keyAttribute] = Object.keys(row.Key);
  return keyAttribute;
};

/**
 * Returns the condition requiring a row to exist
 * @param row - The row
 * @returns The condition (EX: `attribute_exists(PK)`)
 */
const rowExists = (row: TransactRowKey): string =>
  `attribute_exists(${keyAttributeOf(row)})`;

/**
 * Returns the condition that holds while a row does not exist
 * @param row - The row
 * @returns The condition (EX: `attribute_not_exists(PK)`)
 */
const rowMissing = (row: TransactRowKey): string =>
  `attribute_not_exists(${keyAttributeOf(row)})`;

/**
 * Builds the error for two writes of a combined transaction that share a row
 * one of them writes
 * @param first - One write
 * @param second - The other write
 * @param row - The shared row
 * @returns The error
 */
const overlapError = (
  first: TransactWrite,
  second: TransactWrite,
  row: TransactRowKey
): ValidationError => {
  const [a, b] = first.index < second.index ? [first, second] : [second, first];
  return new ValidationError(
    `The writes at index ${String(a.index)} (${a.label}) and index ${String(b.index)} (${b.label}) both touch the row with key ${JSON.stringify(row.Key)}, which at least one of them writes. A row one write in a transaction writes cannot be touched by another: commit them in separate transactions`
  );
};

/**
 * Converts a cancellation reason's returned row to native values.
 *
 * lib-dynamodb unmarshalls only a successful command's output, so the row on
 * a cancellation reason arrives as raw `AttributeValue`s. The row is read for
 * attribution only; it is never logged or attached to an error
 * @param reason - The cancellation reason
 * @returns The returned row, or undefined when the reason carries none
 */
const returnedRow = (
  reason: CancellationReason
): Record<string, NativeAttributeValue> | undefined =>
  reason.Item === undefined ? undefined : unmarshall(reason.Item);

/**
 * Describes a consumer guard for an error message
 * @param guard - The guard
 * @returns The description
 */
const describeGuard = (guard: WriteConditionGuard): string => {
  if (guard.kind === "self") return "its own row";

  if (guard.kind === "foreignKey") return `foreign key '${guard.name}'`;

  const id = guard.id === undefined ? "" : ` (ID '${guard.id}')`;
  return `relationship '${guard.name}'${id}`;
};

/**
 * Build and executes a [TransactWriteItems](https://docs.aws.amazon.com/amazondynamodb/latest/APIReference/API_TransactWriteItems.html) request
 *
 * Write-condition guards and library pins are merged onto the item already
 * queued on their row ({@link TransactionBuilder.addGuard},
 * {@link TransactionBuilder.addPin}), after every library
 * item is queued. A transaction with neither sends exactly the items queued.
 */
class TransactionBuilder {
  readonly #core: TransactionCore;
  /**
   * The write this builder queues for, when it is a per-write view of a
   * combined transaction
   */
  readonly #write?: TransactWrite;
  readonly #dynamo: DynamoClient;

  /**
   * @param dynamo - The client of the table this transaction writes to
   * @param options - For a combined transaction: the table's key attribute names, which identify a Put's row across writes; or, for a per-write view, the shared state and the view's write
   */
  constructor(dynamo: DynamoClient, options: TransactionBuilderOptions = {}) {
    this.#dynamo = dynamo;
    if (options.view !== undefined) {
      this.#core = options.view.core;
      this.#write = options.view.write;
    } else {
      this.#core = {
        items: [],
        descriptors: new Map(),
        guardOnlyRows: [],
        placeholderPrefixCount: 0,
        ...(options.keyAttributes !== undefined && {
          keyAttributes: options.keyAttributes
        })
      };
    }
  }

  /**
   * Returns a view of this transaction for one write of a combined
   * transaction. Every view queues into the same items, so the transaction
   * still commits once, and each records the write that queued what.
   *
   * Through views, a row that several writes only check, pin or guard is
   * merged into one item, and a row one write writes while another write
   * touches it throws, because a transaction may hold one operation per row
   * and the second write would be built from a row the first changes.
   * @param write - The write the view queues for
   * @returns The view
   */
  public forWrite(write: TransactWrite): TransactionBuilder {
    return new TransactionBuilder(this.#dynamo, {
      view: { core: this.#core, write }
    });
  }

  /**
   * The write of a combined transaction this view queues for, so a failure the
   * write finds before anything is sent can name its position. Undefined for
   * a standalone write's builder
   */
  public get transactWrite(): TransactWrite | undefined {
    return this.#write;
  }

  /**
   * Execute the transaction
   */
  public async executeTransaction(): Promise<void> {
    try {
      const response = await this.#dynamo.transactWriteItems({
        TransactItems: this.#core.items
      });
      Logger.log("Transaction successful:", response);
    } catch (error) {
      if (error instanceof TransactionCanceledException) {
        throw this.buildTransactionCanceledException(error);
      }

      throw error;
    }
  }

  /**
   * Add a conditional check to the transaction
   * @param item
   */
  public addConditionCheck(
    item: ConditionCheck,
    conditionFailure: CheckFailureSpec
  ): void {
    this.queue({ ConditionCheck: item }, conditionFailure);
  }

  /**
   * Add a put operation to the transaction
   * @param item
   */
  public addPut(item: Put, conditionFailure?: CheckFailureSpec): void {
    this.queue({ Put: item }, conditionFailure);
  }

  /**
   * Add an update operation to the transaction
   * @param item
   */
  public addUpdate(item: Update, conditionFailure?: CheckFailureSpec): void {
    this.queue({ Update: item }, conditionFailure);
  }

  /**
   * Replaces the tracked condition failure for an already-queued
   * update item, for conditions appended to the item after it was queued
   * @param item The queued update item, matched by reference
   * @param failure The replacement failure spec
   */
  public overrideConditionFailure(
    item: Update,
    failure: CheckFailureSpec
  ): void {
    const idx = this.#core.items.findIndex(
      transactionItem => transactionItem.Update === item
    );
    if (idx !== -1) {
      this.descriptorAt(idx).failure = failure;
    }
  }

  /**
   * Add a delete operation to the transaction
   * @param item
   */
  public addDelete(item: Delete, conditionFailure?: CheckFailureSpec): void {
    this.queue({ Delete: item }, conditionFailure);
  }

  /**
   * Returns a value placeholder prefix no other fragment or pin of this
   * transaction uses (EX: `wc1_`), for compiling one condition fragment. A
   * filter builder numbers placeholders from zero per instance, so two
   * fragments compiled separately would otherwise bind the same placeholder
   */
  public nextPlaceholderPrefix(): string {
    return `wc${String(++this.#core.placeholderPrefixCount)}_`;
  }

  /**
   * Merges a consumer's write-condition guard onto its row.
   *
   * The guard's condition is parenthesized and ANDed onto the item queued on
   * the row, or onto a new ConditionCheck requiring the row's existence when
   * nothing is queued there. The item returns the row it failed on, so a
   * cancellation can be attributed.
   *
   * Call only in an operation that carries a condition, after every library
   * item is queued: an item queued later onto a guard-only row throws.
   * @param row - The row the guard checks
   * @param guard - The guard
   * @throws When the guard's pin row holds no queued item, or a placeholder would be rebound
   */
  public addGuard(row: TransactConditionRow, guard: ConsumerGuard): void {
    const pinIndex =
      guard.pinnedBy === undefined
        ? undefined
        : this.pinIndexOf(guard.pinnedBy);
    const index = this.mergeOntoRow(row, guard.condition);

    this.descriptorAt(index).guards.push({
      entity: guard.entity,
      id: guard.id,
      guard: guard.guard,
      ...(pinIndex !== undefined && { pinIndex }),
      ...(this.#write !== undefined && { write: this.#write })
    });
  }

  /**
   * Merges a library pin onto its row, the same way as
   * {@link addGuard}. The pin is compiled here, so the expression and the
   * check run against a returned row on cancellation can never disagree.
   *
   * A pin the row already carries, on the same attribute with the same value
   * or the same absence, is not added again: it checks nothing new, and the
   * first pin's failure spec reports the same failure. A pin on the same
   * attribute with a different value is added, so the write fails, as no row
   * could hold both.
   *
   * A pin that allows a missing row compiles to "the row does not exist OR
   * the pin holds". When it is the first condition on a row with nothing
   * queued, its ConditionCheck does not require the row to exist; a guard or
   * a pin that does not allow a missing row, merged later, adds that
   * requirement back. A pin that allows a missing row and one that does not
   * are different checks, even on the same attribute and value.
   * @param row - The row the pin checks
   * @param pin - The pin
   * @throws When a placeholder would be rebound
   */
  public addPin(row: TransactConditionRow, pin: LibraryPin): void {
    const queued = this.queuedOnRow(row);
    const alreadyPinned =
      queued !== undefined &&
      this.#core.descriptors
        .get(queued.index)
        ?.pins.some(
          existing =>
            existing.attribute === pin.attribute &&
            existing.value === pin.value &&
            existing.allowMissingRow === pin.allowMissingRow
        ) === true;
    if (alreadyPinned) {
      // Not added again, but the row still may not be one another write
      // writes, and this write now touches it
      this.assertNotWrittenByOther(queued.index, row);
      if (this.#write !== undefined) {
        this.touch(this.descriptorAt(queued.index), this.#write);
      }
      return;
    }

    const name = `#${pin.attribute}`;
    let fragment: ConditionFragment;

    if (pin.value === undefined) {
      fragment = {
        ConditionExpression: `attribute_not_exists(${name})`,
        ExpressionAttributeNames: { [name]: pin.attribute }
      };
    } else {
      const valuePlaceholder = `:${this.nextPlaceholderPrefix()}${pin.attribute}`;
      fragment = {
        ConditionExpression: `${name} = ${valuePlaceholder}`,
        ExpressionAttributeNames: { [name]: pin.attribute },
        ExpressionAttributeValues: { [valuePlaceholder]: pin.value }
      };
    }

    const allowMissingRow = pin.allowMissingRow === true;
    if (allowMissingRow) {
      fragment = {
        ...fragment,
        ConditionExpression: `${rowMissing(row)} OR ${fragment.ConditionExpression}`
      };
    }

    const index = this.mergeOntoRow(row, fragment, !allowMissingRow);

    this.descriptorAt(index).pins.push(pin);
  }

  /**
   * Queues a library item, tracking its condition failure
   * @param item - The transaction item
   * @param conditionFailure - What a ConditionalCheckFailed on the item reports
   * @throws When the item targets a row holding a guard-only ConditionCheck, which would put two operations on one item
   */
  private queue(
    item: TransactWriteItems[number],
    conditionFailure?: CheckFailureSpec
  ): void {
    if (this.queueForWrite(item, conditionFailure)) return;

    const guardOnlyRow = this.#core.guardOnlyRows.find(row =>
      targetsRow(item, row)
    );
    if (guardOnlyRow !== undefined) {
      throw new Error(
        `Cannot queue a second operation on the item for key ${JSON.stringify(guardOnlyRow.Key)}, which already holds a write condition check`
      );
    }

    this.trackConditionFailure(conditionFailure);
    // A library ConditionCheck's own condition is its row's existence, so its
    // failure is also what that row reports missing once pins or guards from
    // other writes land on it: the write that queued the check is named
    if (item.ConditionCheck !== undefined && conditionFailure !== undefined) {
      this.descriptorAt(this.#core.items.length).missingRowFailure =
        conditionFailure;
    }
    this.#core.items.push(item);
    this.recordOwner(
      this.#core.items.length - 1,
      item.ConditionCheck === undefined
    );
  }

  /**
   * For a per-write view, checks a library item against what other writes
   * queued on its row. A check on a row other writes only check merges onto
   * their item; any other sharing throws.
   * @param item - The library item
   * @param conditionFailure - What the item's failed condition reports
   * @returns Whether the item was merged, so nothing is queued
   * @throws {ValidationError} When the row is shared with another write and either write writes it
   */
  private queueForWrite(
    item: TransactWriteItems[number],
    conditionFailure?: CheckFailureSpec
  ): boolean {
    const write = this.#write;
    const row = this.rowOf(item);
    if (write === undefined || row === undefined) return false;

    const queued = this.queuedOnRow(row);
    if (queued === undefined) return false;

    const descriptor = this.descriptorAt(queued.index);
    const other = descriptor.touchedBy?.find(
      touching => touching.index !== write.index
    );
    if (other === undefined) return false;

    const check = item.ConditionCheck;
    if (check === undefined || descriptor.writesRow === true) {
      throw overlapError(other, write, row);
    }

    this.mergeLibraryCheck(queued, check, row, write, conditionFailure);
    return true;
  }

  /**
   * Merges another write's library ConditionCheck onto the check already on
   * its row. Every library check requires its row to exist, which the queued
   * check already requires, unless it is a guard-only check started by a pin
   * that allows a missing row: that requirement is added back.
   * @param queued - The check already on the row
   * @param check - The incoming ConditionCheck
   * @param row - The row
   * @param write - The write the incoming check belongs to
   * @param conditionFailure - What the incoming check's failure reports
   * @throws When the incoming check is not a plain existence check, which no library write queues
   */
  private mergeLibraryCheck(
    queued: QueuedOperation,
    check: ConditionCheck,
    row: TransactRowKey,
    write: TransactWrite,
    conditionFailure?: CheckFailureSpec
  ): void {
    const isExistenceCheck =
      check.ConditionExpression === rowExists(row) &&
      check.ExpressionAttributeNames === undefined &&
      check.ExpressionAttributeValues === undefined;
    if (!isExistenceCheck) {
      throw new Error(
        `Internal: a library ConditionCheck other than an existence check cannot be merged across writes: ${String(check.ConditionExpression)}`
      );
    }

    const descriptor = this.descriptorAt(queued.index);
    if (descriptor.existenceOptional === true) {
      queued.operation.ConditionExpression = `${String(queued.operation.ConditionExpression)} AND ${rowExists(row)}`;
      delete descriptor.existenceOptional;
    }

    if (conditionFailure !== undefined) {
      descriptor.failure ??= conditionFailure;
      descriptor.missingRowFailure ??= conditionFailure;
    }
    this.touch(descriptor, write);
  }

  /**
   * Records, for a per-write view, which write queued an item and whether it
   * writes its row
   * @param index - The item's index
   * @param writesRow - Whether the item is a Put, Update or Delete
   */
  private recordOwner(index: number, writesRow: boolean): void {
    if (this.#write === undefined) return;

    const descriptor = this.descriptorAt(index);
    descriptor.owner = this.#write;
    if (writesRow) descriptor.writesRow = true;
    this.touch(descriptor, this.#write);
  }

  /**
   * Records that a write touches an item's row
   * @param descriptor - The item's descriptor
   * @param write - The write
   */
  private touch(
    descriptor: TransactItemDescriptor,
    write: TransactWrite
  ): void {
    const touchedBy = (descriptor.touchedBy ??= []);
    if (!touchedBy.some(touching => touching.index === write.index)) {
      touchedBy.push(write);
    }
  }

  /**
   * Returns the row an item writes or checks, when it can be identified. A
   * Put's row is read from its item through the table's key attribute names,
   * which only a combined transaction carries
   * @param item - The transaction item
   * @returns The row, or undefined
   */
  private rowOf(item: TransactWriteItems[number]): TransactRowKey | undefined {
    const tableName = operationOf(item)?.TableName;
    if (tableName === undefined) return undefined;

    const key =
      item.Update?.Key ?? item.Delete?.Key ?? item.ConditionCheck?.Key;
    if (key !== undefined) return { TableName: tableName, Key: key };

    const keyAttributes = this.#core.keyAttributes;
    const putItem = item.Put?.Item;
    if (keyAttributes === undefined || putItem === undefined) return undefined;

    return {
      TableName: tableName,
      Key: Object.fromEntries(keyAttributes.map(name => [name, putItem[name]]))
    };
  }

  /**
   * Tracks what a ConditionalCheckFailed on the next queued item reports
   *
   * IMPORTANT - Call this before adding the transaction to this.#core.items
   * @param failure What the item's failed condition reports
   */
  private trackConditionFailure(failure?: CheckFailureSpec): void {
    if (failure !== undefined) {
      this.descriptorAt(this.#core.items.length).failure = failure;
    }
  }

  /**
   * Returns the descriptor of the item at an index, creating it if needed
   * @param index - The item's index
   * @returns The descriptor
   */
  private descriptorAt(index: number): TransactItemDescriptor {
    const existing = this.#core.descriptors.get(index);
    if (existing !== undefined) return existing;

    const descriptor: TransactItemDescriptor = { pins: [], guards: [] };
    this.#core.descriptors.set(index, descriptor);
    return descriptor;
  }

  /**
   * Returns the index of the queued item a guard's pin sits on
   * @param row - The pin's row
   * @returns The item's index
   * @throws When no item is queued on the row
   */
  private pinIndexOf(row: TransactRowKey): number {
    const queued = this.queuedOnRow(row);
    if (queued === undefined) {
      throw new Error(
        `A write condition's pin must be queued before its guard: no item for key ${JSON.stringify(row.Key)}`
      );
    }
    return queued.index;
  }

  /**
   * Returns the first item queued on a row, with the operation it carries
   * @param row - The row
   * @returns The item's index and operation, or undefined when none is queued
   */
  private queuedOnRow(row: TransactRowKey): QueuedOperation | undefined {
    for (const [index, item] of this.#core.items.entries()) {
      const operation = operationOf(item);
      if (operation !== undefined && targetsRow(item, row)) {
        return { index, operation };
      }
    }
    return undefined;
  }

  /**
   * ANDs a parenthesized fragment onto the item queued on a row, or onto a new
   * ConditionCheck requiring the row's existence, and makes the item return
   * the row on a failed condition.
   *
   * The item's own condition is kept; its names and values are replaced with
   * fresh merged maps rather than written into, because a canonical update's
   * maps are shared with its link-row updates. An empty map is never attached.
   * @param row - The row to merge onto
   * @param fragment - The fragment to AND on
   * @param requireExistence - Whether the fragment needs the row to exist. Only a pin that allows a missing row passes false: its new ConditionCheck then carries no existence condition, until a fragment that needs one lands on it
   * @returns The index of the item the fragment landed on
   */
  private mergeOntoRow(
    row: TransactConditionRow,
    fragment: ConditionFragment,
    requireExistence = true
  ): number {
    const expression = parenthesize(fragment.ConditionExpression);
    const queued = this.queuedOnRow(row);
    const write = this.#write;
    if (queued !== undefined) this.assertNotWrittenByOther(queued.index, row);
    const startsCheck = queued === undefined && !requireExistence;
    const { index, operation } =
      queued ??
      this.queueGuardOnlyCheck(row, startsCheck ? expression : rowExists(row));

    const names = mergeBindings(
      row,
      operation.ExpressionAttributeNames,
      fragment.ExpressionAttributeNames
    );
    const values = mergeBindings(
      row,
      operation.ExpressionAttributeValues,
      fragment.ExpressionAttributeValues
    );

    const descriptor = this.descriptorAt(index);
    if (startsCheck) {
      descriptor.existenceOptional = true;
    } else {
      const addsExistence =
        requireExistence && descriptor.existenceOptional === true;
      if (addsExistence) delete descriptor.existenceOptional;

      operation.ConditionExpression = [
        operation.ConditionExpression,
        addsExistence ? rowExists(row) : undefined,
        expression
      ]
        .filter(condition => condition !== undefined)
        .join(" AND ");
    }

    if (names !== undefined) operation.ExpressionAttributeNames = names;
    if (values !== undefined) operation.ExpressionAttributeValues = values;
    operation.ReturnValuesOnConditionCheckFailure = "ALL_OLD";

    descriptor.missingRowFailure ??= row.missingRowFailure;
    if (write !== undefined) {
      descriptor.owner ??= write;
      this.touch(descriptor, write);
    }

    return index;
  }

  /**
   * Throws when this view's write would place a pin or guard on a row another
   * write in the transaction writes: the pin or guard would be checked
   * against the row as it stands before the other write changes it
   * @param index - The index of the item queued on the row
   * @param row - The row
   * @throws {ValidationError} When another write writes the row
   */
  private assertNotWrittenByOther(
    index: number,
    row: TransactConditionRow
  ): void {
    const write = this.#write;
    if (write === undefined) return;

    const { owner, writesRow } = this.descriptorAt(index);
    if (
      writesRow === true &&
      owner !== undefined &&
      owner.index !== write.index
    ) {
      throw overlapError(owner, write, row);
    }
  }

  /**
   * Queues a ConditionCheck to carry the guards and pins of a row no library
   * item is queued on
   * @param row - The row
   * @param condition - The check's first condition: the row's existence, or a pin that allows a missing row
   * @returns The check's index and operation
   */
  private queueGuardOnlyCheck(
    row: TransactRowKey,
    condition: string
  ): QueuedOperation {
    const check: ConditionCheck = {
      TableName: row.TableName,
      Key: { ...row.Key },
      ConditionExpression: condition
    };

    this.#core.guardOnlyRows.push({ TableName: row.TableName, Key: row.Key });
    this.#core.items.push({ ConditionCheck: check });
    return { index: this.#core.items.length - 1, operation: check };
  }

  /**
   * Handle TransactionCanceledException, aggregating errors and applying friendly errors if provided.
   *
   * Returned rows are read for attribution, then removed from every
   * cancellation reason, so neither the wrapped cause nor a passed-through
   * exception carries stored data.
   * @param error
   * @returns
   */
  private buildTransactionCanceledException(
    error: TransactionCanceledException
  ): TransactionCanceledException | AggregateError {
    if (error.CancellationReasons !== undefined) {
      const reasons = error.CancellationReasons;
      const conditionFailedErrs = this.attributeFailures(reasons);

      for (const reason of reasons) {
        delete reason.Item;
      }

      if (conditionFailedErrs.length > 0) {
        Logger.error(conditionFailedErrs.map(err => err.message));
        return new TransactionWriteFailedError(
          conditionFailedErrs,
          "Failed Conditional Checks",
          { cause: error }
        );
      }
    }

    return error;
  }

  /**
   * Builds an error for each failed condition. An item without a guard or pin
   * reports its library message. A guarded or pinned item reports, in order:
   * - nothing, when every guard on it was resolved through a pin row that
   *   failed a library check and it carries no pin of its own
   * - its missing-row message, when it returned no row
   * - a failed pin's message, when the returned row no longer holds it
   * - a {@link WriteConditionFailedError} naming every remaining guard; on a
   *   row several writes of a combined transaction guard, one for each of
   *   those writes, because DynamoDB reports the row, not which guard failed
   * - otherwise its library message
   * @param reasons - The cancellation reasons, in item order
   * @returns The errors
   */
  private attributeFailures(
    reasons: CancellationReason[]
  ): ConditionalCheckFailedError[] {
    const libraryFailures = new Map<number, CheckFailureSpec>();
    reasons.forEach((reason, idx) => {
      const descriptor = this.#core.descriptors.get(idx);
      if (reason.Code !== "ConditionalCheckFailed" || descriptor === undefined)
        return;

      const failure = this.libraryFailure(reason, descriptor);
      if (failure !== undefined) libraryFailures.set(idx, failure);
    });

    return reasons.reduce<ConditionalCheckFailedError[]>(
      (errors, reason, idx) => {
        if (reason.Code !== "ConditionalCheckFailed") return errors;

        errors.push(
          ...this.attributeFailure(reason.Code, reason, idx, libraryFailures)
        );

        return errors;
      },
      []
    );
  }

  /**
   * Builds the error for one failed item, as {@link attributeFailures}
   * describes
   * @param code - The reason's code, which prefixes the message
   * @param reason - The item's cancellation reason
   * @param index - The item's index
   * @param libraryFailures - The library failure of each failed guarded or pinned item, by index
   * @returns The errors: none when the item's failure is reported by its guards' pin rows
   */
  private attributeFailure(
    code: string,
    reason: CancellationReason,
    index: number,
    libraryFailures: Map<number, CheckFailureSpec>
  ): ConditionalCheckFailedError[] {
    const descriptor = this.#core.descriptors.get(index);
    const itemFailure = descriptor?.failure;
    const transactWrites = this.transactWritesOf(descriptor);
    const row = returnedRow(reason);
    // Every library item names what its failure reports; an item that does
    // not (a delete queued without a condition, which can fail only through
    // a pin or guard merged onto it) falls back to DynamoDB's own message
    const plain = (failure?: CheckFailureSpec): ConditionalCheckFailedError =>
      failure === undefined
        ? new ConditionalCheckFailedError(`${code}: ${String(reason.Message)}`)
        : checkFailedError(failure, {
            prefix: code,
            ...(row !== undefined && { row }),
            ...(transactWrites !== undefined && { transactWrites })
          });

    if (
      descriptor === undefined ||
      (descriptor.guards.length === 0 && descriptor.pins.length === 0)
    ) {
      return [plain(itemFailure)];
    }

    const guards = descriptor.guards.filter(
      tracked =>
        tracked.pinIndex === undefined || !libraryFailures.has(tracked.pinIndex)
    );
    if (guards.length === 0 && descriptor.pins.length === 0) return [];

    const failure = libraryFailures.get(index);
    if (failure !== undefined) return [plain(failure)];
    if (guards.length === 0) return [plain(itemFailure)];

    const byWrite = Map.groupBy(guards, tracked => tracked.write?.index);
    return [...byWrite.values()].map(group => {
      const [{ entity, id }] = group;
      const guardList = group.map(tracked => tracked.guard);
      const write = group[0].write;
      return new WriteConditionFailedError(
        `${code}: Write condition failed on ${entity} with ID '${id}': ${guardList.map(describeGuard).join(", ")}`,
        {
          entity,
          id,
          guards: guardList,
          ...(write !== undefined && {
            transactWrites: [{ index: write.index, label: write.label }]
          })
        }
      );
    });
  }

  /**
   * Returns the writes of a combined transaction that contributed an item's
   * checks, the write that queued the item first
   * @param descriptor - The item's descriptor
   * @returns The writes, or undefined outside a combined transaction
   */
  private transactWritesOf(
    descriptor: TransactItemDescriptor | undefined
  ): TransactWrite[] | undefined {
    const writes = [descriptor?.owner, ...(descriptor?.touchedBy ?? [])].filter(
      (write): write is TransactWrite => write !== undefined
    );
    const unique = writes.filter(
      (write, position) =>
        writes.findIndex(other => other.index === write.index) === position
    );
    return unique.length === 0
      ? undefined
      : unique.map(({ index, label }) => ({ index, label }));
  }

  /**
   * Returns the library failure a guarded or pinned item's failed condition
   * is attributed to: its missing-row message when no row was returned, or
   * the message of the first pin the returned row no longer holds
   * @param reason - The item's cancellation reason
   * @param descriptor - The item's descriptor
   * @returns The failure spec, or undefined when the row exists and holds every pin
   */
  private libraryFailure(
    reason: CancellationReason,
    descriptor: TransactItemDescriptor
  ): CheckFailureSpec | undefined {
    if (descriptor.guards.length === 0 && descriptor.pins.length === 0) {
      return undefined;
    }

    const row = returnedRow(reason);
    if (row === undefined) return descriptor.missingRowFailure;

    return descriptor.pins.find(pin => row[pin.attribute] !== pin.value)
      ?.failure;
  }
}

export default TransactionBuilder;
