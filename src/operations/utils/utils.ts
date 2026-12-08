import type DynaRecord from "../../DynaRecord.js";
import {
  type CheckFailureSpec,
  type ConditionCheck,
  type WriteIdentity,
  rowChanged
} from "../../dynamo-utils/index.js";
import type {
  RelationshipMetadata,
  SingleTargetBelongsToOrOwnedBy
} from "../../metadata/index.js";
import Metadata from "../../metadata/index.js";
import {
  doesEntityBelongToRelAsHasMany,
  doesEntityBelongToRelAsHasOne,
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
 * @param includedRelationships
 * @returns
 */
export const buildEntityRelationshipMetaObj = (
  relationships: RelationshipMetadata[]
): RelationshipMetaObj => {
  return Object.values(relationships).reduce<RelationshipMetaObj>(
    (acc, rel) => {
      relationshipTargets(rel).forEach(target => {
        acc.relationsLookup[target.name] = rel;
      });

      return acc;
    },
    { relationsLookup: {} }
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
 * The condition and failure of a BelongsTo link put into the parent's
 * partition, which requires the link to be absent.
 *
 * A HasOne link is keyed by the child's type, so another child's link takes
 * the same key: the put asks for the row it collided with, so a retry of this
 * child is told from a slot another child holds. A HasMany link is keyed by
 * the child's id, so only this child's own link can be in the way.
 *
 * This child's own link means the write was already done for a create, but a
 * concurrent link for an update: an update puts the link only when the child
 * held another parent at its read
 * @param entityClass - The child entity being linked
 * @param entityId - The child's id
 * @param relMeta - The BelongsTo relationship
 * @param foreignKey - The parent's id
 * @param linkedBy - The operation putting the link
 * @returns The put's condition fields and what its failure reports
 */
export const belongsToLinkCondition = (
  entityClass: EntityClass<DynaRecord>,
  entityId: string,
  relMeta: SingleTargetBelongsToOrOwnedBy,
  foreignKey: string,
  linkedBy: "create" | "update"
): {
  condition: {
    ConditionExpression: string;
    ReturnValuesOnConditionCheckFailure?: "ALL_OLD";
  };
  failure: CheckFailureSpec;
} => {
  const tableMeta = Metadata.getEntityTable(entityClass.name);
  const linked = {
    entity: relMeta.target.name,
    id: foreignKey,
    write: { entity: entityClass.name, id: entityId },
    message: `${relMeta.target.name} with id: ${foreignKey} already has an associated ${entityClass.name}`
  };
  const ConditionExpression = `attribute_not_exists(${tableMeta.partitionKeyAttribute.alias})`;

  return doesEntityBelongToRelAsHasOne(entityClass, relMeta)
    ? {
        condition: {
          ConditionExpression,
          ReturnValuesOnConditionCheckFailure: "ALL_OLD"
        },
        failure: {
          ...linked,
          kind: "hasOneLink",
          childId: entityId,
          childIdAttribute: tableMeta.defaultAttributes.id.alias,
          ownLink: linkedBy === "create" ? "uniqueConstraint" : "rowChanged"
        }
      }
    : {
        condition: { ConditionExpression },
        failure:
          linkedBy === "create"
            ? { ...linked, kind: "uniqueConstraint" }
            : rowChanged(linked)
      };
};

/**
 * The check that an entity a write references through a foreign key exists,
 * and what its failure reports
 * @param target - The referenced entity
 * @param id - The foreign key's value
 * @param write - The write that references it
 * @returns The ConditionCheck and its failure
 */
export const foreignKeyExistsCheck = (
  target: EntityClass<DynaRecord>,
  id: string,
  write: WriteIdentity
): { conditionCheck: ConditionCheck; failure: CheckFailureSpec } => {
  const tableMeta = Metadata.getEntityTable(target.name);
  const partitionKeyAlias = tableMeta.partitionKeyAttribute.alias;

  return {
    conditionCheck: {
      TableName: tableMeta.name,
      Key: {
        [partitionKeyAlias]: target.partitionKeyValue(id),
        [tableMeta.sortKeyAttribute.alias]: target.name
      },
      ConditionExpression: `attribute_exists(${partitionKeyAlias})`
    },
    failure: {
      kind: "foreignKeyConstraint",
      entity: target.name,
      id,
      write,
      message: `${target.name} with ID '${id}' does not exist`
    }
  };
};

/**
 * Consistent read value.
 * @default false
 */
export const consistentReadVal = (val?: boolean): boolean => {
  return val ?? false;
};
