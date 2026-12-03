import type DynaRecord from "../../DynaRecord.js";
import type { ConditionFragment } from "../../dynamo-utils/index.js";
import { FilterError } from "../../errors.js";
import type {
  EntityMetadata,
  PolymorphicForeignKeyAttributeMetadata
} from "../../metadata/index.js";
import type { EntityClass } from "../../types.js";
import { isString } from "../../utils.js";
import {
  compileTargetFragment,
  describeConditionLocation,
  isConditionObject,
  readAttribute,
  targetConditionOf
} from "./writeConditionFragments.js";
import type {
  CompileWriteConditionProps,
  TargetWriteConditionGuard
} from "./writeConditions.js";

/**
 * Compiling a write-condition guard on a polymorphic parent: a map from each
 * target's type name to a condition on that target's row. Resolving the
 * compiled guard against the parent a write sets or stores stays with the
 * other guard kinds, in `writeConditions.ts`.
 */

/**
 * One branch of a polymorphic parent guard: the condition on one target's row
 *
 * @property {EntityClass<DynaRecord>} target - The target the branch is for
 * @property {ConditionFragment} condition - The condition on that target's row
 */
export interface CompiledPolymorphicBranch {
  target: EntityClass<DynaRecord>;
  condition: ConditionFragment;
}

/**
 * A guard on the parent a polymorphic foreign key references: a polymorphic
 * BelongsTo, or a `target` guard on a polymorphic foreign key with none. The
 * parent's type decides which branch is checked
 *
 * @property {string} foreignKey - The polymorphic foreign key attribute on the written entity
 * @property {string} typeField - Its type field
 * @property {ReadonlyArray<EntityClass<DynaRecord>>} targets - Every entity the foreign key references
 * @property {Map<string, CompiledPolymorphicBranch>} branches - The condition per listed target type name
 * @property {object} [payloadParent] - The parent the write sets, when the payload sets the pair. That parent is the target; otherwise the stored one is
 */
export interface CompiledPolymorphicParentGuard {
  kind: "polymorphicParent";
  guard: TargetWriteConditionGuard;
  foreignKey: string;
  typeField: string;
  targets: ReadonlyArray<EntityClass<DynaRecord>>;
  branches: Map<string, CompiledPolymorphicBranch>;
  payloadParent?: { id: string; type: string };
}

/**
 * Validates the parent a polymorphic guard targets against the payload: a
 * create must set the pair, an update may not clear it, and a parent the
 * payload sets must have a branch, or the guard could never hold
 * @param props - The compile props
 * @param key - The condition key, for the error
 * @param attrMeta - The polymorphic foreign key
 * @param branches - The listed target type names
 * @returns The parent the payload sets, if it sets both halves of the pair
 */
const payloadPolymorphicParentOf = (
  props: CompileWriteConditionProps,
  key: string,
  attrMeta: PolymorphicForeignKeyAttributeMetadata,
  branches: ReadonlyMap<string, unknown>
): { id: string; type: string } | undefined => {
  const { payload } = props;
  const { name: foreignKey, typeField } = attrMeta;
  const id =
    payload === undefined ? undefined : readAttribute(payload, foreignKey);
  const type =
    payload === undefined ? undefined : readAttribute(payload, typeField);

  if (props.operation === "create" && !isString(id)) {
    throw new FilterError(
      `Invalid write condition for "${key}": the create does not set "${foreignKey}", so there is no row for the guard to check`
    );
  }

  if (id === null) {
    throw new FilterError(
      `Invalid write condition for "${key}": the same update clears "${foreignKey}", so there is no row for the guard to check`
    );
  }

  // Half a pair is rejected by the operation's own pair check, before
  // anything is sent, so it sets no parent here
  if (!isString(id) || !isString(type)) return undefined;

  if (!branches.has(type)) {
    throw new FilterError(
      `Invalid write condition for "${key}": the ${props.operation} sets "${typeField}" to ${type}, which the condition has no branch for. Add a ${type} branch`
    );
  }

  return { id, type };
};

