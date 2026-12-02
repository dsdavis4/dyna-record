import type DynaRecord from "../../DynaRecord.js";
import type { EntityClass, ForeignKeyProperty } from "../../types.js";

/**
 * A "BelongsTo" relationship through a polymorphic foreign key: the parent is
 * one of several entities, and the foreign key's type field records which
 * one (see the foreign key's attribute metadata).
 *
 * It carries no single `target`. Operations resolve the concrete target for a
 * row from that row's type field before building any key.
 *
 * @property {"BelongsTo"} type - The relationship type.
 * @property {keyof DynaRecord} propertyName - The relationship property on the child.
 * @property {ForeignKeyProperty} foreignKey - The polymorphic foreign key.
 * @property {EntityClass[]} targets - The entities the parent can be.
 */
class PolymorphicBelongsToRelationship {
  public readonly type = "BelongsTo" as const;
  public readonly polymorphic = true as const;
  public propertyName: keyof DynaRecord;
  public foreignKey: ForeignKeyProperty;
  public targets: ReadonlyArray<EntityClass<DynaRecord>>;

  constructor(
    item: Omit<PolymorphicBelongsToRelationship, "type" | "polymorphic">
  ) {
    this.propertyName = item.propertyName;
    this.foreignKey = item.foreignKey;
    this.targets = item.targets;
  }
}

export default PolymorphicBelongsToRelationship;
