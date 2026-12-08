import type DynaRecord from "../../DynaRecord.js";
import {
  type CheckFailureSpec,
  type TransactConditionRow,
  type TransactWriteBuilder,
  type WriteIdentity,
  rowChanged
} from "../../dynamo-utils/index.js";
import Metadata from "../../metadata/index.js";
import type { EntityClass } from "../../types.js";
import { isString } from "../../utils.js";
import type { EntityAttributesOnly } from "../types.js";
import { existingEntityRow } from "./writeConditions.js";

/**
 * Pins, on an entity's own row, the pair each of its polymorphic foreign keys
 * held when it was read: the foreign key and its type field by value, or as
 * absent when the entity had no parent.
 *
 * Every link and copy a write adds or removes for a polymorphic relationship
 * is chosen from that pair, so a concurrent change to it must fail the write
 * rather than leave links in the wrong partition. A failed pin is reported as
 * a concurrent change, as the library's other pins are.
 *
 * @param EntityClass - The entity being written.
 * @param stored - The entity as read before the write.
 * @param transactionBuilder - The transaction holding the write on the entity's own row.
 * @param row - The entity's own row, with the message reported when it is missing at commit. Defaults to a not-found message
 * @param write - The write that adds the pins, when the row is not that write's own (EX: a parent delete clearing the entity)
 */
export const pinPolymorphicForeignKeys = (
  EntityClass: EntityClass<DynaRecord>,
  stored: EntityAttributesOnly<DynaRecord>,
  transactionBuilder: TransactWriteBuilder,
  row: TransactConditionRow = existingEntityRow(EntityClass, stored.id),
  write?: WriteIdentity
): void => {
  const entityMetadata = Metadata.getEntity(EntityClass.name);
  const entityName = EntityClass.name;
  const { id } = stored;

  for (const attrMeta of entityMetadata.polymorphicForeignKeyAttributes) {
    const { name, typeField } = attrMeta;
    const storedForeignKey = entityMetadata.attributeValue(stored, name);
    const storedType = entityMetadata.attributeValue(stored, typeField);

    const failure: CheckFailureSpec = rowChanged({
      entity: entityName,
      id,
      ...(write !== undefined && { write }),
      message: isString(storedForeignKey)
        ? `${entityName} with ID '${id}' no longer references ${String(storedType)} with ID '${storedForeignKey}': its foreign key '${name}' was changed by a concurrent write`
        : `${entityName} with ID '${id}' was given a parent through its foreign key '${name}' by a concurrent write`
    });

    transactionBuilder.addPin(row, {
      attribute: attrMeta.alias,
      ...(isString(storedForeignKey) && { value: storedForeignKey }),
      failure
    });
    transactionBuilder.addPin(row, {
      attribute: entityMetadata.attributes[typeField].alias,
      ...(isString(storedType) && { value: storedType }),
      failure
    });
  }
};
