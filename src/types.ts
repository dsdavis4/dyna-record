import type { RelationshipMetadata } from "./metadata/index.js";
import type { NativeScalarAttributeValue } from "@aws-sdk/util-dynamodb";
import type DynaRecord from "./DynaRecord.js";

/**
 * A utility type for branding primitives to ensure type safety with unique identifiers.
 *
 * dyna-record brands some attributes on its own behalf — {@link ForeignKey},
 * {@link NullableForeignKey}, {@link Searchable} — and strips those brands
 * from every caller-facing input, so `create`, `update`, and search filters
 * all accept the plain underlying value. A brand you define with this type is
 * treated as the opposite: it exists precisely so that a bare value fails, so
 * it is never stripped and a caller must supply the branded value.
 *
 * The rule in one line: dyna-record strips its own brands, never yours.
 */
export type Brand<K, T> = K & { __brand: T };

/**
 * A branded string type to represent sort keys in DynamoDB tables
 */
export type SortKey = Brand<string, "SortKey">;

/**
 * A branded string type to represent partition keys in DynamoDB tables
 */
export type PartitionKey = Brand<string, "PartitionKey">;

/**
 * A branded string type to represent foreign keys in DynamoDB tables.
 *
 * @typeParam T - The entity that the foreign key references. Defaults to {@link DynaRecord}.
 */
export type ForeignKey<T extends DynaRecord = DynaRecord> = Brand<
  string,
  { kind: "ForeignKey"; entity: T }
>;

/**
 * A branded string type to represent nullable foreign keys in DynamoDB tables, which can also be undefined.
 *
 * @typeParam T - The entity that the foreign key references. Defaults to {@link DynaRecord}.
 */
export type NullableForeignKey<T extends DynaRecord = DynaRecord> = Optional<
  Brand<string, { kind: "NullableForeignKey"; entity: T }>
>;

/**
 * The branded string a {@link NullableForeignKey} holds when set, without the
 * `undefined` it is declared with, so its target can be inferred from it.
 *
 * @typeParam T - The entity the foreign key references.
 */
type NullableForeignKeyBrand<T extends DynaRecord> = NonNullable<
  NullableForeignKey<T>
>;

/**
 * The entity a {@link ForeignKey} or {@link NullableForeignKey} attribute
 * references, read from its declared type: `Customer` for
 * `ForeignKey<Customer>`, and {@link DynaRecord} for a bare `ForeignKey`.
 * Resolves to `never` for a value that is not a foreign key.
 *
 * @typeParam Value - The attribute's declared type.
 */
export type ExtractForeignKeyTarget<Value> =
  NonNullable<Value> extends ForeignKey<infer Target>
    ? Target
    : NonNullable<Value> extends NullableForeignKeyBrand<infer Target>
      ? Target
      : never;

/**
 * The type field that records which target a polymorphic foreign key points
 * at: the `type` literal of each target entity, branded with the name of the
 * foreign key it belongs to.
 *
 * A polymorphic foreign key names several target entities, and its value is a
 * bare id, so the entity also stores the target's type beside it. Declare the
 * field as `TypeField` of the foreign key's targets, decorated with
 * {@link TypeFieldAttribute} naming that foreign key; make it optional when the
 * foreign key is nullable. The brand names the foreign key so that create and
 * update can require the two together, and so that two polymorphic foreign
 * keys on one entity cannot be confused. Like {@link ForeignKey}, the brand is
 * stripped from caller-facing inputs, so `create`, `update` and filters accept
 * the plain type name.
 *
 * @typeParam T - The target entities of the foreign key, as a union.
 * @typeParam FK - The name of the foreign key property the type field belongs to.
 *
 * @example
 * ```typescript
 * @Entity
 * class Image extends MyTable {
 *   declare readonly type: "Image";
 *
 *   @ForeignKeyAttribute(() => [Listing, Store])
 *   public readonly ownerId: ForeignKey<Listing | Store>;
 *
 *   @TypeFieldAttribute({ foreignKey: "ownerId" })
 *   public readonly ownerType: TypeField<Listing | Store, "ownerId">; // "Listing" | "Store"
 * }
 * ```
 */
