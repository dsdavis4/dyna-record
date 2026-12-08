import type DynaRecord from "../../DynaRecord.js";
import { generateId } from "../../id.js";
import type {
  DynamoTableItem,
  EntityAttributeValues,
  EntityClass
} from "../../types.js";
import {
  TransactGetBuilder,
  TransactWriteBuilder
} from "../../dynamo-utils/index.js";
import { entityToTableItem, isString, tableItemToEntity } from "../../utils.js";
import { ValidationError } from "../../errors.js";
import OperationBase from "../OperationBase.js";
import {
  extractForeignKeyFromEntity,
  belongsToLinkCondition,
  buildBelongsToLinkKey,
  foreignKeyExistsCheck,
  attachWriteCondition,
  compileWriteCondition,
  pinUpdatedAt
} from "../utils/index.js";
import type { CreateOptions, CreateOperationOptions } from "./types.js";
import {
  type EntityAttributeDefaultFields,
  type EntityAttributesOnly
} from "../types.js";
import { isBelongsToRelationship } from "../../metadata/utils.js";
import Metadata, {
  type SingleTargetBelongsToOrOwnedBy
} from "../../metadata/index.js";
import {
  reservedVectorAttributePrefix,
  stripVectorAttributes
} from "../../metadata/VectorIndexMetadata.js";
import { embedSearchableValue } from "../../embedding/embed.js";
import type { Optional } from "../../types.js";

/**
 * A parent the create read to copy into the new entity's partition
 *
 * @property {EntityClass} target - The parent's entity class
 * @property {string} id - The parent's id
 * @property {DynamoTableItem} item - The parent as stored when read
 */
interface ReadParent {
  target: EntityClass<DynaRecord>;
  id: string;
  item: DynamoTableItem;
}

/**
 * Represents an operation to create a new entity record in DynamoDB, including all necessary
 * denormalized relationship records. This ensures that "BelongsTo" and "HasMany" relationships
 * are properly maintained at the time of entity creation.
 *
 * **What it does:**
 * - Converts the given attributes into a DynamoDB-compatible format.
 * - Inserts a new entity record, ensuring no duplicate primary key conflicts.
 * - For each "BelongsTo" relationship that includes a foreign key:
 *   - Verifies the referenced entity exists.
 *   - Creates a denormalized link record in the related entity's partition.
 * - If the entity's relationships imply additional denormalized records in its own partition,
 *   those are also created after verifying the related entities exist.
 *
 * Only attributes defined on the entity model can be set, validated both at compile-time and runtime.
 *
 * @template T - The type of the entity being created, extending `DynaRecord`.
 */
class Create<T extends DynaRecord> extends OperationBase<T> {
  readonly #transactionBuilder: TransactWriteBuilder;

  /**
   * The referenced rows whose existence the create already checks, by type
   * and id. Two foreign keys can reference the same row (EX: a transfer from
   * a store to itself), and one transaction cannot hold two checks on it
   */
  readonly #checkedRows = new Set<string>();

  /**
   * @param Entity - The entity being created
   * @param transactionBuilder - The transaction to queue the create into. Defaults to a transaction of its own
   */
  constructor(
    Entity: EntityClass<T>,
    transactionBuilder?: TransactWriteBuilder
  ) {
    super(Entity);
    this.#transactionBuilder =
      transactionBuilder ?? new TransactWriteBuilder(this.tableMetadata.dynamo);
  }

