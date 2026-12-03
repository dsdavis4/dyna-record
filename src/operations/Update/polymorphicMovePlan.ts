import type {
  EntityMetadata,
  PolymorphicBelongsToRelationship,
  PolymorphicOwnedByRelationship,
  SingleTargetBelongsToOrOwnedBy
} from "../../metadata/index.js";
import { resolveRelationshipTarget } from "../../metadata/utils.js";
import { isString } from "../../utils.js";

/**
 * A parent a polymorphic relationship resolves to: the single-target view of
 * the relationship for the parent's type, and the parent's id.
 */
export interface ResolvedPolymorphicParent {
  /**
   * The relationship, resolved to the parent's type
   */
  rel: SingleTargetBelongsToOrOwnedBy;
  /**
   * The parent's id, the foreign key's value
   */
  foreignKey: string;
}

/**
 * What an update writes for one polymorphic BelongsTo or OwnedBy
 * relationship, decided by {@link planPolymorphicMove}:
 *
 * - `updateLink`: the pair is unchanged, so the copy in the parent's
 *   partition takes the update.
 * - `changeForeignKey`: the same type, another id, so the foreign key changes
 *   in place, as it does for a single-target relationship.
 * - `move`: another type, or a pair added or cleared, so the old parent's link
 *   and copy are removed and the new parent's written, each when its type is
 *   one the relationship covers.
 */
export type PolymorphicMovePlan =
  | { kind: "updateLink"; parent: ResolvedPolymorphicParent }
  | {
      kind: "changeForeignKey";
      rel: SingleTargetBelongsToOrOwnedBy;
      oldForeignKey: string;
      newForeignKey: string;
    }
  | {
      kind: "move";
      remove?: ResolvedPolymorphicParent;
      add?: ResolvedPolymorphicParent;
    };

/**
 * Resolves the parent a row's pair names for a polymorphic relationship, when
 * the foreign key is set and its type is one the relationship covers.
 *
 * @param entityMetadata - The metadata of the entity holding the foreign key.
 * @param rel - The polymorphic relationship.
 * @param row - The entity's attributes, keyed by attribute name.
 * @returns The resolved parent, or undefined when the row names none.
 */
const resolveParent = (
  entityMetadata: EntityMetadata,
  rel: PolymorphicBelongsToRelationship | PolymorphicOwnedByRelationship,
  row: object
): ResolvedPolymorphicParent | undefined => {
  const foreignKey = entityMetadata.attributeValue(row, rel.foreignKey);
  if (!isString(foreignKey)) return undefined;

  const resolved = resolveRelationshipTarget(
    rel,
    entityMetadata.typeFieldValue(rel.foreignKey, row)
  );
  return resolved === undefined ? undefined : { rel: resolved, foreignKey };
};

/**
 * Decides what an update writes for one polymorphic BelongsTo or OwnedBy
 * relationship. The parent is identified by the foreign key and its type
 * field together: the old parent resolves from the stored pair, the new one
 * from the pair after the update.
 *
 * A same-type id change takes the in-place path rather than remove-then-add,
 * because removing and re-adding would put two operations on the copy in the
 * entity's partition, which DynamoDB refuses. A type the relationship does not
 * cover has no link, so it adds or removes nothing.
 *
 * @param entityMetadata - The metadata of the entity being updated.
 * @param rel - The polymorphic relationship.
 * @param entityPreUpdate - The entity as read before the update, keyed by attribute name.
 * @param updatedEntity - The entity after the update, keyed by attribute name.
 * @returns The plan, or undefined when the update writes nothing for this relationship.
 */
export const planPolymorphicMove = (
  entityMetadata: EntityMetadata,
  rel: PolymorphicBelongsToRelationship | PolymorphicOwnedByRelationship,
  entityPreUpdate: object,
  updatedEntity: object
): PolymorphicMovePlan | undefined => {
  const oldForeignKey = entityMetadata.attributeValue(
    entityPreUpdate,
    rel.foreignKey
  );
  const newForeignKey = entityMetadata.attributeValue(
    updatedEntity,
    rel.foreignKey
  );
  const oldType = entityMetadata.typeFieldValue(
    rel.foreignKey,
    entityPreUpdate
  );
  const newType = entityMetadata.typeFieldValue(rel.foreignKey, updatedEntity);

  const oldParent = resolveParent(entityMetadata, rel, entityPreUpdate);
  const newParent = resolveParent(entityMetadata, rel, updatedEntity);

  if (oldForeignKey === newForeignKey && oldType === newType) {
    return newParent === undefined
      ? undefined
      : { kind: "updateLink", parent: newParent };
  }

  if (
    oldParent !== undefined &&
    newParent !== undefined &&
    oldType === newType
  ) {
    return {
      kind: "changeForeignKey",
      rel: newParent.rel,
      oldForeignKey: oldParent.foreignKey,
      newForeignKey: newParent.foreignKey
    };
  }

  if (oldParent === undefined && newParent === undefined) return undefined;

  return {
    kind: "move",
    ...(oldParent !== undefined && { remove: oldParent }),
    ...(newParent !== undefined && { add: newParent })
  };
};
