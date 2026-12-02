import type DynaRecord from "../../DynaRecord.js";
import type {
  RelationshipMetadata,
  SingleTargetBelongsToOrOwnedBy
} from "../../metadata/index.js";
import Metadata from "../../metadata/index.js";
import {
  doesEntityBelongToRelAsHasMany,
  doesEntityBelongToRelAsHasOne,
  isBelongsToRelationship,
  isRelationshipMetadataWithForeignKey,
  relationshipTargets
} from "../../metadata/utils.js";
import type {
  DynamoTableItem,
  EntityClass,
  ForeignKey,
  RelationshipMetaObj
} from "../../types.js";
import { isKeyOfObject } from "../../utils.js";
import { type EntityAttributesOnly } from "../types.js";

/**
 * Creates an object including
 *  - relationsLookup: Object to look up RelationshipMetadata by Entity name. A
 *    polymorphic relationship is found under each of its targets' names.
 *  - belongsToRelationships: An array of BelongsTo relationships
 * @param includedRelationships
 * @returns
 */
export const buildEntityRelationshipMetaObj = (
  relationships: RelationshipMetadata[]
): RelationshipMetaObj => {
  return Object.values(relationships).reduce<RelationshipMetaObj>(
    (acc, rel) => {
      if (isBelongsToRelationship(rel)) {
        acc.belongsToRelationships.push(rel);
      }

      relationshipTargets(rel).forEach(target => {
        acc.relationsLookup[target.name] = rel;
      });

      return acc;
    },
    { relationsLookup: {}, belongsToRelationships: [] }
  );
};

/**
 * Extracts a ForeignKey value from an entity instance
 * @param relMeta - RelationshipMetadata for associated foreignKey
 * @param entity - instance of DynaRecord
 * @returns
 */
export const extractForeignKeyFromEntity = (
  relMeta: RelationshipMetadata,
  entity: Partial<EntityAttributesOnly<DynaRecord>>
): ForeignKey | null | undefined => {
  return isRelationshipMetadataWithForeignKey(relMeta) &&
    isKeyOfObject(entity, relMeta.foreignKey)
    ? entity[relMeta.foreignKey]
    : undefined;
};

/**
 * Creates the PK and SK (key) for a table item that BelongsTo another as HasMany or HasOne
 * @param entityClass
 * @param entityId
 * @param relMeta
 * @param foreignKey
 * @returns
 */
export const buildBelongsToLinkKey = (
  entityClass: EntityClass<DynaRecord>,
  entityId: string,
  relMeta: SingleTargetBelongsToOrOwnedBy,
  foreignKey: string
): DynamoTableItem => {
  const tableMeta = Metadata.getEntityTable(entityClass.name);

  const partitionKeyAlias = tableMeta.partitionKeyAttribute.alias;
  const sortKeyAlias = tableMeta.sortKeyAttribute.alias;

  if (doesEntityBelongToRelAsHasMany(entityClass, relMeta)) {
    return {
      [partitionKeyAlias]: relMeta.target.partitionKeyValue(foreignKey),
      [sortKeyAlias]: entityClass.partitionKeyValue(entityId)
    };
  }

  if (doesEntityBelongToRelAsHasOne(entityClass, relMeta)) {
    return {
      [partitionKeyAlias]: relMeta.target.partitionKeyValue(foreignKey),
      [sortKeyAlias]: entityClass.name
    };
  }

  throw new Error("Failed to build BelongsTo key for linked record");
};

/**
 * Consistent read value.
 * @default false
 */
export const consistentReadVal = (val?: boolean): boolean => {
  return val ?? false;
};
