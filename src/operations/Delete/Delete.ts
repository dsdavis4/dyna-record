import type DynaRecord from "../../DynaRecord.js";
import {
  TransactWriteBuilder,
  TransactionWriteFailedError,
  failedBeforeSending,
  type CheckFailureSpec,
  type TransactConditionRow,
  rowChanged
} from "../../dynamo-utils/index.js";
import { NullConstraintViolationError } from "../../errors.js";
import Metadata from "../../metadata/index.js";
import {
  isRelationshipMetadataWithForeignKey,
  isBelongsToRelationship,
  isOwnedByRelationship,
  isPolymorphicRelationship,
  isHasAndBelongsToManyRelationship
} from "../../metadata/utils.js";
import type {
  DynamoTableItem,
  EntityClass,
  RelationshipLookup
} from "../../types.js";
import { isKeyOfObject } from "../../utils.js";
import OperationBase from "../OperationBase.js";
import { Query, type QueryResults, type QueryResult } from "../Query/index.js";
import { UpdateDryRun } from "../Update/index.js";
import {
  type CompiledWriteCondition,
  attachWriteCondition,
  buildBelongsToLinkKey,
  buildEntityRelationshipMetaObj,
  compileWriteCondition,
  concurrentlyDeletedRow,
  existingEntityRow,
  pinParentReference,
  pinPolymorphicForeignKeys,
  pinUpdatedAt
} from "../utils/index.js";
import type { DeleteOperationOptions, DeleteOptions } from "./types.js";

type Entity = QueryResult<DynaRecord>;

interface PreFetchResult {
  /**
   * The item representing the entity from which delete originated
   */
  self?: QueryResult<DynaRecord>;
  /**
   * Denormalized link records for associated entities that do not have a foreign key reference
   */
  linkedEntities: QueryResults<DynaRecord>;
  /**
   * Denormalized link records for associated entities with foreign key reference
   * This indicates it needs to have a foreign key nullified
   */
  linkedEntitiesWithFkRef: QueryResults<DynaRecord>;
  /**
   * The entity's own row as stored when read
   */
  storedSelf?: DynamoTableItem;
}

/**
 * A child whose foreign key the delete clears, by the foreign key that
 * references the entity being deleted
 */
interface ClearedChild {
  Child: EntityClass<DynaRecord>;
  id: string;
  foreignKey: string;
}

/**
 * Implements the operation for deleting an entity and its related data from the database within the ORM framework.
 *
 * Delete an entity, everything in its partition, denormalized records and nullifies ForeignKeys on attributes that BelongTo it
 * If the foreign key is non nullable than it will throw a NullConstraintViolationError
 *
 * The `Delete` operation supports complex scenarios, such as deleting related entities in "BelongsTo" relationships, nullifying or removing foreign keys to maintain data integrity, and handling many-to-many relationships through join tables.
 *
 * @template T - The type of the entity being deleted, extending `DynaRecord`.
 */
class Delete<T extends DynaRecord> extends OperationBase<T> {
  readonly #transactionBuilder: TransactWriteBuilder;
  readonly #tableName: string;
  readonly #partitionKeyField: string;
  readonly #sortKeyField: string;
  readonly #relationsLookup: RelationshipLookup;
  readonly #validationErrors: Error[] = [];

  /**
   * The children whose foreign key the delete clears, each pinned to still
   * reference the entity once its clear is queued
   */
  readonly #clearedChildren: ClearedChild[] = [];

  /**
   * The caller's compiled write condition, when the delete carries one. A
   * condition that guards anything also requires the entity's own row to still
   * exist when the delete commits
   */
  #writeCondition?: CompiledWriteCondition;

  /**
   * @param Entity - The entity being deleted
   * @param transactionBuilder - The transaction to queue the delete into. Defaults to a transaction of its own
   */
  constructor(
    Entity: EntityClass<T>,
    transactionBuilder?: TransactWriteBuilder
  ) {
    super(Entity);
    this.#transactionBuilder =
      transactionBuilder ?? new TransactWriteBuilder(this.tableMetadata.dynamo);

    const { name: tableName } = this.tableMetadata;

    this.#tableName = tableName;
    this.#partitionKeyField = this.tableMetadata.partitionKeyAttribute.name;
    this.#sortKeyField = this.tableMetadata.sortKeyAttribute.name;

    const relationsObj = buildEntityRelationshipMetaObj(
      Object.values(this.entityMetadata.relationships)
    );
    this.#relationsLookup = relationsObj.relationsLookup;
  }

