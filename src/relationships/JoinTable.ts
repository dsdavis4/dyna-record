import type DynaRecord from "../DynaRecord.js";
import {
  TransactGetBuilder,
  failedBeforeSending,
  type CheckFailureSpec,
  type TransactGetItemResponses,
  type WriteIdentity
} from "../dynamo-utils/index.js";
import type TransactionBuilder from "../dynamo-utils/TransactWriteBuilder.js";
import { stripVectorAttributes } from "../metadata/VectorIndexMetadata.js";
import Metadata, {
  type TableMetadata,
  type JoinTableMetadata
} from "../metadata/index.js";
import type { AssertDynaRecord } from "../operations/Query/index.js";
import { PreparedWrite } from "../operations/Transact/index.js";
import {
  attachJoinTableCondition,
  compileJoinTableCondition,
  joinTableWrite,
  pinUpdatedAt,
  standaloneTurn,
  type WriteTurn
} from "../operations/utils/index.js";
import type { ForeignKeyTargetGuardFor } from "../operations/WriteCondition/index.js";
import type {
  ForeignKey,
  EntityClass,
  DynamoTableItem,
  ExtractForeignKeyTarget
} from "../types.js";

/**
 * Exclude the type1 type2 instance keys
 */
type ExcludeKeys = "type1" | "type2";

/**
 * Lookup for the pre-read table items, keyed by each item's partition key
 * value. The partition key carries both the entity type and the id, so two
 * entities of different types that share an id never overwrite each other
 */
type TableItemLookup = Record<string, DynamoTableItem>;

/**
 * ForeignKey properties of the join table
 */
type ForeignKeyProperties<T> = {
  [P in Exclude<keyof T, ExcludeKeys>]: T[P] extends ForeignKey
    ? string
    : never;
};

/**
 * The two entity classes a join table links
 */
interface JoinedEntityClasses {
  parentEntity: EntityClass<DynaRecord>;
  linkedEntity: EntityClass<DynaRecord>;
}

/**
 * The ids of the two entities a join table links
 */
interface JoinedKeys {
  parentId: string;
  linkedEntityId: string;
}

/**
 * Options for JoinTable operations
 */
interface JoinTableOptions {
  /**
   * Whether to perform referential integrity checks for foreign key references.
   * When `true` (default), condition checks are added to verify that referenced entities exist.
   * When `false`, these condition checks are skipped, allowing updates even if foreign key references don't exist.
   * @default true
   */
  referentialIntegrityCheck?: boolean;
}

/**
 * The foreign key properties of a join table: those whose declared type is a
 * `ForeignKey` or `NullableForeignKey`, typed or bare.
 */
type JoinTableForeignKeys<J> = {
  [P in Exclude<keyof J, ExcludeKeys>]: [
    ExtractForeignKeyTarget<J[P]>
  ] extends [never]
    ? never
    : P;
}[Exclude<keyof J, ExcludeKeys>];

/**
 * The condition `JoinTable.create` and `JoinTable.delete` accept, keyed by the
 * join table's foreign key properties.
 *
 * A join table has no row of its own, so each key guards the entity its
 * foreign key references, wrapped in `target` to make clear that the condition
 * applies to that entity's row rather than to the key's value. Each target is
 * typed from the foreign key's own type parameter, so the key must be declared
 * `ForeignKey<Target>`: on a bare `ForeignKey` the guard is a compile error
 * naming the missing type parameter (see {@link UntypedForeignKeyTargetError}).
 *
 * Each `target` takes a {@link TargetCondition} on the referenced entity, in
 * the full query-filter vocabulary, `null` and `$or` included. A guard also
 * requires its entity to exist, even with `referentialIntegrityCheck: false`.
 * When a guard fails, the `WriteConditionFailedError` names the join table as
 * its `entity` and the join table's keys as its `id`, for example
 * `customerId=customer-1, storeId=store-1`.
 *
 * @typeParam J - The join table class.
 *
 * @example
 * ```typescript
 * class CustomerStore extends JoinTable<Customer, Store> {
 *   public readonly customerId: ForeignKey<Customer>;
 *   public readonly storeId: ForeignKey<Store>;
 * }
 *
 * // Link a Customer to a Store only if the Store is in Springfield
 * const condition: JoinTableCondition<CustomerStore> = {
 *   storeId: { target: { "address.city": "Springfield" } }
 * };
 * ```
 */
