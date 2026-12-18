import type DynaRecord from "../../DynaRecord.js";
import {
  type CheckFailureSpec,
  type WriteIdentity,
  TransactGetBuilder,
  TransactWriteBuilder,
  failedBeforeSending,
  rowChanged
} from "../../dynamo-utils/index.js";
import type {
  SingleTargetBelongsToOrOwnedBy,
  BelongsToRelationship,
  HasAndBelongsToManyRelationship,
  PolymorphicBelongsToRelationship,
  PolymorphicOwnedByRelationship
} from "../../metadata/index.js";
import {
  entityToTableItem,
  isKeyOfObject,
  isNullableString,
  isString,
  tableItemToEntity
} from "../../utils.js";
import {
  type UpdateExpression,
  type UpdateExpressionClauses,
  type DocumentPathOperation,
  type CompiledWriteCondition,
  attachWriteCondition,
  belongsToLinkCondition,
  buildBelongsToLinkKey,
  foreignKeyExistsCheck,
  compileWriteCondition,
  existingEntityRow,
  expressionBuilder,
  renderUpdateExpression,
  extractForeignKeyFromEntity,
  flattenObjectForUpdate,
  pinPolymorphicForeignKeys,
  pinUpdatedAt
} from "../utils/index.js";
import { Query } from "../Query/index.js";
import OperationBase from "../OperationBase.js";
import type { UpdatedAttributes, UpdateOperationOptions } from "./types.js";
import { planPolymorphicMove } from "./polymorphicMovePlan.js";
import type {
  DynamoTableItem,
  EntityAttributeValues,
  EntityClass,
  Optional,
  WithRequired
} from "../../types.js";
import Metadata, { type VectorIndexMetadata } from "../../metadata/index.js";
import {
  type EntityAttributesInstance,
  type EntityAttributesOnly
} from "../types.js";
import { embedSearchableValue } from "../../embedding/embed.js";
import {
  isBelongsToRelationship,
  isPolymorphicRelationship,
  resolveRelationshipTarget,
  isHasManyRelationship
} from "../../metadata/utils.js";

type Entity = EntityAttributesInstance<DynaRecord>;

/**
 * The canonical row's queued update item. The transaction builder stores the
 * item by reference, allowing the searchable write to append vector clauses
 * after the embedding resolves
 */
type CanonicalUpdateItem = Parameters<TransactWriteBuilder["addUpdate"]>[0];

type PartialEntityWithId = WithRequired<
  Partial<EntityAttributesOnly<DynaRecord>>,
  "id"
>;

interface BelongsToRelMetaAndKey {
  meta: BelongsToRelationship;
  foreignKeyVal: string;
}

/**
 * The new parents a write sets, read before it, keyed by
 * {@link newParentKey}: their type and id together, because an id is unique
 * only within its type
 */
type BelongsToEntityLookup = Record<string, Entity>;

/**
 * A row the read before an update returned: converted to its entity, and as
 * stored, which a pin compares against
 */
interface ReadRow {
  entity: Entity;
  item: DynamoTableItem;
}

/**
 * What the read before an update returns: the entity's own partition, and
 * each new parent read from its own row
 */
interface FetchedBeforeUpdate {
  /**
   * The entity's own row and the copies of its "has" relationships
   */
  partitionEntities: ReadRow[];
  /**
   * The parents the update sets, read from their own rows
   */
  newParents: ReadRow[];
}

/**
 * The {@link BelongsToEntityLookup} key of a parent
 * @param type - The parent's entity type name
 * @param id - The parent's id
 * @returns The key
 */
const newParentKey = (type: string, id: string): string => `${type}#${id}`;

/**
 * Lookup item to lookup a HasAndBelongsToManyRelationship by entity type
 */
type HasAndBelongsToManyRelLookup = Record<
  string,
  HasAndBelongsToManyRelationship
>;

/**
 * Sorted pre-fetched data for processing
 */
interface PreFetchData {
  /**
   * The entity being updated, before its updated
   */
  entityPreUpdate: Entity;
  /**
   * Entities that are already related to the entity being updated and linked via "has" relationships (Ex: HasMany).
   */
  relatedEntities: Entity[];
  /**
   * Record of entities linked via belongsTo, that are being updated
   */
  newBelongsToEntityLookup: BelongsToEntityLookup;
  /**
   * The entity's own row as stored before the update
   */
  storedSelf: DynamoTableItem;
  /**
   * Each new parent as stored when read, keyed like
   * {@link PreFetchData.newBelongsToEntityLookup}
   */
  newParentItems: Record<string, DynamoTableItem>;
}

interface UpdateMetadata<T extends DynaRecord> {
  updatedAttrs: UpdatedAttributes<T>;
  expression: UpdateExpression;
  /**
   * The fragments `expression` was rendered from, so the vector write can
   * append clauses after the embedding resolves without re-parsing it
   */
  clauses: UpdateExpressionClauses;
}

/**
 * The searchable value an update skipped embedding for, recorded so the
 * check on it is added once every library item is queued
 */
interface SearchableValueCheck {
  /**
   * The canonical row's queued update item
   */
  canonicalUpdate: CanonicalUpdateItem;
  /**
   * The searchable attribute's table alias
   */
  alias: string;
  /**
   * The searchable value the skip matched against
   */
  value: string;
  /**
   * The entity's id
   */
  id: string;
}

/**
 * Represents an update operation for a DynaRecord-backed entity, handling both attribute updates and relationship consistency via denormalization.
 *
 * This class supports updating an existing entity and managing its relational links, specifically:
 * - Updating entity attributes while preserving schema constraints.
 * - Managing "BelongsTo" relationship links by creating or removing associated denormalized records.
 * - Ensuring that if a foreign key changes, the old link record is removed, preventing stale references.
 *
 * Only attributes defined on the model can be updated. Both compile-time and runtime checks help ensure that updated values are valid.
 *
 * **Example**
 * ```typescript
 * const updateOp = new Update(MyEntityClass);
 * await updateOp.run("entityId", { name: "NewName", status: "active" });
 * ```
 *
 * @template T - The type of the entity being updated, extending `DynaRecord`.
 */
class Update<T extends DynaRecord> extends OperationBase<T> {
  protected readonly transactionBuilder: TransactWriteBuilder;

  /**
   * The canonical row's SET/REMOVE clause fragments, kept so the vector
   * write can append to them once the embedding resolves. Empty until
   * {@link Update.run} builds the update expression
   */
  #canonicalClauses: UpdateExpressionClauses = { set: [], remove: [] };

  /**
   * The caller's compiled write condition, when the update carries one. Its
   * presence decides how the searchable-value pin is attached
   */
  #writeCondition?: CompiledWriteCondition;

  /**
   * The searchable value an update skipped embedding for, checked on the
   * canonical row once every library item is queued
   */
  #searchableValueCheck?: SearchableValueCheck;

  /**
   * Whether the update adds, moves or clears a stored foreign key, so the
   * links it deletes and the copies it writes are chosen from its read
   */
  #changesForeignKey = false;

