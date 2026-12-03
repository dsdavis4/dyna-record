import BelongsToRelationship from "./BelongsToRelationship.js";
import HasAndBelongsToManyRelationship from "./HasAndBelongsToManyRelationship.js";
import HasManyRelationship from "./HasManyRelationship.js";
import HasOneRelationship from "./HasOneRelationship.js";
import OwnedByRelationship from "./OwnedByRelationship.js";
import PolymorphicBelongsToRelationship from "./PolymorphicBelongsToRelationship.js";
import PolymorphicOwnedByRelationship from "./PolymorphicOwnedByRelationship.js";
import type {
  RelationshipMetadata,
  RelationshipMetadataOptions
} from "./types.js";

export const createRelationshipInstance = (
  options: RelationshipMetadataOptions
): RelationshipMetadata => {
  if ("polymorphic" in options) {
    return options.type === "BelongsTo"
      ? new PolymorphicBelongsToRelationship(options)
      : new PolymorphicOwnedByRelationship(options);
  }

  switch (options.type) {
    case "BelongsTo":
      return new BelongsToRelationship(options);
    case "HasAndBelongsToMany":
      return new HasAndBelongsToManyRelationship(options);
    case "HasMany":
      return new HasManyRelationship(options);
    case "HasOne":
      return new HasOneRelationship(options);
    case "OwnedBy":
      return new OwnedByRelationship(options);
    default:
      throw new Error("Invalid relationship type");
  }
};
