/* eslint-disable @typescript-eslint/no-unused-vars */
import type {
  EntityType,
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
    it("throws when a polymorphic foreign key names no type field", async () => {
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

        // @ts-expect-error: no discriminator; this exercises the runtime backstop
        @ForeignKeyAttribute(() => [Shop, Kiosk])
        public readonly ownerId: ForeignKey<Shop | Kiosk>;
      }

      expect(() => FreshTable.metadata()).toThrow(
        new Error(
          "Sticker.ownerId references several entities but names no type field: set 'discriminator' to the property that records which one it references"
        )
      );
    });

    it("throws when the type field is a default field", async () => {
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

        // @ts-expect-error: 'type' is not an EntityType field; this exercises the runtime backstop
        @ForeignKeyAttribute(() => [Shop, Kiosk], { discriminator: "type" })
        public readonly ownerId: ForeignKey<Shop | Kiosk>;
      }

      expect(() => FreshTable.metadata()).toThrow(
        new Error(
          "Sticker.ownerId names 'type' as its type field, but Sticker also uses 'type' for another attribute: the type field must be a property of its own"
        )
      );
    });

    it.each([
      ["declared before the foreign key", "before"],
      ["declared after the foreign key", "after"]
    ])(
      "throws when the type field is another attribute %s",
      async (_label, order) => {
        expect.assertions(1);
        const modules = await loadFresh();
        const { Entity, ForeignKeyAttribute, StringAttribute } = modules;
        const FreshTable = freshTable(modules);

        @Entity
        class Shop extends FreshTable {
          declare readonly type: "Shop";
        }

        @Entity
        class Kiosk extends FreshTable {
          declare readonly type: "Kiosk";
        }

        if (order === "before") {
          @Entity
          class Sticker extends FreshTable {
            declare readonly type: "Sticker";

            @StringAttribute()
            public readonly ownerType: string;

            // @ts-expect-error: 'ownerType' is a string attribute; this exercises the runtime backstop
            @ForeignKeyAttribute(() => [Shop, Kiosk], {
              discriminator: "ownerType"
            })
            public readonly ownerId: ForeignKey<Shop | Kiosk>;
          }
        } else {
          @Entity
          class Sticker extends FreshTable {
            declare readonly type: "Sticker";

            // @ts-expect-error: 'ownerType' is a string attribute; this exercises the runtime backstop
            @ForeignKeyAttribute(() => [Shop, Kiosk], {
              discriminator: "ownerType"
            })
            public readonly ownerId: ForeignKey<Shop | Kiosk>;

            @StringAttribute()
            public readonly ownerType: string;
          }
        }

        expect(() => FreshTable.metadata()).toThrow(
          new Error(
            "Sticker.ownerId names 'ownerType' as its type field, but Sticker also uses 'ownerType' for another attribute: the type field must be a property of its own"
          )
        );
      }
    );

    it("throws when two polymorphic foreign keys share a type field", async () => {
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

        @ForeignKeyAttribute(() => [Shop, Kiosk], {
          discriminator: "ownerType"
        })
        public readonly ownerId: ForeignKey<Shop | Kiosk>;

        declare readonly ownerType: EntityType<Shop | Kiosk, "ownerId">;

        // @ts-expect-error: 'ownerType' belongs to ownerId; this exercises the runtime backstop
        @ForeignKeyAttribute(() => [Shop, Kiosk], {
          discriminator: "ownerType"
        })
        public readonly sponsorId: ForeignKey<Shop | Kiosk>;
      }

      expect(() => FreshTable.metadata()).toThrow(
        /^Sticker\.(ownerId|sponsorId) names 'ownerType' as its type field, but Sticker also uses 'ownerType' for another attribute: the type field must be a property of its own$/
      );
    });

    it("throws when the type field is a relationship", async () => {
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

        // @ts-expect-error: 'owner' is a relationship; this exercises the runtime backstop
        @ForeignKeyAttribute(() => [Shop, Kiosk], { discriminator: "owner" })
        public readonly ownerId: ForeignKey<Shop | Kiosk>;

        @BelongsTo(() => [Shop, Kiosk], { foreignKey: "ownerId" })
        public readonly owner: Shop | Kiosk;
      }

      expect(() => FreshTable.metadata()).toThrow(
        new Error(
          "Sticker.ownerId names 'owner' as its type field, but Sticker.owner is a relationship: the type field must be a property of its own"
        )
      );
    });
  });

  describe("targets", () => {
    it("throws when a polymorphic foreign key lists its own entity", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const { Entity, ForeignKeyAttribute } = modules;
      const FreshTable = freshTable(modules);

      @Entity
      class Shop extends FreshTable {
        declare readonly type: "Shop";
      }

      @Entity
      class Sticker extends FreshTable {
        declare readonly type: "Sticker";

        @ForeignKeyAttribute(() => [Shop, Sticker], {
          discriminator: "ownerType"
        })
        public readonly ownerId: ForeignKey<Shop | Sticker>;

        declare readonly ownerType: EntityType<Shop | Sticker, "ownerId">;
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
      class Stall extends FreshTable {
        declare readonly type: "Stall";
      }

      @Entity
      class Sticker extends FreshTable {
        declare readonly type: "Sticker";

        @ForeignKeyAttribute(() => [Shop, Kiosk], {
          discriminator: "ownerType"
        })
        public readonly ownerId: ForeignKey<Shop | Kiosk>;

        declare readonly ownerType: EntityType<Shop | Kiosk, "ownerId">;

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

    it("throws when a single-target BelongsTo names a polymorphic foreign key", async () => {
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

        @ForeignKeyAttribute(() => [Shop, Kiosk], {
          discriminator: "ownerType"
        })
        public readonly ownerId: ForeignKey<Shop | Kiosk>;

        declare readonly ownerType: EntityType<Shop | Kiosk, "ownerId">;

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
      const { Entity, ForeignKeyAttribute, BelongsTo, HasMany } = modules;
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

        @ForeignKeyAttribute(() => [Shop, Kiosk], {
          discriminator: "ownerType"
        })
        public readonly ownerId: ForeignKey<Shop | Kiosk>;

        declare readonly ownerType: EntityType<Shop | Kiosk, "ownerId">;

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
      const { Entity, ForeignKeyAttribute, HasOne } = modules;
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

        @ForeignKeyAttribute(() => [Shop, Kiosk], {
          discriminator: "ownerType"
        })
        public readonly ownerId: ForeignKey<Shop | Kiosk>;

        declare readonly ownerType: EntityType<Shop | Kiosk, "ownerId">;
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
      const { Entity, ForeignKeyAttribute, HasMany } = modules;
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

        @ForeignKeyAttribute(() => [Shop, Kiosk], {
          discriminator: "ownerType"
        })
        public readonly ownerId: ForeignKey<Shop | Kiosk>;

        declare readonly ownerType: EntityType<Shop | Kiosk, "ownerId">;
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
      const { Entity, ForeignKeyAttribute, HasMany } = modules;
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

        @ForeignKeyAttribute(() => [Shop, Kiosk], {
          discriminator: "ownerType"
        })
        public readonly ownerId: ForeignKey<Shop | Kiosk>;

        declare readonly ownerType: EntityType<Shop | Kiosk, "ownerId">;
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

        @ForeignKeyAttribute(() => [Shop, Kiosk], {
          discriminator: "ownerType"
        })
        public readonly ownerId: ForeignKey<Shop | Kiosk>;

        declare readonly ownerType: EntityType<Shop | Kiosk, "ownerId">;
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

        @ForeignKeyAttribute(() => [Shop, Kiosk], {
          discriminator: "ownerType"
        })
        public readonly ownerId: ForeignKey<Shop | Kiosk>;

        declare readonly ownerType: EntityType<Shop | Kiosk, "ownerId">;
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
    const { Entity, ForeignKeyAttribute, BelongsTo, HasOne, HasMany } = modules;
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

      @ForeignKeyAttribute(() => [Shop, Kiosk], { discriminator: "ownerType" })
      public readonly ownerId: ForeignKey<Shop | Kiosk>;

      declare readonly ownerType: EntityType<Shop | Kiosk, "ownerId">;

      @BelongsTo(() => [Shop, Kiosk], { foreignKey: "ownerId" })
      public readonly owner: Shop | Kiosk;
    }

    expect(() => FreshTable.metadata()).not.toThrow();
  });
});