export type JoinTableCondition<J> = {
  [P in JoinTableForeignKeys<J>]?: ForeignKeyTargetGuardFor<
    AssertDynaRecord<ExtractForeignKeyTarget<J[P]>>
  >;
};

/**
 * Options for `JoinTable.create`
 *
 * @typeParam J - The join table class.
 */
export interface JoinTableCreateOptions<J> extends JoinTableOptions {
  /**
   * Guards on the entities being linked, checked in the same transaction as
   * the link: the link is created only if every guard holds. A guard still
   * requires its row to exist when `referentialIntegrityCheck` is `false`.
   * See {@link JoinTableCondition}.
   */
  condition?: JoinTableCondition<J>;
}

/**
 * Options for `JoinTable.delete`
 *
 * @typeParam J - The join table class.
 */
export interface JoinTableDeleteOptions<J> {
  /**
   * Guards on the entities being unlinked, checked in the same transaction as
   * the unlink: the link is deleted only if every guard holds. See
   * {@link JoinTableCondition}.
   */
  condition?: JoinTableCondition<J>;
}

/**
 * The prepared writes of a JoinTable class, returned by its static
 * `prepare()`. Each takes exactly the arguments of the JoinTable write of the
 * same name and returns a {@link PreparedWrite} that commits when passed to
 * the table class's `transact`. Its position in `transact`'s result holds
 * `undefined`, as the write resolves to nothing.
 *
 * @typeParam J - The join table class.
 * @typeParam T - The first entity the join table links, which places its writes on that entity's table.
 *
 * @example
 * ```typescript
 * const writes = [
 *   CustomerStore.prepare().create({ customerId: "customer-1", storeId: "store-1" }),
 *   CustomerStore.prepare().delete({ customerId: "customer-1", storeId: "store-2" })
 * ];
 * ```
 */
export interface PreparedJoinTableWrites<J, T extends DynaRecord> {
  /**
   * Prepares a link, as `JoinTable.create` takes it
   * @param keys - The foreign key values of the entities to link
   * @param options - Optional operation options: the referentialIntegrityCheck flag and a write condition on the entities being linked. See {@link JoinTableCreateOptions}
   * @returns The prepared link
   */
  create(
    keys: ForeignKeyProperties<J>,
    options?: JoinTableCreateOptions<J>
  ): PreparedWrite<T, undefined>;

  /**
   * Prepares an unlink, as `JoinTable.delete` takes it
   * @param keys - The foreign key values of the entities to unlink
   * @param options - Optional operation options: a write condition on the entities being unlinked. See {@link JoinTableDeleteOptions}
   * @returns The prepared unlink
   */
  delete(
    keys: ForeignKeyProperties<J>,
    options?: JoinTableDeleteOptions<J>
  ): PreparedWrite<T, undefined>;
}

/**
 * Common props for building transactions
 */
interface TransactionProps {
  tableProps: TableMetadata;
  entities: JoinedEntityClasses;
  ids: JoinedKeys;
}

/**
 * Abstract class representing a join table for HasAndBelongsToMany relationships.
 * This class should be extended for specific join table implementations.
 * It is virtual and not persisted to the database but manages the denormalized records
 * in each related entity's partition.
 *
 * Declare each foreign key with the entity it references, `ForeignKey<Target>`,
 * so a write condition on `create` or `delete` can guard that entity's row.
 *
 * @example
 * ```typescript
 * class CustomerStore extends JoinTable<Customer, Store> {
 *   public readonly customerId: ForeignKey<Customer>;
 *   public readonly storeId: ForeignKey<Store>;
 * }
 * ```
 */
abstract class JoinTable<T extends DynaRecord, K extends DynaRecord> {
  constructor(
    private readonly type1: EntityClass<T>,
    private readonly type2: EntityClass<K>
  ) {}

