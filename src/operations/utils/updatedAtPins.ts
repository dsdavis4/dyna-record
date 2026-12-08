import type DynaRecord from "../../DynaRecord.js";
import {
  type CheckFailureSpec,
  type TransactConditionRow,
  type TransactWriteBuilder,
  type WriteIdentity,
  rowChanged
} from "../../dynamo-utils/index.js";
import Metadata from "../../metadata/index.js";
import type { DynamoTableItem, EntityClass } from "../../types.js";
import { isString } from "../../utils.js";
import { existingEntityRow } from "./writeConditions.js";

/**
 * How {@link pinUpdatedAt} pins a row
 *
 * @property {boolean} [allowMissingRow] - The pin also holds when the row no longer exists. Set for a parent read with `referentialIntegrityCheck: false`, which never requires the parent to exist
 * @property {TransactConditionRow} [row] - The row to pin, with what it reports when it is missing at commit. Defaults to the entity's row, reported as not found, or as a broken foreign key when `write` is set
 * @property {WriteIdentity} [write] - The write that read the row, when the row is not that write's own, such as a parent it copies
 */
export interface UpdatedAtPinOptions {
  allowMissingRow?: boolean;
  row?: TransactConditionRow;
  write?: WriteIdentity;
}

/**
 * Pins a row a write was built from to the `updatedAt` it was stored with
 * when read, or to having none when it was read without one.
 *
 * A write that reads rows and builds its transaction from them (which links
 * to delete, what to copy into another partition) commits on stale data if
 * one of those rows changes between the read and the commit. Every library
 * write sets `updatedAt`, so the pin fails the write on any such change, and
 * the failure is reported as a concurrent change, as the library's other
 * pins are.
 *
 * The value is the stored item's, never the entity's: converting to an entity
 * turns the stored string into a `Date`, which would not turn back into the
 * same string for a value written outside the library. A row whose stored
 * `updatedAt` is neither a string nor absent (a stored `NULL`) is not pinned,
 * because no pin could hold for it without failing every write.
 *
 * @param Target - The entity whose row was read.
 * @param id - The id of the entity whose row was read.
 * @param item - The row as stored when read.
 * @param transactionBuilder - The transaction the write is built in.
 * @param options - How the row is pinned.
 */
export const pinUpdatedAt = (
  Target: EntityClass<DynaRecord>,
  id: string,
  item: DynamoTableItem,
  transactionBuilder: TransactWriteBuilder,
  options: UpdatedAtPinOptions = {}
): void => {
  const { alias } = Metadata.getEntityTable(Target.name).defaultAttributes
    .updatedAt;
  const storedUpdatedAt = item[alias];

  if (storedUpdatedAt !== undefined && !isString(storedUpdatedAt)) return;

  transactionBuilder.addPin(
    options.row ?? existingEntityRow(Target, id, options.write),
    {
      attribute: alias,
      ...(isString(storedUpdatedAt) && { value: storedUpdatedAt }),
      ...(options.allowMissingRow === true && { allowMissingRow: true }),
      failure: rowChanged({
        entity: Target.name,
        id,
        ...(options.write !== undefined && { write: options.write }),
        message: `${Target.name} with ID '${id}' was changed by a concurrent write after it was read`
      })
    }
  );
};

/**
 * The entity's own row, reported as deleted by a concurrent write when it is
 * missing at commit. For a write that read the row and built its
 * transaction from it, a missing row means another writer deleted it in the
 * meantime
 * @param Target - The entity
 * @param id - The entity's id
 * @returns The row
 */
export const concurrentlyDeletedRow = (
  Target: EntityClass<DynaRecord>,
  id: string
): TransactConditionRow => ({
  ...existingEntityRow(Target, id),
  missingRowFailure: {
    kind: "entityNotFound",
    entity: Target.name,
    id,
    message: `${Target.name} with ID '${id}' was deleted by a concurrent write after it was read`
  }
});

/**
 * Pins, on a child's row, that the child still references the parent being
 * deleted: its foreign key holds the parent's id, and for a polymorphic
 * foreign key its type field holds the parent's type.
 *
 * Either failure, the child having moved or the child being gone, is a
 * concurrent change: running the delete again reads the children anew.
 *
 * A parent delete clears each child it found in its own partition, and the
 * clear reads the child again just before it is built. A child that moved to
 * another parent between those two reads would have the new parent's links
 * removed, and a pin on the second read cannot see the move. This pin
 * compares against the parent, so such a move fails the delete.
 *
 * @param Child - The child entity.
 * @param childId - The child's id.
 * @param foreignKey - The child's foreign key referencing the parent.
 * @param Parent - The parent being deleted.
 * @param parentId - The parent's id.
 * @param transactionBuilder - The transaction holding the child's clear.
 */
export const pinParentReference = (
  Child: EntityClass<DynaRecord>,
  childId: string,
  foreignKey: string,
  Parent: EntityClass<DynaRecord>,
  parentId: string,
  transactionBuilder: TransactWriteBuilder
): void => {
  const { attributes } = Metadata.getEntity(Child.name);
  const foreignKeyMeta = attributes[foreignKey];
  const failure: CheckFailureSpec = rowChanged({
    entity: Child.name,
    id: childId,
    write: { entity: Parent.name, id: parentId },
    message: `${Child.name} with ID '${childId}' no longer references ${Parent.name} with ID '${parentId}': it was changed by a concurrent write`
  });
  const row = {
    ...existingEntityRow(Child, childId),
    missingRowFailure: {
      ...failure,
      message: `${Child.name} with ID '${childId}' does not exist`
    }
  };

  transactionBuilder.addPin(row, {
    attribute: foreignKeyMeta.alias,
    value: parentId,
    failure
  });

  if (foreignKeyMeta.typeField !== undefined) {
    transactionBuilder.addPin(row, {
      attribute: attributes[foreignKeyMeta.typeField].alias,
      value: Parent.name,
      failure
    });
  }
};
