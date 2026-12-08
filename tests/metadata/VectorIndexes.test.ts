import { createHash } from "node:crypto";
import DynaRecordBase, {
  Table,
  Entity,
  PartitionKeyAttribute,
  SortKeyAttribute,
  StringAttribute,
  ForeignKeyAttribute,
  TypeFieldAttribute,
  Searchable,
  SearchFilterable,
  TitanTextEmbedV2 as TitanModel
} from "../../index.js";
import type {
  TypeField,
  ForeignKey,
  PartitionKey,
  Searchable as SearchableText,
  SearchFilterable as FilterableText,
  SortKey,
  VectorIndexMetadata
} from "../../src/index.js";

/**
 * Loads a fresh module registry so each validation scenario gets its own
 * MetadataStorage instance — a cached initialization error would otherwise
 * poison every other test in the file
 */
const loadFresh = async () => {
  vi.resetModules();
  const dynaRecord = await import("../../index.js");
  const { default: Metadata } = await import("../../src/metadata/index.js");
  return { ...dynaRecord, Metadata };
};

const testProvider = (_text: string): Promise<number[]> =>
  Promise.resolve([0.1]);

const fingerprintOf = (input: string): string =>
  createHash("sha256").update(input).digest("hex");

type FreshModules = Awaited<ReturnType<typeof loadFresh>>;

/**
 * Builds the standard disjoint two-index fixture on a fresh registry: a
 * Store scope parent and two searchable entities (Listing, SupportArticle), each
 * owned by its own Store-scoped index over its own vector attribute
 */
const buildDisjointFixture = (modules: FreshModules) => {
  const {
    default: DynaRecord,
    Table,
    Entity,
    PartitionKeyAttribute,
    SortKeyAttribute,
    StringAttribute,
    ForeignKeyAttribute,
    Searchable,
    TitanTextEmbedV2,
    TitanTextEmbedV2Dim512
  } = modules;

  @Table({ name: "fresh-table" })
  abstract class FreshTable extends DynaRecord {
    @PartitionKeyAttribute({ alias: "PK" })
    public readonly pk: PartitionKey;

    @SortKeyAttribute({ alias: "SK" })
    public readonly sk: SortKey;
  }

  @Entity
  class Store extends FreshTable {
    declare readonly type: "Store";
  }

  @Entity
  class Listing extends FreshTable {
    declare readonly type: "Listing";

    @ForeignKeyAttribute(() => Store, { alias: "StoreId" })
    public readonly storeId: ForeignKey<Store>;

    @Searchable()
    @StringAttribute({ alias: "Description" })
    public readonly description: SearchableText;
  }

  @Entity
  class SupportArticle extends FreshTable {
    declare readonly type: "SupportArticle";

    @ForeignKeyAttribute(() => Store, { alias: "StoreId" })
    public readonly storeId: ForeignKey<Store>;

    @Searchable()
    @StringAttribute({ alias: "Question" })
    public readonly question: SearchableText;
  }

  const indexes = FreshTable.vectorIndexes({
    listingIndex: {
      name: "listing-index",
      vectorAttribute: "__dyna_vector",
      model: TitanTextEmbedV2,
      provider: testProvider,
      scopedBy: () => Store,
      members: [() => Listing]
    },
    supportIndex: {
      name: "support-index",
      vectorAttribute: "__dyna_vector_support",
      model: TitanTextEmbedV2Dim512,
      provider: testProvider,
      scopedBy: () => Store,
      members: [() => SupportArticle]
    }
  });

  return { FreshTable, Store, Listing, SupportArticle, ...indexes };
};

