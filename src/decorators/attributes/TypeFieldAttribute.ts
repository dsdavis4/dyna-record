import type DynaRecord from "../../DynaRecord.js";
import Metadata from "../../metadata/index.js";
import registerOnce from "../registerOnce.js";
import type {
  Equals,
  ForeignKey,
  NullableForeignKey,
  WithoutIdAttribute
} from "../../types.js";

/**
 * Options for {@link TypeFieldAttribute}: the polymorphic foreign key the type
 * field belongs to, and an optional alias for its table attribute.
 *
 * The type field takes its nullability from the foreign key, so it has no
 * `nullable` option: it is nullable exactly when the foreign key is.
 *
 * @typeParam FK - The foreign key property's name.
 *
 * @example
 * ```typescript
 * @TypeFieldAttribute({ foreignKey: "ownerId", alias: "OwnerType" })
 * public readonly ownerType: TypeField<Listing | Store, "ownerId">;
 * ```
 */
export interface TypeFieldAttributeOptions<FK extends string = string> {
  /**
   * The polymorphic foreign key this type field records the target of. It
   * must be the foreign key the property's {@link TypeField} type names, and
   * be declared as a foreign key to the same targets.
   */
  foreignKey: FK;
  /**
   * An optional alias for the type field as represented in the database
   * table. Defaults to the property name, like any attribute's alias, and
   * like any attribute's must not be the table attribute name of another
   * property of the entity, its foreign key's included.
   */
  alias?: string;
}

/**
 * The error {@link TypeFieldAttribute} presents when the decorated property is
 * not declared as a {@link TypeField}.
 *
 * Never written by hand: it is the type the decorator's options take, so the
 * compile error quotes it.
 *
 * @example
 * ```typescript
 * // Compile error naming this surface: ownerType is a plain string
 * @TypeFieldAttribute({ foreignKey: "ownerId" })
 * public readonly ownerType: string;
 * ```
 */
export interface TypeFieldDeclarationError {
  __typeFieldError: 'A type field must be declared as TypeField<Targets, "<its foreign key>">';
}

/**
 * The error {@link TypeFieldAttribute} presents when its `foreignKey` option
 * does not name the polymorphic foreign key the property's {@link TypeField}
 * type names, or that property is not a foreign key to the same targets.
 *
 * Never written by hand: it is the type the decorator's options take, so the
 * compile error quotes it.
 *
 * @example
 * ```typescript
 * @ForeignKeyAttribute(() => [Listing, Store])
 * public readonly ownerId: ForeignKey<Listing | Store>;
 *
 * // Compile error naming this surface: the type names ownerId, the option placementId
 * @TypeFieldAttribute({ foreignKey: "placementId" })
 * public readonly ownerType: TypeField<Listing | Store, "ownerId">;
 * ```
 */
export interface TypeFieldForeignKeyError {
  __typeFieldError: "foreignKey must name the foreign key the TypeField type names, declared as ForeignKey (or NullableForeignKey) of the same targets";
}

/**
 * The error {@link TypeFieldAttribute} presents when the type field's
 * optionality differs from its foreign key's: a nullable foreign key's type
 * field must be optional, and a required foreign key's must not be.
 *
 * Never written by hand: it is the type the decorator's options take, so the
 * compile error quotes it.
 *
 * @example
 * ```typescript
 * @ForeignKeyAttribute(() => [Listing, Store], { nullable: true })
 * public readonly placementId?: NullableForeignKey<Listing | Store>;
 *
 * // Compile error naming this surface: the foreign key is nullable, the type field required
 * @TypeFieldAttribute({ foreignKey: "placementId" })
 * public readonly placementType: TypeField<Listing | Store, "placementId">;
 * ```
 */
export interface TypeFieldNullabilityError {
  __typeFieldError: "A type field is optional exactly when its foreign key is nullable";
}

/**
 * The foreign key name and target entities a {@link TypeField} type names, or
 * `never` for a type that is not one.
 */
type TypeFieldParts<V> =
  NonNullable<V> extends {
    readonly __brand: {
      kind: "TypeField";
      foreignKey: infer FK;
      entity: infer E extends DynaRecord;
    };
  }
    ? { foreignKey: FK; entity: E }
    : never;

/**
 * How the `FK` property of `T` is declared against `Targets`: `"required"` for
 * `ForeignKey<Targets>`, `"nullable"` for `NullableForeignKey<Targets>`, and
 * `"other"` for anything else, including a property `T` does not have.
 */
type ForeignKeyDeclaration<
  T,
  FK,
  Targets extends DynaRecord