  /**
   * Create a JoinTable entry
   * Adds denormalized copy of the related entity to each associated Entity's partition
   *
   * When a write condition is given, links only if every guard on the entities
   * being linked holds, in the same transaction.
   * @param this
   * @param keys - The foreign key values of the entities to link
   * @param options - Optional operation options: the referentialIntegrityCheck flag and a write condition on the entities being linked, checked in the same transaction as the link. See {@link JoinTableCreateOptions}
   * @throws {@link FilterError} Before anything is read or written, when the write condition is invalid.
   * @throws {@link TransactionWriteFailedError} Before anything is written, when either entity does not exist: a {@link ForeignKeyConstraintError} for each missing entity, such as `Store with ID 'store-9' does not exist`.
   * @throws {@link TransactionWriteFailedError} When DynamoDB cancels the transaction. Its `errors` hold a {@link WriteConditionFailedError} for each guarded entity whose condition failed, and a subclass of {@link ConditionalCheckFailedError} naming each library check that failed: a {@link UniqueConstraintError} when the entities are already linked, a {@link ForeignKeyConstraintError} when either entity was deleted after the create read it, and an {@link OptimisticLockError} when either entity was changed by a concurrent write after the create read it. A concurrent change is safe to retry: the retry reads again.
   *
   * @example
   * ```typescript
   * await CustomerStore.create({ customerId: "customer-1", storeId: "store-1" });
   * ```
   *
   * @example With a write condition on the entities being linked
   * ```typescript
   * // Link only while the Customer is active and the Store is open
   * await CustomerStore.create(
   *   { customerId: "customer-1", storeId: "store-1" },
   *   {
   *     condition: {
   *       customerId: { target: { status: "active" } },
   *       storeId: { target: { status: "open" } }
   *     }
   *   }
   * );
   * ```
   */
  public static async create<
    ThisClass extends JoinTable<T, K>,
    T extends DynaRecord,
    K extends DynaRecord
  >(
    this: new (type1: EntityClass<T>, type2: EntityClass<K>) => ThisClass,
    keys: ForeignKeyProperties<ThisClass>,
    options?: JoinTableCreateOptions<ThisClass>
  ): Promise<void> {
    await JoinTable.link(this.name, keys, options);
  }

  /**
   * Links two entities, as {@link JoinTable.create} describes, in the given
   * turn of a transaction
   * @param joinTableName - The join table's class name
   * @param keys - The foreign key values of the entities to link
   * @param options - The create's options
   * @param turn - The write's turn in the transaction. Defaults to a transaction of its own
   */
  private static async link<
    ThisClass extends JoinTable<DynaRecord, DynaRecord>
  >(
    joinTableName: string,
    keys: ForeignKeyProperties<ThisClass>,
    options?: JoinTableCreateOptions<ThisClass>,
    turn?: WriteTurn
  ): Promise<void> {
    const referentialIntegrityCheck =
      options?.referentialIntegrityCheck ?? true;
    const [rel1, rel2] = Metadata.getJoinTable(joinTableName);
    const transactionProps = JoinTable.transactionProps(keys, rel2, rel1);
    const { transactionBuilder, readyToBuild, commitTransaction } =
      turn ?? standaloneTurn(transactionProps.tableProps.dynamo);

    // Validated and compiled before the pre-read, so an invalid condition
    // costs nothing
    const writeCondition =
      options?.condition === undefined
        ? undefined
        : compileJoinTableCondition({
            joinTableName,
            condition: options.condition,
            transactionBuilder
          });

    const write = joinTableWrite(joinTableName, keys);
    const lookupTableItem = await JoinTable.preFetch(
      transactionProps,
      write,
      transactionBuilder
    );
    await readyToBuild();
    const { entities, ids } = transactionProps;
    const parentEntityRecord =
      lookupTableItem[
        entities.parentEntity.partitionKeyValue(ids.linkedEntityId)
      ];
    const linkedEntityRecord =
      lookupTableItem[entities.linkedEntity.partitionKeyValue(ids.parentId)];

    JoinTable.denormalizeLinkRecord(
      transactionBuilder,
      keys,
      rel1,
      rel2,
      parentEntityRecord,
      referentialIntegrityCheck,
      write
    );
    JoinTable.denormalizeLinkRecord(
      transactionBuilder,
      keys,
      rel2,
      rel1,
      linkedEntityRecord,
      referentialIntegrityCheck,
      write
    );

    // Each entity's row was copied into the other's partition, so a change to
    // either before the commit must fail the link rather than leave a stale
    // copy. Without the referential integrity check an entity is never
    // required to exist, so its pin also holds when it was deleted
    const pinOptions = { allowMissingRow: !referentialIntegrityCheck, write };
    pinUpdatedAt(
      entities.parentEntity,
      ids.linkedEntityId,
      parentEntityRecord,
      transactionBuilder,
      pinOptions
    );
    pinUpdatedAt(
      entities.linkedEntity,
      ids.parentId,
      linkedEntityRecord,
      transactionBuilder,
      pinOptions
    );

    // Guards merge only once every library item is queued: each lands on its
    // entity's referential-integrity check, or adds its own check when
    // integrity checks are off
    if (writeCondition !== undefined) {
      attachJoinTableCondition({
        compiled: writeCondition,
        keys,
        transactionBuilder
      });
    }

    await commitTransaction();
  }