  /**
   * Delete an item by id
   *   - Deletes the given entity
   *   - Deletes each item in the entity's partition
   *   - For each item in the entity's partition which is a denormalized record it:
   *     - Will nullify the associated relationship's ForeignKey attribute if the attribute is nullable, clearing a polymorphic foreign key's type field with it
   *   - For a polymorphic foreign key, deletes the link in the partition of the parent its stored type field names, and pins the stored pair so a concurrent move fails the delete
   *   - When a write condition is given, deletes only if every part of it holds and the entity's own row still exists, in the same transaction
   * @param id
   * @param options - Optional operation options: a write condition
   * @throws {FilterError} Before anything is read or written, when the write condition is invalid.
   * @throws {TransactionWriteFailedError} With an {@link EntityNotFoundError} when the entity does not exist, whether the read finds it missing or, for an entity with relationships or a delete with a write condition, the commit does, including when it was deleted between the read and the write. A relationship-free delete with no write condition is sent unconditioned, so it succeeds when the row is deleted after its read.
   * @throws {TransactionWriteFailedError} With an {@link OptimisticLockError}, when the entity's own row (for an entity with relationships) changed between the read and the write, a link or copy it removes was changed or removed, or a child whose foreign key it clears no longer references it or no longer exists.
   */
  public async run(
    id: string,
    options?: DeleteOperationOptions<T>
  ): Promise<void> {
    // Validated and compiled before the earlier read, so an invalid condition
    // costs nothing
    this.#writeCondition =
      options?.condition === undefined
        ? undefined
        : compileWriteCondition({
            EntityClass: this.EntityClass,
            operation: "delete",
            condition: options.condition,
            transactionBuilder: this.#transactionBuilder
          });

    const preFetchRes = await this.preFetch(id);
    await this.readyToBuild();

    this.buildDeleteSelfTransactions(preFetchRes.self);

    preFetchRes.linkedEntities.forEach(item => {
      this.buildDeleteEntityTransaction(item, {
        failure: this.denormalizedRecordRemoved(
          id,
          this.buildKeyObject(item, this.#partitionKeyField, this.#sortKeyField)
        )
      });
      this.buildDeleteJoinTableLinkTransaction(id, item);
    });

    this.buildDeleteOwnedByRelationships(preFetchRes.self);

    const ownRow = this.ownRow(id);

    // The links deleted above were chosen from the stored polymorphic pairs
    pinPolymorphicForeignKeys(
      this.EntityClass,
      preFetchRes.self,
      this.#transactionBuilder,
      ownRow
    );

    // The children are re-read concurrently, but each clear queues its items
    // only after the one before it, in the order the delete read them, so the
    // transaction is the same on every run
    let previousClear: Promise<void> = Promise.resolve();
    await Promise.all(
      preFetchRes.linkedEntitiesWithFkRef.map(async entity => {
        const clear = this.buildNullifyForeignKeyTransaction(
          id,
          entity,
          previousClear
        );
        previousClear = clear.catch(() => undefined);
        await clear;
      })
    );

    if (this.#validationErrors.length > 0) {
      throw new TransactionWriteFailedError(
        this.#validationErrors,
        "Failed Validations"
      );
    }

    // Guards and pins merge only once every library item is queued, including
    // the child-nullify updates queued by the awaited dry runs above. A failed
    // validation has already aborted the delete, so no condition is resolved
    if (this.#writeCondition !== undefined) {
      attachWriteCondition({
        compiled: this.#writeCondition,
        id,
        transactionBuilder: this.#transactionBuilder,
        stored: preFetchRes.self,
        related: [
          ...preFetchRes.linkedEntities,
          ...preFetchRes.linkedEntitiesWithFkRef
        ]
      });
    }

    this.pinReadRows(id, preFetchRes.storedSelf, ownRow);

    await this.commitTransaction();
  }

  /**
   * Commits the transaction the delete was queued into. Overridden when the
   * delete is one write of a combined transaction, which commits once every
   * write is queued
   */
  protected async commitTransaction(): Promise<void> {
    await this.#transactionBuilder.executeTransaction();
  }

  /**
   * Resolves when the delete may queue the items it builds from its read,
   * including re-reading the children whose foreign keys it clears.
   * Overridden when the delete is one write of a combined transaction, whose
   * writes read concurrently but queue in order, so the transaction is the
   * same on every run
   * @returns Immediately for a standalone delete
   */
  protected async readyToBuild(): Promise<void> {
    // A standalone delete builds as soon as its read returns
  }

  /**
   * Pins the rows the delete was built from, once every library item is
   * queued and after the write condition's pins, so those keep reporting
   * their own failures first:
   * - the entity's own row, to the `updatedAt` it was read with: the links
   *   and copies the delete removes were chosen from its read of the
   *   partition. An entity with no relationships removes nothing it read, and
   *   is not pinned. A link another write adds to the partition after the
   *   read touches no pinned row, so it is not detected
   * - each child whose foreign key it clears, to still reference the entity.
   *   Each pin merges onto the clear the awaited dry runs queued on the
   *   child's row; added before, it would put a check on the row that the
   *   clear could not be queued onto
   * @param id - The id of the entity being deleted
   * @param storedSelf - The entity's own row as stored when read
   * @param ownRow - The entity's own row, as its pins report it when missing
   * @private
   */
  private pinReadRows(
    id: string,
    storedSelf: DynamoTableItem,
    ownRow: TransactConditionRow
  ): void {
    if (this.pinsOwnRow()) {
      pinUpdatedAt(this.EntityClass, id, storedSelf, this.#transactionBuilder, {
        row: ownRow
      });
    }

    for (const { Child, id: childId, foreignKey } of this.#clearedChildren) {
      pinParentReference(
        Child,
        childId,
        foreignKey,
        this.EntityClass,
        id,
        this.#transactionBuilder
      );
    }
  }

