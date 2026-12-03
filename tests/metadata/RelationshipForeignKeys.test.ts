/* eslint-disable @typescript-eslint/no-unused-vars */
import type {
  TypeField,
  ForeignKey,
  NullableForeignKey,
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
  return import("../../index.js");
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
  describe("single-target foreign keys", () => {
    it("throws when a HasOne names a foreign key to another entity", async () => {
      expect.assertions(2);
      const modules = await loadFresh();
      const { Entity, ForeignKeyAttribute, HasOne } = modules;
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

      const error = new Error(
        "Shop.sticker is a HasOne through Sticker.kioskId, which references Kiosk, not Shop, so dyna-record would write its links only for Kiosk and this relationship would always be empty: name a foreign key on Sticker that references Shop"
      );
      expect(() => FreshTable.metadata()).toThrow(error);
      // The failure is cached and rethrown on every later metadata access
      expect(() => FreshTable.metadata()).toThrow(error);
    });

    it("throws when a HasMany names a nullable foreign key to another entity", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const { Entity, ForeignKeyAttribute, HasMany } = modules;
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

      expect(() => FreshTable.metadata()).toThrow(
        new Error(
          "Shop.stickers is a HasMany through Sticker.kioskId, which references Kiosk, not Shop, so dyna-record would write its links only for Kiosk and this relationship would always be empty: name a foreign key on Sticker that references Shop"
        )
      );
    });

    it("throws for a uniDirectional HasMany too", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const { Entity, ForeignKeyAttribute, HasMany } = modules;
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

      expect(() => FreshTable.metadata()).toThrow(
        new Error(
          "Shop.stickers is a HasMany through Sticker.kioskId, which references Kiosk, not Shop, so dyna-record would write its links only for Kiosk and this relationship would always be empty: name a foreign key on Sticker that references Shop"
        )
      );
    });

    it("accepts a foreign key that references the entity", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const { Entity, ForeignKeyAttribute, HasOne, HasMany } = modules;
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

      expect(() => FreshTable.metadata()).not.toThrow();
    });

    it("does not check a bare foreign key, which names no target", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const { Entity, HasMany } = modules;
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

      expect(() => FreshTable.metadata()).not.toThrow();
    });

    it("accepts a HasMany and a HasOne a concrete subclass inherits from the entity its foreign key references", async () => {
      expect.assertions(2);
      const modules = await loadFresh();
      const {
        Entity,
        ForeignKeyAttribute,
        BelongsTo,
        HasMany,
        HasOne,
        NumberAttribute
      } = modules;
      // Imported after loadFresh, so it is the same fresh registry
      const { default: Metadata } = await import("../../src/metadata/index.js");
      const FreshTable = freshTable(modules);

      @Entity
      class Garage extends FreshTable {
        declare readonly type: "Garage";

        @HasMany(() => Truck, { foreignKey: "garageId" })
        public readonly trucks: Truck[];

        @HasOne(() => Sign, { foreignKey: "garageId" })
        public readonly sign?: Sign;
      }

      // BigGarage adds an attribute, and inherits trucks and sign through
      // foreign keys that reference Garage: both stay empty for a BigGarage
      @Entity
      class BigGarage extends Garage {
        @NumberAttribute()
        public readonly bays: number;
      }

      @Entity
      class Truck extends FreshTable {
        declare readonly type: "Truck";

        @ForeignKeyAttribute(() => Garage)
        public readonly garageId: ForeignKey<Garage>;

        @BelongsTo(() => Garage, { foreignKey: "garageId" })
        public readonly garage: Garage;
      }

      @Entity
      class Sign extends FreshTable {
        declare readonly type: "Sign";

        @ForeignKeyAttribute(() => Garage)
        public readonly garageId: ForeignKey<Garage>;

        @BelongsTo(() => Garage, { foreignKey: "garageId" })
        public readonly garage: Garage;
      }

      expect(() => FreshTable.metadata()).not.toThrow();
      expect(
        Object.keys(Metadata.getEntity(BigGarage.name).relationships).sort()
      ).toEqual(["sign", "trucks"]);
    });

    it("throws for a HasMany a subclass declares itself through a foreign key that references its base entity", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const { Entity, ForeignKeyAttribute, BelongsTo, HasMany } = modules;
      const FreshTable = freshTable(modules);

      @Entity
      class Garage extends FreshTable {
        declare readonly type: "Garage";
      }

      @Entity
      class BigGarage extends Garage {
        // @ts-expect-no-error: BigGarage is a Garage to the types, so only setup catches this
        @HasMany(() => Truck, { foreignKey: "garageId" })
        public readonly trucks: Truck[];
      }

      @Entity
      class Truck extends FreshTable {
        declare readonly type: "Truck";

        @ForeignKeyAttribute(() => Garage)
        public readonly garageId: ForeignKey<Garage>;
      }

      expect(() => FreshTable.metadata()).toThrow(
        new Error(
          "BigGarage.trucks is a HasMany through Truck.garageId, which references Garage, not BigGarage, so dyna-record would write its links only for Garage and this relationship would always be empty: name a foreign key on Truck that references BigGarage"
        )
      );
    });
  });

  describe("polymorphic foreign keys", () => {
    it("accepts a HasOne a concrete subclass inherits from one of the foreign key's targets", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const {
        Entity,
        ForeignKeyAttribute,
        TypeFieldAttribute,
        BelongsTo,
        HasOne,
        HasMany,
        NumberAttribute
      } = modules;
      const FreshTable = freshTable(modules);

      @Entity
      class Shop extends FreshTable {
        declare readonly type: "Shop";

        @HasOne(() => Sticker, { foreignKey: "ownerId" })
        public readonly sticker?: Sticker;
      }

      // FlagshipShop inherits sticker through Sticker.ownerId, which lists
      // Shop but not FlagshipShop: always empty for a FlagshipShop
      @Entity
      class FlagshipShop extends Shop {
        @NumberAttribute()
        public readonly floors: number;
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

    it("throws when a HasOne names a polymorphic foreign key that does not list the entity", async () => {
      expect.assertions(2);
      const modules = await loadFresh();
      const {
        Entity,
        ForeignKeyAttribute,
        TypeFieldAttribute,
        HasOne,
        HasMany,
        BelongsTo
      } = modules;
      const FreshTable = freshTable(modules);

      @Entity
      class Stall extends FreshTable {
        declare readonly type: "Stall";

        // @ts-expect-error: Sticker.ownerId lists Shop and Kiosk; this exercises the runtime backstop
        @HasOne(() => Sticker, { foreignKey: "ownerId" })
        public readonly sticker?: Sticker;
      }

      // Each target keeps its stickers, so only the Stall relationship is wrong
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

        @ForeignKeyAttribute(() => [Shop, Kiosk])
        public readonly ownerId: ForeignKey<Shop | Kiosk>;

        @TypeFieldAttribute({ foreignKey: "ownerId" })
        public readonly ownerType: TypeField<Shop | Kiosk, "ownerId">;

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
      const {
        Entity,
        ForeignKeyAttribute,
        TypeFieldAttribute,
        HasMany,
        BelongsTo
      } = modules;
      const FreshTable = freshTable(modules);

      @Entity
      class Stall extends FreshTable {
        declare readonly type: "Stall";

        // @ts-expect-error: Sticker.ownerId lists Shop and Kiosk; this exercises the runtime backstop
        @HasMany(() => Sticker, { foreignKey: "ownerId" })
        public readonly stickers: Sticker[];
      }

      // Each target keeps its stickers, so only the Stall relationship is wrong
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

        @ForeignKeyAttribute(() => [Shop, Kiosk])
        public readonly ownerId: ForeignKey<Shop | Kiosk>;

        @TypeFieldAttribute({ foreignKey: "ownerId" })
        public readonly ownerType: TypeField<Shop | Kiosk, "ownerId">;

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
      expect.assertions(1);
      const modules = await loadFresh();
      const {
        Entity,
        ForeignKeyAttribute,
        TypeFieldAttribute,
        HasOne,
        HasMany,
        BelongsTo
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
});

describe("a BelongsTo's parent must declare a relationship back to it", () => {
  it("throws when the parent declares no HasOne or HasMany to the child", async () => {
    expect.assertions(2);
    const modules = await loadFresh();
    const { Entity, ForeignKeyAttribute, BelongsTo } = modules;
    const FreshTable = freshTable(modules);

    @Entity
    class Shop extends FreshTable {
      declare readonly type: "Shop";
    }

    @Entity
    class Sticker extends FreshTable {
      declare readonly type: "Sticker";

      @ForeignKeyAttribute(() => Shop)
      public readonly shopId: ForeignKey<Shop>;

      @BelongsTo(() => Shop, { foreignKey: "shopId" })
      public readonly shop: Shop;
    }

    const message =
      "Sticker.shop is a BelongsTo through Sticker.shopId, which references Shop, but Shop declares no HasOne or HasMany through it, so its link could not be written: add one to Shop, or remove the BelongsTo and keep Sticker.shopId as a standalone foreign key";

    expect(() => FreshTable.metadata()).toThrow(new Error(message));
    // The failure is cached and rethrown on every later metadata access
    expect(() => FreshTable.metadata()).toThrow(new Error(message));
  });

  it("throws for a BelongsTo a subclass inherits when the parent declares only the base class", async () => {
    expect.assertions(1);
    const modules = await loadFresh();
    const { Entity, ForeignKeyAttribute, BelongsTo, HasMany } = modules;
    const FreshTable = freshTable(modules);

    @Entity
    class Garage extends FreshTable {
      declare readonly type: "Garage";

      @HasMany(() => Truck, { foreignKey: "garageId" })
      public readonly trucks: Truck[];
    }

    @Entity
    class Truck extends FreshTable {
      declare readonly type: "Truck";

      @ForeignKeyAttribute(() => Garage)
      public readonly garageId: ForeignKey<Garage>;

      @BelongsTo(() => Garage, { foreignKey: "garageId" })
      public readonly garage: Garage;
    }

    // Writes match a parent's relationship to the exact entity, so a Pickup's
    // link has no shape although a Truck's does
    @Entity
    class Pickup extends Truck {
      // @ts-expect-error: narrowing the inherited literal `type` of a concrete parent entity
      declare readonly type: "Pickup";
    }

    expect(() => FreshTable.metadata()).toThrow(
      new Error(
        "Pickup.garage is a BelongsTo through Pickup.garageId, which references Garage, but Garage declares no HasOne or HasMany through it, so its link could not be written: add one to Garage, or remove the BelongsTo and keep Pickup.garageId as a standalone foreign key"
      )
    );
  });

  it("throws when the parent's relationship to the child goes through another foreign key", async () => {
    expect.assertions(1);
    const modules = await loadFresh();
    const { Entity, ForeignKeyAttribute, BelongsTo, HasMany } = modules;
    const FreshTable = freshTable(modules);

    @Entity
    class Shop extends FreshTable {
      declare readonly type: "Shop";

      @HasMany(() => Sticker, {
        foreignKey: "featuredAtId",
        uniDirectional: true
      })
      public readonly featuredStickers: Sticker[];
    }

    @Entity
    class Sticker extends FreshTable {
      declare readonly type: "Sticker";

      @ForeignKeyAttribute(() => Shop)
      public readonly shopId: ForeignKey<Shop>;

      @BelongsTo(() => Shop, { foreignKey: "shopId" })
      public readonly shop: Shop;

      @ForeignKeyAttribute(() => Shop)
      public readonly featuredAtId: ForeignKey<Shop>;
    }

    // Shop's HasMany keeps the Stickers featured at it, not the ones it owns,
    // so a Sticker's link through shopId would take the wrong relationship
    expect(() => FreshTable.metadata()).toThrow(
      new Error(
        "Sticker.shop is a BelongsTo through Sticker.shopId, which references Shop, but Shop declares no HasOne or HasMany through it, so its link could not be written: add one to Shop, or remove the BelongsTo and keep Sticker.shopId as a standalone foreign key"
      )
    );
  });

  it("accepts a parent with a HasOne to the child", async () => {
    expect.assertions(1);
    const modules = await loadFresh();
    const { Entity, ForeignKeyAttribute, BelongsTo, HasOne } = modules;
    const FreshTable = freshTable(modules);

    @Entity
    class Shop extends FreshTable {
      declare readonly type: "Shop";

      @HasOne(() => Sticker, { foreignKey: "shopId" })
      public readonly sticker?: Sticker;
    }

    @Entity
    class Sticker extends FreshTable {
      declare readonly type: "Sticker";

      @ForeignKeyAttribute(() => Shop)
      public readonly shopId: ForeignKey<Shop>;

      @BelongsTo(() => Shop, { foreignKey: "shopId" })
      public readonly shop: Shop;
    }

    expect(() => FreshTable.metadata()).not.toThrow();
  });

  it("throws for a parent's uniDirectional HasMany through the same foreign key, since both would write the link", async () => {
    expect.assertions(2);
    const modules = await loadFresh();
    const { Entity, ForeignKeyAttribute, BelongsTo, HasMany } = modules;
    const FreshTable = freshTable(modules);

    @Entity
    class Shop extends FreshTable {
      declare readonly type: "Shop";

      @HasMany(() => Sticker, { foreignKey: "shopId", uniDirectional: true })
      public readonly stickers: Sticker[];
    }

    @Entity
    class Sticker extends FreshTable {
      declare readonly type: "Sticker";

      @ForeignKeyAttribute(() => Shop)
      public readonly shopId: ForeignKey<Shop>;

      @BelongsTo(() => Shop, { foreignKey: "shopId" })
      public readonly shop: Shop;
    }

    const error = new Error(
      "Shop.stickers is a uniDirectional HasMany through Sticker.shopId, but Sticker.shop is a BelongsTo through the same foreign key, which keeps a copy of Shop in Sticker's partition: remove uniDirectional or the BelongsTo"
    );
    expect(() => FreshTable.metadata()).toThrow(error);
    // The failure is cached and rethrown on every later metadata access
    expect(() => FreshTable.metadata()).toThrow(error);
  });

  it("throws a clear error for a BelongsTo to a class that is not an entity", async () => {
    expect.assertions(1);
    const modules = await loadFresh();
    const { Entity, ForeignKeyAttribute, BelongsTo } = modules;
    const FreshTable = freshTable(modules);

    // Extends the table but carries no @Entity, so it registers no metadata
    class Shop extends FreshTable {
      declare readonly type: "Shop";
    }

    @Entity
    class Sticker extends FreshTable {
      declare readonly type: "Sticker";

      @ForeignKeyAttribute(() => Shop)
      public readonly shopId: ForeignKey<Shop>;

      @BelongsTo(() => Shop, { foreignKey: "shopId" })
      public readonly shop: Shop;
    }

    expect(() => FreshTable.metadata()).toThrow(
      new Error(
        "Shop is not an entity, but Sticker.shop is a BelongsTo to it: decorate Shop with @Entity"
      )
    );
  });

  it("throws a clear error for a polymorphic BelongsTo listing a class that is not an entity", async () => {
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

    // Extends the table but carries no @Entity, so it registers no metadata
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
        "Kiosk is not an entity, but Sticker.ownerId lists it as a target: decorate Kiosk with @Entity"
      )
    );
  });
});

describe("an entity keeps one relationship to each type in its partition", () => {
  const collision = (
    entity: string,
    type: string,
    first: string,
    second: string
  ) =>
    new Error(
      `${entity} relates to ${type} through both ${entity}.${first} and ${entity}.${second}, but ${entity}'s partition identifies ${type} records only by their type, so it cannot tell the two relationships apart: keep one relationship to ${type}`
    );

  it("throws for a BelongsTo and a HasMany to the same type", async () => {
    expect.assertions(2);
    const modules = await loadFresh();
    const { Entity, ForeignKeyAttribute, BelongsTo, HasMany } = modules;
    const FreshTable = freshTable(modules);

    // A Store belongs to its home Region and lists the Regions it ships to:
    // both keep Region records in the Store's partition
    @Entity
    class Region extends FreshTable {
      declare readonly type: "Region";

      @HasMany(() => Store, { foreignKey: "regionId" })
      public readonly stores: Store[];

      @ForeignKeyAttribute(() => Store, { nullable: true })
      public readonly shipperId?: NullableForeignKey<Store>;

      @BelongsTo(() => Store, { foreignKey: "shipperId" })
      public readonly shipper?: Store;
    }

    @Entity
    class Store extends FreshTable {
      declare readonly type: "Store";

      @ForeignKeyAttribute(() => Region)
      public readonly regionId: ForeignKey<Region>;

      @BelongsTo(() => Region, { foreignKey: "regionId" })
      public readonly region: Region;

      @HasMany(() => Region, { foreignKey: "shipperId" })
      public readonly shipsTo: Region[];
    }

    const error = collision("Region", "Store", "stores", "shipper");
    expect(() => FreshTable.metadata()).toThrow(error);
    // The failure is cached and rethrown on every later metadata access
    expect(() => FreshTable.metadata()).toThrow(error);
  });

  it("throws for a polymorphic BelongsTo and a relationship to one of its targets", async () => {
    expect.assertions(1);
    const modules = await loadFresh();
    const {
      Entity,
      ForeignKeyAttribute,
      TypeFieldAttribute,
      BelongsTo,
      HasMany,
      HasOne
    } = modules;
    const FreshTable = freshTable(modules);

    @Entity
    class Shop extends FreshTable {
      declare readonly type: "Shop";

      @HasMany(() => Sticker, { foreignKey: "ownerId" })
      public readonly stickers: Sticker[];

      @ForeignKeyAttribute(() => Sticker, { nullable: true })
      public readonly featuredStickerId?: NullableForeignKey<Sticker>;
    }

    @Entity
    class Kiosk extends FreshTable {
      declare readonly type: "Kiosk";

      @HasOne(() => Sticker, { foreignKey: "ownerId" })
      public readonly sticker?: Sticker;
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

      @HasMany(() => Shop, { foreignKey: "featuredStickerId" })
      public readonly featuredAt: Shop[];
    }

    expect(() => FreshTable.metadata()).toThrow(
      collision("Sticker", "Shop", "owner", "featuredAt")
    );
  });

  it("throws for two HasAndBelongsToMany relationships to the same type through different join tables", async () => {
    expect.assertions(1);
    const modules = await loadFresh();
    const { Entity, HasAndBelongsToMany, JoinTable } = modules;
    const FreshTable = freshTable(modules);

    // Favoriting and visiting the same Shop would write the same link
    @Entity
    class Shopper extends FreshTable {
      declare readonly type: "Shopper";

      @HasAndBelongsToMany(() => Shop, {
        targetKey: "favoritedBy",
        through: () => ({ joinTable: FavoriteShop, foreignKey: "shopperId" })
      })
      public readonly favoriteShops: Shop[];

      @HasAndBelongsToMany(() => Shop, {
        targetKey: "visitors",
        through: () => ({ joinTable: VisitedShop, foreignKey: "shopperId" })
      })
      public readonly visitedShops: Shop[];
    }

    @Entity
    class Shop extends FreshTable {
      declare readonly type: "Shop";

      @HasAndBelongsToMany(() => Shopper, {
        targetKey: "favoriteShops",
        through: () => ({ joinTable: FavoriteShop, foreignKey: "shopId" })
      })
      public readonly favoritedBy: Shopper[];

      @HasAndBelongsToMany(() => Shopper, {
        targetKey: "visitedShops",
        through: () => ({ joinTable: VisitedShop, foreignKey: "shopId" })
      })
      public readonly visitors: Shopper[];
    }

    class FavoriteShop extends JoinTable<Shopper, Shop> {
      public readonly shopperId: ForeignKey<Shopper>;
      public readonly shopId: ForeignKey<Shop>;
    }

    class VisitedShop extends JoinTable<Shopper, Shop> {
      public readonly shopperId: ForeignKey<Shopper>;
      public readonly shopId: ForeignKey<Shop>;
    }

    expect(() => FreshTable.metadata()).toThrow(
      collision("Shopper", "Shop", "favoriteShops", "visitedShops")
    );
  });

  it("throws for a self-referential BelongsTo, whose parent copy would share the entity's own key", async () => {
    expect.assertions(1);
    const modules = await loadFresh();
    const { Entity, ForeignKeyAttribute, BelongsTo, HasMany } = modules;
    const FreshTable = freshTable(modules);

    @Entity
    class Bundle extends FreshTable {
      declare readonly type: "Bundle";

      @ForeignKeyAttribute(() => Bundle, { nullable: true })
      public readonly parentId?: NullableForeignKey<Bundle>;

      @BelongsTo(() => Bundle, { foreignKey: "parentId" })
      public readonly parent?: Bundle;

      @HasMany(() => Bundle, { foreignKey: "parentId" })
      public readonly children: Bundle[];
    }

    expect(() => FreshTable.metadata()).toThrow(
      collision("Bundle", "Bundle", "parent", "children")
    );
  });

  it("accepts both sides of a self-referential HasAndBelongsToMany, which share one join table", async () => {
    expect.assertions(1);
    const modules = await loadFresh();
    const { Entity, HasAndBelongsToMany, JoinTable } = modules;
    const FreshTable = freshTable(modules);

    @Entity
    class Part extends FreshTable {
      declare readonly type: "Part";

      @HasAndBelongsToMany(() => Part, {
        targetKey: "fitsInto",
        through: () => ({ joinTable: PartFit, foreignKey: "partId" })
      })
      public readonly fits: Part[];

      @HasAndBelongsToMany(() => Part, {
        targetKey: "fits",
        through: () => ({ joinTable: PartFit, foreignKey: "fittedPartId" })
      })
      public readonly fitsInto: Part[];
    }

    class PartFit extends JoinTable<Part, Part> {
      public readonly partId: ForeignKey<Part>;
      public readonly fittedPartId: ForeignKey<Part>;
    }

    expect(() => FreshTable.metadata()).not.toThrow();
  });

  it("accepts a self-referential uniDirectional HasMany, whose child side keeps nothing in the partition", async () => {
    expect.assertions(1);
    const modules = await loadFresh();
    const { Entity, ForeignKeyAttribute, HasMany } = modules;
    const FreshTable = freshTable(modules);

    @Entity
    class Aisle extends FreshTable {
      declare readonly type: "Aisle";

      @ForeignKeyAttribute(() => Aisle, { nullable: true })
      public readonly parentAisleId?: NullableForeignKey<Aisle>;

      @HasMany(() => Aisle, {
        foreignKey: "parentAisleId",
        uniDirectional: true
      })
      public readonly subaisles: Aisle[];
    }

    expect(() => FreshTable.metadata()).not.toThrow();
  });
});