/**
 * Compiles a guard on the parent a polymorphic foreign key references: a map
 * from target type name to a condition on that target's row, compiling one
 * fragment per listed type
 * @param props - The compile props
 * @param attrMeta - The polymorphic foreign key
 * @param guard - The guard, which a rejection names
 * @param key - The condition key, for the error
 * @param branchesValue - The map of type name to condition
 * @returns The compiled guard
 * @throws {FilterError} When the map is not an object, is empty, names a type the foreign key does not reference, holds a malformed condition, or leaves out the type the payload sets
 */
export const compilePolymorphicParentGuard = (
  props: CompileWriteConditionProps,
  attrMeta: PolymorphicForeignKeyAttributeMetadata,
  guard: TargetWriteConditionGuard,
  key: string,
  branchesValue: unknown
): CompiledPolymorphicParentGuard => {
  const targets = attrMeta.foreignKeyTargets;
  const targetNames = targets.map(target => target.name);

  if (!isConditionObject(branchesValue)) {
    throw new FilterError(
      `Invalid write condition for ${describeConditionLocation(guard)}: a polymorphic parent is guarded by a map from its type to a condition on that type's row (EX: { ${targetNames[0]}: {} })`
    );
  }

  const entries = Object.entries(branchesValue);
  if (entries.length === 0) {
    throw new FilterError(
      `Invalid write condition for ${describeConditionLocation(guard)}: the map names no type, so no parent could pass. Name at least one of ${targetNames.join(", ")}`
    );
  }

  const branches = new Map<string, CompiledPolymorphicBranch>();
  for (const [type, condition] of entries) {
    const target = targets.find(candidate => candidate.name === type);
    if (target === undefined) {
      throw new FilterError(
        `Invalid write condition for ${describeConditionLocation(guard)}: "${type}" is not a type "${attrMeta.name}" references. Valid types are: ${targetNames.join(", ")}`
      );
    }
    branches.set(type, {
      target,
      condition: compileTargetFragment(
        target,
        targetConditionOf(key, condition),
        guard,
        props.transactionBuilder,
        type
      )
    });
  }

  const payloadParent = payloadPolymorphicParentOf(
    props,
    key,
    attrMeta,
    branches
  );

  return {
    kind: "polymorphicParent",
    guard,
    foreignKey: attrMeta.name,
    typeField: attrMeta.typeField,
    targets,
    branches,
    ...(payloadParent !== undefined && { payloadParent })
  };
};

/**
 * Compiles a `target` guard on the parent a polymorphic foreign key
 * references, holding a map from target type name to condition. A foreign key
 * backing a polymorphic BelongsTo is guarded under the relationship instead
 * @param props - The compile props
 * @param entityMeta - The written entity's metadata
 * @param attrMeta - The polymorphic foreign key
 * @param value - The guard
 * @returns The compiled guard
 */
export const compilePolymorphicForeignKeyGuard = (
  props: CompileWriteConditionProps,
  entityMeta: EntityMetadata,
  attrMeta: PolymorphicForeignKeyAttributeMetadata,
  value: Record<string, unknown>
): CompiledPolymorphicParentGuard => {
  const key = attrMeta.name;
  const otherKeys = Object.keys(value).filter(name => name !== "target");
  if (otherKeys.length > 0) {
    throw new FilterError(
      `Invalid write condition for "${key}": a foreign key holds either a condition on its own value or a target guard, never both (found ${otherKeys.join(", ")} beside target). Put the value condition in a $or branch`
    );
  }

  const belongsTo = entityMeta.belongsToRelationships.find(
    relationship => relationship.foreignKey === key
  );
  if (belongsTo !== undefined) {
    throw new FilterError(
      `Invalid write condition for "${key}": this foreign key backs the BelongsTo relationship "${belongsTo.propertyName}". Guard the row it references under "${belongsTo.propertyName}" instead`
    );
  }

  return compilePolymorphicParentGuard(
    props,
    attrMeta,
    { kind: "foreignKey", name: key },
    key,
    value.target
  );
};