  /**
   * Executes the create operation.
   *
   * **What it does:**
   * - Parses and validates the provided attributes against the entity schema.
   * - Generates any required reserved attributes (like `id`, `createdAt`, and `updatedAt`).
   * - Inserts the new entity record into DynamoDB, ensuring it doesn't already exist.
   * - For each defined "BelongsTo" relationship, ensures the related entity exists and creates
   *   a corresponding denormalized "link" record. A polymorphic relationship links only the
   *   parent the row's type field names; a polymorphic foreign key whose target no
   *   relationship covers still has that target's existence checked.
   * - If the entity's creation implies that related records must also be denormalized into its own
   *   partition (due to "BelongsTo" links), retrieves and inserts those link records.
   * - When a write condition is given, creates only if every guard on the rows the entity references holds, in the same transaction.
   *
   * @param attributes - Attributes to initialize the new entity. Must be defined on the model and valid per schema constraints.
   * @param options - Optional operation options: the referentialIntegrityCheck flag and a write condition.
   * @returns A promise that resolves to the newly created entity with all attributes, including automatically set fields.
   * @throws {TransactionWriteFailedError} With a {@link UniqueConstraintError} when the entity already exists, or when a has-one parent's link is already held by this entity, and a {@link HasOneConstraintError} when it is held by a different child.
   * @throws {TransactionWriteFailedError} With a {@link ForeignKeyConstraintError} when a required foreign key does not correspond to an existing entity (unless referentialIntegrityCheck is false). A polymorphic foreign key's parent is checked under the type its type field names.
   * @throws {ValidationError} Before anything is read or written, when a polymorphic foreign key and its type field are not set together, are passed as `null` (leave both out for no parent), or the type field names an entity the foreign key does not reference.
   * @throws {FilterError} Before anything is read or written, when the write condition is invalid.
   * @throws {TransactionWriteFailedError} With an {@link OptimisticLockError}, when a parent copied into the new entity's partition changed between the read and the write.
   */
  public async run(
    attributes: CreateOptions<T>,
    options?: CreateOperationOptions<T>
  ): Promise<EntityAttributesOnly<T>> {
    const referentialIntegrityCheck =
      options?.referentialIntegrityCheck ?? true;

    const entityAttrs = this.entityMetadata.parseCreateAttributes(attributes);

    // Validated and compiled before the parent read and any embedding call, so
    // an invalid condition costs nothing
    const writeCondition =
      options?.condition === undefined
        ? undefined
        : compileWriteCondition({
            EntityClass: this.EntityClass,
            operation: "create",
            condition: options.condition,
            payload: entityAttrs,
            transactionBuilder: this.#transactionBuilder
          });

    const reservedAttrs = this.buildReservedAttributes(entityAttrs);
    const entityData = { ...reservedAttrs, ...entityAttrs };

    const tableItem = entityToTableItem(this.EntityClass, entityData);

    // Start the embedding concurrently with the belongs-to prefetch below so
    // a searchable write adds no serial round trip. The rejection absorber
    // covers the concurrent window — if the prefetch throws first, the embed
    // rejection would otherwise be unhandled; the await below still rethrows
    const searchableWrite = this.startSearchableEmbed(entityAttrs);
    void searchableWrite?.vectorPromise.catch(() => undefined);

    this.buildPutItemTransaction(tableItem, entityData.id);

    const parentRelationships =
      this.entityMetadata.resolveBelongsToOrOwnedByRelationships(entityData);

    this.buildBelongsToTransactions(
      entityData,
      tableItem,
      parentRelationships,
      referentialIntegrityCheck
    );
    this.buildStandaloneForeignKeyConditionChecks(
      entityData,
      referentialIntegrityCheck
    );
    this.buildUnlinkedPolymorphicConditionChecks(
      entityData,
      referentialIntegrityCheck
    );

    // Attempt to fetch all belongs-to entities to properly create reverse denormalization links
    const parents = await this.getBelongsToTableItems(
      entityData,
      parentRelationships
    );
    await this.readyToBuild();

    // If there are any belongs-to relationships, add the inverse link records into the new entity's partition
    if (parents.length > 0) {
      this.buildAddBelongsToLinkToSelfTransactions(reservedAttrs.id, parents);
      this.pinCopiedParents(
        reservedAttrs.id,
        parents,
        referentialIntegrityCheck
      );
    }

    // Patch the vector onto the canonical Put item only, under the owning
    // index's attribute. The belongs-to link records above spread copies of
    // tableItem before this patch, so denormalized copies never carry the
    // vector
    if (searchableWrite !== undefined) {
      tableItem[searchableWrite.vectorAttribute] =
        await searchableWrite.vectorPromise;
    }

    // Guards merge only once every library item is queued: each lands on its
    // parent's referential-integrity check, or adds its own check when none is
    // queued on that row
    if (writeCondition !== undefined) {
      attachWriteCondition({
        compiled: writeCondition,
        id: reservedAttrs.id,
        transactionBuilder: this.#transactionBuilder
      });
    }

    await this.commitTransaction();

    return tableItemToEntity<T>(this.EntityClass, tableItem);
  }

  /**
   * Commits the transaction the create was queued into. Overridden when the
   * create is one write of a combined transaction, which commits once every
   * write is queued
   */
  protected async commitTransaction(): Promise<void> {
    await this.#transactionBuilder.executeTransaction();
  }

  /**
   * Resolves when the create may queue the items it builds from its read.
   * Overridden when the create is one write of a combined transaction, whose
   * writes read concurrently but queue in order, so the transaction is the
   * same on every run
   * @returns Immediately for a standalone create
   */
  protected async readyToBuild(): Promise<void> {
    // A standalone create builds as soon as its read returns
  }