export type TypeField<T extends DynaRecord, FK extends string> = Brand<
  T["type"],
  { kind: "TypeField"; foreignKey: FK; entity: T }
>;

/**
 * The plain type names a {@link TypeField} holds, without its brand: the
 * value a caller passes for a type field in `create`, `update` and filters.
 * Resolves to `never` for a value that is not a type field.
 *
 * Internal: exported for the input and filter types in `src`, never from the
 * package entry point.
 *
 * @typeParam V - The type field's declared type.
 */
export type TypeFieldValue<V> = V extends {
  readonly __brand: { kind: "TypeField"; entity: infer E extends DynaRecord };
}
  ? E["type"]
  : never;

/**
 * The classes a polymorphic foreign key or relationship can point at: two or
 * more entity classes, returned from the decorator's target function.
 *
 * Internal: exported for the decorators in `src`, never from the package entry
 * point.
 */
export type PolymorphicTargetClasses = readonly [
  EntityClass<DynaRecord>,
  EntityClass<DynaRecord>,
  ...Array<EntityClass<DynaRecord>>
];

/**
 * The target entities of a {@link PolymorphicTargetClasses} tuple, as a union.
 *
 * Internal: exported for the decorators in `src`, never from the package entry
 * point.
 */
export type PolymorphicTargets<A extends PolymorphicTargetClasses> =
  InstanceType<A[number]>;

/**
 * Resolves whether a type is a union of more than one member.
 *
 * Internal: exported for type-level checks in `src`, never from the package
 * entry point.
 */
export type IsUnion<T, U = T> = T extends unknown
  ? [U] extends [T]
    ? false
    : true
  : false;

/**
 * An entity's attributes where the library handles every entity alike, keyed
 * by attribute name.
 *
 * The operations are typed per entity at their public surface. Inside, one
 * code path serves every entity, so it reads attributes by name. Typing those
 * paths against the base `DynaRecord` would not do: the base declares none of
 * an entity's own attributes, so a type built from it has no keys at all.
 *
 * Internal: exported for the operations in `src`, never from the package entry
 * point.
 */
export type EntityAttributeValues = Record<string, unknown>;

/**
 * Represents a foreign key property on an entity within a DynaRecord model
 */
export type ForeignKeyProperty = keyof DynaRecord & ForeignKey;

/**
 * Resolves an attribute's declared type to the value a caller may pass for it,
 * by stripping the brands dyna-record imposes on its own behalf.
 *
 * A consumer never asked for {@link ForeignKey}, {@link TypeField} or
 * {@link Searchable} — the
 * library added them to track a relationship or an embedded field — so
 * requiring a caller to satisfy them would be the library's leak to clean up.
 * A consumer's own {@link Brand}, by contrast, exists precisely so that a
 * plain value fails, and is therefore passed through untouched. The rule in
 * one line: dyna-record strips its own brands, never yours.
 *
 * Branch order is load-bearing twice over:
 *
 * - `undefined` is tested first because {@link NullableForeignKey} includes
 *   `undefined` in its own definition. Unguarded, an optional attribute's
 *   `undefined` member matches that branch and widens the whole property to
 *   `string`.
 * - The {@link IdAttribute} marker is unwrapped next and its payload stripped
 *   again, so a marked foreign key (`IdAttribute<ForeignKey<T>>`) and a
 *   marked filterable (in either nesting order) reduce to the plain value.
 * - The {@link SearchFilterable} payload is recovered after the brand
 *   branches, so a filterable that wraps a library brand
 *   (`SearchFilterable<ForeignKey<T>>`) strips through the outer branch while
 *   a plain `SearchFilterable<string>` still reduces to `string` rather than
 *   falling through to pass-through and keeping its brand.
 *
 * Distribution over unions is what lets the optional forms share the branches
 * above instead of needing duplicates of their own.
 *
 * @typeParam T - The attribute's declared type.
 */
