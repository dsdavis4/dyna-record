/**
 * Error thrown if a condition within a dynamo operation fails. Delivered inside
 * a {@link TransactionWriteFailedError}, one per failed item.
 *
 * Every failure is reported as one of its subclasses, each naming an outcome:
 * - {@link UniqueConstraintError}: a row the write creates already exists
 * - {@link HasOneConstraintError}: a has-one parent already has a different
 *   child
 * - {@link EntityNotFoundError}: the write's own row does not exist
 * - {@link ForeignKeyConstraintError}: a row a foreign key references does
 *   not exist
 * - {@link OptimisticLockError}: a row changed after the write read it
 * - {@link RelationshipConstraintError}: a write condition named an id that
 *   is not related
 * - {@link WriteConditionFailedError}: the caller's own write condition does
 *   not hold
 *
 * Catch this class to handle every failed condition at once, and a subclass to
 * handle one outcome.
 *
 * @example
 * ```typescript
 * try {
 *   await Order.update("order-1", { total: 90 });
 * } catch (error) {
 *   if (error instanceof TransactionWriteFailedError) {
 *     const conditionFailed = error.errors.some(
 *       cause => cause instanceof ConditionalCheckFailedError
 *     );
 *     console.log(conditionFailed);
 *   }
 * }
 * ```
 */
export class ConditionalCheckFailedError extends Error {
  static {
    this.prototype.name = "ConditionalCheckFailedError";
  }

  /**
   * Widened to every subclass's code, so a subclass can narrow it. Comparing
   * `code` and testing `instanceof` work for any of them; only code that
   * assigns `code` to a variable typed as a narrower union needs to widen that
   * variable.
   */
  public readonly code:
    | "ConditionalCheckFailedError"
    | "WriteConditionFailedError"
    | "UniqueConstraintError"
    | "HasOneConstraintError"
    | "EntityNotFoundError"
    | "ForeignKeyConstraintError"
    | "OptimisticLockError"
    | "RelationshipConstraintError" = "ConditionalCheckFailedError";
}

/**
 * Identifies a write by the entity it writes and that entity's id. For a join
 * table's `create` or `delete`, the entity is the join table and the id is its
 * keys, such as `customerId=customer-1, storeId=store-1`.
 *
 * @example
 * ```typescript
 * const write: WriteIdentity = { entity: "Order", id: "order-1" };
 * ```
 */
export interface WriteIdentity {
  /**
   * The name of the entity being written, or of the join table
   */
  readonly entity: string;
  /**
   * The id of the entity being written, or the join table's keys
   */
  readonly id: string;
}

/**
 * Identifies one write of a combined transaction (`transact`) by its position
 * in the array and its label, the entity and operation, such as
 * `Order.update`.
 *
 * @example
 * ```typescript
 * const position: TransactWritePosition = { index: 2, label: "Order.update" };
 * ```
 */
export interface TransactWritePosition {
  /**
   * The write's position in the array passed to `transact`
   */
  readonly index: number;
  /**
   * The write's entity and operation, such as `Order.update`
   */
  readonly label: string;
}

/**
 * The structured details of a failed check dyna-record adds to a write: the
 * row whose check failed, the write that added the check when that row is not
 * the write's own, and, inside `transact`, the writes involved.
 *
 * @example
 * ```typescript
 * const failure: CheckFailure = {
 *   entity: "Customer",
 *   id: "customer-9",
 *   write: { entity: "Order", id: "order-1" },
 *   transactWrites: [{ index: 0, label: "Order.update" }]
 * };
 * ```
 */
export interface CheckFailure {
  /**
   * The name of the entity whose row was checked. For a join-table link, the
   * join table
   */
  readonly entity: string;
  /**
   * The id of the row that was checked. For a join-table link, its keys
   */
  readonly id: string;
  /**
   * The write that added the check, when the checked row is not that write's
   * own row, such as a parent the write references
   */
  readonly write?: WriteIdentity;
  /**
   * Inside `transact` only: every write that contributed the check, the write
   * that queued it first
   */
  readonly transactWrites?: readonly TransactWritePosition[];
}

/**
 * Shared shape of the failed checks dyna-record adds to a write. Not exported:
 * each outcome is reported as its own subclass.
 */