describe("vectorIndexes", () => {
  describe("compile-time validation", () => {
    it("rejects invalid declarations and infers construct types at the type level", () => {
      // Never executed — the closure exists so the declarations below are
      // type-checked without registering metadata
      const _typeChecks = async (): Promise<void> => {
        @Table({ name: "type-table" })
        abstract class TypeTable extends DynaRecordBase {
          @PartitionKeyAttribute({ alias: "PK" })
          public readonly pk: PartitionKey;

          @SortKeyAttribute({ alias: "SK" })
          public readonly sk: SortKey;
        }

        @Entity
        class TStore extends TypeTable {
          declare readonly type: "TStore";
        }

        @Entity
        class TListing extends TypeTable {
          declare readonly type: "TListing";

          @ForeignKeyAttribute(() => TStore, { alias: "StoreId" })
          public readonly storeId: ForeignKey<TStore>;

          @Searchable()
          @StringAttribute({ alias: "Description" })
          public readonly description: SearchableText;
        }

        @Entity
        class TFaq extends TypeTable {
          declare readonly type: "TFaq";

          @Searchable()
          @StringAttribute({ alias: "Question" })
          public readonly question: SearchableText;
        }

        @Entity
        class TPlain extends TypeTable {
          declare readonly type: "TPlain";

          @StringAttribute({ alias: "Body" })
          public readonly body: string;
        }
        void TPlain;

        const base = {
          model: TitanModel,
          provider: testProvider
        };

        // Valid: distinct attributes and names; scoped and unscoped coexist
        const { scopedIdx, unscopedIdx } = TypeTable.vectorIndexes({
          scopedIdx: {
            ...base,
            name: "scoped-idx",
            vectorAttribute: "__dyna_vector",
            scopedBy: () => TStore,
            members: [() => TListing]
          },
          unscopedIdx: {
            ...base,
            name: "unscoped-idx",
            vectorAttribute: "__dyna_vector_faq",
            members: [() => TFaq]
          }
        });

        // Positive inference: the constructs carry their member unions and
        // scopedness
        const _scopedTyped: VectorIndexMetadata<TListing, true> = scopedIdx;
        const _unscopedTyped: VectorIndexMetadata<TFaq, false> = unscopedIdx;
        void _scopedTyped;
        void _unscopedTyped;

        // @ts-expect-error: a scoped index search takes the scope id first
        await scopedIdx.search("just a query");

        // @ts-expect-error: an unscoped index search takes no scope id
        await unscopedIdx.search("scope-id", "query");

        TypeTable.vectorIndexes({
          // @ts-expect-error: vectorAttribute duplicated by dupB
          dupA: {
            ...base,
            name: "dup-a",
            vectorAttribute: "__dyna_vector",
            members: [() => TListing]
          },
          // @ts-expect-error: vectorAttribute duplicated by dupA
          dupB: {
            ...base,
            name: "dup-b",
            vectorAttribute: "__dyna_vector",
            members: [() => TFaq]
          }
        });

        TypeTable.vectorIndexes({
          // @ts-expect-error: IndexName duplicated by sameNameB
          sameNameA: {
            ...base,
            name: "same-name",
            vectorAttribute: "__dyna_vector_a",
            members: [() => TListing]
          },
          // @ts-expect-error: IndexName duplicated by sameNameA
          sameNameB: {
            ...base,
            name: "same-name",
            vectorAttribute: "__dyna_vector_b",
            members: [() => TFaq]
          }
        });

        TypeTable.vectorIndexes({
          // @ts-expect-error: vectorAttribute is required
          missingAttribute: {
            ...base,
            name: "missing-attribute",
            members: [() => TListing]
          }
        });

        TypeTable.vectorIndexes({
          badPrefix: {
            ...base,
            name: "bad-prefix",
            // @ts-expect-error: vector attributes must use the reserved prefix
            vectorAttribute: "Embedding",
            members: [() => TListing]
          }
        });

        TypeTable.vectorIndexes({
          // @ts-expect-error: TPlain declares no @Searchable attribute
          nonSearchableMember: {
            ...base,
            name: "non-searchable-member",
            vectorAttribute: "__dyna_vector_plain",
            members: [() => TListing, () => TPlain]
          }
        });

        TypeTable.vectorIndexes({
          // @ts-expect-error: members is required on every index
          missingMembers: {
            ...base,
            name: "missing-members",
            vectorAttribute: "__dyna_vector_x"
          }
        });
      };

      expect(_typeChecks).toBeDefined();
    });

    describe("the one-owner rule", () => {
      it("rejects an entity claimed by two indexes, on both declarations", () => {
        const _typeChecks = (): void => {
          @Table({ name: "one-owner-table" })
          abstract class OwnerTable extends DynaRecordBase {
            @PartitionKeyAttribute({ alias: "PK" })
            public readonly pk: PartitionKey;

            @SortKeyAttribute({ alias: "SK" })
            public readonly sk: SortKey;
          }

          @Entity
          class OStore extends OwnerTable {
            declare readonly type: "OStore";
          }

          @Entity
          class OListing extends OwnerTable {
            declare readonly type: "OListing";

            @ForeignKeyAttribute(() => OStore, { alias: "StoreId" })
            public readonly storeId: ForeignKey<OStore>;

            @Searchable()
            @StringAttribute({ alias: "Description" })
            public readonly description: SearchableText;
          }

          @Entity
          class OFaq extends OwnerTable {
            declare readonly type: "OFaq";

            @Searchable()
            @StringAttribute({ alias: "Question" })
            public readonly question: SearchableText;
          }

          const base = { model: TitanModel, provider: testProvider };

          // An entity carries exactly one index's vector attribute, so two
          // indexes claiming it disagree about which vector its row holds.
          // Both declarations are at fault, so both are flagged
          OwnerTable.vectorIndexes({
            // @ts-expect-error: OListing is also claimed by indexB
            indexA: {
              ...base,
              name: "index-a",
              vectorAttribute: "__dyna_vector_a",
              members: [() => OListing]
            },
            // @ts-expect-error: OListing is also claimed by indexA
            indexB: {
              ...base,
              name: "index-b",
              vectorAttribute: "__dyna_vector_b",
              members: [() => OListing]
            }
          });

          // The overlap need not be the whole membership — one shared entity
          // among several is enough, and the innocent third index is clean
          OwnerTable.vectorIndexes({
            // @ts-expect-error: OFaq is also claimed by partialB
            partialA: {
              ...base,
              name: "partial-a",
              vectorAttribute: "__dyna_vector_pa",
              members: [() => OListing, () => OFaq]
            },
            // @ts-expect-error: OFaq is also claimed by partialA
            partialB: {
              ...base,
              name: "partial-b",
              vectorAttribute: "__dyna_vector_pb",
              members: [() => OFaq]
            }
          });

          // Three indexes, the overlap between the outer two: the middle one
          // must NOT be flagged
          OwnerTable.vectorIndexes({
            // @ts-expect-error: OListing is also claimed by thirdC
            thirdA: {
              ...base,
              name: "third-a",
              vectorAttribute: "__dyna_vector_ta",
              members: [() => OListing]
            },
            // @ts-expect-no-error: claims only OFaq, which nothing else claims
            thirdB: {
              ...base,
              name: "third-b",
              vectorAttribute: "__dyna_vector_tb",
              members: [() => OFaq]
            },
            // @ts-expect-error: OListing is also claimed by thirdA
            thirdC: {
              ...base,
              name: "third-c",
              vectorAttribute: "__dyna_vector_tc",
              members: [() => OListing]
            }
          });

          // Repeating an entity within ONE index's own members is not a
          // one-owner violation — the entity still has exactly one owner
          OwnerTable.vectorIndexes({
            // @ts-expect-no-error: a single owner, listed twice
            repeatedWithinOne: {
              ...base,
              name: "repeated-within-one",
              vectorAttribute: "__dyna_vector_r",
              members: [() => OListing, () => OListing]
            }
          });

          // Disjoint membership compiles, scoped and unscoped alike
          const { cleanA, cleanB } = OwnerTable.vectorIndexes({
            // @ts-expect-no-error: disjoint
            cleanA: {
              ...base,
              name: "clean-a",
              vectorAttribute: "__dyna_vector_ca",
              scopedBy: () => OStore,
              members: [() => OListing]
            },
            // @ts-expect-no-error: disjoint
            cleanB: {
              ...base,
              name: "clean-b",
              vectorAttribute: "__dyna_vector_cb",
              members: [() => OFaq]
            }
          });

          // ...and a clean declaration still infers its construct types,
          // proving the new check did not collapse the valid branch to an
          // error surface
          const _cleanATyped: VectorIndexMetadata<OListing, true> = cleanA;
          const _cleanBTyped: VectorIndexMetadata<OFaq, false> = cleanB;
          void _cleanATyped;
          void _cleanBTyped;
        };

        expect(_typeChecks).toBeDefined();
      });

      it("cannot be confused by an entity with no identity, because @Entity forbids one", () => {
        const _typeChecks = (): void => {
          @Table({ name: "anonymous-table" })
          abstract class AnonTable extends DynaRecordBase {
            @PartitionKeyAttribute({ alias: "PK" })
            public readonly pk: PartitionKey;

            @SortKeyAttribute({ alias: "SK" })
            public readonly sk: SortKey;
          }

          // The one-owner check compares each member's `type` literal, which
          // is an entity's only identity in a structural type system: two
          // entities with the same attribute shape and no discriminator are
          // genuinely the SAME type to the compiler, and reporting them as
          // colliding would block a correct declaration.
          //
          // That case cannot arise, because @Entity itself refuses a class
          // whose `type` widened to string. This is the assertion that makes
          // the one-owner check safe
          // @ts-expect-error: Entity must declare: declare readonly type: "ClassName"
          @Entity
          class Anonymous extends AnonTable {
            @Searchable()
            @StringAttribute({ alias: "Body" })
            public readonly body: SearchableText;
          }
          void Anonymous;
        };

        expect(_typeChecks).toBeDefined();
      });

      it("defers to the runtime backstop for members that carry no identity", () => {
        const _typeChecks = (): void => {
          @Table({ name: "undecorated-table" })
          abstract class UndecoratedTable extends DynaRecordBase {
            @PartitionKeyAttribute({ alias: "PK" })
            public readonly pk: PartitionKey;

            @SortKeyAttribute({ alias: "SK" })
            public readonly sk: SortKey;
          }

          // `members` accepts any entity class, so a class that skipped the
          // @Entity decorator can still reach the check. Two such classes are
          // indistinguishable to the compiler — the check must stay silent
          // rather than report them as colliding. Metadata initialization
          // compares resolved class names and needs no compile-time identity,
          // so nothing is lost: it still throws
          class UndecoratedOne extends UndecoratedTable {
            public readonly body: SearchableText;
          }

          class UndecoratedTwo extends UndecoratedTable {
            public readonly body: SearchableText;
          }

          const base = { model: TitanModel, provider: testProvider };

          UndecoratedTable.vectorIndexes({
            // @ts-expect-no-error: no identity to compare — left to runtime
            undecoratedA: {
              ...base,
              name: "undecorated-a",
              vectorAttribute: "__dyna_vector_u1",
              members: [() => UndecoratedOne]
            },
            // @ts-expect-no-error: no identity to compare — left to runtime
            undecoratedB: {
              ...base,
              name: "undecorated-b",
              vectorAttribute: "__dyna_vector_u2",
              members: [() => UndecoratedTwo]
            }
          });
        };

        expect(_typeChecks).toBeDefined();
      });
    });
    describe("the scope key", () => {
      it("requires a scopeKey naming a foreign key to the scope parent on every member with more than one, by property name and whatever the alias", () => {
        // Never executed: the closure exists so the declarations below are
        // type-checked without registering metadata
        const _typeChecks = (): void => {
          @Table({ name: "scope-key-table" })
          abstract class ScopeKeyTable extends DynaRecordBase {
            @PartitionKeyAttribute({ alias: "PK" })
            public readonly pk: PartitionKey;

            @SortKeyAttribute({ alias: "SK" })
            public readonly sk: SortKey;
          }

          @Entity
          class Store extends ScopeKeyTable {
            declare readonly type: "Store";
          }

          @Entity
          class Supplier extends ScopeKeyTable {
            declare readonly type: "Supplier";
          }

          @Entity
          class Product extends ScopeKeyTable {
            declare readonly type: "Product";

            @Searchable()
            @StringAttribute({ alias: "Description" })
            public readonly description: SearchableText;

            @ForeignKeyAttribute(() => Store, { alias: "StoreId" })
            public readonly storeId: ForeignKey<Store>;
          }

          // One foreign key to Store, under another property name
          @Entity
          class Review extends ScopeKeyTable {
            declare readonly type: "Review";

            @Searchable()
            @StringAttribute({ alias: "Body" })
            public readonly body: SearchableText;

            @ForeignKeyAttribute(() => Store, { alias: "StoreId" })
            public readonly shopId: ForeignKey<Store>;
          }

          // Two foreign keys to Store, beside a foreign key to another
          // entity, a polymorphic one that can name a Store, and a plain
          // attribute: only storeId and destinationStoreId are candidates
          @Entity
          class Transfer extends ScopeKeyTable {
            declare readonly type: "Transfer";

            @Searchable()
            @StringAttribute({ alias: "Note" })
            public readonly note: SearchableText;

            @SearchFilterable()
            @ForeignKeyAttribute(() => Store, { alias: "StoreId" })
            public readonly storeId: FilterableText<ForeignKey<Store>>;

            @SearchFilterable()
            @ForeignKeyAttribute(() => Store, { alias: "DestinationStoreId" })
            public readonly destinationStoreId: FilterableText<
              ForeignKey<Store>
            >;

            @ForeignKeyAttribute(() => Supplier, { alias: "SupplierId" })
            public readonly supplierId: ForeignKey<Supplier>;

            @ForeignKeyAttribute(() => [Store, Supplier], { alias: "OriginId" })
            public readonly originId: ForeignKey<Store | Supplier>;

            @TypeFieldAttribute({ foreignKey: "originId", alias: "OriginType" })
            public readonly originType: TypeField<Store | Supplier, "originId">;

            @StringAttribute({ alias: "Carrier" })
            public readonly carrier: string;
          }

          // Two foreign keys to Store, neither called storeId
          @Entity
          class Shipment extends ScopeKeyTable {
            declare readonly type: "Shipment";

            @Searchable()
            @StringAttribute({ alias: "Manifest" })
            public readonly manifest: SearchableText;

            @ForeignKeyAttribute(() => Store, { alias: "StoreId" })
            public readonly fromStoreId: ForeignKey<Store>;

            @ForeignKeyAttribute(() => Store, { alias: "ToStoreId" })
            public readonly toStoreId: ForeignKey<Store>;
          }

          // The same shapes with no aliases
          @Entity
          class Coupon extends ScopeKeyTable {
            declare readonly type: "Coupon";

            @Searchable()
            @StringAttribute()
            public readonly terms: SearchableText;

            @ForeignKeyAttribute(() => Store)
            public readonly storeId: ForeignKey<Store>;
          }

          @Entity
          class Restock extends ScopeKeyTable {
            declare readonly type: "Restock";

            @Searchable()
            @StringAttribute()
            public readonly reason: SearchableText;

            @ForeignKeyAttribute(() => Store)
            public readonly storeId: ForeignKey<Store>;

            @ForeignKeyAttribute(() => Store)
            public readonly destinationStoreId: ForeignKey<Store>;
          }

          const base = {
            model: TitanModel,
            provider: testProvider,
            vectorAttribute: "__dyna_vector",
            scopedBy: () => Store
          } as const;

          ScopeKeyTable.vectorIndexes({
            // @ts-expect-error: Transfer has two foreign keys to Store and no scopeKey names one
            missingScopeKey: {
              ...base,
              name: "missing-scope-key",
              members: [() => Product, () => Transfer]
            }
          });

          ScopeKeyTable.vectorIndexes({
            // @ts-expect-error: Shipment has two foreign keys to Store, and neither is storeId
            missingOnAMember: {
              ...base,
              name: "missing-on-a-member",
              scopeKey: "storeId",
              members: [() => Transfer, () => Shipment]
            }
          });

          ScopeKeyTable.vectorIndexes({
            // @ts-expect-error: Transfer declares no warehouseId
            undeclared: {
              ...base,
              name: "undeclared",
              scopeKey: "warehouseId",
              members: [() => Transfer]
            }
          });

          ScopeKeyTable.vectorIndexes({
            // @ts-expect-error: carrier is not a foreign key
            notAForeignKey: {
              ...base,
              name: "not-a-foreign-key",
              scopeKey: "carrier",
              members: [() => Transfer]
            }
          });

          ScopeKeyTable.vectorIndexes({
            // @ts-expect-error: supplierId is a foreign key to Supplier, not Store
            otherEntity: {
              ...base,
              name: "other-entity",
              scopeKey: "supplierId",
              members: [() => Transfer]
            }
          });

          ScopeKeyTable.vectorIndexes({
            // @ts-expect-error: a polymorphic foreign key never scopes an index
            polymorphic: {
              ...base,
              name: "polymorphic",
              scopeKey: "originId",
              members: [() => Transfer]
            }
          });

          ScopeKeyTable.vectorIndexes({
            // @ts-expect-error: scopeKey refines scopedBy, so it needs scopedBy
            unscoped: {
              model: TitanModel,
              provider: testProvider,
              vectorAttribute: "__dyna_vector",
              name: "unscoped",
              scopeKey: "storeId",
              members: [() => Product]
            }
          });

          // Valid with aliases: Transfer is scoped by storeId, and Product
          // and Review by their only foreign key to Store, whatever its name
          const { aliased } = ScopeKeyTable.vectorIndexes({
            // @ts-expect-no-error: storeId is one of Transfer's candidates
            aliased: {
              ...base,
              name: "aliased",
              scopeKey: "storeId",
              members: [() => Product, () => Review, () => Transfer]
            }
          });
          // The construct carries the scope key as its fourth type parameter
          const _aliasedTyped: VectorIndexMetadata<
            Product | Review | Transfer,
            true,
            Store,
            "storeId"
          > = aliased;
          void _aliasedTyped;

          ScopeKeyTable.vectorIndexes({
            // @ts-expect-no-error: the check is by property, so no aliases changes nothing
            unaliased: {
              ...base,
              name: "unaliased",
              scopeKey: "storeId",
              members: [() => Coupon, () => Restock]
            }
          });

          ScopeKeyTable.vectorIndexes({
            // @ts-expect-no-error: either candidate can be the scope key
            otherCandidate: {
              ...base,
              name: "other-candidate",
              scopeKey: "destinationStoreId",
              members: [() => Transfer, () => Restock]
            }
          });

          ScopeKeyTable.vectorIndexes({
            // @ts-expect-no-error: no member is ambiguous, so scopeKey changes nothing
            singleKeyMembers: {
              ...base,
              name: "single-key-members",
              scopeKey: "storeId",
              members: [() => Review]
            }
          });

          // A widened scopeKey cannot be checked here; metadata
          // initialization checks it instead
          const widened: string = "warehouseId";
          ScopeKeyTable.vectorIndexes({
            // @ts-expect-no-error: a widened scopeKey defers to the runtime backstop
            widenedScopeKey: {
              ...base,
              name: "widened-scope-key",
              scopeKey: widened,
              members: [() => Transfer, () => Shipment]
            }
          });

          // A scopeKey built by a conditional spread is optional: whether it
          // is set is known only at run time, so it defers to the backstop too
          const named = Math.random() > 0.5;
          ScopeKeyTable.vectorIndexes({
            // @ts-expect-no-error: an optional scopeKey defers to the runtime backstop
            optionalScopeKey: {
              ...base,
              name: "optional-scope-key",
              ...(named ? { scopeKey: "storeId" } : {}),
              members: [() => Transfer]
            }
          });

          ScopeKeyTable.vectorIndexes({
            // @ts-expect-error: a scopeKey written as undefined is unset, so an ambiguous member still needs one
            undefinedScopeKey: {
              ...base,
              name: "undefined-scope-key",
              scopeKey: undefined,
              members: [() => Transfer]
            }
          });

          // A scopeKey typed any is widened, so it defers to the backstop
          // like any other widened value
          const untyped: any = "storeId";
          ScopeKeyTable.vectorIndexes({
            // @ts-expect-no-error: a scopeKey typed any defers to the runtime backstop
            anyScopeKey: {
              ...base,
              name: "any-scope-key",
              scopeKey: untyped,
              members: [() => Transfer]
            }
          });

          ScopeKeyTable.vectorIndexes({
            // @ts-expect-no-error: a scopeKey written as undefined is fine when no member is ambiguous
            undefinedScopeKeySingleMembers: {
              ...base,
              name: "undefined-scope-key-single",
              scopeKey: undefined,
              members: [() => Review]
            }
          });
        };

        expect(_typeChecks).toBeDefined();
      });
    });
  });

  describe("definition time", () => {
    it("registers a table's indexes in one call and returns constructs keyed as declared", async () => {
      expect.assertions(4);
      const modules = await loadFresh();

      const { listingIndex, supportIndex } = buildDisjointFixture(modules);

      expect(listingIndex.name).toBe("listing-index");
      expect(listingIndex.vectorAttribute).toBe("__dyna_vector");
      expect(supportIndex.name).toBe("support-index");
      expect(supportIndex.vectorAttribute).toBe("__dyna_vector_support");
    });

    it("throws when declaring vector indexes on a class that is not a table class", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const { Entity, TitanTextEmbedV2 } = modules;
      const { FreshTable, Listing } = buildDisjointFixture(modules);

      @Entity
      class Widget extends FreshTable {
        declare readonly type: "Widget";
      }

      expect(() =>
        Widget.vectorIndexes({
          invalidIndex: {
            name: "invalid-index",
            vectorAttribute: "__dyna_vector",
            model: TitanTextEmbedV2,
            provider: testProvider,
            members: [() => Listing]
          }
        })
      ).toThrow(
        "vectorIndexes can only be defined on a table class decorated with @Table. Widget is not a registered table"
      );
    });

    it("throws on a second vectorIndexes call for the same table", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const { FreshTable, Store, Listing } = buildDisjointFixture(modules);
      const { TitanTextEmbedV2 } = modules;

      expect(() =>
        FreshTable.vectorIndexes({
          stragglerIndex: {
            name: "straggler-index",
            vectorAttribute: "__dyna_vector_straggler",
            model: TitanTextEmbedV2,
            provider: testProvider,
            scopedBy: () => Store,
            members: [() => Listing]
          }
        })
      ).toThrow(
        "vectorIndexes was already called for table FreshTable. A table declares all of its vector indexes in one vectorIndexes call — merge the declarations into that call"
      );
    });

    it("throws when the call declares no indexes", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const {
        default: DynaRecord,
        Table,
        PartitionKeyAttribute,
        SortKeyAttribute
      } = modules;

      @Table({ name: "fresh-table" })
      abstract class FreshTable extends DynaRecord {
        @PartitionKeyAttribute({ alias: "PK" })
        public readonly pk: PartitionKey;

        @SortKeyAttribute({ alias: "SK" })
        public readonly sk: SortKey;
      }

      expect(() => FreshTable.vectorIndexes({})).toThrow(
        "vectorIndexes on table FreshTable declares no indexes. Declare at least one index, or remove the call"
      );
    });

    it("throws when two indexes declare the same vectorAttribute", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const {
        default: DynaRecord,
        Table,
        Entity,
        PartitionKeyAttribute,
        SortKeyAttribute,
        StringAttribute,
        ForeignKeyAttribute,
        Searchable,
        TitanTextEmbedV2
      } = modules;

      @Table({ name: "fresh-table" })
      abstract class FreshTable extends DynaRecord {
        @PartitionKeyAttribute({ alias: "PK" })
        public readonly pk: PartitionKey;

        @SortKeyAttribute({ alias: "SK" })
        public readonly sk: SortKey;
      }

      @Entity
      class Store extends FreshTable {
        declare readonly type: "Store";
      }

      @Entity
      class Listing extends FreshTable {
        declare readonly type: "Listing";

        @ForeignKeyAttribute(() => Store, { alias: "StoreId" })
        public readonly storeId: ForeignKey<Store>;

        @Searchable()
        @StringAttribute({ alias: "Description" })
        public readonly description: SearchableText;
      }

      expect(() =>
        FreshTable.vectorIndexes({
          // @ts-expect-error: duplicate vectorAttribute; this exercises the runtime backstop
          indexA: {
            name: "index-a",
            vectorAttribute: "__dyna_vector",
            model: TitanTextEmbedV2,
            provider: testProvider,
            scopedBy: () => Store,
            members: [() => Listing]
          },
          // @ts-expect-error: duplicate vectorAttribute; this exercises the runtime backstop
          indexB: {
            name: "index-b",
            vectorAttribute: "__dyna_vector",
            model: TitanTextEmbedV2,
            provider: testProvider,
            scopedBy: () => Store,
            members: [() => Listing]
          }
        })
      ).toThrow(
        "Vector indexes indexA and indexB on table FreshTable both declare vectorAttribute __dyna_vector. The vector attribute is an index's physical membership surface — give each index its own"
      );
    });

    it("throws when two indexes declare the same IndexName", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const {
        default: DynaRecord,
        Table,
        Entity,
        PartitionKeyAttribute,
        SortKeyAttribute,
        StringAttribute,
        ForeignKeyAttribute,
        Searchable,
        TitanTextEmbedV2
      } = modules;

      @Table({ name: "fresh-table" })
      abstract class FreshTable extends DynaRecord {
        @PartitionKeyAttribute({ alias: "PK" })
        public readonly pk: PartitionKey;

        @SortKeyAttribute({ alias: "SK" })
        public readonly sk: SortKey;
      }

      @Entity
      class Store extends FreshTable {
        declare readonly type: "Store";
      }

      @Entity
      class Listing extends FreshTable {
        declare readonly type: "Listing";

        @ForeignKeyAttribute(() => Store, { alias: "StoreId" })
        public readonly storeId: ForeignKey<Store>;

        @Searchable()
        @StringAttribute({ alias: "Description" })
        public readonly description: SearchableText;
      }

      expect(() =>
        FreshTable.vectorIndexes({
          // @ts-expect-error: duplicate IndexName; this exercises the runtime backstop
          indexA: {
            name: "same-index-name",
            vectorAttribute: "__dyna_vector_a",
            model: TitanTextEmbedV2,
            provider: testProvider,
            scopedBy: () => Store,
            members: [() => Listing]
          },
          // @ts-expect-error: duplicate IndexName; this exercises the runtime backstop
          indexB: {
            name: "same-index-name",
            vectorAttribute: "__dyna_vector_b",
            model: TitanTextEmbedV2,
            provider: testProvider,
            scopedBy: () => Store,
            members: [() => Listing]
          }
        })
      ).toThrow(
        "Vector indexes indexA and indexB on table FreshTable both declare the IndexName same-index-name. Give each index its own name"
      );
    });

    it("throws when a vectorAttribute does not use the reserved prefix", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const {
        default: DynaRecord,
        Table,
        PartitionKeyAttribute,
        SortKeyAttribute,
        TitanTextEmbedV2
      } = modules;

      @Table({ name: "fresh-table" })
      abstract class FreshTable extends DynaRecord {
        @PartitionKeyAttribute({ alias: "PK" })
        public readonly pk: PartitionKey;

        @SortKeyAttribute({ alias: "SK" })
        public readonly sk: SortKey;
      }

      expect(() =>
        FreshTable.vectorIndexes({
          badIndex: {
            name: "bad-index",
            // @ts-expect-error: vector attributes must use the reserved prefix; this exercises the runtime backstop
            vectorAttribute: "Embedding",
            model: TitanTextEmbedV2,
            provider: testProvider,
            members: []
          }
        })
      ).toThrow(
        "Vector index bad-index declares vectorAttribute Embedding. A vector attribute must be __dyna_vector or start with __dyna_vector_"
      );
    });

    it("allows a scoped and an unscoped index to coexist with disjoint members", async () => {
      expect.assertions(3);
      const modules = await loadFresh();
      const {
        default: DynaRecord,
        Table,
        Entity,
        PartitionKeyAttribute,
        SortKeyAttribute,
        StringAttribute,
        ForeignKeyAttribute,
        Searchable,
        TitanTextEmbedV2
      } = modules;

      @Table({ name: "fresh-table" })
      abstract class FreshTable extends DynaRecord {
        @PartitionKeyAttribute({ alias: "PK" })
        public readonly pk: PartitionKey;

        @SortKeyAttribute({ alias: "SK" })
        public readonly sk: SortKey;
      }

      @Entity
      class Store extends FreshTable {
        declare readonly type: "Store";
      }

      @Entity
      class Listing extends FreshTable {
        declare readonly type: "Listing";

        @ForeignKeyAttribute(() => Store, { alias: "StoreId" })
        public readonly storeId: ForeignKey<Store>;

        @Searchable()
        @StringAttribute({ alias: "Description" })
        public readonly description: SearchableText;
      }

      @Entity
      class Faq extends FreshTable {
        declare readonly type: "Faq";

        @Searchable()
        @StringAttribute({ alias: "Question" })
        public readonly question: SearchableText;
      }

      const { scopedIndex, unscopedIndex } = FreshTable.vectorIndexes({
        scopedIndex: {
          name: "scoped-index",
          vectorAttribute: "__dyna_vector",
          model: TitanTextEmbedV2,
          provider: testProvider,
          scopedBy: () => Store,
          members: [() => Listing]
        },
        unscopedIndex: {
          name: "unscoped-index",
          vectorAttribute: "__dyna_vector_faq",
          model: TitanTextEmbedV2,
          provider: testProvider,
          members: [() => Faq]
        }
      });

      expect(() => FreshTable.metadata()).not.toThrow();
      expect(scopedIndex.memberEntities).toStrictEqual(["Listing"]);
      expect(unscopedIndex.memberEntities).toStrictEqual(["Faq"]);
    });

    it("throws on unknown options, so a plain-JS caller is not silently ignored", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const {
        default: DynaRecord,
        Table,
        Entity,
        PartitionKeyAttribute,
        SortKeyAttribute,
        StringAttribute,
        Searchable,
        TitanTextEmbedV2
      } = modules;

      @Table({ name: "fresh-table" })
      abstract class FreshTable extends DynaRecord {
        @PartitionKeyAttribute({ alias: "PK" })
        public readonly pk: PartitionKey;

        @SortKeyAttribute({ alias: "SK" })
        public readonly sk: SortKey;
      }

      @Entity
      class Note extends FreshTable {
        declare readonly type: "Note";

        @Searchable()
        @StringAttribute({ alias: "Text" })
        public readonly text: SearchableText;
      }

      // Embedding settings belong on the model descriptor. Set on the index
      // they are meaningless — before this backstop the caller silently got
      // the model's COSINE/1024 instead of what they asked for
      expect(() =>
        FreshTable.vectorIndexes({
          freshIndex: {
            name: "fresh-index",
            vectorAttribute: "__dyna_vector",
            model: TitanTextEmbedV2,
            provider: testProvider,
            members: [() => Note],
            distanceFunction: "EUCLIDEAN",
            dimensions: 512
          }
        } as never)
      ).toThrow(
        "Vector index fresh-index declares unknown options (distanceFunction, dimensions). Valid options are name, vectorAttribute, model, provider, scopedBy, scopeKey, members — embedding settings such as dimensions and distance function belong on the model descriptor"
      );
    });

    it("throws when an index declares scopeKey without scopedBy", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const {
        default: DynaRecord,
        Table,
        Entity,
        PartitionKeyAttribute,
        SortKeyAttribute,
        StringAttribute,
        Searchable,
        TitanTextEmbedV2
      } = modules;

      @Table({ name: "fresh-table" })
      abstract class FreshTable extends DynaRecord {
        @PartitionKeyAttribute({ alias: "PK" })
        public readonly pk: PartitionKey;

        @SortKeyAttribute({ alias: "SK" })
        public readonly sk: SortKey;
      }

      @Entity
      class Product extends FreshTable {
        declare readonly type: "Product";

        @Searchable()
        @StringAttribute({ alias: "Description" })
        public readonly description: SearchableText;
      }

      expect(() =>
        FreshTable.vectorIndexes({
          // @ts-expect-error: scopeKey refines scopedBy; this exercises the runtime backstop
          productIndex: {
            name: "product-index",
            vectorAttribute: "__dyna_vector",
            model: TitanTextEmbedV2,
            provider: testProvider,
            scopeKey: "storeId",
            members: [() => Product]
          }
        })
      ).toThrow(
        'Vector index product-index declares scopeKey "storeId" but no scopedBy. scopeKey names which foreign key to the scope parent scopes the index, so it needs scopedBy'
      );
    });

    it("throws when an index declares no members", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const {
        default: DynaRecord,
        Table,
        Entity,
        PartitionKeyAttribute,
        SortKeyAttribute,
        TitanTextEmbedV2
      } = modules;

      @Table({ name: "fresh-table" })
      abstract class FreshTable extends DynaRecord {
        @PartitionKeyAttribute({ alias: "PK" })
        public readonly pk: PartitionKey;

        @SortKeyAttribute({ alias: "SK" })
        public readonly sk: SortKey;
      }

      @Entity
      class Store extends FreshTable {
        declare readonly type: "Store";
      }

      expect(() =>
        FreshTable.vectorIndexes({
          // @ts-expect-error: members is required on every index; this exercises the runtime backstop
          memberlessIndex: {
            name: "memberless-index",
            vectorAttribute: "__dyna_vector",
            model: TitanTextEmbedV2,
            provider: testProvider,
            scopedBy: () => Store
          }
        })
      ).toThrow(
        "Vector index memberless-index declares no members. An index's members list is its complete membership — list every searchable entity the index owns"
      );
    });
  });

  describe("metadata initialization", () => {
    it("resolves disjoint membership and assigns each searchable entity its owning index", async () => {
      expect.assertions(4);
      const modules = await loadFresh();
      const { Metadata } = modules;
      const { FreshTable, listingIndex, supportIndex } =
        buildDisjointFixture(modules);

      FreshTable.metadata();

      expect(listingIndex.memberEntities).toStrictEqual(["Listing"]);
      expect(supportIndex.memberEntities).toStrictEqual(["SupportArticle"]);
      expect(Metadata.getOwningVectorIndex("Listing")).toBe(listingIndex);
      expect(Metadata.getOwningVectorIndex("SupportArticle")).toBe(
        supportIndex
      );
    });

    it("allows indexes on one table to declare different embedding configs", async () => {
      expect.assertions(2);
      const modules = await loadFresh();
      const { FreshTable, listingIndex, supportIndex } =
        buildDisjointFixture(modules);

      FreshTable.metadata();

      expect(listingIndex.model.dimensions).toBe(1024);
      expect(supportIndex.model.dimensions).toBe(512);
    });

    it("includes the vectorAttribute in each index's fingerprint", async () => {
      expect.assertions(2);
      const modules = await loadFresh();
      const { FreshTable, listingIndex, supportIndex } =
        buildDisjointFixture(modules);

      FreshTable.metadata();

      expect(listingIndex.fingerprint).toBe(
        fingerprintOf(
          "hash=StoreId;filters=type;dimensions=1024;distance=COSINE;vectorAttribute=__dyna_vector"
        )
      );
      expect(supportIndex.fingerprint).toBe(
        fingerprintOf(
          "hash=StoreId;filters=type;dimensions=512;distance=COSINE;vectorAttribute=__dyna_vector_support"
        )
      );
    });

    it("throws when a searchable entity is a member of no index, naming the candidates", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const {
        default: DynaRecord,
        Table,
        Entity,
        PartitionKeyAttribute,
        SortKeyAttribute,
        StringAttribute,
        ForeignKeyAttribute,
        Searchable,
        TitanTextEmbedV2
      } = modules;

      @Table({ name: "fresh-table" })
      abstract class FreshTable extends DynaRecord {
        @PartitionKeyAttribute({ alias: "PK" })
        public readonly pk: PartitionKey;

        @SortKeyAttribute({ alias: "SK" })
        public readonly sk: SortKey;
      }

      @Entity
      class Store extends FreshTable {
        declare readonly type: "Store";
      }

      @Entity
      class Listing extends FreshTable {
        declare readonly type: "Listing";

        @ForeignKeyAttribute(() => Store, { alias: "StoreId" })
        public readonly storeId: ForeignKey<Store>;

        @Searchable()
        @StringAttribute({ alias: "Description" })
        public readonly description: SearchableText;
      }

      @Entity
      class Orphan extends FreshTable {
        declare readonly type: "Orphan";

        @ForeignKeyAttribute(() => Store, { alias: "StoreId" })
        public readonly storeId: ForeignKey<Store>;

        @Searchable()
        @StringAttribute({ alias: "Notes" })
        public readonly notes: SearchableText;
      }
      void Orphan;

      FreshTable.vectorIndexes({
        listingIndex: {
          name: "listing-index",
          vectorAttribute: "__dyna_vector",
          model: TitanTextEmbedV2,
          provider: testProvider,
          scopedBy: () => Store,
          members: [() => Listing]
        }
      });

      expect(() => FreshTable.metadata()).toThrow(
        "Entity Orphan is searchable but is not a member of any vector index on table FreshTable (listing-index). Add () => Orphan to the members list of the index that should own it"
      );
    });

    it("throws when an entity is a member of multiple indexes", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const {
        default: DynaRecord,
        Table,
        Entity,
        PartitionKeyAttribute,
        SortKeyAttribute,
        StringAttribute,
        ForeignKeyAttribute,
        Searchable,
        TitanTextEmbedV2
      } = modules;

      @Table({ name: "fresh-table" })
      abstract class FreshTable extends DynaRecord {
        @PartitionKeyAttribute({ alias: "PK" })
        public readonly pk: PartitionKey;

        @SortKeyAttribute({ alias: "SK" })
        public readonly sk: SortKey;
      }

      @Entity
      class Store extends FreshTable {
        declare readonly type: "Store";
      }

      @Entity
      class Listing extends FreshTable {
        declare readonly type: "Listing";

        @ForeignKeyAttribute(() => Store, { alias: "StoreId" })
        public readonly storeId: ForeignKey<Store>;

        @Searchable()
        @StringAttribute({ alias: "Description" })
        public readonly description: SearchableText;
      }

      // Both layers catch this. The directives below ARE the compile-time
      // assertion — TypeScript reports an unused one as an error — and the
      // throw asserted at the end of the test is the runtime backstop, which
      // is what a plain-JS caller reaches
      FreshTable.vectorIndexes({
        // @ts-expect-error: Listing is also claimed by indexB
        indexA: {
          name: "index-a",
          vectorAttribute: "__dyna_vector_a",
          model: TitanTextEmbedV2,
          provider: testProvider,
          scopedBy: () => Store,
          members: [() => Listing]
        },
        // @ts-expect-error: Listing is also claimed by indexA
        indexB: {
          name: "index-b",
          vectorAttribute: "__dyna_vector_b",
          model: TitanTextEmbedV2,
          provider: testProvider,
          scopedBy: () => Store,
          members: [() => Listing]
        }
      });

      expect(() => FreshTable.metadata()).toThrow(
        "Entity Listing is a member of multiple vector indexes (index-a, index-b) on table FreshTable. Multi-index membership is not currently supported — each searchable entity belongs to exactly one index; remove it from all but one members list"
      );
    });

    it("throws when a listed member is not a searchable entity of the table", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const {
        default: DynaRecord,
        Table,
        Entity,
        PartitionKeyAttribute,
        SortKeyAttribute,
        StringAttribute,
        ForeignKeyAttribute,
        Searchable,
        TitanTextEmbedV2
      } = modules;

      @Table({ name: "fresh-table" })
      abstract class FreshTable extends DynaRecord {
        @PartitionKeyAttribute({ alias: "PK" })
        public readonly pk: PartitionKey;

        @SortKeyAttribute({ alias: "SK" })
        public readonly sk: SortKey;
      }

      @Entity
      class Store extends FreshTable {
        declare readonly type: "Store";
      }

      @Entity
      class Listing extends FreshTable {
        declare readonly type: "Listing";

        @ForeignKeyAttribute(() => Store, { alias: "StoreId" })
        public readonly storeId: ForeignKey<Store>;

        @Searchable()
        @StringAttribute({ alias: "Description" })
        public readonly description: SearchableText;
      }

      @Entity
      class PlainNote extends FreshTable {
        declare readonly type: "PlainNote";

        @ForeignKeyAttribute(() => Store, { alias: "StoreId" })
        public readonly storeId: ForeignKey<Store>;

        @StringAttribute({ alias: "Body" })
        public readonly body: string;
      }

      FreshTable.vectorIndexes({
        // @ts-expect-error: PlainNote has no @Searchable attribute; this exercises the runtime backstop
        listingIndex: {
          name: "listing-index",
          vectorAttribute: "__dyna_vector",
          model: TitanTextEmbedV2,
          provider: testProvider,
          scopedBy: () => Store,
          members: [() => Listing, () => PlainNote]
        }
      });

      expect(() => FreshTable.metadata()).toThrow(
        "Entity PlainNote is listed in the members of vector index listing-index but is not a searchable entity of table FreshTable. Members must be entities of the index's table that declare a @Searchable attribute"
      );
    });

    it("throws when an entity attribute name or alias uses the reserved prefix", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const {
        default: DynaRecord,
        Table,
        Entity,
        PartitionKeyAttribute,
        SortKeyAttribute,
        StringAttribute,
        ForeignKeyAttribute,
        Searchable,
        TitanTextEmbedV2
      } = modules;

      @Table({ name: "fresh-table" })
      abstract class FreshTable extends DynaRecord {
        @PartitionKeyAttribute({ alias: "PK" })
        public readonly pk: PartitionKey;

        @SortKeyAttribute({ alias: "SK" })
        public readonly sk: SortKey;
      }

      @Entity
      class Store extends FreshTable {
        declare readonly type: "Store";
      }

      @Entity
      class Listing extends FreshTable {
        declare readonly type: "Listing";

        @ForeignKeyAttribute(() => Store, { alias: "StoreId" })
        public readonly storeId: ForeignKey<Store>;

        @Searchable()
        @StringAttribute({ alias: "Description" })
        public readonly description: SearchableText;

        @StringAttribute({ alias: "__dyna_vector_custom" })
        public readonly sneaky: string;
      }

      FreshTable.vectorIndexes({
        listingIndex: {
          name: "listing-index",
          vectorAttribute: "__dyna_vector",
          model: TitanTextEmbedV2,
          provider: testProvider,
          scopedBy: () => Store,
          members: [() => Listing]
        }
      });

      expect(() => FreshTable.metadata()).toThrow(
        "Attribute Listing.sneaky uses __dyna_vector_custom, which starts with __dyna_vector — that prefix is reserved for library-managed vector attributes"
      );
    });

    it("throws when an attribute's property NAME uses the reserved prefix", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const {
        default: DynaRecord,
        Table,
        Entity,
        PartitionKeyAttribute,
        SortKeyAttribute,
        StringAttribute,
        ForeignKeyAttribute,
        Searchable,
        TitanTextEmbedV2
      } = modules;

      @Table({ name: "fresh-table" })
      abstract class FreshTable extends DynaRecord {
        @PartitionKeyAttribute({ alias: "PK" })
        public readonly pk: PartitionKey;

        @SortKeyAttribute({ alias: "SK" })
        public readonly sk: SortKey;
      }

      @Entity
      class Store extends FreshTable {
        declare readonly type: "Store";
      }

      @Entity
      class Listing extends FreshTable {
        declare readonly type: "Listing";

        @ForeignKeyAttribute(() => Store, { alias: "StoreId" })
        public readonly storeId: ForeignKey<Store>;

        @Searchable()
        @StringAttribute({ alias: "Description" })
        public readonly description: SearchableText;

        // The alias is innocuous; the property name is what collides
        @StringAttribute({ alias: "Fine" })
        public readonly __dyna_vector_sneaky: string;
      }

      FreshTable.vectorIndexes({
        listingIndex: {
          name: "listing-index",
          vectorAttribute: "__dyna_vector",
          model: TitanTextEmbedV2,
          provider: testProvider,
          scopedBy: () => Store,
          members: [() => Listing]
        }
      });

      expect(() => FreshTable.metadata()).toThrow(
        "Attribute Listing.__dyna_vector_sneaky uses __dyna_vector_sneaky, which starts with __dyna_vector — that prefix is reserved for library-managed vector attributes"
      );
    });

    it("reserves the prefix on tables that declare no vector indexes at all", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const {
        default: DynaRecord,
        Table,
        Entity,
        PartitionKeyAttribute,
        SortKeyAttribute,
        StringAttribute
      } = modules;

      // No vectorIndexes call, no searchable attribute — the prefix is still
      // reserved, so adopting vector search later can never collide
      @Table({ name: "fresh-table" })
      abstract class FreshTable extends DynaRecord {
        @PartitionKeyAttribute({ alias: "PK" })
        public readonly pk: PartitionKey;

        @SortKeyAttribute({ alias: "SK" })
        public readonly sk: SortKey;
      }

      @Entity
      class Plain extends FreshTable {
        declare readonly type: "Plain";

        @StringAttribute({ alias: "__dyna_vector_future" })
        public readonly squatter: string;
      }
      void Plain;

      expect(() => FreshTable.metadata()).toThrow(
        "Attribute Plain.squatter uses __dyna_vector_future, which starts with __dyna_vector — that prefix is reserved for library-managed vector attributes"
      );
    });

    it("still throws when a member has no foreign key referencing the scope parent", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const {
        default: DynaRecord,
        Table,
        Entity,
        PartitionKeyAttribute,
        SortKeyAttribute,
        StringAttribute,
        Searchable,
        TitanTextEmbedV2
      } = modules;

      @Table({ name: "fresh-table" })
      abstract class FreshTable extends DynaRecord {
        @PartitionKeyAttribute({ alias: "PK" })
        public readonly pk: PartitionKey;

        @SortKeyAttribute({ alias: "SK" })
        public readonly sk: SortKey;
      }

      @Entity
      class Store extends FreshTable {
        declare readonly type: "Store";
      }

      @Entity
      class Tag extends FreshTable {
        declare readonly type: "Tag";

        @Searchable()
        @StringAttribute({ alias: "Label" })
        public readonly label: SearchableText;
      }

      FreshTable.vectorIndexes({
        supportIndex: {
          name: "support-index",
          vectorAttribute: "__dyna_vector",
          model: TitanTextEmbedV2,
          provider: testProvider,
          scopedBy: () => Store,
          members: [() => Tag]
        }
      });

      expect(() => FreshTable.metadata()).toThrow(
        "Entity Tag is a member of vector index support-index but has no foreign key attribute referencing Store on its own record (HasAndBelongsToMany relationships store foreign keys on the join table). Add a @ForeignKeyAttribute referencing Store to Tag"
      );
    });

    it("throws when a member's only foreign key to the scope parent is polymorphic, since one scope value can name parents of different types", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const {
        default: DynaRecord,
        Table,
        Entity,
        PartitionKeyAttribute,
        SortKeyAttribute,
        StringAttribute,
        ForeignKeyAttribute,
        TypeFieldAttribute,
        Searchable,
        TitanTextEmbedV2
      } = modules;

      @Table({ name: "fresh-table" })
      abstract class FreshTable extends DynaRecord {
        @PartitionKeyAttribute({ alias: "PK" })
        public readonly pk: PartitionKey;

        @SortKeyAttribute({ alias: "SK" })
        public readonly sk: SortKey;
      }

      @Entity
      class Store extends FreshTable {
        declare readonly type: "Store";
      }

      @Entity
      class Listing extends FreshTable {
        declare readonly type: "Listing";
      }

      @Entity
      class Tag extends FreshTable {
        declare readonly type: "Tag";

        @Searchable()
        @StringAttribute({ alias: "Label" })
        public readonly label: SearchableText;

        @ForeignKeyAttribute(() => [Listing, Store])
        public readonly taggedId: ForeignKey<Listing | Store>;

        @TypeFieldAttribute({ foreignKey: "taggedId" })
        public readonly taggedType: TypeField<Listing | Store, "taggedId">;
      }

      FreshTable.vectorIndexes({
        supportIndex: {
          name: "support-index",
          vectorAttribute: "__dyna_vector",
          model: TitanTextEmbedV2,
          provider: testProvider,
          scopedBy: () => Store,
          members: [() => Tag]
        }
      });

      expect(() => FreshTable.metadata()).toThrow(
        "Entity Tag is a member of vector index support-index but has no foreign key attribute referencing Store on its own record (HasAndBelongsToMany relationships store foreign keys on the join table). Add a @ForeignKeyAttribute referencing Store to Tag"
      );
    });

    it("copies the declared members array so later caller mutation cannot rewrite membership", async () => {
      expect.assertions(3);
      const modules = await loadFresh();
      const {
        default: DynaRecord,
        Table,
        Entity,
        PartitionKeyAttribute,
        SortKeyAttribute,
        StringAttribute,
        Searchable,
        TitanTextEmbedV2
      } = modules;

      @Table({ name: "fresh-table" })
      abstract class FreshTable extends DynaRecord {
        @PartitionKeyAttribute({ alias: "PK" })
        public readonly pk: PartitionKey;

        @SortKeyAttribute({ alias: "SK" })
        public readonly sk: SortKey;
      }

      @Entity
      class Note extends FreshTable {
        declare readonly type: "Note";

        @Searchable()
        @StringAttribute({ alias: "Text" })
        public readonly text: SearchableText;
      }

      // The caller keeps a reference to the array they passed
      const declaredMembers = [() => Note];

      const { freshIndex } = FreshTable.vectorIndexes({
        freshIndex: {
          name: "fresh-index",
          vectorAttribute: "__dyna_vector",
          model: TitanTextEmbedV2,
          provider: testProvider,
          members: declaredMembers
        }
      });

      // Emptying it afterwards must not reach the index: membership was
      // validated at registration, and the construct holds its own copy
      declaredMembers.length = 0;

      expect(freshIndex.members).toHaveLength(1);
      expect(declaredMembers).toHaveLength(0);

      // Initialization still resolves the real membership
      FreshTable.metadata();
      expect(freshIndex.memberEntities).toEqual(["Note"]);
    });

    it("resolves a hierarchy: the scope parent is a member through its own parent pointer", async () => {
      expect.assertions(3);
      const modules = await loadFresh();
      const {
        default: DynaRecord,
        Table,
        Entity,
        PartitionKeyAttribute,
        SortKeyAttribute,
        StringAttribute,
        ForeignKeyAttribute,
        Searchable,
        TitanTextEmbedV2
      } = modules;

      @Table({ name: "fresh-table" })
      abstract class FreshTable extends DynaRecord {
        @PartitionKeyAttribute({ alias: "PK" })
        public readonly pk: PartitionKey;

        @SortKeyAttribute({ alias: "SK" })
        public readonly sk: SortKey;
      }

      // A tree. The foreign key is a genuine parent pointer to another row of
      // the same type — not a duplicate of the row's own id — so the scope
      // parent legitimately appears in its own index's membership
      @Entity
      class Folder extends FreshTable {
        declare readonly type: "Folder";

        @Searchable()
        @StringAttribute({ alias: "FolderName" })
        public readonly folderName: SearchableText;

        @ForeignKeyAttribute(() => Folder, { alias: "ParentId" })
        public readonly parentId: ForeignKey<Folder>;
      }

      @Entity
      class Document extends FreshTable {
        declare readonly type: "Document";

        @Searchable()
        @StringAttribute({ alias: "Body" })
        public readonly body: SearchableText;

        @ForeignKeyAttribute(() => Folder, { alias: "ParentId" })
        public readonly parentId: ForeignKey<Folder>;
      }

      const { treeIndex } = FreshTable.vectorIndexes({
        treeIndex: {
          name: "tree-index",
          vectorAttribute: "__dyna_vector",
          model: TitanTextEmbedV2,
          provider: testProvider,
          scopedBy: () => Folder,
          members: [() => Folder, () => Document]
        }
      });

      FreshTable.metadata();

      // Both members resolve, and the HASH is the shared parent pointer — so
      // one search returns the sub-folders and documents of a given folder
      expect(treeIndex.memberEntities).toEqual(["Document", "Folder"]);
      expect(treeIndex.hashAlias).toBe("ParentId");
      expect(treeIndex.inlineFilterAliases).toEqual(["type"]);
    });

    it("resolves an unscoped index's explicit membership without requiring a scoping foreign key", async () => {
      expect.assertions(3);
      const modules = await loadFresh();
      const {
        default: DynaRecord,
        Table,
        Entity,
        PartitionKeyAttribute,
        SortKeyAttribute,
        StringAttribute,
        Searchable,
        TitanTextEmbedV2,
        Metadata
      } = modules;

      @Table({ name: "fresh-table" })
      abstract class FreshTable extends DynaRecord {
        @PartitionKeyAttribute({ alias: "PK" })
        public readonly pk: PartitionKey;

        @SortKeyAttribute({ alias: "SK" })
        public readonly sk: SortKey;
      }

      @Entity
      class Article extends FreshTable {
        declare readonly type: "Article";

        @Searchable()
        @StringAttribute({ alias: "Body" })
        public readonly body: SearchableText;
      }

      @Entity
      class Note extends FreshTable {
        declare readonly type: "Note";

        @Searchable()
        @StringAttribute({ alias: "Text" })
        public readonly text: SearchableText;
      }

      const { unscopedIndex } = FreshTable.vectorIndexes({
        unscopedIndex: {
          name: "unscoped-index",
          vectorAttribute: "__dyna_vector",
          model: TitanTextEmbedV2,
          provider: testProvider,
          members: [() => Article, () => Note]
        }
      });

      FreshTable.metadata();

      expect(unscopedIndex.memberEntities).toStrictEqual(["Article", "Note"]);
      expect(Metadata.getOwningVectorIndex("Article")).toBe(unscopedIndex);
      expect(Metadata.getOwningVectorIndex("Note")).toBe(unscopedIndex);
    });
  });
});