  /**
   * The referenced rows whose existence the update already checks, by type
   * and id. Two foreign keys can reference the same row (EX: a transfer from
   * a store to itself), and one transaction cannot hold two checks on it
   */
  readonly #checkedRows = new Set<string>();

  /**
   * The new parents the update copies into the entity's partition, by type
   * and id
   */
  readonly #copiedParents: Array<{
    target: EntityClass<DynaRecord>;
    id: string;
  }> = [];

  constructor(
    Entity: EntityClass<T>,
    transactionBuilder?: TransactWriteBuilder
  ) {
    super(Entity);
    // Use the transaction builder passed to the class, or instantiate a new one
    this.transactionBuilder =
      transactionBuilder ?? new TransactWriteBuilder(this.tableMetadata.dynamo);
  }

  /**
   * Executes the update operation against DynamoDB.
   *
   * **What it does:**
   * - Fetches the current state of the entity and any related "Has" relationship entities.
   * - Constructs an update expression for the main entity's attributes.
   * - Applies the same update expression to related entities and "BelongsTo" link records to maintain denormalized consistency.
   * - Manages foreign key changes by creating new link items and removing old link items.
   * - For a polymorphic foreign key, identifies the parent by the foreign key and its type
   *   field together: a change to either moves the entity, removing the old parent's link and
   *   copy and writing the new parent's, or changing them in place when the type stays the
   *   same. The pair read before the update is pinned on the entity's own row, so a concurrent
   *   move fails the update instead of leaving copies in the wrong partition.
   *
   * @param id - The unique identifier of the entity being updated.
   * @param attributes - Partial set of entity attributes to update. Must be defined on the entity's model.
   * @param options - Optional operation options: the referentialIntegrityCheck flag, forceEmbed and a write condition.
   * @returns A promise that resolves to the set of updated attributes as applied to the entity.
   * @throws {TransactionWriteFailedError} Holding an {@link EntityNotFoundError} when the entity does not exist, whether the read finds it missing or the commit does, and a {@link ForeignKeyConstraintError} when a new parent does not exist.
   * @throws {FilterError} Before anything is read or written, when the write condition is invalid.
   * @throws {ValidationError} Before anything is read or written, when the update sets the entity's id field (or the type field paired with a polymorphic id), or a polymorphic foreign key and its type field are not written together, or the type field names an entity the foreign key does not reference.
   * @throws {TransactionWriteFailedError} With an {@link OptimisticLockError}, when a polymorphic foreign key's stored pair, the entity's own row (for an update that changes a foreign key), a new parent it copies, a copy or link row the update maintains, or the searchable value it embedded changed between the read and the write.
   */
  public async run(
    id: string,
    attributes: EntityAttributeValues,
    options?: UpdateOperationOptions<T>
  ): Promise<UpdatedAttributes<T>> {
    const referentialIntegrityCheck =
      options?.referentialIntegrityCheck ?? true;
    const forceEmbed = options?.forceEmbed ?? false;

    const entityMeta = Metadata.getEntity(this.EntityClass.name);
    const entityAttrs = entityMeta.parseUpdateAttributes(attributes);

    // Validated and compiled before any read or embedding call, so an invalid
    // condition costs nothing
    this.#writeCondition =
      options?.condition === undefined
        ? undefined
        : compileWriteCondition({
            EntityClass: this.EntityClass,
            operation: "update",
            condition: options.condition,
            payload: entityAttrs,
            transactionBuilder: this.transactionBuilder
          });

    const { updatedAttrs, expression, clauses } =
      this.buildUpdateMetadata(entityAttrs);
    const canonicalUpdate = this.buildUpdateItemTransaction(id, expression);
    this.#canonicalClauses = clauses;
    this.addStandaloneForeignKeyConditionChecks(
      id,
      entityAttrs,
      referentialIntegrityCheck
    );
    this.addUnlinkedPolymorphicConditionChecks(
      id,
      entityAttrs,
      referentialIntegrityCheck
    );

    let preFetch: PreFetchData | undefined;

    // Only need to prefetch if the entity has relationships, or if a write
    // condition guards the parent its stored foreign key references
    if (
      entityMeta.allRelationships.length > 0 ||
      this.#writeCondition?.needsStoredRow === true
    ) {
      const belongsToRelMetaBeingUpdated =
        this.getBelongsToRelMetaAndKeyForUpdatedKeys(entityAttrs);

      const fetched = await this.preFetch(id, belongsToRelMetaBeingUpdated);
      preFetch = this.preProcessFetchedData(id, fetched);

      // The prefetched entity supplies the stored searchable value so an
      // update carrying an unchanged value skips the embedding call
      await this.applySearchableWrite(
        entityAttrs,
        canonicalUpdate,
        preFetch.entityPreUpdate,
        forceEmbed
      );
      await this.readyToBuild();

      const updatedEntity = {
        ...preFetch.entityPreUpdate,
        ...updatedAttrs,
        id
      };

      this.buildUpdateRelatedEntityLinks(
        id,
        preFetch.relatedEntities,
        expression
      );
      this.buildBelongsToTransactions(
        preFetch.entityPreUpdate,
        updatedEntity,
        expression,
        preFetch.newBelongsToEntityLookup,
        referentialIntegrityCheck
      );
      pinPolymorphicForeignKeys(
        this.EntityClass,
        preFetch.entityPreUpdate,
        this.transactionBuilder,
        {
          ...existingEntityRow(this.EntityClass, id),
          missingRowFailure: this.ownRowMissing(
            id,
            `${this.EntityClass.name} with ID '${id}' does not exist`
          )
        },
        this.ownRowWrite()
      );
    } else {
      // Relationship-free entities have no prefetch and therefore no stored
      // value to compare — a payload carrying the searchable attribute embeds
      // unconditionally rather than adding a new read
      await this.applySearchableWrite(
        entityAttrs,
        canonicalUpdate,
        undefined,
        forceEmbed
      );
      await this.readyToBuild();
    }

    // Guards and pins merge only once every library item is queued. The pins
    // on rows the update read come after the library's other pins, so those
    // keep reporting their own failures first
    if (this.#searchableValueCheck !== undefined) {
      this.checkSearchableValue(this.#searchableValueCheck);
    }

    if (preFetch !== undefined) {
      this.pinReadRows(id, preFetch, referentialIntegrityCheck);
    }

    if (this.#writeCondition !== undefined) {
      attachWriteCondition({
        compiled: this.#writeCondition,
        id,
        transactionBuilder: this.transactionBuilder,
        stored: preFetch?.entityPreUpdate,
        related: preFetch?.relatedEntities
      });
    }

    await this.commitTransaction();

    return updatedAttrs;
  }

  /**
   * Commits the transaction the update was queued into. Overridden by
   * {@link UpdateDryRun}, whose parent delete commits, and when the update is
   * one write of a combined transaction, which commits once every write is
   * queued
   */
  protected async commitTransaction(): Promise<void> {
    await this.transactionBuilder.executeTransaction();
  }

  /**
   * Resolves when the update may queue the items it builds from its read, or
   * that follow its embedding call. Overridden by {@link UpdateDryRun}: the
   * child clears of a parent delete read concurrently but must queue in a
   * fixed order, so the transaction, the order of its errors and its
   * placeholders are the same on every run. Overridden the same way when the
   * update is one write of a combined transaction
   * @returns Immediately for ordinary updates
   */
  protected async readyToBuild(): Promise<void> {
    // An ordinary update builds as soon as its read returns
  }

  /**
   * Whether an update that changes a foreign key pins the entity's own row to
   * the `updatedAt` it was read with. Overridden by {@link UpdateDryRun}: a
   * parent delete's child clear reads the child again just before it is
   * built, so the delete pins the child to still reference the parent
   * instead
   * @returns true for ordinary updates
   */
  protected pinsOwnRowWhenForeignKeyChanges(): boolean {
    return true;
  }

  /**
   * Pins the rows the update was built from to the `updatedAt` they were read
   * with, so a change to one of them before the commit fails the update
   * instead of committing stale links or copies:
   * - the entity's own row, when the update adds, moves or clears a foreign
   *   key, because its stored foreign keys chose the links deleted and its
   *   attributes fill the copies written. An update that changes no foreign
   *   key takes only keys from its read, and is not pinned
   * - each new parent copied into the entity's partition. Without the
   *   referential integrity check its pin also holds when the parent was
   *   deleted, as the option never requires the parent to exist
   * @param id - The id of the entity being updated
   * @param preFetch - The rows read before the update
   * @param referentialIntegrityCheck - Whether the update requires its new parents to exist
   * @private
   */
  private pinReadRows(
    id: string,
    preFetch: PreFetchData,
    referentialIntegrityCheck: boolean
  ): void {
    if (this.#changesForeignKey && this.pinsOwnRowWhenForeignKeyChanges()) {
      pinUpdatedAt(
        this.EntityClass,
        id,
        preFetch.storedSelf,
        this.transactionBuilder
      );
    }

    for (const { target, id: parentId } of this.#copiedParents) {
      pinUpdatedAt(
        target,
        parentId,
        preFetch.newParentItems[newParentKey(target.name, parentId)],
        this.transactionBuilder,
        {
          allowMissingRow: !referentialIntegrityCheck,
          write: { entity: this.EntityClass.name, id }
        }
      );
    }
  }

  /**
   * BelongsToRelationship meta data and foreign key value pair for foreign keys being updated
   * @param attributes
   * @returns
   */
  private getBelongsToRelMetaAndKeyForUpdatedKeys(
    attributes: EntityAttributeValues
  ): BelongsToRelMetaAndKey[] {
    return this.entityMetadata.belongsToRelationships.reduce<
      BelongsToRelMetaAndKey[]
    >((acc, rel) => {
      // A polymorphic relationship resolves to the parent the payload's type
      // field names: the update sets the foreign key and its type together
      const meta = resolveRelationshipTarget(
        rel,
        this.entityMetadata.typeFieldValue(rel.foreignKey, attributes)
      );
      if (meta === undefined || !isBelongsToRelationship(meta)) return acc;

      const foreignKeyVal = extractForeignKeyFromEntity(meta, attributes);
      if (foreignKeyVal != null) acc.push({ meta, foreignKeyVal });
      return acc;
    }, []);
  }

  /**
   * Adds condition checks for standalone foreign keys present in the update payload to ensure the referenced records exist.
   *
   * @param id - The id of the entity being updated, the write each check names.
   * @param attributes - Partial entity attributes supplied to the update call.
   * @param referentialIntegrityCheck - Whether to perform referential integrity checks.
   * @private
   */
  private addStandaloneForeignKeyConditionChecks(
    id: string,
    attributes: Partial<EntityAttributesOnly<DynaRecord>>,
    referentialIntegrityCheck: boolean
  ): void {
    if (!referentialIntegrityCheck) {
      return;
    }
    const standaloneForeignKeys =
      this.entityMetadata.standaloneForeignKeyAttributes;

    for (const attrMeta of standaloneForeignKeys) {
      const target = attrMeta.foreignKeyTarget;

      if (!isKeyOfObject(attributes, attrMeta.name)) continue;

      const foreignKeyValue =
        attributes[attrMeta.name as keyof typeof attributes];

      if (!isString(foreignKeyValue)) continue;

      this.buildEntityExistsCondition(target, foreignKeyValue, id);
    }
  }

  /**
   * Adds condition checks for polymorphic foreign keys in the update payload
   * whose target no BelongsTo or OwnedBy relationship covers. A covered
   * target's existence is checked with its new link; an uncovered one gets no
   * link, so it is checked here, as a standalone foreign key is.
   *
   * @param entityId - The id of the entity being updated, the write each check names.
   * @param attributes - Partial entity attributes supplied to the update call.
   * @param referentialIntegrityCheck - Whether to perform referential integrity checks.
   * @private
   */
  private addUnlinkedPolymorphicConditionChecks(
    entityId: string,
    attributes: Partial<EntityAttributesOnly<DynaRecord>>,
    referentialIntegrityCheck: boolean
  ): void {
    if (!referentialIntegrityCheck) return;

    for (const { target, id } of this.entityMetadata.unlinkedPolymorphicParents(
      attributes
    )) {
      this.buildEntityExistsCondition(target, id, entityId);
    }
  }

  /**
   * Pre-fetches the target entity and any related entities from the database. This is done using a strong read operation to ensure consistency.
   *
   * **What it does:**
   * - Retrieves the main entity and all linked entities in the entity's partition.
   * - Performs a TransactGetItem operation on entities linked bai foreign keys (BelongsTo) to support denormalizing copies to associated partitions
   * - Filters these entities to separate the main entity and its related link records.
   *
   * @param id - The unique identifier of the entity being fetched.
   * @param belongsToRelFkAndMetas - BelongsTo relationship meta objects with foreign keys used for fetching associated records
   * @returns A promise that resolves to an object containing:
   *   - `entityPreUpdate`: The current state of the entity before updates.
   *   - `relatedEntities`: An array of related link entities.
   * @throws {TransactionWriteFailedError} Holding an {@link EntityNotFoundError} when the entity does not exist.
   * @private
   */
  private async preFetch(
    id: string,
    belongsToRelFkAndMetas: BelongsToRelMetaAndKey[]
  ): Promise<FetchedBeforeUpdate> {
    const hasRelMetas = this.entityMetadata.hasRelationships.filter(
      rel => !isHasManyRelationship(rel) || rel.uniDirectional !== true
    );

    const { name: tableName } = this.tableMetadata;
    const transactionBuilder = new TransactGetBuilder(
      this.tableMetadata.dynamo
    );

    // Get the new BelongsTo relationship entities that are being updated
    belongsToRelFkAndMetas.forEach(({ meta, foreignKeyVal }) => {
      transactionBuilder.addGet({
        TableName: tableName,
        Key: {
          [this.partitionKeyAlias]:
            meta.target.partitionKeyValue(foreignKeyVal),
          [this.sortKeyAlias]: meta.target.name
        }
      });
    });

    const typeAlias = this.tableMetadata.defaultAttributes.type.alias;

    // Get linked items from entity being updates partition as well as new foreign entities if adding or updating an FK
    const [transactionResults, selfAndLinkedRows] = await Promise.all([
      transactionBuilder.executeTransaction(),
      new Query<DynaRecord>(this.EntityClass).runWithStoredItems(id, {
        consistentRead: true,
        filter: {
          type: [
            this.EntityClass.name,
            ...hasRelMetas.map(meta => meta.target.name)
          ]
        }
      })
    ]);

    // Serialize table items to entities
    const foreignRows = transactionResults.reduce<ReadRow[]>((acc, res) => {
      if (res.Item !== undefined && isString(res.Item[typeAlias])) {
        const entityMeta = Metadata.getEntity(res.Item[typeAlias]);
        const entity = tableItemToEntity(entityMeta.EntityClass, res.Item);
        acc.push({ entity, item: res.Item });
      }
      return acc;
    }, []);

    return {
      partitionEntities: selfAndLinkedRows,
      newParents: foreignRows
    };
  }

  /**
   * {reprocess pre-fetch data for processing
   *
   * The entity being updated is identified by id AND type, never by id alone.
   * An id is only unique per entity type: a `HasOne` / `BelongsTo` child
   * declared with `@IdAttribute` on its foreign key takes its parent's id as
   * its own, so the parent's partition holds a denormalized child whose `id`
   * equals the id being updated. Matching on id alone lets that child
   * overwrite `entityPreUpdate` (it sorts after the parent whenever its type
   * name does), which strands the parent's foreign keys and drops it from
   * `relatedEntities` — so `buildBelongsToTransactions` and
   * `buildUpdateRelatedEntityLinks` both build nothing and the transaction
   * commits the canonical row alone. The denormalized copies are left behind
   * the canonical row permanently, with no error raised.
   *
   * New parents are kept apart from the partition for the same reason, and
   * looked up by type and id: two parents of different types can share an
   * id, and so can a parent and a copy in this entity's partition.
   *
   * @param id
   * @param fetched - The entity's partition and the new parents, as read
   * @returns
   */
  private preProcessFetchedData(
    id: string,
    fetched: FetchedBeforeUpdate
  ): PreFetchData {
    let self: ReadRow | undefined;
    const relatedEntities: Entity[] = [];
    const newBelongsToEntityLookup: BelongsToEntityLookup = {};
    const newParentItems: Record<string, DynamoTableItem> = {};

    fetched.partitionEntities.forEach(row => {
      if (id === row.entity.id && row.entity.type === this.EntityClass.name) {
        self = row;
      } else {
        relatedEntities.push(row.entity);
      }
    });

    fetched.newParents.forEach(({ entity, item }) => {
      const key = newParentKey(entity.type, entity.id);
      newBelongsToEntityLookup[key] = entity;
      newParentItems[key] = item;
    });

    if (self === undefined) {
      throw failedBeforeSending(
        [
          this.ownRowMissing(
            id,
            `${this.EntityClass.name} does not exist: ${id}`
          )
        ],
        this.transactionBuilder.transactWrite
      );
    }

    return {
      entityPreUpdate: self.entity,
      relatedEntities,
      newBelongsToEntityLookup,
      storedSelf: self.item,
      newParentItems
    };
  }

  /**
   * Constructs updated attributes and the corresponding DynamoDB update expression.
   *
   * **What it does:**
   * - Merges the provided attributes with `updatedAt` (automatically set to the current time).
   * - For `@ObjectAttribute` fields with non-null values, flattens the partial object into
   *   {@link DocumentPathOperation | document path operations} (e.g., `SET #address.#street = :address_street`)
   *   instead of replacing the entire map. Nested objects are recursively flattened.
   * - For regular attributes and `@ObjectAttribute` fields set to `null`, uses the standard
   *   expression builder (existing full-replacement / REMOVE behavior).
   * - Combines both regular and document path expressions into a single DynamoDB update expression.
   *
   * @param attributes - The partial attributes to be updated on the entity.
   * @returns An object containing:
   *   - `updatedAttrs`: The final updated attribute set.
   *   - `expression`: A DynamoDB update expression to apply these changes.
   * @private
   */
  private buildUpdateMetadata(
    attributes: EntityAttributeValues
  ): UpdateMetadata<T> {
    const updatedAttrs: UpdatedAttributes<T> = {
      ...attributes,
      updatedAt: new Date()
    };

    const entityAttrs = Metadata.getEntityAttributes(this.EntityClass.name);

    // Separate ObjectAttribute fields (non-null) for document path handling
    const regularAttrs: Record<string, unknown> = {};
    const allDocumentPathOps: DocumentPathOperation[] = [];

    for (const [key, val] of Object.entries(updatedAttrs)) {
      if (!Object.hasOwn(entityAttrs, key)) {
        regularAttrs[key] = val;
        continue;
      }
      const attrMeta = entityAttrs[key];

      if (attrMeta.objectSchema !== undefined) {
        // ObjectAttribute → flatten for document path updates (objects are never nullable)
        const alias = attrMeta.alias;
        const ops = flattenObjectForUpdate(
          [alias],
          attrMeta.objectSchema,
          val as unknown as Record<string, unknown>
        );
        allDocumentPathOps.push(...ops);
      } else {
        // Regular attribute → existing behavior
        regularAttrs[key] = val;
      }
    }

    const tableAttrs = entityToTableItem(this.EntityClass, regularAttrs);
    const { expression, clauses } = expressionBuilder(
      tableAttrs,
      allDocumentPathOps
    );

    return { updatedAttrs, expression, clauses };
  }

  /**
   * Adds a transaction operation to update the main entity's record.
   *
   * **What it does:**
   * - Builds a DynamoDB Update transaction using the provided update expression.
   * - Adds a condition to ensure the entity exists before updating.
   *
   * @param id - The unique identifier of the entity being updated.
   * @param updateExpression - The DynamoDB update expression describing the changes.
   * @returns The queued update item — the transaction builder stores it by
   * reference, so the searchable write can append vector clauses to the
   * canonical row's update (and only the canonical row's) after the
   * embedding resolves, without changing the transaction's item order.
   * @private
   */
  private buildUpdateItemTransaction(
    id: string,
    updateExpression: UpdateExpression
  ): CanonicalUpdateItem {
    const { name: tableName } = this.tableMetadata;
    const pk = this.tableMetadata.partitionKeyAttribute.name;
    const sk = this.tableMetadata.sortKeyAttribute.name;

    const keys = {
      [pk]: this.EntityClass.partitionKeyValue(id),
      [sk]: this.EntityClass.name
    };
    const tableKeys = entityToTableItem(this.EntityClass, keys);

    const updateItem: CanonicalUpdateItem = {
      TableName: tableName,
      Key: tableKeys,
      ConditionExpression: `attribute_exists(${this.partitionKeyAlias})`,
      ...updateExpression
    };

    this.transactionBuilder.addUpdate(
      updateItem,
      this.ownRowMissing(
        id,
        `${this.EntityClass.name} with ID '${id}' does not exist`
      )
    );

    return updateItem;
  }

  /**
   * What the update reports when the entity's row is missing, at its read or
   * at commit: the write's own row is gone. Overridden by {@link UpdateDryRun},
   * whose row is a child a parent delete clears rather than the write's own
   * @param id - The id of the entity being updated
   * @param message - The message, worded for where the row was found missing
   * @returns The failure
   */
  protected ownRowMissing(id: string, message: string): CheckFailureSpec {
    return {
      kind: "entityNotFound",
      entity: this.EntityClass.name,
      id,
      message
    };
  }

  /**
   * The write the update's checks on the entity's row are reported under when
   * that row is not the write's own. Overridden by {@link UpdateDryRun}, whose
   * row is a child a parent delete clears
   * @returns The write, or undefined for the entity's own update
   */
  protected ownRowWrite(): WriteIdentity | undefined {
    return undefined;
  }

  /**
   * The `write` field of a failure on a row the update maintains for the
   * entity: present only when the entity's row is not the write's own
   * @returns The field to spread into the failure spec
   */
  private ownRowWriteField(): { write?: WriteIdentity } {
    const write = this.ownRowWrite();
    return write === undefined ? {} : { write };
  }

  /**
   * Whether this operation embeds searchable attribute values. Overridden by
   * {@link UpdateDryRun}, whose foreign-key-nullification payloads can never
   * contain a searchable attribute
   * @returns true for ordinary updates
   */
  protected supportsSearchableEmbedding(): boolean {
    return true;
  }

  /**
   * Applies the searchable write to the canonical row's queued update when
   * the payload contains the entity's searchable attribute.
   *
   * **What it does:**
   * - A null or empty value removes the vector — the row leaves the vector
   *   index. The provider is never called with empty text.
   * - When the prefetched entity's stored searchable value matches the new
   *   value, the value is unchanged — no embedding call, no vector write.
   *   `forceEmbed` overrides the skip: the affordance for indexing existing
   *   rows and for re-embedding after an embedding model change.
   * - Otherwise embeds the value and appends the vector to the canonical
   *   row's update only; the shared expression the denormalized sinks
   *   receive stays vector-free.
   *
   * @param attributes - The parsed partial attributes being updated.
   * @param canonicalUpdate - The canonical row's queued update item.
   * @param entityPreUpdate - The prefetched entity, when the entity's relationships required a prefetch.
   * @param forceEmbed - Embed even when the searchable value appears unchanged.
   * @private
   */
  private async applySearchableWrite(
    attributes: EntityAttributeValues,
    canonicalUpdate: CanonicalUpdateItem,
    entityPreUpdate: Optional<Entity>,
    forceEmbed: boolean
  ): Promise<void> {
    if (!this.supportsSearchableEmbedding()) return;

    const searchableMeta = this.entityMetadata.searchableAttribute;
    if (
      searchableMeta === undefined ||
      !isKeyOfObject(attributes, searchableMeta.name)
    ) {
      return;
    }

    const value: unknown = attributes[searchableMeta.name];

    // The owning index's attribute receives the vector; its siblings are
    // removed from the row so an entity moved between indexes converges back
    // to exactly one vector on any vector-touching write
    const owningIndex = Metadata.getOwningVectorIndex(this.EntityClass.name);
    if (owningIndex === undefined) return;

    if (value === null || value === "") {
      this.appendVectorClauses(canonicalUpdate, owningIndex, undefined);
      return;
    }

    if (!isString(value)) return;

    const storedValue: unknown =
      entityPreUpdate !== undefined &&
      isKeyOfObject(entityPreUpdate, searchableMeta.name)
        ? entityPreUpdate[searchableMeta.name]
        : undefined;

    if (!forceEmbed && entityPreUpdate !== undefined && storedValue === value) {
      this.pinSearchableValueCondition(
        canonicalUpdate,
        searchableMeta.alias,
        value,
        entityPreUpdate.id
      );
      return;
    }

    const searchableVector = await embedSearchableValue(
      value,
      owningIndex,
      this.EntityClass.name,
      searchableMeta.name
    );

    this.appendVectorClauses(canonicalUpdate, owningIndex, searchableVector);
  }

  /**
   * Pins the canonical row's condition to the searchable value the embed
   * skip was decided on. The skip reads the stored value through the
   * prefetch; a concurrent clear committing between the prefetch and this
   * transaction would otherwise leave the row with searchable text but no
   * vector — a state no serial ordering of the two updates can produce, and
   * one that silently drops the row from the vector index. The pinned
   * condition fails this write loudly instead; a retry re-reads, sees the
   * changed value, and embeds.
   *
   * The check is recorded here and added once every library item is queued,
   * when it is known whether the canonical row carries other pins; see
   * {@link checkSearchableValue}.
   *
   * @param canonicalUpdate - The canonical row's queued update item.
   * @param alias - The searchable attribute's table alias.
   * @param value - The searchable value the skip matched against.
   * @param id - The entity id, for the condition failure message.
   * @private
   */
  private pinSearchableValueCondition(
    canonicalUpdate: CanonicalUpdateItem,
    alias: string,
    value: string,
    id: string
  ): void {
    this.#searchableValueCheck = { canonicalUpdate, alias, value, id };
  }

  /**
   * Adds the searchable-value check recorded by
   * {@link pinSearchableValueCondition} to the canonical row.
   *
   * When the canonical row carries a write condition or an `updatedAt` pin,
   * the check is merged as a pin ahead of the `updatedAt` pin: a concurrent
   * change to the searchable value also changes `updatedAt`, so a cancellation
   * is reported as the searchable change only if this pin is compared first.
   * Otherwise the check is ANDed onto the canonical update, which asks for the
   * old row on failure so a missing row can be told from a changed value.
   * @param check - The canonical update, the searchable attribute's alias, the value matched against, and the entity id
   * @private
   */
  private checkSearchableValue(check: SearchableValueCheck): void {
    const { canonicalUpdate, alias, value, id } = check;
    const message = `${this.EntityClass.name} with ID '${id}' does not exist or its searchable value was changed by a concurrent write — retry the update`;
    const entity = this.EntityClass.name;

    this.transactionBuilder.overrideConditionFailure(canonicalUpdate, {
      kind: "searchableValue",
      entity,
      id,
      message
    });

    const pinsOwnRow =
      this.#writeCondition !== undefined ||
      (this.#changesForeignKey && this.pinsOwnRowWhenForeignKeyChanges());
    if (pinsOwnRow) {
      this.transactionBuilder.addPin(existingEntityRow(this.EntityClass, id), {
        attribute: alias,
        value,
        failure: {
          kind: "optimisticLock",
          reason: "searchableValueChanged",
          entity,
          id,
          message
        }
      });
      return;
    }

    const attrName = `#${alias}`;
    const attrValue = `:${alias}`;

    canonicalUpdate.ConditionExpression =
      canonicalUpdate.ConditionExpression === undefined
        ? `${attrName} = ${attrValue}`
        : `${canonicalUpdate.ConditionExpression} AND ${attrName} = ${attrValue}`;
    canonicalUpdate.ReturnValuesOnConditionCheckFailure = "ALL_OLD";
  }

  /**
   * Appends the vector clauses to the canonical row's queued update — a SET
   * of the owning index's attribute when a vector is provided, a REMOVE of
   * it when the searchable value was cleared — and REMOVEs the table's
   * other declared vector attributes (names only, no values), so a row does
   * not stay resident in an index that no longer owns its entity.
   *
   * Convergence is bounded by when this runs: the caller returns before this
   * point on the unchanged-value skip, and a retired index's attribute is no
   * longer a declared sibling, so neither case is cleaned up here.
   *
   * The queued item's expression attribute maps are shared by reference with
   * the expression object the denormalized sinks spread, so fresh copies are
   * assigned first — the vector clauses must never reach denormalized copies
   * or link records. The clause fragments are this operation's own, so
   * appending to them cannot reach a sink either.
   *
   * @param canonicalUpdate - The canonical row's queued update item.
   * @param owningIndex - The vector index owning the entity being updated.
   * @param searchableVector - The vector to SET, or undefined to REMOVE the owning attribute too.
   * @private
   */
  private appendVectorClauses(
    canonicalUpdate: CanonicalUpdateItem,
    owningIndex: VectorIndexMetadata,
    searchableVector: Optional<number[]>
  ): void {
    const owningAttribute = owningIndex.vectorAttribute;
    const owningName = `#${owningAttribute}`;
    const siblingAttributes = Metadata.getSiblingVectorAttributes(
      this.EntityClass.name
    );

    canonicalUpdate.ExpressionAttributeNames = {
      ...canonicalUpdate.ExpressionAttributeNames,
      [owningName]: owningAttribute,
      ...Object.fromEntries(
        siblingAttributes.map(attribute => [`#${attribute}`, attribute])
      )
    };

    if (searchableVector !== undefined) {
      const vectorValue = `:${owningAttribute}`;

      canonicalUpdate.ExpressionAttributeValues = {
        ...canonicalUpdate.ExpressionAttributeValues,
        [vectorValue]: searchableVector
      };

      this.#canonicalClauses.set.push(`${owningName} = ${vectorValue}`);
    } else {
      this.#canonicalClauses.remove.push(owningName);
    }

    this.#canonicalClauses.remove.push(
      ...siblingAttributes.map(attribute => `#${attribute}`)
    );

    canonicalUpdate.UpdateExpression = renderUpdateExpression(
      this.#canonicalClauses
    );
  }

  /**
   * Builds all necessary transactions to handle "BelongsTo" or uni-directional "OwnedBy" relationships when updating the entity.
   *
   * **What it does:**
   * - Checks if any foreign keys for "BelongsTo" or uni-directional "OwnedBy" relationships have changed.
   * - If so, updates or creates new denormalized link records in the related partitions.
   * - Removes old link records that are no longer valid due to foreign key changes.
   *
   * @param entityPreUpdate - The state of the entity before the update.
   * @param updatedEntity - The entity state after proposed updates (partial attributes).
   * @param updateExpression - The DynamoDB update expression representing the attribute updates.
   * @param newBelongsToEntityLookup - Lookup of new belongs-to entities.
   * @param referentialIntegrityCheck - Whether to perform referential integrity checks.
   * @private
   */
  private buildBelongsToTransactions(
    entityPreUpdate: EntityAttributesOnly<DynaRecord>,
    updatedEntity: PartialEntityWithId,
    updateExpression: UpdateExpression,
    newBelongsToEntityLookup: BelongsToEntityLookup,
    referentialIntegrityCheck: boolean
  ): void {
    const entityId = entityPreUpdate.id;

    const relMetas = this.entityMetadata.belongsToOrOwnedByRelationships;

    for (const rel of relMetas) {
      if (isPolymorphicRelationship(rel)) {
        this.buildPolymorphicBelongsToTransactions(
          rel,
          entityPreUpdate,
          updatedEntity,
          updateExpression,
          newBelongsToEntityLookup,
          referentialIntegrityCheck
        );
        continue;
      }

      const relMeta = rel;
      const foreignKey = extractForeignKeyFromEntity(relMeta, updatedEntity);

      const isUpdatingRelationshipId = foreignKey !== undefined;

      if (isUpdatingRelationshipId && isNullableString(foreignKey)) {
        // Handle removal of old link if the foreign key changed.
        const oldFk = extractForeignKeyFromEntity(relMeta, entityPreUpdate);
        const isAddingForeignKey = oldFk === undefined && foreignKey !== null;
        const isUpdatingForeignKey =
          oldFk !== undefined && oldFk !== foreignKey;
        const isRemovingForeignKey =
          isUpdatingForeignKey && foreignKey === null;

        if (isAddingForeignKey) {
          this.buildPutBelongsToLinkedRecords(
            updatedEntity,
            relMeta,
            foreignKey,
            newBelongsToEntityLookup,
            "attribute_not_exists",
            referentialIntegrityCheck
          );
        } else if (isRemovingForeignKey) {
          this.removeForeignKeysTransactions(
            entityId,
            relMeta,
            oldFk as string
          );
        } else if (isUpdatingForeignKey && foreignKey !== null) {
          this.updateForeignKeyTransactions(
            updatedEntity,
            relMeta,
            foreignKey,
            oldFk as string,
            newBelongsToEntityLookup,
            referentialIntegrityCheck
          );
        } else if (foreignKey !== null) {
          this.buildUpdateBelongsToLinkedRecords(
            entityId,
            relMeta,
            foreignKey,
            updateExpression
          );
        }
      }
    }
  }

  /**
   * Builds the transactions for one polymorphic BelongsTo or OwnedBy
   * relationship, from the plan {@link planPolymorphicMove} decides.
   *
   * @param rel - The polymorphic relationship.
   * @param entityPreUpdate - The entity as read before the update.
   * @param updatedEntity - The entity after the update.
   * @param updateExpression - The update applied to the entity's copies.
   * @param newBelongsToEntityLookup - New parents read before the update, by type and id.
   * @param referentialIntegrityCheck - Whether to check that a new parent exists.
   * @private
   */
  private buildPolymorphicBelongsToTransactions(
    rel: PolymorphicBelongsToRelationship | PolymorphicOwnedByRelationship,
    entityPreUpdate: EntityAttributesOnly<DynaRecord>,
    updatedEntity: PartialEntityWithId,
    updateExpression: UpdateExpression,
    newBelongsToEntityLookup: BelongsToEntityLookup,
    referentialIntegrityCheck: boolean
  ): void {
    const plan = planPolymorphicMove(
      this.entityMetadata,
      rel,
      entityPreUpdate,
      updatedEntity
    );
    if (plan === undefined) return;

    switch (plan.kind) {
      case "updateLink":
        this.buildUpdateBelongsToLinkedRecords(
          entityPreUpdate.id,
          plan.parent.rel,
          plan.parent.foreignKey,
          updateExpression
        );
        return;
      case "changeForeignKey":
        this.updateForeignKeyTransactions(
          updatedEntity,
          plan.rel,
          plan.newForeignKey,
          plan.oldForeignKey,
          newBelongsToEntityLookup,
          referentialIntegrityCheck
        );
        return;
      case "move":
        if (plan.remove !== undefined) {
          this.removeForeignKeysTransactions(
            entityPreUpdate.id,
            plan.remove.rel,
            plan.remove.foreignKey
          );
        }
        if (plan.add !== undefined) {
          this.buildPutBelongsToLinkedRecords(
            updatedEntity,
            plan.add.rel,
            plan.add.foreignKey,
            newBelongsToEntityLookup,
            "attribute_not_exists",
            referentialIntegrityCheck
          );
        }
    }
  }

  /**
   * Creates or updates the denormalized link record for a "BelongsTo" relationship to the related entity's partition.
   *
   * **What it does:**
   * - Builds a DynamoDB Update transaction for the linked record identified by the relationship and foreign key.
   * - Ensures the linked record exists before updating (if not, it will fail).
   *
   * @param entityId - The identifier of the main entity being updated.
   * @param relMeta - Metadata describing the "BelongsTo" relationship.
   * @param foreignKey - The new foreign key value after updates.
   * @param updateExpression - The DynamoDB update expression for the attribute changes.
   * @private
   */
  private buildUpdateBelongsToLinkedRecords(
    entityId: string,
    relMeta: SingleTargetBelongsToOrOwnedBy,
    foreignKey: string,
    updateExpression: UpdateExpression
  ): void {
    const { name: tableName } = this.tableMetadata;

    const newKey = buildBelongsToLinkKey(
      this.EntityClass,
      entityId,
      relMeta,
      foreignKey
    );

    this.transactionBuilder.addUpdate(
      {
        TableName: tableName,
        Key: newKey,
        ConditionExpression: `attribute_exists(${this.partitionKeyAlias})`,
        ...updateExpression
      },
      rowChanged({
        entity: this.EntityClass.name,
        id: entityId,
        ...this.ownRowWriteField(),
        message: `${relMeta.target.name} with ID '${foreignKey}' no longer holds its link to ${this.EntityClass.name} with ID '${entityId}': it was changed by a concurrent write`
      })
    );
  }

  /**
   * Builds transactions to persist an updated/new belongs to record
   * Denormalizes data to the entity being updates's partition and a link to the foreign entities partition
   * Ensures that the new entity foreign key exists
   * @param updatedEntity
   * @param relMeta
   * @param foreignKey
   * @param newBelongsToEntityLookup
   * @param persistToSelfCondition - Whether the copy in the entity's own partition must be absent (a parent added) or present (a parent replaced)
   * @param referentialIntegrityCheck - Whether to perform referential integrity checks.
   * @private
   */
  private buildPutBelongsToLinkedRecords(
    updatedEntity: PartialEntityWithId,
    relMeta: SingleTargetBelongsToOrOwnedBy,
    foreignKey: string,
    newBelongsToEntityLookup: BelongsToEntityLookup,
    persistToSelfCondition: "attribute_not_exists" | "attribute_exists",
    referentialIntegrityCheck: boolean = true
  ): void {
    this.#changesForeignKey = true;

    // Ensure that the new foreign key is valid and exists
    if (referentialIntegrityCheck) {
      this.buildEntityExistsCondition(
        relMeta.target,
        foreignKey,
        updatedEntity.id
      );
    }

    // Denormalize entity being updated to foreign partition
    this.buildLinkToForeignEntityTransaction(
      updatedEntity,
      relMeta,
      foreignKey
    );

    if (isBelongsToRelationship(relMeta)) {
      // Add denormalized record for new entity to self
      this.buildAddForeignEntityToSelfTransaction(
        updatedEntity,
        relMeta,
        foreignKey,
        newBelongsToEntityLookup,
        persistToSelfCondition
      );
    }
  }

  /**
   * Builds a condition check that an entity exists
   * @param target - The entity's class
   * @param id - The entity's id
   * @param entityId - The id of the entity being updated, the write the check names
   */
  private buildEntityExistsCondition(
    target: EntityClass<DynaRecord>,
    id: string,
    entityId: string
  ): void {
    const row = `${target.name}#${id}`;
    if (this.#checkedRows.has(row)) return;
    this.#checkedRows.add(row);

    const { conditionCheck, failure } = foreignKeyExistsCheck(target, id, {
      entity: this.EntityClass.name,
      id: entityId
    });
    this.transactionBuilder.addConditionCheck(conditionCheck, failure);
  }

  /**
   * Denormalizes a link for the entity being updated to the new entities partition
   * @param updatedEntity
   * @param relMeta
   * @param foreignKey
   */
  private buildLinkToForeignEntityTransaction(
    updatedEntity: PartialEntityWithId,
    relMeta: SingleTargetBelongsToOrOwnedBy,
    foreignKey: string
  ): void {
    const key = buildBelongsToLinkKey(
      this.EntityClass,
      updatedEntity.id,
      relMeta,
      foreignKey
    );
    const tableItem = entityToTableItem(this.EntityClass, updatedEntity);
    const { condition, failure } = belongsToLinkCondition(
      this.EntityClass,
      updatedEntity.id,
      relMeta,
      foreignKey,
      "update"
    );
    this.transactionBuilder.addPut(
      {
        TableName: this.tableMetadata.name,
        Item: { ...tableItem, ...key },
        ...condition
      },
      failure
    );
  }

  /**
   * Builds the transaction to add or replace the linked record for the foreign entity in the entity being updates partition
   * @param updatedEntity
   * @param relMeta
   * @param foreignKey
   * @param newBelongsToEntityLookup
   * @param persistToSelfCondition - Whether the copy must be absent (a parent added) or present (a parent replaced). Either failing means another writer changed the entity's parent after the read
   */
  private buildAddForeignEntityToSelfTransaction(
    updatedEntity: PartialEntityWithId,
    relMeta: BelongsToRelationship,
    foreignKey: string,
    newBelongsToEntityLookup: BelongsToEntityLookup,
    persistToSelfCondition: "attribute_not_exists" | "attribute_exists"
  ): void {
    const lookupKey = newParentKey(relMeta.target.name, foreignKey);
    if (!(lookupKey in newBelongsToEntityLookup)) {
      throw failedBeforeSending(
        [
          {
            kind: "foreignKeyConstraint",
            entity: relMeta.target.name,
            id: foreignKey,
            write: { entity: this.EntityClass.name, id: updatedEntity.id },
            message: `${relMeta.target.name} does not exist: ${foreignKey}`
          }
        ],
        this.transactionBuilder.transactWrite
      );
    }

    const linkedEntity = newBelongsToEntityLookup[lookupKey];
    this.#copiedParents.push({ target: relMeta.target, id: foreignKey });

    const key = {
      [this.partitionKeyAlias]: this.EntityClass.partitionKeyValue(
        updatedEntity.id
      ),
      [this.sortKeyAlias]: relMeta.target.name
    };

    const linkedRecordTableItem = entityToTableItem(
      relMeta.target,
      linkedEntity
    );
    this.transactionBuilder.addPut(
      {
        TableName: this.tableMetadata.name,
        Item: { ...linkedRecordTableItem, ...key },
        ConditionExpression: `${persistToSelfCondition}(${this.partitionKeyAlias})`
      },
      rowChanged({
        entity: relMeta.target.name,
        id: foreignKey,
        write: this.ownRowWrite() ?? {
          entity: this.EntityClass.name,
          id: updatedEntity.id
        },
        message:
          persistToSelfCondition === "attribute_not_exists"
            ? `${this.EntityClass.name} already has an associated ${relMeta.target.name}`
            : `${this.EntityClass.name} with ID '${updatedEntity.id}' no longer holds its copy of ${relMeta.target.name}: it was changed by a concurrent write`
      })
    );
  }

  /**
   * Removes the old link record associated with a previous "BelongsTo" foreign key when the foreign key changes.
   *
   * **What it does:**
   * - Builds a DynamoDB Delete transaction to remove the stale link record from the old relationship partition.
   *
   * @param entityId - The identifier of the entity whose foreign key was changed.
   * @param relMeta - Metadata describing the "BelongsTo" relationship.
   * @param oldForeignKey - The old foreign key value that should no longer link to the entity.
   * @private
   */
  private removeForeignKeysTransactions(
    entityId: string,
    relMeta: SingleTargetBelongsToOrOwnedBy,
    oldForeignKey: string
  ): void {
    this.#changesForeignKey = true;

    // Keys to delete the denormalized record from entities own partition
    const oldKeysToSelf = {
      [this.partitionKeyAlias]: this.EntityClass.partitionKeyValue(entityId),
      [this.sortKeyAlias]: relMeta.target.name
    };

    // Keys to delete the linked record from the foreign entities partition
    const oldKeysToForeignEntity = buildBelongsToLinkKey(
      this.EntityClass,
      entityId,
      relMeta,
      oldForeignKey
    );

    // OwnedByRelationships do not have a record to delete from  their own partition because its unidirectional
    if (isBelongsToRelationship(relMeta)) {
      this.transactionBuilder.addDelete(
        {
          TableName: this.tableMetadata.name,
          Key: oldKeysToSelf
        },
        rowChanged({
          entity: this.EntityClass.name,
          id: entityId,
          ...this.ownRowWriteField(),
          message: `Failed to delete denormalized record with keys: ${JSON.stringify(oldKeysToSelf)}`
        })
      );
    }

    this.transactionBuilder.addDelete(
      {
        TableName: this.tableMetadata.name,
        Key: oldKeysToForeignEntity
      },
      rowChanged({
        entity: this.EntityClass.name,
        id: entityId,
        ...this.ownRowWriteField(),
        message: `Failed to delete denormalized record with keys: ${JSON.stringify(oldKeysToForeignEntity)}`
      })
    );
  }

  /**
   * Builds the transactions for updating the foreign key of an entity from one key to another
   * @param updatedEntity
   * @param relMeta
   * @param newForeignKey
   * @param oldForeignKey
   * @param newBelongsToEntityLookup
   * @param referentialIntegrityCheck - Whether to perform referential integrity checks.
   * @private
   */
  private updateForeignKeyTransactions(
    updatedEntity: PartialEntityWithId,
    relMeta: SingleTargetBelongsToOrOwnedBy,
    newForeignKey: string,
    oldForeignKey: string,
    newBelongsToEntityLookup: BelongsToEntityLookup,
    referentialIntegrityCheck: boolean
  ): void {
    // Keys to delete the linked record from the foreign entities partition
    const oldKeysToForeignEntity = buildBelongsToLinkKey(
      this.EntityClass,
      updatedEntity.id,
      relMeta,
      oldForeignKey
    );

    this.transactionBuilder.addDelete({
      TableName: this.tableMetadata.name,
      Key: oldKeysToForeignEntity
    });

    this.buildPutBelongsToLinkedRecords(
      updatedEntity,
      relMeta,
      newForeignKey,
      newBelongsToEntityLookup,
      "attribute_exists",
      referentialIntegrityCheck
    );
  }

  /**
   * Builds transactions to update all related entities that exist in the main entity's partition, applying the same attribute updates.
   *
   * **What it does:**
   * - For each linked entity found in `preFetch`, attempts to apply the same update expression.
   * - Ensures each related entity exists before attempting to update.
   *
   * @param relatedEntities - An array of entities that are related to the primary entity and need synchronized attribute updates.
   * @param expression - The DynamoDB update expression to apply to related entities.
   * @private
   */
  private buildUpdateRelatedEntityLinks(
    entityId: string,
    relatedEntities: Entity[],
    expression: UpdateExpression
  ): void {
    const hasAndBelongsToManyLookup = this.buildHasAndBelongsToManyRelLookup();

    relatedEntities.forEach(entity => {
      this.transactionBuilder.addUpdate(
        {
          TableName: this.tableMetadata.name,
          Key: this.buildUpdatedRelatedEntityLinkKey(
            entityId,
            entity,
            hasAndBelongsToManyLookup
          ),
          ConditionExpression: `attribute_exists(${this.partitionKeyAlias})`,
          ...expression
        },
        rowChanged({
          entity: this.EntityClass.name,
          id: entityId,
          ...this.ownRowWriteField(),
          message: `${entity.constructor.name} (${entity.id}) is not associated with ${this.EntityClass.name} (${entityId})`
        })
      );
    });
  }

  /**
   * Builds the table key for a related entity that needs to be updated
   * @param id - The id of the entity being updated
   * @param entity
   * @param relLookup
   * @returns
   */
  private buildUpdatedRelatedEntityLinkKey(
    id: string,
    entity: Entity,
    relLookup: HasAndBelongsToManyRelLookup
  ): DynamoTableItem {
    const isHasAndBelongsToManyRel = entity.type in relLookup;
    const sortKey = isHasAndBelongsToManyRel
      ? this.EntityClass.partitionKeyValue(id)
      : this.EntityClass.name;

    return {
      [this.partitionKeyAlias]: entity.partitionKeyValue(),
      [this.sortKeyAlias]: sortKey
    };
  }

  /**
   * Build a lookup object to lookup a HasAndBelongsToMany relationship for an entity. Used for processing to avoid excessive looping
   * @returns
   */
  private buildHasAndBelongsToManyRelLookup(): HasAndBelongsToManyRelLookup {
    return Object.values(
      this.entityMetadata.relationships
    ).reduce<HasAndBelongsToManyRelLookup>((acc, rel) => {
      if (rel.type === "HasAndBelongsToMany") {
        acc[rel.target.name] = rel;
      }
      return acc;
    }, {});
  }
}

export default Update;