export type LibraryBrandToValue<T> = T extends undefined
  ? undefined
  : T extends { readonly __idAttribute: infer U }
    ? LibraryBrandToValue<U>
    : T extends NullableForeignKey
      ? string
      : T extends ForeignKey
        ? string
        : T extends Searchable
          ? string
          : T extends { readonly __brand: { kind: "TypeField" } }
            ? TypeFieldValue<T>
            : T extends { readonly __searchFilterable: infer U }
              ? LibraryBrandToValue<U>
              : T;

/**
 * A branded string type marking an attribute as the entity's searchable text
 * for vector search. Apply the `@Searchable()` decorator over a string
 * attribute decorator to a property of this type.
 *
 * The brand never leaks into consumer ergonomics: `Searchable` is assignable
 * to `string` on read, and `create`/`update` inputs accept plain strings
 * (the brand is stripped by the input mapped types).
 *
 * @typeParam T - The underlying string type. Defaults to `string`.
 */
export type Searchable<T extends string = string> = Brand<T, "Searchable">;

/**
 * Brand for attributes declared as inline filters on the vector indexes
 * containing the entity. Apply the `@SearchFilterable()` decorator over the
 * attribute's base decorator; the decorator requires this brand on the
 * property type, which is how filter typing knows the exact declared
 * filterable set at compile time.
 *
 * The brand uses its own phantom key (not the shared `Brand` utility)
 * because filterables compose with other branded types — a foreign key
 * filterable is both a `ForeignKey` and filterable, and two brands sharing
 * one `__brand` key would annihilate in the intersection. The phantom key
 * also carries the underlying type so create/update inputs recover it.
 *
 * The brand never leaks into consumer ergonomics: it is assignable to its
 * underlying type on read, and create/update inputs and search filter values
 * accept plain values. That stripping applies to dyna-record's own brands
 * only — a consumer-defined {@link Brand} survives into every caller-facing
 * input, since requiring it is the whole reason it was declared.
 *
 * Nullable attributes compose: instantiate with the optional form of the
 * underlying type (EX: `SearchFilterable<NullableForeignKey<Brand>>` or
 * `SearchFilterable<Optional<string>>`). The conditional distributes over
 * the union so the property stays optional while the present value carries
 * the brand. Filters always take a defined value — a row where the
 * attribute is absent simply never matches an equality filter.
 */
export type SearchFilterable<T extends Optional<string | number> = string> =
  T extends undefined
    ? undefined
    : T & {
        readonly __searchFilterable: T;
      };

/**
 * Marks the property an `@IdAttribute` decorates as the entity's id. Declare
 * the property with this type: `@IdAttribute` on a property declared without
 * it is a compile error.
 *
 * The marker is what lets the types tell the id field apart from the other
 * attributes. `create` takes it as a plain value, because the id field sets
 * the entity's id. `update` never takes it, because an id cannot change once
 * the entity is created: the id field and the entity's `id` always hold the
 * same value.
 *
 * The marker uses its own phantom key (not the shared {@link Brand} utility)
 * so it composes with the library's brands: a foreign key used as the id is
 * declared `IdAttribute<ForeignKey<Store>>`, and stays a foreign key. The
 * phantom key also carries the underlying type, so inputs recover it.
 *
 * The marker never leaks into consumer ergonomics: it is assignable to its
 * underlying type on read, and `create` inputs, filters and conditions take
 * plain values.
 *
 * @typeParam T - The underlying string type, which may be a library brand
 * such as {@link ForeignKey}. Defaults to `string`.
 *
 * @example A string attribute as the id
 * ```typescript
 * @Entity
 * class Customer extends MyTable {
 *   declare readonly type: "Customer";
 *
 *   @IdAttribute
 *   @StringAttribute({ alias: "Email" })
 *   public readonly email: IdAttribute;
 * }
 *
 * const customer = await Customer.create({ email: "jane@example.com" });
 * customer.id; // "jane@example.com"
 * ```
 *
 * @example A foreign key as the id
 * ```typescript
 * @Entity
 * class StoreSettings extends MyTable {
 *   declare readonly type: "StoreSettings";
 *
 *   @IdAttribute
 *   @ForeignKeyAttribute(() => Store)
 *   public readonly storeId: IdAttribute<ForeignKey<Store>>;
 * }
 * ```
 */