abstract class LibraryCheckFailedError extends ConditionalCheckFailedError {
  /**
   * The name of the entity whose row was checked. For a join-table link, the
   * join table
   */
  public readonly entity: string;
  /**
   * The id of the row that was checked. For a join-table link, its keys
   */
  public readonly id: string;
  /**
   * The write that added the check, when the checked row is not that write's
   * own row. Declared rather than initialized, so an error without it has no
   * such property at all
   */
  declare public readonly write?: WriteIdentity;
  /**
   * Inside `transact` only: every write that contributed the check, the write
   * that queued it first
   */
  declare public readonly transactWrites?: readonly TransactWritePosition[];

  /**
   * @param message - The error message
   * @param failure - The checked row and the writes involved
   */
  constructor(message: string, failure: CheckFailure) {
    super(message);
    this.entity = failure.entity;
    this.id = failure.id;
    if (failure.write !== undefined) this.write = failure.write;
    if (failure.transactWrites !== undefined) {
      this.transactWrites = failure.transactWrites;
    }
  }
}

/**
 * Error thrown, inside a {@link TransactionWriteFailedError}, when a row the
 * write creates already exists: an entity created with an id that is taken, a
 * join-table link that is already present, or a has-one link a create finds
 * already held by the same child. The write was already done, or is a
 * duplicate. An update that finds its own new parent link already present
 * reports an {@link OptimisticLockError} instead: it links only a child that
 * held another parent when it was read, so a concurrent write linked it first.
 *
 * @example
 * ```typescript
 * try {
 *   await CustomerStore.create({ customerId: "customer-1", storeId: "store-1" });
 * } catch (error) {
 *   if (error instanceof TransactionWriteFailedError) {
 *     // The link is already present
 *     const exists = error.errors.some(
 *       cause => cause instanceof UniqueConstraintError
 *     );
 *     console.log(exists);
 *   }
 * }
 * ```
 */
export class UniqueConstraintError extends LibraryCheckFailedError {
  static {
    this.prototype.name = "UniqueConstraintError";
  }

  public override readonly code = "UniqueConstraintError";
}

/**
 * Error thrown, inside a {@link TransactionWriteFailedError}, when a has-one
 * parent's link is held by a different child than the one being written. Its
 * `entity` and `id` name the parent, and `write` names the child.
 *
 * @example
 * ```typescript
 * try {
 *   await ContactInformation.create({
 *     email: "jane@example.com",
 *     customerId: "customer-1"
 *   });
 * } catch (error) {
 *   if (error instanceof TransactionWriteFailedError) {
 *     for (const cause of error.errors) {
 *       if (cause instanceof HasOneConstraintError) {
 *         // cause.entity === "Customer", cause.id === "customer-1", and
 *         // cause.write names the ContactInformation being created
 *         console.log(cause.entity, cause.id, cause.write);
 *       }
 *     }
 *   }
 * }
 * ```
 */
export class HasOneConstraintError extends LibraryCheckFailedError {
  static {
    this.prototype.name = "HasOneConstraintError";
  }

  public override readonly code = "HasOneConstraintError";
}

/**
 * Error thrown, inside a {@link TransactionWriteFailedError}, when the write's
 * own row does not exist: the entity an `update` or `delete` targets, or the
 * link a join table's `delete` removes. That includes a row another writer
 * deleted after the write read it. Whether it was found missing before the
 * transaction was sent or when it committed, the error is the same.
 *
 * @example
 * ```typescript
 * try {
 *   await Order.update("order-1", { total: 90 });
 * } catch (error) {
 *   if (error instanceof TransactionWriteFailedError) {
 *     const gone = error.errors.some(
 *       cause => cause instanceof EntityNotFoundError
 *     );
 *     console.log(gone);
 *   }
 * }
 * ```
 */
export class EntityNotFoundError extends LibraryCheckFailedError {
  static {
    this.prototype.name = "EntityNotFoundError";
  }

  public override readonly code = "EntityNotFoundError";
}

