import Metadata from "../../metadata/index.js";
import type DynaRecord from "../../DynaRecord.js";
import type { EntityClass, ForeignKeyProperty, Optional } from "../../types.js";
import { type ForeignKeyTo } from "../types.js";

interface HasOneProps<T extends DynaRecord, K extends DynaRecord> {
  /**
   * The foreign key on the target entity that references this entity. It must
   * be declared to reference this entity: as `ForeignKey<ThisEntity>`, a
   * polymorphic foreign key listing it, or a bare `ForeignKey`.
   */
  foreignKey: ForeignKeyTo<T, K>;
}

/**
 * A decorator for defining a one-to-one relationship between entities in a single-table design ORM system. This relationship implies that an instance of the entity to which this decorator is applied can be associated with at most one instance of another entity. The `HasOne` decorator plays a crucial role in establishing and managing such relationships by automatically registering the necessary metadata, thereby enabling the ORM to recognize and navigate these associations effectively.
 *
 * @template T The source entity class that has a one-to-one relationship with another entity. This is the class on which the decorator is applied.
 * @template K The target entity class that is related to `T` in a one-to-one relationship.
 * @param getTarget A function returning the constructor of the target entity class `T`. This function is essential for dynamically establishing the relationship, helping to circumvent circular dependency issues.
 * @param props Configuration options for the one-to-one relationship, particularly the foreign key within the target entity that links it back to the source entity. This setup is critical for accurately linking and managing the entities involved.
 * @returns A class field decorator function that, when applied to a field, registers the one-to-one relationship in the ORM's metadata system. The registration includes the target entity and the specified foreign key, ensuring that the ORM correctly interprets and maintains the relationship.
 *
 * Usage example:
 * ```typescript
 * class User extends TableClass {
 *   @HasOne(() => Profile, { foreignKey: 'userId' })
 *   public profile?: Profile;
 * }
 *
 * class Profile extends TableClass {
 *   @ForeignKeyProperty()
 *   public readonly userId: ForeignKey<User>;
 *
 *   @BelongsTo(() => User, { foreignKey: "userId" })
 *   public readonly user: User;
 * }
 * ```
 * Here, the `@HasOne` decorator is applied to the `profile` field of the `User` class, establishing a one-to-one relationship between a `User` and a `Profile`. The foreign key (`userId`) in the `Profile` entity points back to the `User` entity, enabling the ORM to manage this relationship by linking a user to at most one profile.
 */
function HasOne<T extends DynaRecord, K extends DynaRecord>(
  getTarget: () => EntityClass<T>,
  props: HasOneProps<T, K>
) {
  return function (
    _value: undefined,
    context: ClassFieldDecoratorContext<K, Optional<T>>
  ) {
    context.addInitializer(function (this: K) {
      Metadata.addEntityRelationship(this.constructor.name, {
        type: "HasOne",
        propertyName: context.name as keyof DynaRecord,
        target: getTarget(),
        foreignKey: props.foreignKey as ForeignKeyProperty
      });
    });
  };
}

export default HasOne;