  /**
   * Starts embedding the entity's searchable attribute value when one is
   * present in the payload, through the entity's owning vector index — its
   * model produces the vector and its attribute receives it. Returns
   * undefined for entities with no searchable attribute and for null or
   * empty values — a row without the vector attribute is not indexed, so
   * there is nothing to embed (and the provider is never called with empty
   * text).
   * @param entityAttrs - The parsed entity attributes being created.
   * @returns The owning index's vector attribute and the pending vector, or undefined when no embedding applies.
   * @private
   */
  private startSearchableEmbed(
    entityAttrs: EntityAttributeValues
  ): Optional<{ vectorAttribute: string; vectorPromise: Promise<number[]> }> {
    const searchableMeta = this.entityMetadata.searchableAttribute;
    if (searchableMeta === undefined) return undefined;

    const value = entityAttrs[searchableMeta.name];
    if (!isString(value) || value === "") return undefined;

    // Metadata initialization guarantees every searchable entity has
    // exactly one owning index. With no index the embed below rejects with
    // EmbeddingError before the patch runs, so the fallback name is never
    // written
    const index = Metadata.getOwningVectorIndex(this.EntityClass.name);

    return {
      vectorAttribute: index?.vectorAttribute ?? reservedVectorAttributePrefix,
      vectorPromise: embedSearchableValue(
        value,
        index,
        this.EntityClass.name,
        searchableMeta.name
      )
    };
  }

  /**
   * Builds and returns entity attributes that must be reserved for system usage.
   *
   * **What it does:**
   * - Generates a unique entity ID if the entity's schema does not specify an `id` field.
   * - Sets `createdAt` and `updatedAt` to the current time.
   * - Builds the partition and sort key values based on the entity's class and generated ID.
   *
   * @param entityAttrs - The user-provided entity attributes.
   * @returns The combined attributes including all reserved fields.
   * @private
   */
  private buildReservedAttributes(
    entityAttrs: EntityAttributeValues
  ): EntityAttributesOnly<DynaRecord> {
    const { idField } = this.entityMetadata;

    const id =
      idField === undefined
        ? generateId()
        : this.customIdOf(entityAttrs, idField);

    const createdAt = new Date();

    const pk = this.tableMetadata.partitionKeyAttribute.name;
    const sk = this.tableMetadata.sortKeyAttribute.name;

    const keys = {
      [pk]: this.EntityClass.partitionKeyValue(id),
      [sk]: this.EntityClass.name
    };

    const defaultAttrs: EntityAttributeDefaultFields = {
      id,
      type: this.EntityClass.name,
      createdAt,
      updatedAt: createdAt
    };

    return { ...keys, ...defaultAttrs };
  }

