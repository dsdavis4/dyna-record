import type DynaRecord from "../../DynaRecord.js";
import Metadata from "../../metadata/index.js";
import registerOnce from "../registerOnce.js";
import type {
  Optional,
  SearchFilterable as SearchFilterableBrand
} from "../../types.js";

/**
 * Local alias so the decorator and the brand can share the exported
 * `SearchFilterable` name — the single `export { SearchFilterable }` below
 * carries both the value (decorator) and type (brand) meanings.
 */
type SearchFilterable<T extends Optional<string | number> = string> =
  SearchFilterableBrand<T>;

/**
 * A layered decorator declaring an attribute as an inline filter on the
 * vector index containing the entity (each searchable entity belongs to
 * exactly one index). Stack it over any attribute
 * decorator; the base decorator continues to own the attribute's alias,
 * nullability, and validation — `@SearchFilterable()` only adds the
 * filterable mark.
 *
 * Foreign key attributes are valid filterables, which narrows a search to
 * rows referencing one parent. Nullable attributes compose: brand the
 * optional form of the underlying type
 * (EX: `SearchFilterable<NullableForeignKey<Brand>>`); rows where the
 * attribute is absent never match an equality filter on it.
 *
 * The foreign key that scopes a vector index (its `scopedBy` parent) is that
 * index's `HASH`, and every search of the index already constrains it with
 * the scope id. Marked filterable, it is still never one of that index's
 * inline filters (DynamoDB refuses a search schema naming one attribute
 * twice), and a scoped search cannot filter on it: naming it in `filter` is
 * a compile error, and a filter that bypasses the types is rejected at
 * runtime.
 *
 * IMPORTANT! - One inline filter is one table attribute: a filterable
 * property must resolve to the same table alias across every member entity of
 * an index, and an index supports at most 18 inline filters counting the
 * entity type filter the library declares automatically. Both rules are
 * enforced at metadata initialization.
 *
 * @template T The entity the decorator is applied to, extending {@link DynaRecord}.
 * @template K The type of the decorated property.
 * @returns A class field decorator function that registers the filterable mark
 * with the ORM's metadata system, reconciled at metadata initialization.
 *
 * Usage example — the decorated property must carry the brand; applying the
 * decorator to an unbranded property is a compile error:
 * ```typescript
 * @Entity
 * class Listing extends MyTable {
 *   declare readonly type: "Listing";
 *
 *   @SearchFilterable()
 *   @StringAttribute({ alias: "Category" })
 *   public readonly category: SearchFilterable;
 *
 *   // A foreign key filterable, narrowing a search to one supplier's rows
 *   @SearchFilterable()
 *   @ForeignKeyAttribute(() => Supplier, { alias: "SupplierId" })
 *   public readonly supplierId: SearchFilterable<ForeignKey<Supplier>>;
 *
 *   // Nullable: the property stays optional, and a row without a value
 *   // never matches an equality filter on it
 *   @SearchFilterable()
 *   @ForeignKeyAttribute(() => Brand, { alias: "BrandId", nullable: true })
 *   public readonly brandId?: SearchFilterable<NullableForeignKey<Brand>>;
 * }
 * ```
 */
function SearchFilterable<
  T extends DynaRecord,
  K extends Optional<SearchFilterableBrand<string | number>>
>() {
  return function (
    _value: undefined,
    context: ClassFieldDecoratorContext<T, K>
  ) {
    registerOnce(context, function (this: T) {
      Metadata.addFilterableAttribute(
        this.constructor.name,
        context.name.toString()
      );
    });
  };
}

export { SearchFilterable };
