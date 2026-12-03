import type DynaRecord from "../../DynaRecord.js";
import Metadata from "../../metadata/index.js";
import {
  QueryBuilder,
  type QueryOptions as QueryBuilderOptions
} from "../../query-utils/index.js";
import type { KeyConditions } from "../../filter-utils/index.js";
import type { DynamoTableItem } from "../../types.js";
import { isString, tableItemToEntity } from "../../utils.js";
import OperationBase from "../OperationBase.js";
import type {
  EntityQueryKeyConditions,
  QueryOptions,
  QueryResult,
  QueryResults
} from "./types.js";

/**
 * One item of an entity's partition: the entity it converts to and the item
 * as stored
 *
 * @property {QueryResult} entity - The item converted to its entity
 * @property {DynamoTableItem} item - The item as stored, under the table's attribute names
 */
export interface StoredQueryResult<T extends DynaRecord> {
  entity: QueryResult<T>;
  item: DynamoTableItem;
}

/**
 * Provides functionality to query entities from the database based on partition key, sort key, and optional filter conditions.
 *
 * The `Query` operation supports two main query patterns: querying by a simple entity ID or by more complex key conditions that include partition key, optional sort key, and filters. It can handle querying for both entities and their relationships, like "BelongsTo" links, based on the provided conditions.
 *
 * @template T - The type of the entity being queried, extending `DynaRecord`.
 */
class Query<T extends DynaRecord> extends OperationBase<T> {
  /**
   * Run the query operation
   * @param key EntityId or object with PartitionKey and optional SortKey conditions
   * @param options Filter conditions, indexName, or SortKey conditions if querying by keys
   * @returns Array of Entity or denormalized records
   */
  public async run(
    key: string | EntityQueryKeyConditions<T>,
    options?: QueryBuilderOptions | Omit<QueryOptions, "indexName">
  ): Promise<QueryResults<T>> {
    if (typeof key === "string") {
      return await this.queryEntity(key, options);
    } else {
      return await this.queryByKey(key, options);
    }
  }

  /**
   * Query an entity's partition, as {@link run} does with an entity id, and
   * return each item with the item as stored. A write that pins a value it
   * read compares the stored value, because converting to an entity changes
   * some values (a stored date string becomes a `Date`)
   * @param id - Entity Id
   * @param options - Filter and Sort Key conditions, as {@link run} takes them
   * @returns Each item converted to its entity, with the item as stored
   */
  public async runWithStoredItems(
    id: string,
    options?: Omit<QueryOptions, "indexName">
  ): Promise<Array<StoredQueryResult<T>>> {
    const items = await this.queryEntityItems(id, options);

    return items.map(item => ({ entity: this.resolveQueryResult(item), item }));
  }

  /**
   * Query by PartitionKey and optional SortKey/Filter/Index conditions
   * @param {Object} key - PartitionKey value and optional SortKey condition. Keys must be attributes defined on the model
   * @param {Object=} options - QueryBuilderOptions. Supports filter and indexName
   * @param {Object=} options.filter - Filter conditions object. Keys must be attributes defined on the model. Value can be exact value for Equality. Array for "IN" or $beginsWith
   * @param {string=} options.indexName - The name of the index to filter on
   */
  private async queryByKey(
    key: EntityQueryKeyConditions<T>,
    options?: QueryBuilderOptions
  ): Promise<QueryResults<T>> {
    const params = new QueryBuilder({
      entityClassName: this.EntityClass.name,
      key,
      options
    }).build();

    const queryResults = await this.tableMetadata.dynamo.query(params);

    return this.resolveQueryResults(queryResults);
  }

  /**
   * Query an EntityPartition by EntityId and optional SortKey/Filter conditions.
   * QueryByIndex not supported. Use Query with keys if indexName is needed
   * @param {string} id - Entity Id
   * @param {Object=} options - QueryOptions. Supports filter and skCondition
   * @param {Object=} options.skCondition - Sort Key condition. Can be an exact value or { $beginsWith: "val" }
   * @param {Object=} options.filter - Filter conditions object. Keys must be attributes defined on the model. Value can be exact value for Equality. Array for "IN" or $beginsWith
   */
  private async queryEntity(
    id: string,
    options?: Omit<QueryOptions, "indexName">
  ): Promise<QueryResults<T>> {
    const items = await this.queryEntityItems(id, options);

    return this.resolveQueryResults(items);
  }

  /**
   * Query an EntityPartition by EntityId, as {@link queryEntity} does, and
   * return the items as stored
   * @param id - Entity Id
   * @param options - Filter and Sort Key conditions
   * @returns The stored items
   */
  private async queryEntityItems(
    id: string,
    options?: Omit<QueryOptions, "indexName">
  ): Promise<DynamoTableItem[]> {
    const modelPk = this.tableMetadata.partitionKeyAttribute.name;
    const modelSk = this.tableMetadata.sortKeyAttribute.name;

    const keyCondition: KeyConditions = {
      [modelPk]: this.EntityClass.partitionKeyValue(id),
      ...(options?.skCondition !== undefined && {
        [modelSk]: options.skCondition
      })
    };

    const params = new QueryBuilder({
      entityClassName: this.EntityClass.name,
      key: keyCondition,
      options
    }).build();

    return await this.tableMetadata.dynamo.query(params);
  }

  /**
   * Resolve dynamo query results to the entity class
   * @param queryResults
   * @returns
   */
  private resolveQueryResults(
    queryResults: DynamoTableItem[]
  ): QueryResults<T> {
    return queryResults.map(res => this.resolveQueryResult(res));
  }

  /**
   * Resolve one dynamo query result to the entity class, or to the linked
   * entity it denormalizes
   * @param res - The stored item
   * @returns The entity
   */
  private resolveQueryResult(res: DynamoTableItem): QueryResult<T> {
    const typeAlias = this.tableMetadata.defaultAttributes.type.alias;

    return res[typeAlias] === this.EntityClass.name
      ? tableItemToEntity<T>(this.EntityClass, res)
      : this.tableItemToLinkedEntity(res);
  }

  private tableItemToLinkedEntity(tableItem: DynamoTableItem): QueryResult<T> {
    const typeAlias = this.tableMetadata.defaultAttributes.type.alias;
    const entityName: unknown = tableItem[typeAlias];

    if (isString(entityName)) {
      const entityMeta = Metadata.getEntity(entityName);
      return tableItemToEntity(
        entityMeta.EntityClass,
        tableItem
      ) as QueryResult<T>;
    } else {
      throw new Error("Malformed data. Unable to infer entity type");
    }
  }
}

export default Query;