export type IdAttribute<T extends string = string> = T & {
  readonly __idAttribute: T;
};

/**
 * The type an {@link IdAttribute} marker wraps, or the type itself when it is
 * not marked. The exact-declaration checks of the polymorphic
 * `@ForeignKeyAttribute` and `@TypeFieldAttribute` compare through it, so a
 * polymorphic foreign key used as the id is checked as the foreign key it
 * wraps.
 *
 * Internal: exported for the decorator types in `src`, never from the package
 * entry point.
 *
 * @typeParam T - A property's declared type.
 */
export type WithoutIdAttribute<T> = T extends {
  readonly __idAttribute: infer U;
}
  ? U
  : T;

/**
 * Mutual assignability. Both sides are wrapped in tuples so a union does not
 * distribute, which would let a strict subset pass.
 *
 * Internal: exported so drift assertions elsewhere in `src` can use it, never
 * from the package entry point.
 */
export type Equals<A, B> = [A] extends [B]
  ? [B] extends [A]
    ? true
    : false
  : false;

/**
 * Whether `A` is assignable to `B`. The one-directional counterpart to
 * {@link Equals}, for types dyna-record deliberately narrows.
 */
export type Extends<A, B> = [A] extends [B] ? true : false;

/**
 * Fails compilation unless its argument is `true`.
 */
export type Assert<T extends true> = T;

/**
 * A single, indivisible value DynamoDB can store: the types its scalar
 * attribute comparisons, sort key conditions, and filter operands accept.
 *
 * dyna-record's own union rather than the SDK's `NativeScalarAttributeValue`,
 * which ends in an `InstanceType<{ new (...args: any[]): any }>` branch that
 * collapses the whole type to `any`. Owning it is what lets a filter value be
 * checked at all — a `Date`, a function, or a class instance is rejected here
 * rather than failing when the document client marshals it.
 *
 * Three things are deliberately absent. `Date`, because dyna-record stores
 * dates as ISO strings, so a date is filtered and compared as the string it is
 * stored as. The SDK's `NumberValue` wrapper, which appears only under
 * `unmarshallOptions.wrapNumbers` — rejected on a supplied client since 3.2.0.
 * And the SDK's wider binary union, since dyna-record models no binary
 * attribute type.
 */
export type DynamoScalarValue =
  | string
  | number
  | bigint
  | boolean
  | null
  | Uint8Array;

/**
 * Holds {@link DynamoScalarValue} within the SDK's own scalar union, so a type
 * the service stops supporting fails the build here. One-directional because
 * dyna-record's union is deliberately narrower — see its omissions above.
 *
 * Type-only and unexported, so the SDK type is named without reappearing in
 * dyna-record's published declarations.
 */
type _DynamoScalarValueIsStorable = Assert<
  Extends<DynamoScalarValue, NativeScalarAttributeValue>
>;

/**
 * Any value DynamoDB can store under an attribute, including the documents and
 * sets it composes from {@link DynamoScalarValue}.
 *
 * The recursive counterpart to the scalar union, and the type of a table
 * item's values. Mirrors the SDK's `NativeAttributeValue` minus the
 * class-instance escape hatch that made it `any`.
 */
export type DynamoNativeValue =
  | DynamoScalarValue
  | undefined
  | DynamoNativeValue[]
  | Set<string>
  | Set<number>
  | Set<bigint>
  | Set<Uint8Array>
  | { [key: string]: DynamoNativeValue };

/**
 * Defines a general type for items stored in a DynamoDB table, using string keys and native attribute values.
 */
export type DynamoTableItem = Record<string, DynamoNativeValue>;

/**
 * A utility type for objects with string keys and string values.
 */
export type StringObj = Record<string, string>;

/**
 * A utility type for making a type optional, allowing it to be undefined.
 */
export type Optional<T> = T | undefined;

/**
 * A utility type for making a type nullable, allowing it to be null.
 */
export type Nullable<T> = T | null;