  /**
   * Adds a "PutItem" transaction for the new entity record.
   *
   * **What it does:**
   * - Ensures the primary key does not already exist, preventing duplication.
   *
   * @param tableItem - The DynamoDB table item for the entity to put.
   * @param id - The unique identifier of the new entity.
   * @private
   */
  private buildPutItemTransaction(
    tableItem: DynamoTableItem,
    id: string
  ): void {
    const { name: tableName } = this.tableMetadata;

    const putExpression = {
      TableName: tableName,
      Item: tableItem,
      ConditionExpression: `attribute_not_exists(${this.partitionKeyAlias})`
    };
    this.#transactionBuilder.addPut(putExpression, {
      kind: "uniqueConstraint",
      entity: this.EntityClass.name,
      id,
      message: `${this.EntityClass.name} with id: ${id} already exists`
    });
  }

  /**
   * Adds "PutItem" transactions to create denormalized "BelongsTo" link records in the related entity's partitions.
   *
   * **What it does:**
   * - For each "BelongsTo" relationship with a defined foreign key, checks that the related entity exists.
   * - Inserts a "link" item into the related entity's partition to maintain denormalized relationships.
   *
   * @param entityData - The complete set of entity attributes for the new entity.
   * @param tableItem - The main entity's DynamoDB table item.
   * @param parentRelationships - The entity's BelongsTo and OwnedBy relationships, resolved for the new row.
   * @param referentialIntegrityCheck - Whether to perform referential integrity checks.
   * @private
   */
  private buildBelongsToTransactions(
    entityData: EntityAttributesOnly<DynaRecord>,
    tableItem: DynamoTableItem,
    parentRelationships: SingleTargetBelongsToOrOwnedBy[],
    referentialIntegrityCheck: boolean
  ): void {
    const tableName = this.tableMetadata.name;

    for (const relMeta of parentRelationships) {
      const foreignKey = extractForeignKeyFromEntity(relMeta, entityData);

      if (foreignKey != null) {
        // Ensure referenced entity exists before linking
        if (referentialIntegrityCheck) {
          this.buildRelationshipExistsConditionTransaction(
            relMeta.target,
            foreignKey,
            entityData.id
          );
        }

        const key = buildBelongsToLinkKey(
          this.EntityClass,
          entityData.id,
          relMeta,
          foreignKey
        );
        const { condition, failure } = belongsToLinkCondition(
          this.EntityClass,
          entityData.id,
          relMeta,
          foreignKey,
          "create"
        );
        this.#transactionBuilder.addPut(
          {
            TableName: tableName,
            Item: { ...tableItem, ...key },
            ...condition
          },
          failure
        );
      }
    }
  }

  /**
   * Adds DynamoDB condition checks for foreign keys that are not associated with a relationship decorator.
   * Ensures referenced entities exist even when denormalised access patterns are not defined.
   *
   * @param entityData - Attributes being persisted for the new entity.
   * @param referentialIntegrityCheck - Whether to perform referential integrity checks.
   * @private
   */
  private buildStandaloneForeignKeyConditionChecks(
    entityData: EntityAttributesOnly<DynaRecord>,
    referentialIntegrityCheck: boolean
  ): void {
    if (!referentialIntegrityCheck) {
      return;
    }
    const standaloneForeignKeys =
      this.entityMetadata.standaloneForeignKeyAttributes;

    for (const attrMeta of standaloneForeignKeys) {
      const target = attrMeta.foreignKeyTarget;

      const foreignKeyValue =
        entityData[attrMeta.name as keyof typeof entityData];

      if (!isString(foreignKeyValue)) continue;

      this.buildRelationshipExistsConditionTransaction(
        target,
        foreignKeyValue,
        entityData.id
      );
    }
  }

  /**
   * Adds DynamoDB condition checks for polymorphic foreign keys whose target,
   * for this row, no BelongsTo or OwnedBy relationship covers. A covered
   * target's existence is checked with its link; an uncovered one gets no
   * link, so its existence is checked here.
   *
   * @param entityData - Attributes being persisted for the new entity.
   * @param referentialIntegrityCheck - Whether to perform referential integrity checks.
   * @private
   */
  private buildUnlinkedPolymorphicConditionChecks(
    entityData: EntityAttributesOnly<DynaRecord>,
    referentialIntegrityCheck: boolean
  ): void {
    if (!referentialIntegrityCheck) return;

    for (const { target, id } of this.entityMetadata.unlinkedPolymorphicParents(
      entityData
    )) {
      this.buildRelationshipExistsConditionTransaction(
        target,
        id,
        entityData.id
      );
    }
  }

  /**
   * Returns the id an `@IdAttribute` supplies for the new entity.
   *
   * `@IdAttribute` accepts only string attributes, and the schema has already
   * validated this one, so a non-string can only arrive by bypassing both.
   *
   * @param entityAttrs - The validated attributes being created.
   * @param idField - The attribute marked `@IdAttribute`.
   * @returns The id.
   * @throws {ValidationError} When the attribute does not hold a string.
   * @private
   */
  private customIdOf(
    entityAttrs: EntityAttributeValues,
    idField: string
  ): string {
    const id = entityAttrs[idField];
    if (!isString(id)) {
      throw new ValidationError(
        `${this.EntityClass.name}.${idField} is the entity's id and must be a string`
      );
    }
    return id;
  }

  /**
   * Retrieves the DynamoDB items for all entities that the new entity references via "BelongsTo" relationships.
   *
   * **What it does:**
   * - For each "BelongsTo" relationship, queries DynamoDB for the related entity record.
   * - Returns all found related items as an array.
   * - If no relationships or no foreign keys are present, returns an empty array.
   *
   * @param entityData - The attributes of the entity being created.
   * @param parentRelationships - The entity's BelongsTo and OwnedBy relationships, resolved for the new row.
   * @returns A promise that resolves to each parent found, with its entity class.
   * @private
   */
  private async getBelongsToTableItems(
    entityData: EntityAttributesOnly<DynaRecord>,
    parentRelationships: SingleTargetBelongsToOrOwnedBy[]
  ): Promise<ReadParent[]> {
    const { name: tableName } = this.tableMetadata;
    const transactionBuilder = new TransactGetBuilder(
      this.tableMetadata.dynamo
    );
    const belongsToRelMetas = parentRelationships.filter(relMeta =>
      isBelongsToRelationship(relMeta)
    );

    const requested: Array<Omit<ReadParent, "item">> = [];

    belongsToRelMetas.forEach(relMeta => {
      const fk = extractForeignKeyFromEntity(relMeta, entityData);
      if (fk != null) {
        requested.push({ target: relMeta.target, id: fk });
        transactionBuilder.addGet({
          TableName: tableName,
          Key: {
            [this.partitionKeyAlias]: relMeta.target.partitionKeyValue(fk),
            [this.sortKeyAlias]: relMeta.target.name
          }
        });
      }
    });

    if (transactionBuilder.hasTransactions()) {
      const results = await transactionBuilder.executeTransaction();
      return results.reduce<ReadParent[]>((acc, res, idx) => {
        if (res.Item !== undefined)
          acc.push({ ...requested[idx], item: res.Item });
        return acc;
      }, []);
    }

    return [];
  }

  /**
   * Adds a condition check transaction to ensure that the entity a foreign key references exists.
   *
   * **What it does:**
   * - Checks the existence of the related entity before creating the link item.
   * - If the related entity does not exist, the transaction will fail, preventing creation of dangling references.
   *
   * @param target - The entity the foreign key references.
   * @param relationshipId - The foreign key value referencing the related entity.
   * @param entityId - The id of the entity being created, the write the check names.
   * @private
   */
  private buildRelationshipExistsConditionTransaction(
    target: EntityClass<DynaRecord>,
    relationshipId: string,
    entityId: string
  ): void {
    const row = `${target.name}#${relationshipId}`;
    if (this.#checkedRows.has(row)) return;
    this.#checkedRows.add(row);

    const { conditionCheck, failure } = foreignKeyExistsCheck(
      target,
      relationshipId,
      { entity: this.EntityClass.name, id: entityId }
    );
    this.#transactionBuilder.addConditionCheck(conditionCheck, failure);
  }

  /**
   * Pins each parent copied into the new entity's partition to the
   * `updatedAt` it was read with, so a parent changed before the commit
   * fails the create instead of leaving a stale copy.
   *
   * Without the referential integrity check a parent is never required to
   * exist, so its pin also holds when the parent was deleted since it was
   * read. A parent missing at read time was not copied, and is not pinned.
   * @param entityId - The id of the entity being created, the write each pin names
   * @param parents - The parents as read, which were copied
   * @param referentialIntegrityCheck - Whether the create requires its parents to exist
   * @private
   */
  private pinCopiedParents(
    entityId: string,
    parents: ReadParent[],
    referentialIntegrityCheck: boolean
  ): void {
    const write = { entity: this.EntityClass.name, id: entityId };
    parents.forEach(({ target, id, item }) => {
      pinUpdatedAt(target, id, item, this.#transactionBuilder, {
        allowMissingRow: !referentialIntegrityCheck,
        write
      });
    });
  }

  /**
   * For each related entity referenced by a "BelongsTo" relationship, insert a denormalized copy of that entity
   * into the new entity's partition. This maintains a consistent, denormalized view of relationships.
   *
   * **What it does:**
   * - Adds "PutItem" operations to create link records in the newly created entity's partition.
   * - Ensures these link records don't already exist.
   *
   * @param entityId - The newly created entity's ID.
   * @param parents - Each related "BelongsTo" entity as read, with its id and its row.
   * @private
   */
  private buildAddBelongsToLinkToSelfTransactions(
    entityId: string,
    parents: ReadParent[]
  ): void {
    const pk = this.EntityClass.partitionKeyValue(entityId);
    const typeAlias = this.tableMetadata.defaultAttributes.type.alias;

    parents.forEach(({ id: parentId, item: tableItem }) => {
      const relationshipType = tableItem[typeAlias] as string;

      const key: DynamoTableItem = {
        [this.partitionKeyAlias]: pk,
        [this.sortKeyAlias]: relationshipType
      };

      // These items are raw fetched records that bypass entity
      // serialization, so a searchable parent's vector must be stripped
      // here — vectors live on canonical rows only
      const denormalizedItem = stripVectorAttributes(tableItem);

      this.#transactionBuilder.addPut(
        {
          TableName: this.tableMetadata.name,
          Item: { ...denormalizedItem, ...key },
          ConditionExpression: `attribute_not_exists(${this.partitionKeyAlias})`
        },
        {
          kind: "uniqueConstraint",
          entity: relationshipType,
          id: parentId,
          write: { entity: this.EntityClass.name, id: entityId },
          message: `${this.EntityClass.name} already has an associated ${relationshipType}`
        }
      );
    });
  }
}

export default Create;