> = FK extends keyof T
  ? Equals<WithoutIdAttribute<T[FK]>, ForeignKey<Targets>> extends true
    ? "required"
    : Equals<
          NonNullable<T[FK]>,
          NonNullable<NullableForeignKey<Targets>>
        > extends true
      ? "nullable"
      : "other"
  : "other";

/**
 * The compile-time checks {@link TypeFieldAttribute} applies to its options:
 * the property is a {@link TypeField}, `foreignKey` names the foreign key that
 * type names, that property is a foreign key to the same targets, and the
 * type field is optional exactly when the foreign key is nullable.
 *
 * @typeParam T - The entity the decorator is applied to.
 * @typeParam V - The decorated property's declared type.
 * @typeParam FK - The `foreignKey` option.
 */
type TypeFieldChecks<T, V, FK extends string> = [TypeFieldParts<V>] extends [
  never
]
  ? TypeFieldDeclarationError
  : TypeFieldParts<V> extends {
        foreignKey: infer DeclaredFK;
        entity: infer Targets extends DynaRecord;
      }
    ? Equals<FK, DeclaredFK> extends true
      ? ForeignKeyDeclaration<T, FK, Targets> extends "required"
        ? undefined extends V
          ? TypeFieldNullabilityError
          : unknown
        : ForeignKeyDeclaration<T, FK, Targets> extends "nullable"
          ? undefined extends V
            ? unknown
            : TypeFieldNullabilityError
          : TypeFieldForeignKeyError
      : TypeFieldForeignKeyError
    : TypeFieldDeclarationError;

/**
 * Declares the type field of a polymorphic foreign key: the attribute that
 * records which of the foreign key's targets it points at, stored beside it.
 *
 * Declare the property as `TypeField` of the foreign key's targets, naming the
 * foreign key, and pass that foreign key as `foreignKey`. The value is the
 * target's `type` name, such as `"Store"`. The type field is optional exactly
 * when the foreign key is nullable, and takes its nullability from it.
 * `create` and `update` take the foreign key and its type field together, and
 * a parent's deletion clears both.
 *
 * Each is a compile error: a property not declared as `TypeField`, a
 * `foreignKey` other than the one its type names or one that is not a foreign
 * key to the same targets, and an optionality that differs from the foreign
 * key's. {@link ForeignKeyAttribute} in turn rejects a polymorphic foreign key
 * whose entity declares no type field for it.
 *
 * Metadata initialization repeats these checks for code that bypasses the
 * types. It rejects a type field whose `foreignKey` is not a polymorphic
 * foreign key of the same entity, a second type field for one foreign key, a
 * property that is also another attribute or a relationship, and a
 * polymorphic foreign key with no type field. Each is an error naming the
 * entity and property, thrown on the first metadata access and on every one
 * after it.
 *
 * @typeParam T - The entity the decorator is applied to.
 * @typeParam V - The decorated property's declared type.
 * @typeParam FK - The `foreignKey` option.
 * @param props - The {@link TypeFieldAttributeOptions}: the foreign key the type field belongs to, and an optional `alias`.
 * @returns The field decorator, which registers the type field.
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
 *   public readonly ownerType: TypeField<Listing | Store, "ownerId">;
 * }
 *
 * @Entity
 * class Banner extends MyTable {
 *   declare readonly type: "Banner";
 *
 *   // A nullable foreign key's type field is optional, here stored as PlacementType
 *   @ForeignKeyAttribute(() => [Listing, Store], { nullable: true })
 *   public readonly placementId?: NullableForeignKey<Listing | Store>;
 *
 *   @TypeFieldAttribute({ foreignKey: "placementId", alias: "PlacementType" })
 *   public readonly placementType?: TypeField<Listing | Store, "placementId">;
 * }
 *
 * await Image.create({ ownerId: "store-1", ownerType: "Store", url: "logo.png" });
 * ```
 */
function TypeFieldAttribute<T extends DynaRecord, V, const FK extends string>(
  props: TypeFieldAttributeOptions<FK> & TypeFieldChecks<T, V, FK>
): (_value: undefined, context: ClassFieldDecoratorContext<T, V>) => void {
  return function (
    _value: undefined,
    context: ClassFieldDecoratorContext<T, V>
  ) {
    const attributeName = context.name.toString();

    registerOnce(context, function (this: T) {
      // Paired with its foreign key, whose targets it records, at metadata
      // initialization: the foreign key may be declared after it
      Metadata.addTypeField(this.constructor.name, {
        attributeName,
        foreignKey: props.foreignKey,
        alias: props.alias
      });
    });
  };
}

export default TypeFieldAttribute;