  /**
   * Delete a JoinTable entry
   * Deletes denormalized records from each associated Entity's partition
   *
   * When a write condition is given, unlinks only if every guard on the
   * entities being unlinked holds, in the same transaction.
   * @param this
   * @param keys - The foreign key values of the entities to unlink
   * @param options - Optional operation options: a write condition on the entities being unlinked, checked in the same transaction as the unlink. See {@link JoinTableDeleteOptions}
   * @throws {@link FilterError} Before anything is written, when the write condition is invalid.
   * @throws {@link TransactionWriteFailedError} When DynamoDB cancels the transaction. Its `errors` hold a {@link WriteConditionFailedError} for each guarded entity whose condition failed, and a subclass of {@link ConditionalCheckFailedError} naming each library check that failed: an {@link EntityNotFoundError} when the entities are not linked, the link being the write's own row, and a {@link ForeignKeyConstraintError} when a guarded entity does not exist.
   *
   * @example
   * ```typescript
   * await CustomerStore.delete({ customerId: "customer-1", storeId: "store-1" });
   * ```
   *
   * @example With a write condition on the entities being unlinked
   * ```typescript
   * // Unlink only while the Store is open
   * await CustomerStore.delete(
   *   { customerId: "customer-1", storeId: "store-1" },
   *   { condition: { storeId: { target: { status: "open" } } } }
   * );
   * ```
   */
  public static async delete<
    ThisClass extends JoinTable<T, K>,
    T extends DynaRecord,
    K extends DynaRecord
  >(
    this: new (type1: EntityClass<T>, type2: EntityClass<K>) => ThisClass,
    keys: ForeignKeyProperties<ThisClass>,
    options?: JoinTableDeleteOptions<ThisClass>
  ): Promise<void> {
    await JoinTable.unlink(this.name, keys, options);
  }

  /**
   * Prepares the join table's writes without sending them, to commit several
   * together, in one transaction, with the table class's `transact`.
   *
   * Returns the prepared forms of `create` and `delete`. Each takes exactly
   * the arguments of the write of the same name, including its options and
   * write condition, and returns a {@link PreparedWrite}. Nothing is read or
   * sent until `transact`.
   *
   * @param this
   * @returns The join table's prepared writes. See {@link PreparedJoinTableWrites}
   *
   * @example
   * ```typescript
   * // Link the Customer to the Store, in a transaction, only while the Store is open
   * const link = CustomerStore.prepare().create(
   *   { customerId: "customer-1", storeId: "store-1" },
   *   { condition: { storeId: { target: { status: "open" } } } }
   * );
   * ```
   */
  public static prepare<
    ThisClass extends JoinTable<T, K>,
    T extends DynaRecord,
    K extends DynaRecord
  >(
    this: new (type1: EntityClass<T>, type2: EntityClass<K>) => ThisClass
  ): PreparedJoinTableWrites<ThisClass, T> {
    const joinTableName = this.name;
    const [{ entity }] = Metadata.getJoinTable(joinTableName);

    return Object.freeze({
      create: (keys, options) =>
        PreparedWrite.from<T, undefined>({
          entity,
          label: `${joinTableName}.create`,
          run: async turn => {
            await JoinTable.link(joinTableName, keys, options, turn);
            return undefined;
          }
        }),
      delete: (keys, options) =>
        PreparedWrite.from<T, undefined>({
          entity,
          label: `${joinTableName}.delete`,
          run: async turn => {
            await JoinTable.unlink(joinTableName, keys, options, turn);
            return undefined;
          }
        })
    } satisfies PreparedJoinTableWrites<ThisClass, T>);
  }

