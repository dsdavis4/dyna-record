import type DynaRecord from "../../DynaRecord.js";
import Metadata from "../../metadata/index.js";
import type { EntityClass } from "../../types.js";
import type {
  EntityAttributesInstance,
  EntityAttributesOnly
} from "../types.js";
import { updatedInstance } from "../Update/updatedInstance.js";
import {
  PreparedCreate,
  PreparedDelete,
  PreparedUpdate
} from "./preparedOperations.js";
import PreparedWrite from "./PreparedWrite.js";
import type { PreparedEntityWrites, PreparedInstanceWrites } from "./types.js";

/**
 * The prepared writes of an entity class. Each validates its attributes as
 * the write does when called, and reads and sends nothing
 * @param Entity - The entity class
 * @returns The entity class's prepared writes
 */
export const prepareEntityWrites = <T extends DynaRecord>(
  Entity: EntityClass<T>
): PreparedEntityWrites<T> => {
  const entityMeta = Metadata.getEntity(Entity.name);

  return Object.freeze({
    create: (attributes, options) => {
      entityMeta.parseCreateAttributes(attributes);

      return PreparedWrite.from<T, EntityAttributesOnly<T>>({
        entity: Entity,
        label: `${Entity.name}.create`,
        run: async turn =>
          await new PreparedCreate(Entity, turn).run(attributes, options)
      });
    },
    update: (id, attributes, options) => {
      entityMeta.parseUpdateAttributes(attributes);

      return PreparedWrite.from<T, undefined>({
        entity: Entity,
        label: `${Entity.name}.update`,
        run: async turn => {
          await new PreparedUpdate(Entity, turn).run(id, attributes, options);
          return undefined;
        }
      });
    },
    delete: (id, options) =>
      PreparedWrite.from<T, undefined>({
        entity: Entity,
        label: `${Entity.name}.delete`,
        run: async turn => {
          await new PreparedDelete(Entity, turn).run(id, options);
          return undefined;
        }
      })
  } satisfies PreparedEntityWrites<T>);
};

/**
 * The prepared writes of an entity instance. Each validates its attributes
 * as the write does when called, and reads and sends nothing
 * @param instance - The instance
 * @param InstanceClass - The instance's entity class
 * @returns The instance's prepared writes
 */
export const prepareInstanceWrites = <T extends DynaRecord>(
  instance: DynaRecord,
  InstanceClass: EntityClass<T>
): PreparedInstanceWrites<T> => {
  const entityMeta = Metadata.getEntity(InstanceClass.name);

  return Object.freeze({
    update: (attributes, options) => {
      entityMeta.parseUpdateAttributes(attributes);

      return PreparedWrite.from<T, EntityAttributesInstance<T>>({
        entity: InstanceClass,
        label: `${InstanceClass.name}.update`,
        run: async turn => {
          const updatedAttributes = await new PreparedUpdate(
            InstanceClass,
            turn
          ).run(instance.id, attributes, options);

          return updatedInstance(instance, InstanceClass, updatedAttributes);
        }
      });
    }
  } satisfies PreparedInstanceWrites<T>);
};