  /**
   * Prefetch the item being deleted including items in its partition from denormalized associated records
   * @param id
   * @returns - The item and its associated links denormalized
   */
  private async preFetch(id: string): Promise<Required<PreFetchResult>> {
    const rows = await new Query<DynaRecord>(
      this.EntityClass
    ).runWithStoredItems(id, { consistentRead: true });

    const prefetchResult = rows.reduce<PreFetchResult>(
      (acc, { entity: item, item: storedItem }) => {
        if (this.isOwnRow(item)) {
          acc.self = item;
          acc.storedSelf = storedItem;
        } else if (item.id === id && item instanceof this.EntityClass) {
          // The entity's link copy as its own one-way HasMany parent. It is
          // deleted with the entity's other owned-by links, and its foreign
          // key is not nullified because its row is the one being deleted
          return acc;
        } else if (this.doesEntityNeedForeignKeyNullified(item)) {
          acc.linkedEntitiesWithFkRef.push(item);
        } else {
          acc.linkedEntities.push(item);
        }

        return acc;
      },
      { linkedEntities: [], linkedEntitiesWithFkRef: [] }
    );

    if (
      prefetchResult.self === undefined ||
      prefetchResult.storedSelf === undefined
    ) {
      throw failedBeforeSending(
        [
          {
            kind: "entityNotFound",
            entity: this.EntityClass.name,
            id,
            message: `Item does not exist: ${id}`
          }
        ],
        this.#transactionBuilder.transactWrite
      );
    }

    return {
      self: prefetchResult.self,
      linkedEntities: prefetchResult.linkedEntities,
      linkedEntitiesWithFkRef: prefetchResult.linkedEntitiesWithFkRef,
      storedSelf: prefetchResult.storedSelf
    };
  }

