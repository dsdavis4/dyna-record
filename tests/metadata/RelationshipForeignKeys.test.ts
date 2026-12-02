/* eslint-disable @typescript-eslint/no-unused-vars */
import type {
  EntityType,
  ForeignKey,
  NullableForeignKey,
  PartitionKey,
  SortKey
} from "../../src/index.js";

/**
 * Loads a fresh module registry so each scenario gets its own MetadataStorage
 * instance — a cached initialization error would otherwise poison every other
 * test in the file. Logger comes from the same registry, so a spy on it sees
 * what metadata initialization logs
 */
const loadFresh = async () => {
  vi.resetModules();
  const dynaRecord = await import("../../index.js");
  const { default: Logger } = await import("../../src/Logger.js");
  return { ...dynaRecord, Logger };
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

describe("a HasOne or HasMany must name a foreign key that references its entity", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("single-target foreign keys", () => {
    it("warns when a HasOne names a foreign key to another entity, and still resolves", async () => {
      expect.assertions(2);
      const modules = await loadFresh();
      const { Entity, ForeignKeyAttribute, HasOne, Logger } = modules;
      const warn = vi.spyOn(Logger, "warn");
      const FreshTable = freshTable(modules);

      @Entity
      class Shop extends FreshTable {
        declare readonly type: "Shop";

        // @ts-expect-error: Sticker.kioskId references Kiosk; this exercises the runtime backstop
        @HasOne(() => Sticker, { foreignKey: "kioskId" })
        public readonly sticker?: Sticker;
      }

      @Entity
      class Kiosk extends FreshTable {
        declare readonly type: "Kiosk";
      }

      @Entity
      class Sticker extends FreshTable {
        declare readonly type: "Sticker";

        @ForeignKeyAttribute(() => Kiosk)
        public readonly kioskId: ForeignKey<Kiosk>;
      }

      expect(() => FreshTable.metadata()).not.toThrow();
      expect(warn.mock.calls).toEqual([
        [
          "Shop.sticker is a HasOne through Sticker.kioskId, which references Kiosk, not Shop. dyna-record writes its links only for Kiosk, so this relationship is always empty"
        ]
      ]);
    });

    it("warns when a HasMany names a nullable foreign key to another entity", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const { Entity, ForeignKeyAttribute, HasMany, Logger } = modules;
      const warn = vi.spyOn(Logger, "warn");
      const FreshTable = freshTable(modules);

      @Entity
      class Shop extends FreshTable {
        declare readonly type: "Shop";

        // @ts-expect-error: Sticker.kioskId references Kiosk; this exercises the runtime backstop
        @HasMany(() => Sticker, { foreignKey: "kioskId" })
        public readonly stickers: Sticker[];
      }

      @Entity
      class Kiosk extends FreshTable {
        declare readonly type: "Kiosk";
      }

      @Entity
      class Sticker extends FreshTable {
        declare readonly type: "Sticker";

        @ForeignKeyAttribute(() => Kiosk, { nullable: true })
        public readonly kioskId?: NullableForeignKey<Kiosk>;
      }

      FreshTable.metadata();

      expect(warn.mock.calls).toEqual([
        [
          "Shop.stickers is a HasMany through Sticker.kioskId, which references Kiosk, not Shop. dyna-record writes its links only for Kiosk, so this relationship is always empty"
        ]
      ]);
    });

    it("warns for a uniDirectional HasMany too", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const { Entity, ForeignKeyAttribute, HasMany, Logger } = modules;
      const warn = vi.spyOn(Logger, "warn");
      const FreshTable = freshTable(modules);

      @Entity
      class Shop extends FreshTable {
        declare readonly type: "Shop";

        @HasMany(() => Sticker, {
          // @ts-expect-error: Sticker.kioskId references Kiosk; this exercises the runtime backstop
          foreignKey: "kioskId",
          uniDirectional: true
        })
        public readonly stickers: Sticker[];
      }

      @Entity
      class Kiosk extends FreshTable {
        declare readonly type: "Kiosk";
      }

      @Entity
      class Sticker extends FreshTable {
        declare readonly type: "Sticker";

        @ForeignKeyAttribute(() => Kiosk)
        public readonly kioskId: ForeignKey<Kiosk>;
      }

      FreshTable.metadata();

      expect(warn.mock.calls).toEqual([
        [
          "Shop.stickers is a HasMany through Sticker.kioskId, which references Kiosk, not Shop. dyna-record writes its links only for Kiosk, so this relationship is always empty"
        ]
      ]);
    });

    it("does not warn for a foreign key that references the entity", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const { Entity, ForeignKeyAttribute, HasOne, HasMany, Logger } = modules;
      const warn = vi.spyOn(Logger, "warn");
      const FreshTable = freshTable(modules);

      @Entity
      class Shop extends FreshTable {
        declare readonly type: "Shop";

        @HasOne(() => Sticker, { foreignKey: "shopId" })
        public readonly sticker?: Sticker;

        @HasMany(() => Badge, { foreignKey: "shopId" })
        public readonly badges: Badge[];
      }

      @Entity
      class Sticker extends FreshTable {
        declare readonly type: "Sticker";

        @ForeignKeyAttribute(() => Shop)
        public readonly shopId: ForeignKey<Shop>;
      }

      @Entity
      class Badge extends FreshTable {
        declare readonly type: "Badge";

        @ForeignKeyAttribute(() => Shop, { nullable: true })
        public readonly shopId?: NullableForeignKey<Shop>;
      }

      FreshTable.metadata();

      expect(warn).not.toHaveBeenCalled();
    });

    it("does not check a bare foreign key, which names no target", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const { Entity, HasMany, Logger } = modules;
      const warn = vi.spyOn(Logger, "warn");
      const FreshTable = freshTable(modules);

      @Entity
      class Shop extends FreshTable {
        declare readonly type: "Shop";

        @HasMany(() => Sticker, { foreignKey: "legacyId" })
        public readonly stickers: Sticker[];
      }

      @Entity
      class Sticker extends FreshTable {
        declare readonly type: "Sticker";

        public readonly legacyId: ForeignKey;
      }

      FreshTable.metadata();

      expect(warn).not.toHaveBeenCalled();
    });
  });

  describe("polymorphic foreign keys", () => {
    it("throws when a HasOne names a polymorphic foreign key that does not list the entity", async () => {
      expect.assertions(2);
      const modules = await loadFresh();
      const { Entity, ForeignKeyAttribute, HasOne, BelongsTo } = modules;
      const FreshTable = freshTable(modules);

      @Entity
      class Stall extends FreshTable {
        declare readonly type: "Stall";

        // @ts-expect-error: Sticker.ownerId lists Shop and Kiosk; this exercises the runtime backstop
        @HasOne(() => Sticker, { foreignKey: "ownerId" })
        public readonly sticker?: Sticker;
      }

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

        @BelongsTo(() => [Shop, Kiosk], { foreignKey: "ownerId" })
        public readonly owner: Shop | Kiosk;
      }

      const message =
        "Stall.sticker is a HasOne through Sticker.ownerId, a polymorphic foreign key that references Shop, Kiosk, not Stall";

      expect(() => FreshTable.metadata()).toThrow(new Error(message));
      // The failure is cached and rethrown on every later metadata access
      expect(() => FreshTable.metadata()).toThrow(new Error(message));
    });

    it("throws for a HasMany through a polymorphic foreign key that does not list the entity", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const { Entity, ForeignKeyAttribute, HasMany, BelongsTo } = modules;
      const FreshTable = freshTable(modules);

      @Entity
      class Stall extends FreshTable {
        declare readonly type: "Stall";

        // @ts-expect-error: Sticker.ownerId lists Shop and Kiosk; this exercises the runtime backstop
        @HasMany(() => Sticker, { foreignKey: "ownerId" })
        public readonly stickers: Sticker[];
      }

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

        @BelongsTo(() => [Shop, Kiosk], { foreignKey: "ownerId" })
        public readonly owner: Shop | Kiosk;
      }

      expect(() => FreshTable.metadata()).toThrow(
        new Error(
          "Stall.stickers is a HasMany through Sticker.ownerId, a polymorphic foreign key that references Shop, Kiosk, not Stall"
        )
      );
    });

    it("resolves when every parent is listed by the polymorphic foreign key", async () => {
      expect.assertions(2);
      const modules = await loadFresh();
      const {
        Entity,
        ForeignKeyAttribute,
        HasOne,
        HasMany,
        BelongsTo,
        Logger
      } = modules;
      const warn = vi.spyOn(Logger, "warn");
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

        @ForeignKeyAttribute(() => [Shop, Kiosk], {
          discriminator: "ownerType"
        })
        public readonly ownerId: ForeignKey<Shop | Kiosk>;

        declare readonly ownerType: EntityType<Shop | Kiosk, "ownerId">;

        @BelongsTo(() => [Shop, Kiosk], { foreignKey: "ownerId" })
        public readonly owner: Shop | Kiosk;
      }

      expect(() => FreshTable.metadata()).not.toThrow();
      expect(warn).not.toHaveBeenCalled();
    });
  });
});
