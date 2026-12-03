import { type RelationshipMetadata } from "../metadata/index.js";
import { relationshipTargets } from "../metadata/utils.js";
import { type OrFilter } from "./types.js";

/**
 * Builds the filter so that relationships that are included in the query will have their relationships included in the query
 * @param parentClassName
 * @param includedRelationships
 * @returns
 */
export function includedRelationshipsFilter(
  parentClassName: string,
  includedRelationships: RelationshipMetadata[]
): OrFilter {
  const includedTypes = [
    parentClassName,
    ...includedRelationships.flatMap(rel =>
      relationshipTargets(rel).map(target => target.name)
    )
  ];

  const filters: OrFilter["$or"] = [{ type: includedTypes }];

  return { $or: filters };
}
