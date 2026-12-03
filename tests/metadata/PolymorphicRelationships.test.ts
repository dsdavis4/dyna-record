/* eslint-disable @typescript-eslint/no-unused-vars */
import type {
  TypeField,
  ForeignKey,
  PartitionKey,
  SortKey
} from "../../src/index.js";

/**
 * Loads a fresh module registry so each scenario gets its own MetadataStorage
 * instance — a cached initialization error would otherwise poison every other
 * test in the file
 */
const loadFresh = async () => {
  vi.resetModules();
  const dynaRecord = await import("../../index.js");
  const metadata = await import("../../src/metadata/index.js");
  return {
    ...dynaRecord,
    Metadata: metadata.default,
    OwnedByRelationship: metadata.OwnedByRelationship,
    PolymorphicOwnedByRelationship: metadata.PolymorphicOwnedByRelationship
  };
};

type FreshModules = Awaited<ReturnType<typeof loadFresh>>;

const freshTable = (modules: FreshModules) => {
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

  return FreshTable;
};

describe("polymorphic relationship setup validation", () => {
  describe("the type field", () => {
    const noTypeField = (key: string) =>
      new Error(
        `Sticker.${key} references several entities but has no type field: declare the property that records which one it references with @TypeFieldAttribute({ foreignKey: "${key}" })`
      );

    it("throws when a polymorphic foreign key has no type field", async () => {
      expect.assertions(2);
      const modules = await loadFresh();
      const { Entity, ForeignKeyAttribute } = modules;
      const FreshTable = freshTable(modules);

      @Entity
      class Shop extends FreshTable {
        declare readonly type: "Shop";
      }

      @Entity
      class Kiosk extends FreshTable {
        declare readonly type: "Kiosk";
      }

      @Entity
      class Sticker extends FreshTable {
        declare readonly type: "Sticker";

        // @ts-expect-error: no type field is declared; this exercises the runtime backstop
        @ForeignKeyAttribute(() => [Shop, Kiosk])
        public readonly ownerId: ForeignKey<Shop | Kiosk>;
      }

      expect(() => FreshTable.metadata()).toThrow(noTypeField("ownerId"));
      // The failure is cached and rethrown on every later metadata access
      expect(() => FreshTable.metadata()).toThrow(noTypeField("ownerId"));
    });

    it("throws when the type field is declared as TypeField but not decorated, which the types cannot see", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const { Entity, ForeignKeyAttribute } = modules;
      const FreshTable = freshTable(modules);

      @Entity
      class Shop extends FreshTable {
        declare readonly type: "Shop";
      }

      @Entity
      class Kiosk extends FreshTable {
        declare readonly type: "Kiosk";
      }

      @Entity
      class Sticker extends FreshTable {
        declare readonly type: "Sticker";

        // @ts-expect-no-error: a property is declared as the type field, so the types pass
        @ForeignKeyAttribute(() => [Shop, Kiosk])
        public readonly ownerId: ForeignKey<Shop | Kiosk>;

        public readonly ownerType: TypeField<Shop | Kiosk, "ownerId">;
      }

      expect(() => FreshTable.metadata()).toThrow(noTypeField("ownerId"));
    });

    it("throws when only one of two polymorphic foreign keys has a type field", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const { Entity, ForeignKeyAttribute, TypeFieldAttribute } = modules;
      const FreshTable = freshTable(modules);

      @Entity
      class Shop extends FreshTable {
        declare readonly type: "Shop";
      }

      @Entity
      class Kiosk extends FreshTable {
        declare readonly type: "Kiosk";
      }

      @Entity
      class Sticker extends FreshTable {
        declare readonly type: "Sticker";

        @ForeignKeyAttribute(() => [Shop, Kiosk])
        public readonly ownerId: ForeignKey<Shop | Kiosk>;

        @TypeFieldAttribute({ foreignKey: "ownerId" })
        public readonly ownerType: TypeField<Shop | Kiosk, "ownerId">;

        // @ts-expect-error: sponsorId has no type field; this exercises the runtime backstop
        @ForeignKeyAttribute(() => [Shop, Kiosk])
        public readonly sponsorId: ForeignKey<Shop | Kiosk>;
      }

      expect(() => FreshTable.metadata()).toThrow(noTypeField("sponsorId"));
    });

    it("throws when two type fields name one foreign key", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const { Entity, ForeignKeyAttribute, TypeFieldAttribute } = modules;
      const FreshTable = freshTable(modules);

      @Entity
      class Shop extends FreshTable {
        declare readonly type: "Shop";
      }

      @Entity
      class Kiosk extends FreshTable {
        declare readonly type: "Kiosk";
      }

      @Entity
      class Sticker extends FreshTable {
        declare readonly type: "Sticker";

        @ForeignKeyAttribute(() => [Shop, Kiosk])
        public readonly ownerId: ForeignKey<Shop | Kiosk>;

        @TypeFieldAttribute({ foreignKey: "ownerId" })
        public readonly ownerType: TypeField<Shop | Kiosk, "ownerId">;

        // @ts-expect-no-error: each type field is valid on its own; only setup sees both
        @TypeFieldAttribute({ foreignKey: "ownerId" })
        public readonly ownerKind: TypeField<Shop | Kiosk, "ownerId">;
      }

      expect(() => FreshTable.metadata()).toThrow(
        new Error(
          "Sticker.ownerId has two type fields, Sticker.ownerType and Sticker.ownerKind: declare one"
        )
      );
    });

    it.each([
      ["names no property", "missingId", "attribute"],
      ["names a single-target foreign key", "shopId", "attribute"],
      ["names a string attribute", "name", "attribute"]
    ])(
      "throws when the type field's foreign key %s",
      async (_label, foreignKey) => {
        expect.assertions(1);
        const modules = await loadFresh();
        const {
          Entity,
          ForeignKeyAttribute,
          TypeFieldAttribute,
          StringAttribute
        } = modules;
        const FreshTable = freshTable(modules);

        @Entity
        class Shop extends FreshTable {
          declare readonly type: "Shop";
        }

        @Entity
        class Kiosk extends FreshTable {
          declare readonly type: "Kiosk";
        }

        @Entity
        class Sticker extends FreshTable {
          declare readonly type: "Sticker";

          @ForeignKeyAttribute(() => Shop)
          public readonly shopId: ForeignKey<Shop>;

          @StringAttribute()
          public readonly name: string;

          // @ts-expect-error: the option is a plain string; this exercises the runtime backstop
          @TypeFieldAttribute({ foreignKey })
          public readonly ownerType: TypeField<Shop | Kiosk, "ownerId">;
        }

        expect(() => FreshTable.metadata()).toThrow(
          new Error(
            `Sticker.ownerType is the type field of Sticker.${foreignKey}, but Sticker.${foreignKey} is not a polymorphic foreign key: name a foreign key declared with several targets`
          )
        );
      }
    );

    it("throws when the type field is a default field", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const { Entity, ForeignKeyAttribute, TypeFieldAttribute } = modules;
      const FreshTable = freshTable(modules);

      @Entity
      class Shop extends FreshTable {
        declare readonly type: "Shop";
      }

      @Entity
      class Kiosk extends FreshTable {
        declare readonly type: "Kiosk";
      }

      @Entity
      class Sticker extends FreshTable {
        declare readonly type: "Sticker";

        // @ts-expect-error: no property is declared as ownerId's type field; this exercises the runtime backstop
        @ForeignKeyAttribute(() => [Shop, Kiosk])
        public readonly ownerId: ForeignKey<Shop | Kiosk>;

        // @ts-expect-error: updatedAt is a Date; this exercises the runtime backstop
        @TypeFieldAttribute({ foreignKey: "ownerId" })
        // @ts-expect-error: redeclares a default field; this exercises the runtime backstop
        public readonly updatedAt: Date;
      }

      expect(() => FreshTable.metadata()).toThrow(
        new Error(
          "Sticker.updatedAt is the type field of Sticker.ownerId, but Sticker also uses 'updatedAt' for another attribute: the type field must be a property of its own"
        )
      );
    });

    it.each([
      ["listed above the type field decorator", "above"],
      ["listed below the type field decorator", "below"]
    ])(
      "throws when the type field is also another attribute, %s",
      async (_label, order) => {
        expect.assertions(1);
        const modules = await loadFresh();
        const {
          Entity,
          ForeignKeyAttribute,
          TypeFieldAttribute,
          StringAttribute
        } = modules;
        const FreshTable = freshTable(modules);

        @Entity
        class Shop extends FreshTable {
          declare readonly type: "Shop";
        }

        @Entity
        class Kiosk extends FreshTable {
          declare readonly type: "Kiosk";
        }

        if (order === "above") {
          @Entity
          class Sticker extends FreshTable {
            declare readonly type: "Sticker";

            @ForeignKeyAttribute(() => [Shop, Kiosk])
            public readonly ownerId: ForeignKey<Shop | Kiosk>;

            // @ts-expect-error: a string attribute decorator on a TypeField; this exercises the runtime backstop
            @StringAttribute()
            @TypeFieldAttribute({ foreignKey: "ownerId" })
            public readonly ownerType: TypeField<Shop | Kiosk, "ownerId">;
          }
        } else {
          @Entity
          class Sticker extends FreshTable {
            declare readonly type: "Sticker";

            @ForeignKeyAttribute(() => [Shop, Kiosk])
            public readonly ownerId: ForeignKey<Shop | Kiosk>;

            @TypeFieldAttribute({ foreignKey: "ownerId" })
            // @ts-expect-error: a string attribute decorator on a TypeField; this exercises the runtime backstop
            @StringAttribute()
            public readonly ownerType: TypeField<Shop | Kiosk, "ownerId">;
          }
        }

        expect(() => FreshTable.metadata()).toThrow(
          new Error(
            "Sticker.ownerType is the type field of Sticker.ownerId, but Sticker also uses 'ownerType' for another attribute: the type field must be a property of its own"
          )
        );
      }
    );

    it("throws when the type field is a relationship", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const {
        Entity,
        ForeignKeyAttribute,
        TypeFieldAttribute,
        BelongsTo,
        HasMany
      } = modules;
      const FreshTable = freshTable(modules);

      @Entity
      class Shop extends FreshTable {
        declare readonly type: "Shop";

        @HasMany(() => Sticker, { foreignKey: "ownerId" })
        public readonly stickers: Sticker[];
      }

      @Entity
      class Kiosk extends FreshTable {
        declare readonly type: "Kiosk";

        @HasMany(() => Sticker, { foreignKey: "ownerId" })
        public readonly stickers: Sticker[];
      }

      @Entity
      class Sticker extends FreshTable {
        declare readonly type: "Sticker";

        // @ts-expect-error: no property is declared as ownerId's type field; this exercises the runtime backstop
        @ForeignKeyAttribute(() => [Shop, Kiosk])
        public readonly ownerId: ForeignKey<Shop | Kiosk>;

        // @ts-expect-error: the relationship is not a TypeField; this exercises the runtime backstop
        @TypeFieldAttribute({ foreignKey: "ownerId" })
        @BelongsTo(() => [Shop, Kiosk], { foreignKey: "ownerId" })
        public readonly owner: Shop | Kiosk;
      }

      expect(() => FreshTable.metadata()).toThrow(
        new Error(
          "Sticker.owner is the type field of Sticker.ownerId, but Sticker.owner is a relationship: the type field must be a property of its own"
        )
      );
    });

    it("pairs a type field declared above its foreign key", async () => {
      expect.assertions(2);
      const modules = await loadFresh();
      const { Entity, ForeignKeyAttribute, TypeFieldAttribute, Metadata } =
        modules;
      const FreshTable = freshTable(modules);

      @Entity
      class Shop extends FreshTable {
        declare readonly type: "Shop";
      }

      @Entity
      class Kiosk extends FreshTable {
        declare readonly type: "Kiosk";
      }

      @Entity
      class Sticker extends FreshTable {
        declare readonly type: "Sticker";

        @TypeFieldAttribute({ foreignKey: "ownerId" })
        public readonly ownerType: TypeField<Shop | Kiosk, "ownerId">;

        @ForeignKeyAttribute(() => [Shop, Kiosk])
        public readonly ownerId: ForeignKey<Shop | Kiosk>;
      }

      expect(() => FreshTable.metadata()).not.toThrow();
      const attrs = Metadata.getEntityAttributes(Sticker.name);
      expect([attrs.ownerId.typeField, attrs.ownerType.typeFieldFor]).toEqual([
        "ownerType",
        "ownerId"
      ]);
    });
  });

  describe("targets", () => {
    it("throws when a polymorphic foreign key lists its own entity", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const { Entity, ForeignKeyAttribute, TypeFieldAttribute } = modules;
      const FreshTable = freshTable(modules);

      @Entity
      class Shop extends FreshTable {
        declare readonly type: "Shop";
      }

      @Entity
      class Sticker extends FreshTable {
        declare readonly type: "Sticker";

        @ForeignKeyAttribute(() => [Shop, Sticker])
        public readonly ownerId: ForeignKey<Shop | Sticker>;

        @TypeFieldAttribute({ foreignKey: "ownerId" })
        public readonly ownerType: TypeField<Shop | Sticker, "ownerId">;
      }

      expect(() => FreshTable.metadata()).toThrow(
        new Error(
          "Sticker.ownerId lists Sticker among its targets: a polymorphic foreign key cannot reference its own entity"
        )
      );
    });

    it("throws when a BelongsTo lists different targets than its foreign key", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const { Entity, ForeignKeyAttribute, TypeFieldAttribute, BelongsTo } =
        modules;
      const FreshTable = freshTable(modules);

      @Entity
      class Shop extends FreshTable {
        declare readonly type: "Shop";
      }

      @Entity
      class Kiosk extends FreshTable {
        declare readonly type: "Kiosk";
      }

      @Entity
      class Stall extends FreshTable {
        declare readonly type: "Stall";
      }

      @Entity
      class Sticker extends FreshTable {
        declare readonly type: "Sticker";

        @ForeignKeyAttribute(() => [Shop, Kiosk])
        public readonly ownerId: ForeignKey<Shop | Kiosk>;

        @TypeFieldAttribute({ foreignKey: "ownerId" })
        public readonly ownerType: TypeField<Shop | Kiosk, "ownerId">;

        // @ts-expect-error: Stall is not a target of ownerId; this exercises the runtime backstop
        @BelongsTo(() => [Shop, Stall], { foreignKey: "ownerId" })
        public readonly owner: Shop | Kiosk;
      }

      expect(() => FreshTable.metadata()).toThrow(
        new Error(
          "Sticker.owner lists Shop, Stall, but Sticker.ownerId references Shop, Kiosk: a BelongsTo must list exactly its foreign key's targets"
        )
      );
    });

    it("throws when a BelongsTo target declares no HasOne or HasMany back through the foreign key", async () => {
      expect.assertions(2);
      const modules = await loadFresh();
      const {
        Entity,
        ForeignKeyAttribute,
        TypeFieldAttribute,
        BelongsTo,
        HasMany
      } = modules;
      const FreshTable = freshTable(modules);

      @Entity
      class Shop extends FreshTable {
        declare readonly type: "Shop";

        @HasMany(() => Sticker, { foreignKey: "ownerId" })
        public readonly stickers: Sticker[];
      }

      // No relationship back, so a Sticker's link in a Kiosk has no shape
      @Entity
      class Kiosk extends FreshTable {
        declare readonly type: "Kiosk";
      }

      @Entity
      class Sticker extends FreshTable {
        declare readonly type: "Sticker";

        @ForeignKeyAttribute(() => [Shop, Kiosk])
        public readonly ownerId: ForeignKey<Shop | Kiosk>;

        @TypeFieldAttribute({ foreignKey: "ownerId" })
        public readonly ownerType: TypeField<Shop | Kiosk, "ownerId">;

        @BelongsTo(() => [Shop, Kiosk], { foreignKey: "ownerId" })
        public readonly owner: Shop | Kiosk;
      }

      const message =
        "Sticker.owner is a BelongsTo through Sticker.ownerId, which references Kiosk, but Kiosk declares no HasOne or HasMany through it, so its link could not be written: add one to Kiosk, or remove Kiosk from the targets";

      expect(() => FreshTable.metadata()).toThrow(new Error(message));
      // The failure is cached and rethrown on every later metadata access
      expect(() => FreshTable.metadata()).toThrow(new Error(message));
    });

    it("throws when a BelongsTo target's relationship back goes through another foreign key", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const {
        Entity,
        ForeignKeyAttribute,
        TypeFieldAttribute,
        BelongsTo,
        HasMany
      } = modules;
      const FreshTable = freshTable(modules);

      @Entity
      class Shop extends FreshTable {
        declare readonly type: "Shop";

        @HasMany(() => Sticker, { foreignKey: "ownerId" })
        public readonly stickers: Sticker[];
      }

      // Kiosk keeps the Stickers that feature it, not the ones it owns
      @Entity
      class Kiosk extends FreshTable {
        declare readonly type: "Kiosk";

        @HasMany(() => Sticker, {
          foreignKey: "featuredAtId",
          uniDirectional: true
        })
        public readonly featuredStickers: Sticker[];
      }

      @Entity
      class Sticker extends FreshTable {
        declare readonly type: "Sticker";

        @ForeignKeyAttribute(() => [Shop, Kiosk])
        public readonly ownerId: ForeignKey<Shop | Kiosk>;

        @TypeFieldAttribute({ foreignKey: "ownerId" })
        public readonly ownerType: TypeField<Shop | Kiosk, "ownerId">;

        @BelongsTo(() => [Shop, Kiosk], { foreignKey: "ownerId" })
        public readonly owner: Shop | Kiosk;

        @ForeignKeyAttribute(() => Kiosk)
        public readonly featuredAtId: ForeignKey<Kiosk>;
      }

      expect(() => FreshTable.metadata()).toThrow(
        new Error(
          "Sticker.owner is a BelongsTo through Sticker.ownerId, which references Kiosk, but Kiosk declares no HasOne or HasMany through it, so its link could not be written: add one to Kiosk, or remove Kiosk from the targets"
        )
      );
    });

    it("throws when a single-target BelongsTo names a polymorphic foreign key", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const { Entity, ForeignKeyAttribute, TypeFieldAttribute, BelongsTo } =
        modules;
      const FreshTable = freshTable(modules);

      @Entity
      class Shop extends FreshTable {
        declare readonly type: "Shop";
      }

      @Entity
      class Kiosk extends FreshTable {
        declare readonly type: "Kiosk";
      }

      @Entity
      class Sticker extends FreshTable {
        declare readonly type: "Sticker";

        @ForeignKeyAttribute(() => [Shop, Kiosk])
        public readonly ownerId: ForeignKey<Shop | Kiosk>;

        @TypeFieldAttribute({ foreignKey: "ownerId" })
        public readonly ownerType: TypeField<Shop | Kiosk, "ownerId">;

        // @ts-expect-error: a single class on a polymorphic foreign key; this exercises the runtime backstop
        @BelongsTo(() => Shop, { foreignKey: "ownerId" })
        public readonly owner: Shop | Kiosk;
      }

      expect(() => FreshTable.metadata()).toThrow(
        new Error(
          "Sticker.owner names one target, but Sticker.ownerId references Shop, Kiosk: list every one"
        )
      );
    });

    it("throws when a polymorphic BelongsTo names a single-target foreign key", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const { Entity, ForeignKeyAttribute, BelongsTo } = modules;
      const FreshTable = freshTable(modules);

      @Entity
      class Shop extends FreshTable {
        declare readonly type: "Shop";
      }

      @Entity
      class Kiosk extends FreshTable {
        declare readonly type: "Kiosk";
      }

      @Entity
      class Sticker extends FreshTable {
        declare readonly type: "Sticker";

        @ForeignKeyAttribute(() => Shop)
        public readonly shopId: ForeignKey<Shop>;

        // @ts-expect-error: shopId references only Shop; this exercises the runtime backstop
        @BelongsTo(() => [Shop, Kiosk], { foreignKey: "shopId" })
        public readonly shop: Shop;
      }

      expect(() => FreshTable.metadata()).toThrow(
        new Error(
          "Sticker.shop lists several targets, but Sticker.shopId is not a polymorphic foreign key"
        )
      );
    });
  });

  describe("parents", () => {
    it("throws when a parent named in the child's BelongsTo is uniDirectional", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const {
        Entity,
        ForeignKeyAttribute,
        TypeFieldAttribute,
        BelongsTo,
        HasMany
      } = modules;
      const FreshTable = freshTable(modules);

      @Entity
      class Shop extends FreshTable {
        declare readonly type: "Shop";

        @HasMany(() => Sticker, { foreignKey: "ownerId", uniDirectional: true })
        public readonly stickers: Sticker[];
      }

      @Entity
      class Kiosk extends FreshTable {
        declare readonly type: "Kiosk";
      }

      @Entity
      class Sticker extends FreshTable {
        declare readonly type: "Sticker";

        @ForeignKeyAttribute(() => [Shop, Kiosk])
        public readonly ownerId: ForeignKey<Shop | Kiosk>;

        @TypeFieldAttribute({ foreignKey: "ownerId" })
        public readonly ownerType: TypeField<Shop | Kiosk, "ownerId">;

        @BelongsTo(() => [Shop, Kiosk], { foreignKey: "ownerId" })
        public readonly owner: Shop | Kiosk;
      }

      expect(() => FreshTable.metadata()).toThrow(
        new Error(
          "Shop.stickers is a uniDirectional HasMany through Sticker.ownerId, but Sticker.owner is a BelongsTo through the same foreign key, which keeps a copy of every target in Sticker's partition: remove uniDirectional or the BelongsTo"
        )
      );
    });

    it("throws when a parent declares a HasOne but the child has no BelongsTo", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const { Entity, ForeignKeyAttribute, TypeFieldAttribute, HasOne } =
        modules;
      const FreshTable = freshTable(modules);

      @Entity
      class Shop extends FreshTable {
        declare readonly type: "Shop";

        @HasOne(() => Sticker, { foreignKey: "ownerId" })
        public readonly sticker?: Sticker;
      }

      @Entity
      class Kiosk extends FreshTable {
        declare readonly type: "Kiosk";
      }

      @Entity
      class Sticker extends FreshTable {
        declare readonly type: "Sticker";

        @ForeignKeyAttribute(() => [Shop, Kiosk])
        public readonly ownerId: ForeignKey<Shop | Kiosk>;

        @TypeFieldAttribute({ foreignKey: "ownerId" })
        public readonly ownerType: TypeField<Shop | Kiosk, "ownerId">;
      }

      expect(() => FreshTable.metadata()).toThrow(
        new Error(
          "Shop.sticker is a HasOne through Sticker.ownerId, but Sticker declares no BelongsTo through it, so nothing would write Shop's links: add the BelongsTo, or make the relationship a uniDirectional HasMany"
        )
      );
    });

    it("throws when a parent declares a two-way HasMany but the child has no BelongsTo", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const { Entity, ForeignKeyAttribute, TypeFieldAttribute, HasMany } =
        modules;
      const FreshTable = freshTable(modules);

      @Entity
      class Shop extends FreshTable {
        declare readonly type: "Shop";

        @HasMany(() => Sticker, { foreignKey: "ownerId" })
        public readonly stickers: Sticker[];
      }

      @Entity
      class Kiosk extends FreshTable {
        declare readonly type: "Kiosk";
      }

      @Entity
      class Sticker extends FreshTable {
        declare readonly type: "Sticker";

        @ForeignKeyAttribute(() => [Shop, Kiosk])
        public readonly ownerId: ForeignKey<Shop | Kiosk>;

        @TypeFieldAttribute({ foreignKey: "ownerId" })
        public readonly ownerType: TypeField<Shop | Kiosk, "ownerId">;
      }

      expect(() => FreshTable.metadata()).toThrow(
        new Error(
          "Shop.stickers is a HasMany through Sticker.ownerId, but Sticker declares no BelongsTo through it, so nothing would write Shop's links: add the BelongsTo, or make the relationship a uniDirectional HasMany"
        )
      );
    });

    it("resolves an FK-only child whose parents are all uniDirectional", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const { Entity, ForeignKeyAttribute, TypeFieldAttribute, HasMany } =
        modules;
      const FreshTable = freshTable(modules);

      @Entity
      class Shop extends FreshTable {
        declare readonly type: "Shop";

        @HasMany(() => Sticker, { foreignKey: "ownerId", uniDirectional: true })
        public readonly stickers: Sticker[];
      }

      @Entity
      class Kiosk extends FreshTable {
        declare readonly type: "Kiosk";

        @HasMany(() => Sticker, { foreignKey: "ownerId", uniDirectional: true })
        public readonly stickers: Sticker[];
      }

      @Entity
      class Sticker extends FreshTable {
        declare readonly type: "Sticker";

        @ForeignKeyAttribute(() => [Shop, Kiosk])
        public readonly ownerId: ForeignKey<Shop | Kiosk>;

        @TypeFieldAttribute({ foreignKey: "ownerId" })
        public readonly ownerType: TypeField<Shop | Kiosk, "ownerId">;
      }

      expect(() => FreshTable.metadata()).not.toThrow();
    });
  });

  describe("uniDirectional parents of a polymorphic foreign key", () => {
    it("merge into one OwnedBy relationship listing every parent", async () => {
      expect.assertions(2);
      const modules = await loadFresh();
      const {
        Entity,
        ForeignKeyAttribute,
        TypeFieldAttribute,
        HasMany,
        Metadata,
        PolymorphicOwnedByRelationship
      } = modules;
      const FreshTable = freshTable(modules);

      @Entity
      class Shop extends FreshTable {
        declare readonly type: "Shop";

        @HasMany(() => Sticker, { foreignKey: "ownerId", uniDirectional: true })
        public readonly stickers: Sticker[];
      }

      @Entity
      class Kiosk extends FreshTable {
        declare readonly type: "Kiosk";

        @HasMany(() => Sticker, { foreignKey: "ownerId", uniDirectional: true })
        public readonly stickers: Sticker[];
      }

      @Entity
      class Sticker extends FreshTable {
        declare readonly type: "Sticker";

        @ForeignKeyAttribute(() => [Shop, Kiosk])
        public readonly ownerId: ForeignKey<Shop | Kiosk>;

        @TypeFieldAttribute({ foreignKey: "ownerId" })
        public readonly ownerType: TypeField<Shop | Kiosk, "ownerId">;
      }

      const ownedBy = Metadata.getEntity("Sticker").relationships.ownerId;

      expect(ownedBy).toBeInstanceOf(PolymorphicOwnedByRelationship);
      expect({ ...ownedBy }).toEqual({
        type: "OwnedBy",
        polymorphic: true,
        propertyName: "ownerId",
        foreignKey: "ownerId",
        targets: [Shop, Kiosk]
      });
    });

    it("become polymorphic even with a single parent, so rows resolve by type", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const {
        Entity,
        ForeignKeyAttribute,
        TypeFieldAttribute,
        HasMany,
        Metadata,
        PolymorphicOwnedByRelationship
      } = modules;
      const FreshTable = freshTable(modules);

      @Entity
      class Shop extends FreshTable {
        declare readonly type: "Shop";

        @HasMany(() => Sticker, { foreignKey: "ownerId", uniDirectional: true })
        public readonly stickers: Sticker[];
      }

      @Entity
      class Kiosk extends FreshTable {
        declare readonly type: "Kiosk";
      }

      @Entity
      class Sticker extends FreshTable {
        declare readonly type: "Sticker";

        @ForeignKeyAttribute(() => [Shop, Kiosk])
        public readonly ownerId: ForeignKey<Shop | Kiosk>;

        @TypeFieldAttribute({ foreignKey: "ownerId" })
        public readonly ownerType: TypeField<Shop | Kiosk, "ownerId">;
      }

      expect({
        ...Metadata.getEntity("Sticker").relationships.ownerId
      }).toEqual({
        type: "OwnedBy",
        polymorphic: true,
        propertyName: "ownerId",
        foreignKey: "ownerId",
        targets: [Shop]
      });
    });

    it("leave a bare foreign key's first uniDirectional parent unchanged", async () => {
      expect.assertions(2);
      const modules = await loadFresh();
      const { Entity, HasMany, Metadata, OwnedByRelationship } = modules;
      const FreshTable = freshTable(modules);

      @Entity
      class Shop extends FreshTable {
        declare readonly type: "Shop";

        @HasMany(() => Sticker, {
          foreignKey: "legacyId",
          uniDirectional: true
        })
        public readonly stickers: Sticker[];
      }

      @Entity
      class Kiosk extends FreshTable {
        declare readonly type: "Kiosk";

        @HasMany(() => Sticker, {
          foreignKey: "legacyId",
          uniDirectional: true
        })
        public readonly stickers: Sticker[];
      }

      @Entity
      class Sticker extends FreshTable {
        declare readonly type: "Sticker";

        public readonly legacyId: ForeignKey;
      }

      const ownedBy = Metadata.getEntity("Sticker").relationships.legacyId;

      expect(ownedBy).toBeInstanceOf(OwnedByRelationship);
      expect({ ...ownedBy }).toEqual({
        type: "OwnedBy",
        propertyName: "legacyId",
        foreignKey: "legacyId",
        target: Shop
      });
    });
  });

  it("resolves a valid polymorphic graph", async () => {
    expect.assertions(1);
    const modules = await loadFresh();
    const {
      Entity,
      ForeignKeyAttribute,
      TypeFieldAttribute,
      BelongsTo,
      HasOne,
      HasMany
    } = modules;
    const FreshTable = freshTable(modules);

    @Entity
    class Shop extends FreshTable {
      declare readonly type: "Shop";

      @HasOne(() => Sticker, { foreignKey: "ownerId" })
      public readonly sticker?: Sticker;
    }

    @Entity
    class Kiosk extends FreshTable {
      declare readonly type: "Kiosk";

      @HasMany(() => Sticker, { foreignKey: "ownerId" })
      public readonly stickers: Sticker[];
    }

    @Entity
    class Sticker extends FreshTable {
      declare readonly type: "Sticker";

      @ForeignKeyAttribute(() => [Shop, Kiosk])
      public readonly ownerId: ForeignKey<Shop | Kiosk>;

      @TypeFieldAttribute({ foreignKey: "ownerId" })
      public readonly ownerType: TypeField<Shop | Kiosk, "ownerId">;

      @BelongsTo(() => [Shop, Kiosk], { foreignKey: "ownerId" })
      public readonly owner: Shop | Kiosk;
    }

    expect(() => FreshTable.metadata()).not.toThrow();
  });
});