/**
 * Error thrown, inside a {@link TransactionWriteFailedError}, when a row the
 * write references through a foreign key does not exist: a parent, a join
 * table's linked entity, or a write condition's foreign-key target. That
 * includes a row deleted after the write read it. Its `entity` and `id` name
 * the missing row, and `write` names the write.
 *
 * @example
 * ```typescript
 * try {
 *   await Order.update("order-1", { customerId: "customer-9" });
 * } catch (error) {
 *   if (error instanceof TransactionWriteFailedError) {
 *     for (const cause of error.errors) {
 *       if (cause instanceof ForeignKeyConstraintError) {
 *         // cause.entity === "Customer", cause.id === "customer-9",
 *         // cause.write === { entity: "Order", id: "order-1" }
 *         console.log(cause.entity, cause.id, cause.write);
 *       }
 *     }
 *   }
 * }
 * ```
 */
export class ForeignKeyConstraintError extends LibraryCheckFailedError {
  static {
    this.prototype.name = "ForeignKeyConstraintError";
  }

  public override readonly code = "ForeignKeyConstraintError";
}

/**
 * What an {@link OptimisticLockError} found changed:
 * - `rowChanged` — the row no longer holds what the write read, such as its
 *   `updatedAt` or a foreign key
 * - `searchableValueChanged` — another writer changed the searchable value
 *   the update embedded
 */
export type OptimisticLockReason = "rowChanged" | "searchableValueChanged";

/**
 * The structured details of an {@link OptimisticLockError}
 *
 * @example
 * ```typescript
 * const failure: OptimisticLockFailure = {
 *   entity: "Customer",
 *   id: "customer-1",
 *   reason: "rowChanged"
 * };
 * ```
 */
export interface OptimisticLockFailure extends CheckFailure {
  /**
   * What was found changed
   */
  readonly reason: OptimisticLockReason;
}

/**
 * Error thrown, inside a {@link TransactionWriteFailedError}, when a row still
 * exists but changed after the write read it, so the write was built from a
 * stale read. Re-running the whole write, read included, is safe.
 *
 * @example
 * ```typescript
 * try {
 *   await Order.update("order-1", { customerId: "customer-2" });
 * } catch (error) {
 *   if (error instanceof TransactionWriteFailedError) {
 *     const retry = error.errors.some(
 *       cause => cause instanceof OptimisticLockError
 *     );
 *     console.log(retry);
 *   }
 * }
 * ```
 */
export class OptimisticLockError extends LibraryCheckFailedError {
  static {
    this.prototype.name = "OptimisticLockError";
  }

  public override readonly code = "OptimisticLockError";
  /**
   * What was found changed
   */
  public readonly reason: OptimisticLockReason;

  /**
   * @param message - The error message
   * @param failure - The checked row, the writes involved, and what changed
   */
  constructor(message: string, failure: OptimisticLockFailure) {
    super(message, failure);
    this.reason = failure.reason;
  }
}

/**
 * Error thrown, inside a {@link TransactionWriteFailedError}, when a write
 * condition names a HasMany or HasAndBelongsToMany id that is not related to,
 * or not linked to, the entity being written. Its `entity` and `id` name the
 * named row, and `write` names the write.
 *
 * @example
 * ```typescript
 * try {
 *   await Customer.delete("customer-1", {
 *     condition: { orders: [{ id: "order-9", condition: {} }] }
 *   });
 * } catch (error) {
 *   if (error instanceof TransactionWriteFailedError) {
 *     const notRelated = error.errors.some(
 *       cause => cause instanceof RelationshipConstraintError
 *     );
 *     console.log(notRelated);
 *   }
 * }
 * ```
 */
export class RelationshipConstraintError extends LibraryCheckFailedError {
  static {
    this.prototype.name = "RelationshipConstraintError";
  }

  public override readonly code = "RelationshipConstraintError";
}

/**
 * Identifies one consumer guard of a write condition, as listed in
 * {@link WriteConditionFailedError.guards}:
 * - `self` — the condition on the written entity's own row
 * - `relationship` — a condition on a related entity's row, named by the
 *   relationship property, with the related entity's id for a HasMany or
 *   HasAndBelongsToMany entry
 * - `foreignKey` — a `target` condition on the row a foreign key references,
 *   named by the foreign-key property. It carries no `id`: the referenced id
 *   is the foreign key's value
 *
 * @example
 * ```typescript
 * const guards: WriteConditionGuard[] = [
 *   { kind: "self" },
 *   { kind: "relationship", name: "customer" },
 *   { kind: "relationship", name: "orders", id: "order-1" },
 *   { kind: "foreignKey", name: "storeId" }
 * ];
 * ```
 */