  /**
   * Unlinks two entities, as {@link JoinTable.delete} describes, in the given
   * turn of a transaction. It reads nothing, so it queues everything at once
   * @param joinTableName - The join table's class name
   * @param keys - The foreign key values of the entities to unlink
   * @param options - The delete's options
   * @param turn - The write's turn in the transaction. Defaults to a transaction of its own
   */
  private static async unlink<
    ThisClass extends JoinTable<DynaRecord, DynaRecord>
  >(
    joinTableName: string,
    keys: ForeignKeyProperties<ThisClass>,
    options?: JoinTableDeleteOptions<ThisClass>,
    turn?: WriteTurn
  ): Promise<void> {
    const [rel1, rel2] = Metadata.getJoinTable(joinTableName);
    const transactionProps = JoinTable.transactionProps(keys, rel2, rel1);
    const { transactionBuilder, commitTransaction } =
      turn ?? standaloneTurn(transactionProps.tableProps.dynamo);

    // Validated and compiled before anything is queued
    const writeCondition =
      options?.condition === undefined
        ? undefined
        : compileJoinTableCondition({
            joinTableName,
            condition: options.condition,
            transactionBuilder
          });

    const write = joinTableWrite(joinTableName, keys);
    JoinTable.deleteLink(transactionBuilder, keys, rel1, rel2, write);
    JoinTable.deleteLink(transactionBuilder, keys, rel2, rel1, write);

    // No library item is queued on either entity's row, so each guard adds
    // its own check
    if (writeCondition !== undefined) {
      attachJoinTableCondition({
        compiled: writeCondition,
        keys,
        transactionBuilder
      });
    }

    await commitTransaction();
  }

  /**
   * Reads both entities a link copies into each other's partition
   * @param transactionProps - The join table's entities and ids
   * @param write - The join-table write, named by any failure
   * @param transactionBuilder - The transaction the link is built in, whose write names its position in a combined transaction
   * @returns Each entity's row, by partition key
   * @throws {TransactionWriteFailedError} Before anything is written, when either entity does not exist: a {@link ForeignKeyConstraintError} for each missing one
   */
  private static async preFetch(
    transactionProps: TransactionProps,
    write: WriteIdentity,
    transactionBuilder: TransactionBuilder
  ): Promise<TableItemLookup> {
    const { tableProps, entities, ids } = transactionProps;

    const { alias: partitionKeyAlias } = tableProps.partitionKeyAttribute;

    const parentKey = JoinTable.buildForeignEntityKey(
      tableProps,
      entities.linkedEntity,
      ids.parentId
    );

    const linkedKey = JoinTable.buildForeignEntityKey(
      tableProps,
      entities.parentEntity,
      ids.linkedEntityId
    );

    const transactionGetBuilder = new TransactGetBuilder(tableProps.dynamo);

    transactionGetBuilder.addGet({
      TableName: tableProps.name,
      Key: parentKey
    });

    transactionGetBuilder.addGet({
      TableName: tableProps.name,
      Key: linkedKey
    });

    const transactionResults = await transactionGetBuilder.executeTransaction();

    // DynamoDB returns one response per get, with no `Item` for a missing
    // entity, so only responses that carry an `Item` count as found
    const foundCount = transactionResults.filter(
      res => res.Item !== undefined
    ).length;

    if (foundCount !== 2) {
      throw failedBeforeSending(
        this.missingEntities(transactionResults, entities, ids, write),
        transactionBuilder.transactWrite
      );
    }

    return transactionResults.reduce<TableItemLookup>((acc, res) => {
      const partitionKey: unknown = res.Item?.[partitionKeyAlias];

      if (res.Item !== undefined && typeof partitionKey === "string") {
        acc[partitionKey] = res.Item;
      }

      return acc;
    }, {});
  }