/**
 * A value written whole, as the entity declares it, with `null` offered on
 * each nullable field at any depth inside it: an object's own fields, a nested
 * object's, an element's of a list within it, and a discriminated union
 * variant's.
 *
 * dyna-record stores a nulled field by leaving it out rather than storing
 * DynamoDB's NULL, so `null` on such a field reads as "not set". That is one
 * rule for every value that is handled whole rather than field by field:
 *
 * - an element of a list in an update payload, which is written whole, so the
 *   element is stored without the field;
 * - a filter or write condition operand compared whole: an equality value, an
 *   `IN` element, and a whole-element `$contains` operand. The expression
 *   builder leaves the field out of the bound value, which then equals a value
 *   stored without it, exactly as omitting the field does.
 *
 * Nothing else widens. A field that is not nullable stays required and
 * non-null, nothing becomes optional, an object field is never nullable, an
 * element of a list within the value is never `null`, and neither is the value
 * itself.
 *
 * Distributes over a union, so each variant offers `null` on its own nullable
 * fields. A scalar, a `Date` and a function pass through unchanged.
 *
 * @typeParam T - The value's type, as the entity declares it.
 *
 * @example
 * ```typescript
 * // A line item declared { sku: string; note?: string }
 * type LineItemOperand = AllowNullInWholeValue<{ sku: string; note?: string }>;
 * // { sku: string; note?: string | null }
 *
 * const sameLine: LineItemOperand = { sku: "MUG-1", note: null }; // no note
 * ```
 */
export type AllowNullInWholeValue<T> = T extends
  | Date
  | string
  | number
  | boolean
  | null
  | undefined
  | ((...args: unknown[]) => unknown)
  ? T
  : T extends readonly unknown[]
    ? { [I in keyof T]: AllowNullInWholeValue<T[I]> }
    : T extends Record<string, unknown>
      ? {
          [K in keyof T]: undefined extends T[K]
            ? AllowNullInWholeValue<NonNullable<T[K]>> | null | undefined
            : AllowNullInWholeValue<T[K]>;
        }
      : T;

/**
 * Represents a lookup object to access relationship metadata by related entity name for DynaRecord models.
 */
export type RelationshipLookup = Record<string, RelationshipMetadata>;

/**
 * An object structure for holding relationship metadata, aimed at optimizing lookup operations and iterations.
 */
export interface RelationshipMetaObj {
  relationsLookup: RelationshipLookup;
}

/**
 * A utility type for modifying certain keys of an object type to be optional.
 */
export type MakeOptional<T, K extends keyof T> = Omit<T, K> &
  Partial<Pick<T, K>>;

/**
 * Detects the `any` type. Resolves to `true` when T is `any`, `false` otherwise.
 * Used internally to guard against `any` propagation from third-party types.
 */
export type IsAny<T> = 0 extends 1 & T ? true : false;

/**
 * Represents the constructor type of a class decorated with the `@Entity` decorator.
 *
 * The `@Entity` decorator enforces at compile time that each entity declares
 * `readonly type` as a string literal matching the class name. If the declaration
 * is missing, the decorator produces a type error. See {@link Entity} for details.
 */
export type EntityClass<T> = (new () => T) & typeof DynaRecord;

/**
 * Requires at least one of an object's properties to be present, while leaving
 * every property optional individually.
 *
 * Distributes over the keys, so the result is the union of "this one is
 * required, the rest are optional" — which is what lets several be supplied
 * together while rejecting the empty object.
 */
export type AtLeastOne<T> = {
  [K in keyof T]-?: Required<Pick<T, K>> & Partial<Omit<T, K>>;
}[keyof T];

/**
 * Requires exactly one of an object's properties to be present.
 *
 * Distributes the way {@link AtLeastOne} does, but types the other keys as
 * `never` rather than leaving them optional, so supplying a second one is an
 * error. That is the difference between a filter, where several comparison
 * operators compose into a range, and a key condition, where DynamoDB has room
 * for one condition on the sort key.
 */
export type ExactlyOne<T> = {
  [K in keyof T]-?: Required<Pick<T, K>> &
    Partial<Record<Exclude<keyof T, K>, never>>;
}[keyof T];

/**
 * Make a single property of an object required
 */
export type WithRequired<T, K extends keyof T> = Omit<T, K> & {
  [P in K]-?: T[P];
};