export type WriteConditionGuard =
  | { readonly kind: "self" }
  | {
      readonly kind: "relationship";
      readonly name: string;
      readonly id?: string;
    }
  | {
      readonly kind: "foreignKey";
      readonly name: string;
    };

/**
 * The structured details of a {@link WriteConditionFailedError}
 *
 */
export interface WriteConditionFailure {
  /**
   * The name of the entity being written, or of the join table for a join
   * table's `create` or `delete`
   */
  readonly entity: string;
  /**
   * The id of the entity being written. For a join table, its keys, such as
   * `customerId=customer-1, storeId=store-1`
   */
  readonly id: string;
  /**
   * Every consumer guard on the row whose check failed
   */
  readonly guards: readonly WriteConditionGuard[];
  /**
   * Inside `transact` only: the write whose guards failed
   */
  readonly transactWrites?: readonly TransactWritePosition[];
}

/**
 * Error thrown, inside a {@link TransactionWriteFailedError}, when a consumer's
 * write condition does not hold and the write is not made.
 *
 * DynamoDB reports only that a row's combined check failed, so when more than
 * one consumer guard landed on that row, every one of them is named.
 *
 * A check dyna-record adds itself, such as a row that does not exist or a
 * relationship that changed concurrently, is reported as its own subclass of
 * {@link ConditionalCheckFailedError} instead, never as this error. A guard
 * whose target cannot be found in what is stored, such as a BelongsTo whose
 * foreign key is `null`, is reported as this error before anything is sent.
 *
 * Its message names the write and the guards, for example
 * `ConditionalCheckFailed: Write condition failed on Order with ID 'order-1': its own row`.
 *
 * @example
 * ```typescript
 * try {
 *   await Order.update(
 *     "order-1",
 *     { status: "cancelled" },
 *     { condition: { status: "pending", customer: { status: "active" } } }
 *   );
 * } catch (error) {
 *   if (error instanceof TransactionWriteFailedError) {
 *     for (const cause of error.errors) {
 *       if (cause instanceof WriteConditionFailedError) {
 *         // cause.entity === "Order", cause.id === "order-1", and cause.guards
 *         // names the failed row's guards: [{ kind: "self" }] or
 *         // [{ kind: "relationship", name: "customer" }]
 *         console.log(cause.entity, cause.id, cause.guards);
 *       }
 *     }
 *   }
 *   throw error;
 * }
 * ```
 */
export class WriteConditionFailedError extends ConditionalCheckFailedError {
  static {
    this.prototype.name = "WriteConditionFailedError";
  }

  public override readonly code = "WriteConditionFailedError";
  /**
   * The name of the entity being written, or of the join table for a join
   * table's `create` or `delete`
   */
  public readonly entity: string;
  /**
   * The id of the entity being written. For a join table, its keys, such as
   * `customerId=customer-1, storeId=store-1`
   */
  public readonly id: string;
  /**
   * Every consumer guard on the row whose check failed
   */
  public readonly guards: readonly WriteConditionGuard[];
  /**
   * Inside `transact` only: the write whose guards failed
   */
  declare public readonly transactWrites?: readonly TransactWritePosition[];

  /**
   * @param message - The error message
   * @param failure - The write and the consumer guards on the failed row
   */
  constructor(message: string, failure: WriteConditionFailure) {
    super(message);
    this.entity = failure.entity;
    this.id = failure.id;
    this.guards = failure.guards;
    if (failure.transactWrites !== undefined) {
      this.transactWrites = failure.transactWrites;
    }
  }
}

/**
 * AggregateError thrown if a transaction fails. Check `errors` for reasons, in
 * transaction order: a subclass of {@link ConditionalCheckFailedError} for each
 * check that failed, or the validation errors that stopped the write before it
 * was sent.
 */
export class TransactionWriteFailedError extends AggregateError {
  static {
    this.prototype.name = "TransactionWriteFailedError";
  }

  public readonly code = "TransactionWriteFailedError";
}