  /**
   * Creates transactions:
   *   1. Create a denormalized record in parents partition if its not already linked
   *   2. Ensures that the parent EntityExists
   * @param transactionBuilder
   * @param keys
   * @param parentEntityMeta
   * @param linkedEntityMeta
   * @param linkedRecord
   * @param referentialIntegrityCheck - Whether to perform referential integrity checks.
   * @param write - The join-table write, named by any failure
   * @private
   */
  private static denormalizeLinkRecord(
    transactionBuilder: TransactionBuilder,
    keys: Record<string, string>,
    parentEntityMeta: JoinTableMetadata,
    linkedEntityMeta: JoinTableMetadata,
    linkedRecord: DynamoTableItem,
    referentialIntegrityCheck: boolean,
    write: WriteIdentity
  ): void {
    const { tableProps, entities, ids } = this.transactionProps(
      keys,
      parentEntityMeta,
      linkedEntityMeta
    );
    const { name: tableName } = tableProps;
    const { alias: partitionKeyAlias } = tableProps.partitionKeyAttribute;
    const { parentEntity, linkedEntity } = entities;
    const { parentId, linkedEntityId } = ids;

    // The prefetched record is a raw canonical row that bypasses entity
    // serialization, so a searchable entity's vector must be stripped here —
    // vectors live on canonical rows only
    const denormalizedRecord = stripVectorAttributes(linkedRecord);

    transactionBuilder.addPut(
      {
        TableName: tableName,
        Item: {
          ...denormalizedRecord,
          ...this.joinTableKey(keys, parentEntityMeta, linkedEntityMeta)
        },
        ConditionExpression: `attribute_not_exists(${partitionKeyAlias})` // Ensure item doesn't already exist
      },
      {
        kind: "uniqueConstraint",
        entity: write.entity,
        id: write.id,
        message: `${parentEntity.name} with ID '${linkedEntityId}' is already linked to ${linkedEntity.name} with ID '${parentId}'`
      }
    );

    if (referentialIntegrityCheck) {
      transactionBuilder.addConditionCheck(
        {
          TableName: tableName,
          Key: this.buildForeignEntityKey(
            tableProps,
            parentEntity,
            linkedEntityId
          ),
          ConditionExpression: `attribute_exists(${partitionKeyAlias})`
        },
        {
          kind: "foreignKeyConstraint",
          entity: parentEntity.name,
          id: linkedEntityId,
          write,
          message: `${parentEntity.name} with ID '${linkedEntityId}' does not exist`
        }
      );
    }
  }

  /**
   * Builds the key to the foreign entity
   * @param tableProps
   * @param parentEntity
   * @param linkedEntityId
   * @returns
   */
  private static buildForeignEntityKey(
    tableProps: TableMetadata,
    parentEntity: EntityClass<DynaRecord>,
    linkedEntityId: string
  ): DynamoTableItem {
    const { alias: partitionKeyAlias } = tableProps.partitionKeyAttribute;
    const { alias: sortKeyAlias } = tableProps.sortKeyAttribute;

    return {
      [partitionKeyAlias]: parentEntity.partitionKeyValue(linkedEntityId),
      [sortKeyAlias]: parentEntity.name
    };
  }

