# Migrating

Steps for moving existing data, or code written against an earlier major version, onto the current dyna-record. The [README](README.md) describes how the library behaves; this guide holds the one-time procedures. Newest first.

- [Adopting a polymorphic foreign key over existing data (3.6.0)](#adopting-a-polymorphic-foreign-key-over-existing-data-360)
- [Adopting vector search on an existing table](#adopting-vector-search-on-an-existing-table)
- [Migrating from 2.x (3.0.0)](#migrating-from-2x-300)

## Adopting a polymorphic foreign key over existing data (3.6.0)

Rows written before a foreign key became polymorphic hold the foreign key but no type field. dyna-record resolves a polymorphic parent from the pair, so these rows need the type field before they are written again:

- **Reads work.** An included parent comes back from the copy in the child's partition, and the type field reads as `undefined`.
- **Deleting such a row leaves the parent's link behind**, because the parent it would clean up is resolved from the missing type field.
- **Moving such a row through `update` skips removing the old parent's link** for the same reason, and a guard on its stored parent fails as having no parent.
- **Backfilling through `update` does not work.** Setting the type field with the same foreign key counts as a move, and the transaction fails because the parent's link already exists.

Backfill with a direct write instead, before the rows are updated or deleted through dyna-record. Set the type field, under its table attribute name, on every item that holds the child's attributes: the child's own row, and its link in the parent's partition. For a HasOne parent, that link's sort key is the child's type (EX: `Image`); for a HasMany or `uniDirectional` HasMany parent, it is the child's type and id (EX: `Image#<id>`).

## Adopting vector search on an existing table

Rows written before an entity became searchable have no vector, so they are unsearchable until their next write. dyna-record ships no backfill. To bring them into the index, re-write them through `update` at your own pace: loop over the existing entities and re-save each one's own searchable value with `forceEmbed: true`, which embeds even when the value is unchanged.

```typescript
await Product.update(
  product.id,
  { description: product.description },
  { forceEmbed: true }
);
```

The same loop re-embeds a table after switching embedding models.

## Migrating from 2.x (3.0.0)

3.0.0 replaces the shared `__dyna_vector` attribute with a required per-index `vectorAttribute` and makes membership explicit. The migration is mechanical, with one rule that must not be broken:

1. **Wrap declarations in one `vectorIndexes` call**, keyed by export name. The per-call `vectorIndex()` API is removed.
2. **Existing indexes must set `vectorAttribute: "__dyna_vector"`** — the attribute their deployed rows already carry. Any other value is a destructive re-provision requiring a full re-embed of the corpus. With that value kept, the serialized provisioning contract is unchanged and **no re-provision and no data migration occur**.
3. **List every index's members explicitly.** Membership is no longer derived from the scope parent's relationships, and global indexes' automatic all-searchable-entities membership no longer exists — enumerate the corpus (the zero-owner init error lists anything you miss). A 2.x searchable entity that was silently in no index now fails fast at init.
4. **Fingerprints have a new format** — the vector attribute joined the hash inputs — so expect a one-time fingerprint diff on upgrade with no underlying config change. Tooling must not destroy or rebuild an index on a fingerprint change alone; diff the config fields.
5. **Move every `Parent.search(...)` call to its index construct.** The entity-anchored search surface is removed: search runs through the values `vectorIndexes({...})` returned. `Organization.search(orgId, q)` becomes `orgSearchIndex.search(orgId, q)`, and `in:` now names **member entities** rather than relationship properties — `{ in: "products" }` becomes `{ in: "Product" }`. Every call site is a compile error until moved, so nothing is missed silently. Two consequences worth having: un-narrowed results are now typed as the index's full membership (the parent surface typed them from relationships, so members with no relationship on the parent — a `Review` — were returned but typed as a sibling), and a parent may now scope any number of indexes with no ambiguity.
6. **Moving an entity between indexes does not migrate its rows.** Rows whose searchable text never changes keep their vector under the old attribute (still resident and billed in the old index) and have none under the new one — re-write each moved entity with `forceEmbed` to converge it. Two limits on that convergence: it only happens on writes that actually embed or clear (an unchanged-value update writes no vector clauses), and it only removes attributes of indexes the table _still declares_ — so drain an index's corpus before deleting its declaration, or clear the orphaned attribute with a one-off pass afterward.
7. `vectorSearchKeys` is no longer exported; `reservedVectorAttributePrefix` and `isValidVectorAttributeName` replace it.
