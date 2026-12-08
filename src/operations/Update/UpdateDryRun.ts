import type DynaRecord from "../../DynaRecord.js";
import {
  type CheckFailureSpec,
  type TransactWriteBuilder,
  type WriteIdentity,
  rowChanged
} from "../../dynamo-utils/index.js";
import type { EntityClass } from "../../types.js";
import Update from "./Update.js";

/**
 * Runs Update operation with out committing the transaction
 */
class UpdateDryRun<T extends DynaRecord> extends Update<T> {
  /**
   * Resolves when the dry run before this one has queued its items
   */
  readonly #buildAfter: Promise<void>;

  /**
   * The parent delete the dry run clears a child for
   */
  readonly #parent: WriteIdentity;

  /**
   * @param Entity - The entity being updated
   * @param transactionBuilder - The transaction the dry run queues its items into
   * @param parent - The parent delete the dry run clears a child for, which its failures name as the write
   * @param buildAfter - Resolves when this dry run may queue the items it builds from its read. A parent delete chains its child clears through it, so their reads run concurrently while their items queue in the order the delete read the children
   */
  constructor(
    Entity: EntityClass<T>,
    transactionBuilder: TransactWriteBuilder,
    parent: WriteIdentity,
    buildAfter: Promise<void> = Promise.resolve()
  ) {
    super(Entity, transactionBuilder);
    this.#parent = parent;
    this.#buildAfter = buildAfter;
  }

  protected override async readyToBuild(): Promise<void> {
    await this.#buildAfter;
  }
  protected override async commitTransaction(): Promise<void> {
    // No-op
  }

  /**
   * Dry runs are used for foreign-key nullification during deletes — their
   * payloads can never contain a searchable attribute, so the embedding
   * branch is unreachable by construction. Returning false makes that a
   * guarantee rather than a coincidence (deleting a parent with many
   * searchable children must never call the embedding provider)
   */
  protected override supportsSearchableEmbedding(): boolean {
    return false;
  }

  /**
   * A parent delete's child clear reads the child again just before it is
   * built, so an `updatedAt` pin from that read could not catch a move in
   * the meantime. The delete pins the child to still reference the parent
   * being deleted instead
   */
  protected override pinsOwnRowWhenForeignKeyChanges(): boolean {
    return false;
  }

  /**
   * The cleared child's row is not the delete's own, so its checks name the
   * parent delete as the write
   * @returns The parent delete
   */
  protected override ownRowWrite(): WriteIdentity {
    return this.#parent;
  }

  /**
   * The cleared child is not the delete's own row: a child gone since the
   * delete read it is a concurrent change, and running the delete again
   * succeeds, so it must not read as the delete's row being gone
   * @param id - The child's id
   * @param message - The message, worded for where the row was found missing
   * @returns The failure
   */
  protected override ownRowMissing(
    id: string,
    message: string
  ): CheckFailureSpec {
    return rowChanged({
      entity: this.EntityClass.name,
      id,
      write: this.#parent,
      message
    });
  }
}

export default UpdateDryRun;