  /**
   * Deletes transactions:
   *   1. Delete a denormalized record in parents partition if its linked
   * @param transactionBuilder
   * @param keys
   * @param parentEntityMeta
   * @param linkedEntityMeta
   * @param write - The join-table write: the link is its own row, so a missing link names it
   */
  private static deleteLink(
    transactionBuilder: TransactionBuilder,
    keys: Record<string, string>,
    parentEntityMeta: JoinTableMetadata,
    linkedEntityMeta: JoinTableMetadata,
    write: WriteIdentity
  ): void {
    const { entity: parentEntity, foreignKey: parentKey } = parentEntityMeta;
    const { entity: linkedEntity, foreignKey: linkedKey } = linkedEntityMeta;

    const parentId: string = keys[parentKey];
    const linkedEntityId: string = keys[linkedKey];

    const { name: tableName, partitionKeyAttribute } = Metadata.getEntityTable(
      parentEntity.name
    );

    transactionBuilder.addDelete(
      {
        TableName: tableName,
        Key: this.joinTableKey(keys, parentEntityMeta, linkedEntityMeta),
        ConditionExpression: `attribute_exists(${partitionKeyAttribute.alias})`
      },
      {
        kind: "entityNotFound",
        entity: write.entity,
        id: write.id,
        message: `${parentEntity.name} with ID '${linkedEntityId}' is not linked to ${linkedEntity.name} with ID '${parentId}'`
      }
    );
  }

  private static joinTableKey(
    keys: Record<string, string>,
    parentEntityMeta: JoinTableMetadata,
    linkedEntityMeta: JoinTableMetadata
  ): Record<string, string> {
    const { tableProps, entities, ids } = this.transactionProps(
      keys,
      parentEntityMeta,
      linkedEntityMeta
    );
    const { parentEntity, linkedEntity } = entities;

    const { alias: partitionKeyAlias } = tableProps.partitionKeyAttribute;
    const { alias: sortKeyAlias } = tableProps.sortKeyAttribute;
    return {
      [partitionKeyAlias]: parentEntity.partitionKeyValue(ids.linkedEntityId),
      [sortKeyAlias]: linkedEntity.partitionKeyValue(ids.parentId)
    };
  }

  private static transactionProps(
    keys: Record<string, string>,
    parentEntityMeta: JoinTableMetadata,
    linkedEntityMeta: JoinTableMetadata
  ): TransactionProps {
    const { entity: parentEntity, foreignKey: parentFK } = parentEntityMeta;
    const { entity: linkedEntity, foreignKey: linkedFK } = linkedEntityMeta;

    const tableMetadata = Metadata.getEntityTable(parentEntity.name);

    const parentId: string = keys[parentFK];
    const linkedEntityId: string = keys[linkedFK];

    return {
      tableProps: tableMetadata,
      entities: { parentEntity, linkedEntity },
      ids: { parentId, linkedEntityId }
    };
  }

  /**
   * Describes each entity the pre-read found missing, as a broken foreign key
   * of the join-table write
   * @param transactionResults - The pre-read's responses
   * @param entities - The join table's entities
   * @param ids - The join table's ids
   * @param write - The join-table write
   * @returns One failure for each missing entity
   */
  private static missingEntities(
    transactionResults: TransactGetItemResponses,
    entities: JoinedEntityClasses,
    ids: JoinedKeys,
    write: WriteIdentity
  ): CheckFailureSpec[] {
    const joinedEntityData = [
      { entityId: ids.parentId, entity: entities.linkedEntity },
      { entityId: ids.linkedEntityId, entity: entities.parentEntity }
    ];

    const tableMeta = Metadata.getEntityTable(entities.parentEntity.name);
    const { alias: partitionKeyAlias } = tableMeta.partitionKeyAttribute;

    // Matched by partition key, which carries the entity type as well as the
    // id, so an entity that shares its id with the other is not mistaken for
    // it
    const foundPartitionKeys = new Set(
      transactionResults.map(
        (result): unknown => result.Item?.[partitionKeyAlias]
      )
    );

    return joinedEntityData
      .filter(
        ({ entity, entityId }) =>
          !foundPartitionKeys.has(entity.partitionKeyValue(entityId))
      )
      .map(({ entity, entityId }) => ({
        kind: "foreignKeyConstraint",
        entity: entity.name,
        id: entityId,
        write,
        message: `${entity.name} with ID '${entityId}' does not exist`
      }));
  }
}

export default JoinTable;
