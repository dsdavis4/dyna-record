import type DynaRecord from "../../DynaRecord.js";
import type { EntityClass, ForeignKeyProperty } from "../../types.js";

/**
 * An "OwnedBy" relationship through a polymorphic foreign key: the
 * uni-directional link maintained for every parent that declares
 * `uniDirectional: true` `HasMany` over that foreign key. Each such parent is
 * one of `targets`; the type field records which one a row references.
 *
 * @property {"OwnedBy"} type - The relationship type.
 * @property {keyof DynaRecord} propertyName - The foreign key's name, as for every OwnedBy entry.
 * @property {ForeignKeyProperty} foreignKey - The polymorphic foreign key.
 * @property {EntityClass[]} targets - The parents that maintain this link.
 */
class PolymorphicOwnedByRelationship {
  public readonly type = "OwnedBy" as const;
  public readonly polymorphic = true as const;
  public propertyName: keyof DynaRecord;
  public foreignKey: ForeignKeyProperty;
  public targets: ReadonlyArray<EntityClass<DynaRecord>>;

  constructor(
    item: Omit<PolymorphicOwnedByRelationship, "type" | "polymorphic">
  ) {
    this.propertyName = item.propertyName;
    this.foreignKey = item.foreignKey;
    this.targets = item.targets;
  }
}

export default PolymorphicOwnedByRelationship;
