import type DynaRecord from "../../DynaRecord.js";
import type {
  ConditionFragment,
  TransactWriteBuilder
} from "../../dynamo-utils/index.js";
import { parenthesize } from "../../dynamo-utils/conditionExpression.js";
import { FilterError } from "../../errors.js";
import {
  FilterExpressionBuilder,
  writeConditionCapabilities,
  type FilterAttributeResolver,
  type FilterParams
} from "../../filter-utils/index.js";
import Metadata from "../../metadata/index.js";
import type { EntityClass } from "../../types.js";
import type { TargetWriteConditionGuard } from "./writeConditions.js";

/**
 * The building blocks every write-condition guard compiles with: reading a
 * condition, resolving its attributes against an entity, and compiling it
 * into the fragment merged onto that entity's row. Kept apart from the guard
 * kinds that use them, so each kind's module depends on these alone.
 */

/**
 * Whether a value is an object that can hold condition keys
 * @param value - The value
 * @returns Whether it is a non-null, non-array object
 */
export const isConditionObject = (
  value: unknown
): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Reads one attribute of an object
 * @param source - The object
 * @param key - The attribute name
 * @returns The attribute's value, or undefined when it has none
 */
export const readAttribute = (source: object, key: string): unknown =>
  key in source ? Reflect.get(source, key) : undefined;

/**
 * Hands a validated condition to the filter builder.
 *
 * The one assertion in this module: a condition reaches here from an untyped
 * split, and the builder validates every operand at runtime, rejecting a
 * malformed one with a {@link FilterError} naming its attribute
 * @param conditions - Conditions on one row's own attributes
 * @returns The conditions as the builder's input
 */
const toFilterParams = (conditions: Record<string, unknown>): FilterParams =>
  conditions as FilterParams;

/**
 * Builds the attribute resolver a write condition on an entity's row compiles
 * with: the entity's own attributes, except `type` and the table keys, which a
 * write already fixes
 * @param Target - The entity whose row the condition is evaluated against
 * @returns The resolver, which throws a {@link FilterError} for any other key
 */
const writeConditionAttributeResolver = (
  Target: EntityClass<DynaRecord>
): FilterAttributeResolver => {
  const attributes = Metadata.getEntityAttributes(Target.name);
  const tableMeta = Metadata.getEntityTable(Target.name);
  const fixedKeys = new Set([
    tableMeta.defaultAttributes.type.name,
    tableMeta.partitionKeyAttribute.name,
    tableMeta.sortKeyAttribute.name
  ]);

  return (attributeKey, filterKey) => {
    if (fixedKeys.has(attributeKey)) {
      throw new FilterError(
        `Invalid write condition key "${filterKey}": "${attributeKey}" is fixed by the write itself, so a condition on ${Target.name} cannot name it`
      );
    }

    if (!Object.hasOwn(attributes, attributeKey)) {
      throw new FilterError(
        `Invalid write condition key "${filterKey}": attribute "${attributeKey}" does not exist on ${Target.name}. ` +
          `Valid attributes are: ${Object.keys(attributes)
            .filter(name => !fixedKeys.has(name))
            .join(", ")}`
      );
    }

    return attributes[attributeKey];
  };
};

/**
 * Compiles conditions on one entity's own row
 * @param Target - The entity whose row the conditions are evaluated against
 * @param conditions - The conditions
 * @param prefix - The value placeholder prefix of this fragment
 * @returns The compiled fragment, attaching only non-empty maps
 */
export const compileFragment = (
  Target: EntityClass<DynaRecord>,
  conditions: Record<string, unknown>,
  prefix: string
): ConditionFragment => {
  const builder = new FilterExpressionBuilder({
    capabilities: writeConditionCapabilities,
    resolveAttribute: writeConditionAttributeResolver(Target),
    valuePlaceholderPrefix: prefix
  });
  const params = toFilterParams(conditions);

  const { expression, values } = builder.filterParams(params);
  const names = builder.expressionAttributeNames([], params);
  const attributeValues = builder.expressionAttributeValues(values);

  return {
    ConditionExpression: expression,
    ...(Object.keys(names).length > 0 && { ExpressionAttributeNames: names }),
    ...(Object.keys(attributeValues).length > 0 && {
      ExpressionAttributeValues: attributeValues
    })
  };
};

/**
 * Describes where a condition on another entity's row sits in the caller's
 * condition, for an error message
 * @param guard - The guard the condition belongs to
 * @returns The location (EX: `"customer"`, `"orders" entry "o1"`, `"organizationId" target`)
 */
export const describeConditionLocation = (
  guard: TargetWriteConditionGuard,
  branch?: string
): string => {
  const location =
    guard.kind === "foreignKey"
      ? `"${guard.name}" target`
      : guard.id === undefined
        ? `"${guard.name}"`
        : `"${guard.name}" entry "${guard.id}"`;
  return branch === undefined ? location : `${location} branch "${branch}"`;
};

/**
 * Compiles a condition on a related entity's row. The guard requires the row
 * to exist whatever it says, so `null` as "not set" can never pass on a
 * missing row and an empty condition is a guard that the row exists
 * @param Target - The related entity
 * @param conditions - The condition on its row
 * @param guard - The guard the condition belongs to, which a rejection names
 * @param transactionBuilder - The transaction, for the placeholder prefix
 * @param branch - The polymorphic branch the condition is under, which a rejection names
 * @returns The compiled fragment
 * @throws {FilterError} When the filter builder rejects the condition: its error, prefixed with where the condition sits, which the builder never sees, and kept as the `cause`
 */
export const compileTargetFragment = (
  Target: EntityClass<DynaRecord>,
  conditions: Record<string, unknown>,
  guard: TargetWriteConditionGuard,
  transactionBuilder: TransactWriteBuilder,
  branch?: string
): ConditionFragment => {
  const prefix = transactionBuilder.nextPlaceholderPrefix();
  const { alias: partitionKeyAlias } = Metadata.getEntityTable(
    Target.name
  ).partitionKeyAttribute;
  const exists = `attribute_exists(${partitionKeyAlias})`;

  if (Object.keys(conditions).length === 0) {
    return { ConditionExpression: exists };
  }

  let fragment: ConditionFragment;
  try {
    fragment = compileFragment(Target, conditions, prefix);
  } catch (error) {
    if (!(error instanceof FilterError)) throw error;
    throw new FilterError(
      `Invalid write condition for ${describeConditionLocation(guard, branch)}: ${error.message}`,
      { cause: error }
    );
  }
  return {
    ...fragment,
    ConditionExpression: `${exists} AND ${parenthesize(fragment.ConditionExpression)}`
  };
};

/**
 * Returns a relationship or `target` condition, which must be an object
 * @param key - The condition key, for the error
 * @param value - The value under the key
 * @returns The condition
 */
export const targetConditionOf = (
  key: string,
  value: unknown
): Record<string, unknown> => {
  if (!isConditionObject(value)) {
    throw new FilterError(
      `Invalid write condition for "${key}": a guard on a related row takes a condition object on that row (an empty object requires only that it exists)`
    );
  }
  return value;
};
