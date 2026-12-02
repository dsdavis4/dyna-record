import type DynaRecord from "../../DynaRecord.js";
import {
  type ConditionCheck,
  TransactGetBuilder,
  TransactWriteBuilder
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
  type RowPin,
  attachWriteCondition,
  buildBelongsToLinkKey,
  compileWriteCondition,
  existingEntityRow,
  expressionBuilder,
  renderUpdateExpression,
  extractForeignKeyFromEntity,
  flattenObjectForUpdate
} from "../utils/index.js";
import OperationBase from "../OperationBase.js";
import type {
  UpdatedAttributes,
  UpdateOptions,
  UpdateOperationOptions
} from "./types.js";
import type {
  DynamoTableItem,
  EntityClass,
  Optional,
  WithRequired
} from "../../types.js";
import Metadata, { type VectorIndexMetadata } from "../../metadata/index.js";
import {
  type EntityAttributesInstance,
  type EntityAttributesOnly
} from "../types.js";
import { NotFoundError } from "../../errors.js";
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
 * Lookup item to look up a belongs to entity by id
 */
type BelongsToEntityLookup = Record<string, Entity>;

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
   * The searchable-value pin of an update carrying a write condition, merged
   * with the condition's guards once every library item is queued
   */
  #searchableValuePin?: RowPin;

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
   * @throws If the entity does not exist, an error is thrown.
   * @throws {FilterError} Before anything is read or written, when the write condition is invalid.
   * @throws {ValidationError} Before anything is read or written, when a polymorphic foreign key and its type field are not written together, or the type field names an entity the foreign key does not reference.
   * @throws {TransactionWriteFailedError} With a concurrent-change `ConditionalCheckFailedError`, when a polymorphic foreign key's stored pair changed between the read and the write.
   */
  public async run(
    id: string,
    attributes: UpdateOptions<DynaRecord>,
    options?: UpdateOperationOptions<T>
  ): Promise<UpdatedAttributes<T>> {
    const referentialIntegrityCheck =
      options?.referentialIntegrityCheck ?? true;
    const forceEmbed = options?.forceEmbed ?? false;

    const entityMeta = Metadata.getEntity(this.EntityClass.name);
    const entityAttrs =
      entityMeta.parseRawEntityDefinedAttributesPartial(attributes);
    entityMeta.assertPolymorphicPairs(entityAttrs);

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
      entityAttrs,
      referentialIntegrityCheck
    );
    this.addUnlinkedPolymorphicConditionChecks(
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

      const entities = await this.preFetch(id, belongsToRelMetaBeingUpdated);
      preFetch = this.preProcessFetchedData(
        id,
        entities,
        belongsToRelMetaBeingUpdated
      );

      // The prefetched entity supplies the stored searchable value so an
      // update carrying an unchanged value skips the embedding call
      await this.applySearchableWrite(
        entityAttrs,
        canonicalUpdate,
        preFetch.entityPreUpdate,
        forceEmbed
      );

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
      this.buildPolymorphicPins(preFetch.entityPreUpdate);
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
    }

    // Guards and pins merge only once every library item is queued
    if (this.#writeCondition !== undefined) {
      if (this.#searchableValuePin !== undefined) {
        const { row, pin } = this.#searchableValuePin;
        this.transactionBuilder.addPin(row, pin);
      }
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

  protected async commitTransaction(): Promise<void> {
    await this.transactionBuilder.executeTransaction();
  }

  /**
   * BelongsToRelationship meta data and foreign key value pair for foreign keys being updated
   * @param attributes
   * @returns
   */
  private getBelongsToRelMetaAndKeyForUpdatedKeys(
    attributes: UpdateOptions<DynaRecord>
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
   * @param attributes - Partial entity attributes supplied to the update call.
   * @param referentialIntegrityCheck - Whether to perform referential integrity checks.
   * @private
   */
  private addStandaloneForeignKeyConditionChecks(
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

      const foreignKey = foreignKeyValue;
      const errMsg = `${target.name} with ID '${foreignKey}' does not exist`;

      const conditionCheck: ConditionCheck = {
        TableName: this.tableMetadata.name,
        Key: {
          [this.partitionKeyAlias]: target.partitionKeyValue(foreignKey),
          [this.sortKeyAlias]: target.name
        },
        ConditionExpression: `attribute_exists(${this.partitionKeyAlias})`
      };

      this.transactionBuilder.addConditionCheck(conditionCheck, errMsg);
    }
  }

  /**
   * Adds condition checks for polymorphic foreign keys in the update payload
   * whose target no BelongsTo or OwnedBy relationship covers. A covered
   * target's existence is checked with its new link; an uncovered one gets no
   * link, so it is checked here, as a standalone foreign key is.
   *
   * @param attributes - Partial entity attributes supplied to the update call.
   * @param referentialIntegrityCheck - Whether to perform referential integrity checks.
   * @private
   */
  private addUnlinkedPolymorphicConditionChecks(
    attributes: Partial<EntityAttributesOnly<DynaRecord>>,
    referentialIntegrityCheck: boolean
  ): void {
    if (!referentialIntegrityCheck) return;

    for (const attrMeta of this.entityMetadata
      .polymorphicForeignKeyAttributes) {
      const foreignKey = this.entityMetadata.attributeValue(
        attributes,
        attrMeta.name
      );
      if (!isString(foreignKey)) continue;

      const typeValue = this.entityMetadata.typeFieldValue(
        attrMeta.name,
        attributes
      );
      const isLinked = this.entityMetadata.belongsToOrOwnedByRelationships.some(
        rel =>
          rel.foreignKey === attrMeta.name &&
          resolveRelationshipTarget(rel, typeValue) !== undefined
      );
      const target = attrMeta.foreignKeyTargets.find(
        cls => cls.name === typeValue
      );
      if (isLinked || target === undefined) continue;

      this.buildEntityExistsCondition(target, foreignKey);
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
   * @throws If the entity does not exist, it throws a NotFoundError.
   * @private
   */
  private async preFetch(
    id: string,
    belongsToRelFkAndMetas: BelongsToRelMetaAndKey[]
  ): Promise<Entity[]> {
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
    const [transactionResults, selfAndLinkedEntities] = await Promise.all([
      transactionBuilder.executeTransaction(),
      this.EntityClass.query<DynaRecord>(id, {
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
    const foreignEntities = transactionResults.reduce<Entity[]>((acc, res) => {
      if (res.Item !== undefined && isString(res.Item[typeAlias])) {
        const entityMeta = Metadata.getEntity(res.Item[typeAlias]);
        const entity = tableItemToEntity(entityMeta.EntityClass, res.Item);
        acc.push(entity);
      }
      return acc;
    }, []);

    return [...selfAndLinkedEntities, ...foreignEntities];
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
   * @param id
   * @param entities
   * @param belongsToRelFkAndMetas
   * @returns
   */
  private preProcessFetchedData(
    id: string,
    entities: Entity[],
    belongsToRelFkAndMetas: BelongsToRelMetaAndKey[]
  ): PreFetchData {
    let entityPreUpdate: Entity | undefined;
    const relatedEntities: Entity[] = [];
    const newBelongsToEntityLookup: BelongsToEntityLookup = {};

    entities.forEach(entity => {
      if (id === entity.id && entity.type === this.EntityClass.name) {
        entityPreUpdate = entity;
      } else if (
        belongsToRelFkAndMetas.some(obj => obj.foreignKeyVal === entity.id)
      ) {
        newBelongsToEntityLookup[entity.id] = entity;
      } else {
        relatedEntities.push(entity);
      }
    });

    if (entityPreUpdate === undefined) {
      throw new NotFoundError(`${this.EntityClass.name} does not exist: ${id}`);
    }

    return { entityPreUpdate, relatedEntities, newBelongsToEntityLookup };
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
    attributes: UpdateOptions<DynaRecord>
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
      if (!(key in entityAttrs)) {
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
      `${this.EntityClass.name} with ID '${id}' does not exist`
    );

    return updateItem;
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
    attributes: UpdateOptions<DynaRecord>,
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
   * The update expression already SETs the searchable attribute to the very
   * value the skip matched against, so the condition reuses that expression
   * name and value — the pin adds no request bytes.
   *
   * An update carrying a write condition registers the pin with the
   * transaction instead, merged with the condition's guards, so a cancellation whose returned row holds another
   * searchable value is reported with this pin's message rather than as a
   * failed write condition. An unconditioned update's command is unchanged.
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
    const failureMessage = `${this.EntityClass.name} with ID '${id}' does not exist or its searchable value was changed by a concurrent write — retry the update`;

    if (this.#writeCondition !== undefined) {
      this.#searchableValuePin = {
        row: existingEntityRow(this.EntityClass, id),
        pin: { attribute: alias, value, failureMessage }
      };
      this.transactionBuilder.overrideConditionFailedMsg(
        canonicalUpdate,
        failureMessage
      );
      return;
    }

    const attrName = `#${alias}`;
    const attrValue = `:${alias}`;

    canonicalUpdate.ConditionExpression =
      canonicalUpdate.ConditionExpression === undefined
        ? `${attrName} = ${attrValue}`
        : `${canonicalUpdate.ConditionExpression} AND ${attrName} = ${attrValue}`;

    this.transactionBuilder.overrideConditionFailedMsg(
      canonicalUpdate,
      failureMessage
    );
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
            `${this.EntityClass.name} already has an associated ${relMeta.target.name}`,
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
   * relationship. The parent is identified by the foreign key and its type
   * field together: the old parent resolves from the stored pair, the new one
   * from the pair after the update.
   *
   * - Unchanged pair: the copy in the parent's partition takes the update.
   * - Same type, another id: the in-place foreign key change single-target
   *   relationships use. Removing and re-adding would put two operations on
   *   the copy in this entity's partition, which DynamoDB refuses.
   * - Another type, or added or cleared: the old parent's link and copy are
   *   removed and the new parent's are written, since their keys differ.
   *
   * A type the relationship does not cover has no link, so it adds or removes
   * nothing here.
   *
   * @param rel - The polymorphic relationship.
   * @param entityPreUpdate - The entity as read before the update.
   * @param updatedEntity - The entity after the update.
   * @param updateExpression - The update applied to the entity's copies.
   * @param newBelongsToEntityLookup - New parents read before the update, by id.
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
    const entityId = entityPreUpdate.id;
    const oldForeignKey = extractForeignKeyFromEntity(rel, entityPreUpdate);
    const newForeignKey = extractForeignKeyFromEntity(rel, updatedEntity);
    const oldType = this.entityMetadata.typeFieldValue(
      rel.foreignKey,
      entityPreUpdate
    );
    const newType = this.entityMetadata.typeFieldValue(
      rel.foreignKey,
      updatedEntity
    );

    const oldRel = isString(oldForeignKey)
      ? resolveRelationshipTarget(rel, oldType)
      : undefined;
    const newRel = isString(newForeignKey)
      ? resolveRelationshipTarget(rel, newType)
      : undefined;

    if (oldForeignKey === newForeignKey && oldType === newType) {
      if (newRel !== undefined && isString(newForeignKey)) {
        this.buildUpdateBelongsToLinkedRecords(
          entityId,
          newRel,
          newForeignKey,
          updateExpression
        );
      }
      return;
    }

    if (
      oldRel !== undefined &&
      newRel !== undefined &&
      oldType === newType &&
      isString(oldForeignKey) &&
      isString(newForeignKey)
    ) {
      this.updateForeignKeyTransactions(
        updatedEntity,
        newRel,
        newForeignKey,
        oldForeignKey,
        newBelongsToEntityLookup,
        referentialIntegrityCheck
      );
      return;
    }

    if (oldRel !== undefined && isString(oldForeignKey)) {
      this.removeForeignKeysTransactions(entityId, oldRel, oldForeignKey);
    }

    if (newRel !== undefined && isString(newForeignKey)) {
      this.buildPutBelongsToLinkedRecords(
        updatedEntity,
        newRel,
        newForeignKey,
        newBelongsToEntityLookup,
        "attribute_not_exists",
        `${this.EntityClass.name} already has an associated ${newRel.target.name}`,
        referentialIntegrityCheck
      );
    }
  }

  /**
   * For each polymorphic foreign key, pins the pair read before the update on
   * the entity's own row.
   *
   * The pin holds the foreign key and its type field to their stored values,
   * or to absent when the entity had no parent. Every copy and link the update
   * writes was chosen from that pair, so a concurrent change to it must fail
   * the update rather than leave copies in the wrong partition. A failed pin
   * is reported as a concurrent change, as the library's other pins are.
   *
   * @param entityPreUpdate - The entity as read before the update.
   * @private
   */
  private buildPolymorphicPins(
    entityPreUpdate: EntityAttributesOnly<DynaRecord>
  ): void {
    const entityName = this.EntityClass.name;
    const { id } = entityPreUpdate;
    const row = existingEntityRow(this.EntityClass, id);

    for (const attrMeta of this.entityMetadata
      .polymorphicForeignKeyAttributes) {
      const { name, typeField } = attrMeta;
      const typeFieldMeta = this.entityMetadata.attributes[typeField];
      const storedForeignKey = this.entityMetadata.attributeValue(
        entityPreUpdate,
        name
      );
      const storedType = this.entityMetadata.attributeValue(
        entityPreUpdate,
        typeField
      );

      const failureMessage = isString(storedForeignKey)
        ? `${entityName} with ID '${id}' no longer references ${String(storedType)} with ID '${storedForeignKey}': its foreign key '${name}' was changed by a concurrent write`
        : `${entityName} with ID '${id}' was given a parent through its foreign key '${name}' by a concurrent write`;

      this.transactionBuilder.addPin(row, {
        attribute: attrMeta.alias,
        ...(isString(storedForeignKey) && { value: storedForeignKey }),
        failureMessage
      });
      this.transactionBuilder.addPin(row, {
        attribute: typeFieldMeta.alias,
        ...(isString(storedType) && { value: storedType }),
        failureMessage
      });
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

    this.transactionBuilder.addUpdate({
      TableName: tableName,
      Key: newKey,
      ConditionExpression: `attribute_exists(${this.partitionKeyAlias})`,
      ...updateExpression
    });
  }

  /**
   * Builds transactions to persist an updated/new belongs to record
   * Denormalizes data to the entity being updates's partition and a link to the foreign entities partition
   * Ensures that the new entity foreign key exists
   * @param updatedEntity
   * @param relMeta
   * @param foreignKey
   * @param newBelongsToEntityLookup
   * @param persistToSelfCondition
   * @param persistToSelfConditionErrMessage
   * @param referentialIntegrityCheck - Whether to perform referential integrity checks.
   * @private
   */
  private buildPutBelongsToLinkedRecords(
    updatedEntity: PartialEntityWithId,
    relMeta: SingleTargetBelongsToOrOwnedBy,
    foreignKey: string,
    newBelongsToEntityLookup: BelongsToEntityLookup,
    persistToSelfCondition: "attribute_not_exists" | "attribute_exists",
    persistToSelfConditionErrMessage?: string,
    referentialIntegrityCheck: boolean = true
  ): void {
    // Ensure that the new foreign key is valid and exists
    if (referentialIntegrityCheck) {
      this.buildEntityExistsCondition(relMeta.target, foreignKey);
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
        persistToSelfCondition,
        persistToSelfConditionErrMessage
      );
    }
  }

  /**
   * Builds a condition check that an entity exists
   * @param target - The entity's class
   * @param id - The entity's id
   */
  private buildEntityExistsCondition(
    target: EntityClass<DynaRecord>,
    id: string
  ): void {
    const errMsg = `${target.name} with ID '${id}' does not exist`;

    const conditionCheck: ConditionCheck = {
      TableName: this.tableMetadata.name,
      Key: {
        [this.partitionKeyAlias]: target.partitionKeyValue(id),
        [this.sortKeyAlias]: target.name
      },
      ConditionExpression: `attribute_exists(${this.partitionKeyAlias})`
    };

    this.transactionBuilder.addConditionCheck(conditionCheck, errMsg);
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
    this.transactionBuilder.addPut(
      {
        TableName: this.tableMetadata.name,
        Item: { ...tableItem, ...key },
        ConditionExpression: `attribute_not_exists(${this.partitionKeyAlias})`
      },
      `${relMeta.target.name} with id: ${foreignKey} already has an associated ${this.EntityClass.name}`
    );
  }

  /**
   * Builds the transaction to add or replace the linked record for the foreign entity in the entity being updates partition
   * @param updatedEntity
   * @param relMeta
   * @param foreignKey
   * @param newBelongsToEntityLookup
   * @param persistToSelfCondition
   * @param persistToSelfConditionErrMessage
   */
  private buildAddForeignEntityToSelfTransaction(
    updatedEntity: PartialEntityWithId,
    relMeta: BelongsToRelationship,
    foreignKey: string,
    newBelongsToEntityLookup: BelongsToEntityLookup,
    persistToSelfCondition: "attribute_not_exists" | "attribute_exists",
    persistToSelfConditionErrMessage?: string
  ): void {
    if (!(foreignKey in newBelongsToEntityLookup)) {
      throw new NotFoundError(
        `${relMeta.target.name} does not exist: ${foreignKey}`
      );
    }

    const linkedEntity = newBelongsToEntityLookup[foreignKey];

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
      persistToSelfConditionErrMessage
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
        `Failed to delete denormalized record with keys: ${JSON.stringify(oldKeysToSelf)}`
      );
    }

    this.transactionBuilder.addDelete(
      {
        TableName: this.tableMetadata.name,
        Key: oldKeysToForeignEntity
      },
      `Failed to delete denormalized record with keys: ${JSON.stringify(oldKeysToForeignEntity)}`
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
      undefined,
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
        `${entity.constructor.name} (${entity.id}) is not associated with ${this.EntityClass.name} (${entityId})`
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