  /**
   * Whether an item from the entity's partition is the entity's own row, which
   * is the only item there whose sort key is the entity's name
   * @param item - An item from the entity's partition
   * @returns Whether the item is the entity's own row
   */
  private isOwnRow(item: Entity): boolean {
    return (
      isKeyOfObject(item, this.#sortKeyField) &&
      item[this.#sortKeyField] === this.EntityClass.name
    );
  }

  /**
   * Returns true if the linked entity needs to have a foreign key nullified
   * @param relMeta
   * @returns
   */
  private doesEntityNeedForeignKeyNullified(linkedEntity: Entity): boolean {
    const relMeta = this.#relationsLookup[linkedEntity.type];

    return (
      !isBelongsToRelationship(relMeta) &&
      isRelationshipMetadataWithForeignKey(relMeta)
    );
  }

  /**
   * Delete the entity and denormalized links from BelongsTo relationships
   * @param self
   */
  private buildDeleteSelfTransactions(self: Entity): void {
    // A guarded or pinned delete deletes the row only if it still exists, so a
    // row deleted after the earlier read is reported (as not found, or as a
    // concurrent delete) rather than reported as deleted. A pin that the row
    // still has no updatedAt would hold on a missing row by itself
    this.buildDeleteEntityTransaction(
      self,
      this.guardsAnything() || this.pinsOwnRow()
        ? {
            failure: this.ownRow(self.id).missingRowFailure,
            conditionExpression: `attribute_exists(${this.partitionKeyAlias})`
          }
        : {
            failure: {
              kind: "entityNotFound",
              entity: this.EntityClass.name,
              id: self.id,
              message: `Failed to delete ${this.EntityClass.name} with Id: ${self.id}`
            }
          }
    );
    this.buildDeleteAssociatedBelongsTransaction(self.id, self);
  }

  /**
   * What a delete of a link or copy the library keeps for the entity reports
   * if it fails: another writer changed the relationship after the read
   * @param id - The id of the entity being deleted
   * @param keys - The keys of the link or copy
   * @returns The failure
   */
  private denormalizedRecordRemoved(
    id: string,
    keys: object
  ): CheckFailureSpec {
    return rowChanged({
      entity: this.EntityClass.name,
      id,
      message: `Failed to delete denormalized record with keys: ${JSON.stringify(keys)}`
    });
  }

  /**
   * Whether the delete pins the entity's own row: it does when the entity
   * has relationships, because what it removes is then chosen from its read
   * @returns Whether the own row is pinned
   */
  private pinsOwnRow(): boolean {
    return this.entityMetadata.allRelationships.length > 0;
  }

  /**
   * The entity's own row, as its pins report it when it is missing at commit.
   * A guarded delete keeps reporting a missing row as not found; otherwise a
   * row deleted since the read is reported as a concurrent delete
   * @param id - The entity's id
   * @returns The row
   */
  private ownRow(id: string): TransactConditionRow {
    return this.guardsAnything()
      ? existingEntityRow(this.EntityClass, id)
      : concurrentlyDeletedRow(this.EntityClass, id);
  }

  /**
   * Whether the delete carries a write condition that guards anything. An
   * empty condition, or one holding only empty HasMany or
   * HasAndBelongsToMany arrays, adds nothing to the delete
   * @returns Whether a guard will be merged onto the transaction
   */
  private guardsAnything(): boolean {
    return (
      this.#writeCondition !== undefined &&
      (this.#writeCondition.self !== undefined ||
        this.#writeCondition.guards.length > 0)
    );
  }

  /**
   * Deletes an item when given the table keys
   * @param keys - The key to delete representing the table keys, as opposed to the entities keys
   */
  private buildDeleteItemTransaction(
    keys: Partial<Entity>,
    options: DeleteOptions
  ): void {
    this.#transactionBuilder.addDelete(
      {
        TableName: this.#tableName,
        Key: keys,
        ...(options.conditionExpression !== undefined && {
          ConditionExpression: options.conditionExpression
        })
      },
      options.failure
    );
  }

  /**
   * Deletes an item when given the keys of the entity. Converts the keys to the table alias
   * @param keys - The key to delete representing the entity keys, as opposed to the table keys
   */
  private buildDeleteEntityTransaction(
    keys: Partial<Entity>,
    options: DeleteOptions
  ): void {
    if (
      isKeyOfObject(keys, this.#partitionKeyField) &&
      isKeyOfObject(keys, this.#sortKeyField)
    ) {
      this.buildDeleteItemTransaction(
        {
          [this.partitionKeyAlias]: keys[this.#partitionKeyField],
          [this.sortKeyAlias]: keys[this.#sortKeyField]
        },
        options
      );
    }
  }

  /**
   * If the item being deleted has a foreign key reference, nullify the associated relationship's ForeignKey attribute
   * If the ForeignKey is non nullable than it throws a NullConstraintViolationError
   * @param parentId - The id of the entity being deleted, which the clear's failures name as the write
   * @param item
   * @param buildAfter - Resolves when the clear before this one has queued its items
   */
  private async buildNullifyForeignKeyTransaction(
    parentId: string,
    item: Entity,
    buildAfter: Promise<void>
  ): Promise<void> {
    const relMeta = this.#relationsLookup[item.type];

    // The relationship to a linked child is this entity's HasOne or HasMany,
    // whose target is the child itself, so it always has a single target
    if (
      isRelationshipMetadataWithForeignKey(relMeta) &&
      !isPolymorphicRelationship(relMeta)
    ) {
      const entityAttrs = Metadata.getEntityAttributes(relMeta.target.name);

      const attrMeta = Object.values(entityAttrs).find(
        attr => attr.name === relMeta.foreignKey
      );

      if (attrMeta?.nullable === false) {
        this.trackValidationError(
          new NullConstraintViolationError(
            `Cannot set ${relMeta.target.name} with id: '${item.id}' attribute '${relMeta.foreignKey}' to null`
          )
        );
      } else {
        const op = new UpdateDryRun<typeof item>(
          relMeta.target,
          this.#transactionBuilder,
          { entity: this.EntityClass.name, id: parentId },
          buildAfter
        );

        // A polymorphic foreign key is cleared with its type field: the pair
        // identifies the parent, so neither is ever left without the other
        await op.run(item.id, {
          [relMeta.foreignKey]: null,
          ...(attrMeta?.typeField !== undefined && {
            [attrMeta.typeField]: null
          })
        });
        this.#clearedChildren.push({
          Child: relMeta.target,
          id: item.id,
          foreignKey: relMeta.foreignKey
        });
      }
    }
  }

  /**
   * Deletes associated BelongsTo relationships for each ForeignKey of the item being deleted
   * @param entityId
   * @param item
   */
  private buildDeleteAssociatedBelongsTransaction(
    entityId: string,
    item: Entity
  ): void {
    this.entityMetadata
      .resolveBelongsToOrOwnedByRelationships(item)
      .filter(relMeta => isBelongsToRelationship(relMeta))
      .forEach(relMeta => {
        if (isKeyOfObject(item, relMeta.foreignKey)) {
          const foreignKeyValue = item[relMeta.foreignKey] as
            | string
            | undefined;
          if (foreignKeyValue === undefined) return;

          const belongsToLinksKeys = buildBelongsToLinkKey(
            this.EntityClass,
            entityId,
            relMeta,
            foreignKeyValue
          );

          this.buildDeleteItemTransaction(belongsToLinksKeys, {
            failure: this.denormalizedRecordRemoved(
              entityId,
              belongsToLinksKeys
            )
          });
        }
      });
  }

  /**
   * If the item has a JoinTable entry (is part of HasAndBelongsToMany relationship) then delete both JoinTable entries
   * @param id - The id of the entity being deleted
   * @param item - Denormalized record from HasAndBelongsToMany relationship
   */
  private buildDeleteJoinTableLinkTransaction(id: string, item: Entity): void {
    const relMeta = this.#relationsLookup[item.type];

    if (isHasAndBelongsToManyRelationship(relMeta)) {
      const belongsToLinksKeys = this.buildKeyObject(
        item,
        this.#sortKeyField,
        this.#partitionKeyField
      );
      this.buildDeleteEntityTransaction(belongsToLinksKeys, {
        failure: this.denormalizedRecordRemoved(id, belongsToLinksKeys)
      });
    }
  }

  /**
   * If the entity being deleted is owned by another entity via a unidirectional relationship, delete the denormalized records
   * @param self - The entity being deleted
   */
  private buildDeleteOwnedByRelationships(self: Entity): void {
    this.entityMetadata
      .resolveBelongsToOrOwnedByRelationships(self)
      .filter(relMeta => isOwnedByRelationship(relMeta))
      .forEach(ownedByRelMeta => {
        if (isKeyOfObject(self, ownedByRelMeta.foreignKey)) {
          const fkValue = self[ownedByRelMeta.foreignKey];

          const keys = buildBelongsToLinkKey(
            this.EntityClass,
            self.id,
            ownedByRelMeta,
            fkValue
          );

          this.buildDeleteItemTransaction(keys, {
            failure: this.denormalizedRecordRemoved(self.id, keys)
          });
        }
      });
  }

  /**
   * Track validation errors and throw AggregateError after all validations have been run
   * @param err
   */
  private trackValidationError(err: Error): void {
    this.#validationErrors.push(err);
  }

  private buildKeyObject(
    item: Partial<Entity>,
    pkField: string,
    skField: string
  ): DynamoTableItem {
    if (isKeyOfObject(item, pkField) && isKeyOfObject(item, skField)) {
      return {
        [this.#partitionKeyField]: item[pkField],
        [this.#sortKeyField]: item[skField]
      };
    }

    throw new Error("Invalid keys");
  }
}

export default Delete;
