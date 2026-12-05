import type DynaRecord from "../../DynaRecord.js";
import Metadata from "../../metadata/index.js";
import type { EntityClass } from "../../types.js";
import { createInstance } from "../../utils.js";
import type {
  EntityAttributesInstance,
  EntityAttributesOnly
} from "../types.js";
import { mergePartialObjectAttributes } from "../utils/index.js";
import type { UpdatedAttributes } from "./types.js";

/**
 * The instance an instance update returns: a copy of the instance with the
 * updated attributes applied. `@ObjectAttribute` fields deep merge the
 * partial update with the existing value, keeping omitted fields; every
 * other field is assigned. A field set to `null` is removed. An instance
 * update and its prepared form both build their result with it, once the
 * update has committed
 * @param instance - The instance the update was called on
 * @param InstanceClass - The instance's entity class
 * @param updatedAttributes - The attributes the update wrote, including its `updatedAt`
 * @returns A new instance with the update applied
 */
export const updatedInstance = <T extends DynaRecord>(
  instance: object,
  InstanceClass: EntityClass<T>,
  updatedAttributes: UpdatedAttributes<T>
): EntityAttributesInstance<T> => {
  const clone = structuredClone(instance) as Record<string, unknown>;
  const entityAttrs = Metadata.getEntityAttributes(InstanceClass.name);

  // Deep merge ObjectAttributes, shallow assign everything else
  mergePartialObjectAttributes(clone, updatedAttributes, entityAttrs);

  const updated = Object.fromEntries(
    Object.entries(clone).filter(([_, value]) => value !== null)
  ) as EntityAttributesOnly<T>;

  return createInstance<T>(InstanceClass, updated);
};
