import Metadata from "./index.js";
import type {
  RelationshipMetadata,
  HasManyRelationship,
  BelongsToRelationship,
  HasOneRelationship,
  HasAndBelongsToManyRelationship,
  OwnedByRelationship,
  PolymorphicBelongsToRelationship,
  PolymorphicOwnedByRelationship,
  ForeignKeyAttributeMetadata,
  PolymorphicForeignKeyAttributeMetadata
} from "./index.js";
import type DynaRecord from "../DynaRecord.js";
import type {
  BelongsToOrOwnedByRelationship,
  RelationshipMetadataWithForeignKey,
  SingleTargetBelongsToOrOwnedBy
} from "./types.js";
import BelongsToRelationshipMetadata from "./relationship-metadata/BelongsToRelationship.js";
import OwnedByRelationshipMetadata from "./relationship-metadata/OwnedByRelationship.js";
import type { EntityClass, PolymorphicTargetClasses } from "../types.js";
import type AttributeMetadata from "./AttributeMetadata.js";

/**
 * Type guard to check if the relationship is a HasMany
 */
export const isHasManyRelationship = (
  rel: RelationshipMetadata
): rel is HasManyRelationship => {
  return rel.type === "HasMany" && "foreignKey" in rel;
};

/**
 * Type guard to check if the relationship is a BelongsTo
 */
export const isBelongsToRelationship = (
  rel: RelationshipMetadata
): rel is BelongsToRelationship | PolymorphicBelongsToRelationship => {
  return rel.type === "BelongsTo" && "foreignKey" in rel;
};

/**
 * Type guard to check if the relationship is a HasOne
 */
export const isHasOneRelationship = (
  rel: RelationshipMetadata
): rel is HasOneRelationship => {
  return rel.type === "HasOne" && "foreignKey" in rel;
};

/**
 * Type guard to check if the relationship is a HasOne
 */
export const isHasAndBelongsToManyRelationship = (
  rel: RelationshipMetadata
): rel is HasAndBelongsToManyRelationship => {
  return rel.type === "HasAndBelongsToMany" && "joinTableName" in rel;
};

/**
 * Type guard to check if the relationship is of type OwnedBy
 */
export const isOwnedByRelationship = (
  rel: RelationshipMetadata
): rel is OwnedByRelationship | PolymorphicOwnedByRelationship => {
  return rel.type === "OwnedBy";
};

/**
 * Type guard to check if a BelongsTo or OwnedBy relationship is through a
 * polymorphic foreign key, so it carries a list of targets instead of one
 */
export const isPolymorphicRelationship = (
  rel: RelationshipMetadata
): rel is PolymorphicBelongsToRelationship | PolymorphicOwnedByRelationship => {
  return "polymorphic" in rel;
};

/**
 * Type guard to check if the relationship metadata includes a foreignKey
 * @param rel
 * @returns
 */
export const isRelationshipMetadataWithForeignKey = (
  rel: RelationshipMetadata
): rel is RelationshipMetadataWithForeignKey => {
  return "foreignKey" in rel;
};

/**
 * Type guard that checks whether attribute metadata represents a foreign key.
 * Returns {@link ForeignKeyAttributeMetadata} with a guaranteed target entity.
 */
export const isForeignKeyAttributeMetadata = (
  attr: AttributeMetadata
): attr is ForeignKeyAttributeMetadata => {
  return attr.foreignKeyTarget !== undefined;
};

/**
 * Type guard that checks whether attribute metadata represents a polymorphic
 * foreign key, with its targets and type field guaranteed.
 */
export const isPolymorphicForeignKeyAttributeMetadata = (
  attr: AttributeMetadata
): attr is PolymorphicForeignKeyAttributeMetadata => {
  return attr.foreignKeyTargets !== undefined && attr.typeField !== undefined;
};

/**
 * Whether a decorator's target function returned a list of classes, which
 * makes the foreign key or relationship polymorphic. `Array.isArray` does not
 * narrow a readonly tuple.
 *
 * @param target - What the target function returned.
 */
export const isPolymorphicTargetList = (
  target: EntityClass<DynaRecord> | PolymorphicTargetClasses
): target is PolymorphicTargetClasses => Array.isArray(target);

/**
 * The entities a relationship points at: its single target, or every target
 * of a polymorphic relationship.
 *
 * @param rel - The relationship.
 * @returns The target entity classes.
 */
export const relationshipTargets = (
  rel: RelationshipMetadata
): ReadonlyArray<EntityClass<DynaRecord>> =>
  isPolymorphicRelationship(rel) ? rel.targets : [rel.target];

/**
 * Resolves a BelongsTo or OwnedBy relationship to the single-target form that
 * key and condition builders consume.
 *
 * A single-target relationship resolves to itself. A polymorphic one resolves
 * to the target named by `typeValue`, the row's type field. It resolves to
 * `undefined` when the row stores no type or names a target this relationship
 * does not cover, so there is no link to maintain for that row.
 *
 * @param rel - The relationship to resolve.
 * @param typeValue - The row's type field value. Ignored for single-target relationships.
 * @returns The single-target relationship, or `undefined` when the row has none.
 */
export const resolveRelationshipTarget = (
  rel: BelongsToOrOwnedByRelationship,
  typeValue: unknown
): SingleTargetBelongsToOrOwnedBy | undefined => {
  if (!isPolymorphicRelationship(rel)) return rel;

  const target = rel.targets.find(cls => cls.name === typeValue);
  if (target === undefined) return undefined;

  const { propertyName, foreignKey } = rel;

  return rel.type === "BelongsTo"
    ? new BelongsToRelationshipMetadata({
        type: "BelongsTo",
        propertyName,
        foreignKey,
        target
      })
    : new OwnedByRelationshipMetadata({
        type: "OwnedBy",
        propertyName,
        foreignKey,
        target
      });
};

/**
 * Returns true if an "Entity" BelongsTo the provided relationship as a HasOne
 * @param Entity
 * @param rel
 * @returns
 */
export const doesEntityBelongToRelAsHasOne = <T extends DynaRecord>(
  Entity: EntityClass<T>,
  rel: SingleTargetBelongsToOrOwnedBy
): boolean => {
  const relMetadata = Metadata.getEntity(rel.target.name);

  return Object.values(relMetadata.relationships).some(
    rel => isHasOneRelationship(rel) && rel.target === Entity
  );
};

/**
 * Returns true if an "Entity" BelongsTo the provided relationship as a HasMany
 * @param Entity
 * @param rel
 * @param foreignKey
 * @returns
 */
export const doesEntityBelongToRelAsHasMany = <T extends DynaRecord>(
  Entity: EntityClass<T>,
  rel: SingleTargetBelongsToOrOwnedBy
): boolean => {
  const relMetadata = Metadata.getEntity(rel.target.name);

  return Object.values(relMetadata.relationships).some(
    rel => isHasManyRelationship(rel) && rel.target === Entity
  );
};
