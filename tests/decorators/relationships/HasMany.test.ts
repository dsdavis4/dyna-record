/* eslint-disable @typescript-eslint/no-unused-vars */
import {
  Entity,
  ForeignKeyAttribute,
  TypeFieldAttribute,
  HasMany,
  BelongsTo,
  StringAttribute
} from "../../../src/decorators/index.js";
import type {
  ForeignKey,
  NullableForeignKey,
  TypeField
} from "../../../src/types.js";
import { MockTable } from "../../integration/mockModels.js";

describe("HasMany", () => {
  describe("types", () => {
    it("will allow the foreign key to be an attribute on the associated entities model", () => {
      @Entity
      class ModelOne extends MockTable {
        declare readonly type: "ModelOne";

        @ForeignKeyAttribute(() => ModelTwo, { alias: "Key1" })
        public key1: ForeignKey<ModelTwo>;

        @BelongsTo(() => ModelTwo, { foreignKey: "key1" })
        public modelTwoRel: ModelTwo;
      }

      @Entity
      class ModelTwo extends MockTable {
        declare readonly type: "ModelTwo";

        // @ts-expect-no-error: foreign key can only be linked to a key on the associated model
        @HasMany(() => ModelOne, { foreignKey: "key1" })
        public modelOneRel: ModelOne[];
      }
    });

    it("requires the foreign key to be of type ForeignKey", () => {
      @Entity
      class ModelOne extends MockTable {
        declare readonly type: "ModelOne";

        @StringAttribute({ alias: "Key1" })
        public key1: string;

        // @ts-expect-error: foreign key must be of type ForeignKey
        @BelongsTo(() => ModelTwo, { foreignKey: "key1" })
        public modelTwoRel: ModelTwo;
      }

      @Entity
      class ModelTwo extends MockTable {
        declare readonly type: "ModelTwo";

        // @ts-expect-error: foreign key must be of type ForeignKey
        @HasMany(() => ModelOne, { foreignKey: "key1" })
        public modelOneRel: ModelOne[];
      }
    });

    it("will not allow the foreign key to be an attribute defined on itself", () => {
      @Entity
      class ModelOne extends MockTable {
        declare readonly type: "ModelOne";

        @ForeignKeyAttribute(() => ModelTwo, { alias: "Key1" })
        public key1: ForeignKey<ModelTwo>;

        @BelongsTo(() => ModelTwo, { foreignKey: "key1" })
        public modelTwoRel: ModelTwo;
      }

      @Entity
      class ModelTwo extends MockTable {
        declare readonly type: "ModelTwo";

        @StringAttribute({ alias: "Key2" })
        public key2: string;

        // @ts-expect-error: foreign key cannot be defined on itself
        @HasMany(() => ModelOne, { foreignKey: "key2" })
        public modelOneRel: ModelOne[];
      }
    });

    it("will not allow relationship attributes as the foreign key", () => {
      @Entity
      class ModelOne extends MockTable {
        declare readonly type: "ModelOne";

        @ForeignKeyAttribute(() => ModelTwo, { alias: "Key1" })
        public key1: ForeignKey<ModelTwo>;

        @BelongsTo(() => ModelTwo, { foreignKey: "key1" })
        public modelTwoRel: ModelTwo;
      }

      @Entity
      class ModelTwo extends MockTable {
        declare readonly type: "ModelTwo";

        // @ts-expect-error: foreign key must not be linked to a relationship key
        @HasMany(() => ModelOne, { foreignKey: "modelTwoRel" })
        public modelOneRel: ModelOne[];
      }
    });

    it("will not allow function attributes as the foreign key", () => {
      @Entity
      class ModelOne extends MockTable {
        declare readonly type: "ModelOne";

        @ForeignKeyAttribute(() => ModelTwo, { alias: "Key1" })
        public key1: ForeignKey<ModelTwo>;

        @BelongsTo(() => ModelTwo, { foreignKey: "key1" })
        public modelTwoRel: ModelTwo;

        public someFunction(): string {
          return "123";
        }
      }

      @Entity
      class ModelTwo extends MockTable {
        declare readonly type: "ModelTwo";

        // @ts-expect-error: foreign key must not be linked to a function key
        @HasMany(() => ModelOne, { foreignKey: "someFunction" })
        public modelOneRel: ModelOne[];
      }
    });

    it("requires the attribute of HasMany to be an array", () => {
      @Entity
      class ModelOne extends MockTable {
        declare readonly type: "ModelOne";

        @ForeignKeyAttribute(() => ModelTwo, { alias: "Key1" })
        public key1: ForeignKey<ModelTwo>;

        @BelongsTo(() => ModelTwo, { foreignKey: "key1" })
        public modelTwoRel: ModelTwo;
      }

      @Entity
      class ModelTwo extends MockTable {
        declare readonly type: "ModelTwo";

        // @ts-expect-error: attribute for HasMany must be an array
        @HasMany(() => ModelOne, { foreignKey: "key1" })
        public modelOneRel: ModelOne;
      }
    });

    describe("the foreign key must reference this entity", () => {
      it("accepts a foreign key to this entity", () => {
        @Entity
        class Shop extends MockTable {
          declare readonly type: "Shop";

          // @ts-expect-no-error: Sticker.shopId references Shop
          @HasMany(() => Sticker, { foreignKey: "shopId" })
          public readonly stickers: Sticker[];
        }

        @Entity
        class Sticker extends MockTable {
          declare readonly type: "Sticker";

          @ForeignKeyAttribute(() => Shop)
          public readonly shopId: ForeignKey<Shop>;
        }
      });

      it("rejects a foreign key to another entity", () => {
        @Entity
        class Shop extends MockTable {
          declare readonly type: "Shop";

          // @ts-expect-error: Sticker.kioskId references Kiosk, not Shop
          @HasMany(() => Sticker, { foreignKey: "kioskId" })
          public readonly stickers: Sticker[];
        }

        @Entity
        class Kiosk extends MockTable {
          declare readonly type: "Kiosk";
        }

        @Entity
        class Sticker extends MockTable {
          declare readonly type: "Sticker";

          @ForeignKeyAttribute(() => Kiosk)
          public readonly kioskId: ForeignKey<Kiosk>;
        }
      });

      it("accepts a nullable foreign key to this entity", () => {
        @Entity
        class Shop extends MockTable {
          declare readonly type: "Shop";

          // @ts-expect-no-error: Sticker.shopId references Shop
          @HasMany(() => Sticker, { foreignKey: "shopId" })
          public readonly stickers: Sticker[];
        }

        @Entity
        class Sticker extends MockTable {
          declare readonly type: "Sticker";

          @ForeignKeyAttribute(() => Shop, { nullable: true })
          public readonly shopId?: NullableForeignKey<Shop>;
        }
      });

      it("rejects a nullable foreign key to another entity", () => {
        @Entity
        class Shop extends MockTable {
          declare readonly type: "Shop";

          // @ts-expect-error: Sticker.kioskId references Kiosk, not Shop
          @HasMany(() => Sticker, { foreignKey: "kioskId" })
          public readonly stickers: Sticker[];
        }

        @Entity
        class Kiosk extends MockTable {
          declare readonly type: "Kiosk";
        }

        @Entity
        class Sticker extends MockTable {
          declare readonly type: "Sticker";

          @ForeignKeyAttribute(() => Kiosk, { nullable: true })
          public readonly kioskId?: NullableForeignKey<Kiosk>;
        }
      });

      it("accepts a polymorphic foreign key on each entity it lists", () => {
        @Entity
        class Shop extends MockTable {
          declare readonly type: "Shop";

          // @ts-expect-no-error: Sticker.ownerId lists Shop
          @HasMany(() => Sticker, { foreignKey: "ownerId" })
          public readonly stickers: Sticker[];
        }

        @Entity
        class Kiosk extends MockTable {
          declare readonly type: "Kiosk";

          // @ts-expect-no-error: Sticker.ownerId lists Kiosk
          @HasMany(() => Sticker, { foreignKey: "ownerId" })
          public readonly stickers: Sticker[];
        }

        @Entity
        class Sticker extends MockTable {
          declare readonly type: "Sticker";

          @ForeignKeyAttribute(() => [Shop, Kiosk])
          public readonly ownerId: ForeignKey<Shop | Kiosk>;

          @TypeFieldAttribute({ foreignKey: "ownerId" })
          public readonly ownerType: TypeField<Shop | Kiosk, "ownerId">;
        }
      });

      it("rejects a polymorphic foreign key on an entity it does not list", () => {
        @Entity
        class Stall extends MockTable {
          declare readonly type: "Stall";

          // @ts-expect-error: Sticker.ownerId lists Shop and Kiosk, not Stall
          @HasMany(() => Sticker, { foreignKey: "ownerId" })
          public readonly stickers: Sticker[];
        }

        @Entity
        class Shop extends MockTable {
          declare readonly type: "Shop";
        }

        @Entity
        class Kiosk extends MockTable {
          declare readonly type: "Kiosk";
        }

        @Entity
        class Sticker extends MockTable {
          declare readonly type: "Sticker";

          @ForeignKeyAttribute(() => [Shop, Kiosk])
          public readonly ownerId: ForeignKey<Shop | Kiosk>;

          @TypeFieldAttribute({ foreignKey: "ownerId" })
          public readonly ownerType: TypeField<Shop | Kiosk, "ownerId">;
        }
      });

      it("accepts a bare ForeignKey, which can reference any entity", () => {
        @Entity
        class Shop extends MockTable {
          declare readonly type: "Shop";

          // @ts-expect-no-error: a bare ForeignKey is not tied to an entity
          @HasMany(() => Sticker, { foreignKey: "legacyId" })
          public readonly stickers: Sticker[];
        }

        @Entity
        class Sticker extends MockTable {
          declare readonly type: "Sticker";

          // Declared without a decorator: a bare ForeignKey names no target
          public readonly legacyId: ForeignKey;
        }
      });

      it("rejects an attribute that is not a foreign key", () => {
        @Entity
        class Shop extends MockTable {
          declare readonly type: "Shop";

          // @ts-expect-error: 'label' is not a foreign key
          @HasMany(() => Sticker, { foreignKey: "label" })
          public readonly stickers: Sticker[];
        }

        @Entity
        class Sticker extends MockTable {
          declare readonly type: "Sticker";

          @StringAttribute()
          public readonly label: string;
        }
      });
    });

    describe("the foreign key must reference this entity (uniDirectional)", () => {
      it("accepts a foreign key to this entity", () => {
        @Entity
        class Shop extends MockTable {
          declare readonly type: "Shop";

          // @ts-expect-no-error: Sticker.shopId references Shop
          @HasMany(() => Sticker, {
            foreignKey: "shopId",
            uniDirectional: true
          })
          public readonly stickers: Sticker[];
        }

        @Entity
        class Sticker extends MockTable {
          declare readonly type: "Sticker";

          @ForeignKeyAttribute(() => Shop)
          public readonly shopId: ForeignKey<Shop>;
        }
      });

      it("rejects a foreign key to another entity", () => {
        @Entity
        class Shop extends MockTable {
          declare readonly type: "Shop";

          @HasMany(() => Sticker, {
            // @ts-expect-error: Sticker.kioskId references Kiosk, not Shop
            foreignKey: "kioskId",
            uniDirectional: true
          })
          public readonly stickers: Sticker[];
        }

        @Entity
        class Kiosk extends MockTable {
          declare readonly type: "Kiosk";
        }

        @Entity
        class Sticker extends MockTable {
          declare readonly type: "Sticker";

          @ForeignKeyAttribute(() => Kiosk)
          public readonly kioskId: ForeignKey<Kiosk>;
        }
      });

      it("accepts a nullable foreign key to this entity", () => {
        @Entity
        class Shop extends MockTable {
          declare readonly type: "Shop";

          // @ts-expect-no-error: Sticker.shopId references Shop
          @HasMany(() => Sticker, {
            foreignKey: "shopId",
            uniDirectional: true
          })
          public readonly stickers: Sticker[];
        }

        @Entity
        class Sticker extends MockTable {
          declare readonly type: "Sticker";

          @ForeignKeyAttribute(() => Shop, { nullable: true })
          public readonly shopId?: NullableForeignKey<Shop>;
        }
      });

      it("rejects a nullable foreign key to another entity", () => {
        @Entity
        class Shop extends MockTable {
          declare readonly type: "Shop";

          @HasMany(() => Sticker, {
            // @ts-expect-error: Sticker.kioskId references Kiosk, not Shop
            foreignKey: "kioskId",
            uniDirectional: true
          })
          public readonly stickers: Sticker[];
        }

        @Entity
        class Kiosk extends MockTable {
          declare readonly type: "Kiosk";
        }

        @Entity
        class Sticker extends MockTable {
          declare readonly type: "Sticker";

          @ForeignKeyAttribute(() => Kiosk, { nullable: true })
          public readonly kioskId?: NullableForeignKey<Kiosk>;
        }
      });

      it("accepts a polymorphic foreign key on each entity it lists", () => {
        @Entity
        class Shop extends MockTable {
          declare readonly type: "Shop";

          // @ts-expect-no-error: Sticker.ownerId lists Shop
          @HasMany(() => Sticker, {
            foreignKey: "ownerId",
            uniDirectional: true
          })
          public readonly stickers: Sticker[];
        }

        @Entity
        class Kiosk extends MockTable {
          declare readonly type: "Kiosk";

          // @ts-expect-no-error: Sticker.ownerId lists Kiosk
          @HasMany(() => Sticker, {
            foreignKey: "ownerId",
            uniDirectional: true
          })
          public readonly stickers: Sticker[];
        }

        @Entity
        class Sticker extends MockTable {
          declare readonly type: "Sticker";

          @ForeignKeyAttribute(() => [Shop, Kiosk])
          public readonly ownerId: ForeignKey<Shop | Kiosk>;

          @TypeFieldAttribute({ foreignKey: "ownerId" })
          public readonly ownerType: TypeField<Shop | Kiosk, "ownerId">;
        }
      });

      it("rejects a polymorphic foreign key on an entity it does not list", () => {
        @Entity
        class Stall extends MockTable {
          declare readonly type: "Stall";

          @HasMany(() => Sticker, {
            // @ts-expect-error: Sticker.ownerId lists Shop and Kiosk, not Stall
            foreignKey: "ownerId",
            uniDirectional: true
          })
          public readonly stickers: Sticker[];
        }

        @Entity
        class Shop extends MockTable {
          declare readonly type: "Shop";
        }

        @Entity
        class Kiosk extends MockTable {
          declare readonly type: "Kiosk";
        }

        @Entity
        class Sticker extends MockTable {
          declare readonly type: "Sticker";

          @ForeignKeyAttribute(() => [Shop, Kiosk])
          public readonly ownerId: ForeignKey<Shop | Kiosk>;

          @TypeFieldAttribute({ foreignKey: "ownerId" })
          public readonly ownerType: TypeField<Shop | Kiosk, "ownerId">;
        }
      });

      it("accepts a bare ForeignKey, which can reference any entity", () => {
        @Entity
        class Shop extends MockTable {
          declare readonly type: "Shop";

          // @ts-expect-no-error: a bare ForeignKey is not tied to an entity
          @HasMany(() => Sticker, {
            foreignKey: "legacyId",
            uniDirectional: true
          })
          public readonly stickers: Sticker[];
        }

        @Entity
        class Sticker extends MockTable {
          declare readonly type: "Sticker";

          // Declared without a decorator: a bare ForeignKey names no target
          public readonly legacyId: ForeignKey;
        }
      });

      it("rejects an attribute that is not a foreign key", () => {
        @Entity
        class Shop extends MockTable {
          declare readonly type: "Shop";

          // @ts-expect-error: 'label' is not a foreign key
          @HasMany(() => Sticker, { foreignKey: "label", uniDirectional: true })
          public readonly stickers: Sticker[];
        }

        @Entity
        class Sticker extends MockTable {
          declare readonly type: "Sticker";

          @StringAttribute()
          public readonly label: string;
        }
      });
    });
  });
});
