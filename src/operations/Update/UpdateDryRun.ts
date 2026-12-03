import type DynaRecord from "../../DynaRecord.js";
import Update from "./Update.js";

/**
 * Runs Update operation with out committing the transaction
 */
class UpdateDryRun<T extends DynaRecord> extends Update<T> {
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
}

export default UpdateDryRun;
