/* eslint-disable @typescript-eslint/no-unused-vars */
import {
  Entity,
  ForeignKeyAttribute,
  TypeFieldAttribute,
  BelongsTo,
  HasOne,
  HasMany,
  StringAttribute
} from "../../../src/decorators/index.js";
import type {
  NullableForeignKey,
  ForeignKey,
  TypeField
} from "../../../src/types.js";
import {
  MockTable,
  Customer,
  Pet,
  Order,
  Photo,
  Product,
  Showroom
} from "../../integration/mockModels.js";
import Logger from "../../../src/Logger.js";
import Metadata, {
  PolymorphicBelongsToRelationship
} from "../../../src/metadata/index.js";

describe("BelongsTo", () => {
  describe("polymorphic", () => {
    it("registers the relationship with every target and no single target", () => {
      expect.assertions(2);

      const owner = Metadata.getEntity(Photo.name).relationships.owner;

      expect(owner).toBeInstanceOf(PolymorphicBelongsToRelationship);
      expect({ ...owner }).toEqual({
        type: "BelongsTo",
        polymorphic: true,
        propertyName: "owner",
        foreignKey: "ownerId",
        targets: [Product, Showroom]
      });
    });
  });

  describe("types", () => {
    it("the foreign key attribute must be defined on itself", () => {
      @Entity
      class ModelOne extends MockTable {
        declare readonly type: "ModelOne";

        @ForeignKeyAttribute(() => ModelTwo, { alias: "Key1" })
        public key1: ForeignKey<ModelTwo>;

        // @ts-expect-no-error: foreign key can only be linked to a key on itself
        @BelongsTo(() => ModelTwo, { foreignKey: "key1" })
        public modelTwoRel: ModelTwo;
      }

      @Entity
      class ModelTwo extends MockTable {
        declare readonly type: "ModelTwo";

        @HasOne(() => ModelOne, { foreignKey: "key1" })
        public modelOneRel: ModelOne;
      }
    });

    it("requires the foreign key attribute to be of type ForeignKey", () => {
      @Entity
      class ModelOne extends MockTable {
        declare readonly type: "ModelOne";

        @StringAttribute({ alias: "Key1" })
        public key1: string; // This has to be ForeignKey

        // @ts-expect-error: foreign key must be of type ForeignKey
        @BelongsTo(() => ModelTwo, { foreignKey: "key1" })
        public modelTwoRel: ModelTwo;
      }

      @Entity
      class ModelTwo extends MockTable {
        declare readonly type: "ModelTwo";

        // @ts-expect-error: foreign key must be of type ForeignKey
        @HasOne(() => ModelOne, { foreignKey: "key1" })
        public modelOneRel: ModelOne;
      }
    });

    it("BelongsTo -> HasOne: The BelongsTo can be defined as optional if linked through a NullableForeignKey", () => {
      @Entity
      class ModelOne extends MockTable {
        declare readonly type: "ModelOne";

        @ForeignKeyAttribute(() => ModelTwo, { alias: "Key1", nullable: true })
        public key1?: NullableForeignKey<ModelTwo>;

        // @ts-expect-no-error: BelongsTo attribute can be optional when linked through a NullableForeignKey
        @BelongsTo(() => ModelTwo, { foreignKey: "key1" })
        public modelTwoRel?: ModelTwo;
      }

      @Entity
      class ModelTwo extends MockTable {
        declare readonly type: "ModelTwo";

        @HasOne(() => ModelOne, { foreignKey: "key1" })
        public modelOneRel: ModelOne;
      }
    });

    it("BelongsTo -> HasOne: The BelongsTo can not be defined as optional if linked through a ForeignKey (non nullable)", () => {
      @Entity
      class ModelOne extends MockTable {
        declare readonly type: "ModelOne";

        @ForeignKeyAttribute(() => ModelTwo, { alias: "Key1" })
        public key1: ForeignKey<ModelTwo>;

        // @ts-expect-error: BelongsTo attribute can not be optional when linked through a ForeignKey (non nullable)
        @BelongsTo(() => ModelTwo, { foreignKey: "key1" })
        public modelTwoRel?: ModelTwo;
      }

      @Entity
      class ModelTwo extends MockTable {
        declare readonly type: "ModelTwo";

        @HasOne(() => ModelOne, { foreignKey: "key1" })
        public modelOneRel: ModelOne;
      }
    });

    it("BelongsTo -> HasMany: The BelongsTo can be defined as optional if linked through a NullableForeignKey", () => {
      @Entity
      class ModelOne extends MockTable {
        declare readonly type: "ModelOne";

        @ForeignKeyAttribute(() => ModelTwo, { alias: "Key1", nullable: true })
        public key1?: NullableForeignKey<ModelTwo>;

        // @ts-expect-no-error: BelongsTo attribute can be optional when linked through a NullableForeignKey
        @BelongsTo(() => ModelTwo, { foreignKey: "key1" })
        public modelTwoRel?: ModelTwo;
      }

      @Entity
      class ModelTwo extends MockTable {
        declare readonly type: "ModelTwo";

        @HasMany(() => ModelOne, { foreignKey: "key1" })
        public modelOneRels: ModelOne[];
      }
    });

    it("BelongsTo -> HasMany: The BelongsTo can not be defined as optional if linked through a ForeignKey (non nullable)", () => {
      @Entity
      class ModelOne extends MockTable {
        declare readonly type: "ModelOne";

        @ForeignKeyAttribute(() => ModelTwo, { alias: "Key1" })
        public key1: ForeignKey<ModelTwo>;

        // @ts-expect-error: BelongsTo attribute can not be optional when linked through a ForeignKey (non nullable)
        @BelongsTo(() => ModelTwo, { foreignKey: "key1" })
        public modelTwoRel?: ModelTwo;
      }

      @Entity
      class ModelTwo extends MockTable {
        declare readonly type: "ModelTwo";

        @HasMany(() => ModelOne, { foreignKey: "key1" })
        public modelOneRels: ModelOne[];
      }
    });

    it("enforces the foreign key target to match the BelongsTo target", () => {
      @Entity
      class ModelOne extends MockTable {
        declare readonly type: "ModelOne";

        @ForeignKeyAttribute(() => ModelTwo, { alias: "Key1" })
        public key1: ForeignKey<ModelTwo>;

        // @ts-expect-error: foreign key target must match the BelongsTo target
        @BelongsTo(() => ModelThree, { foreignKey: "key1" })
        public modelThreeRel: ModelThree;
      }

      @Entity
      class ModelTwo extends MockTable {
        declare readonly type: "ModelTwo";

        @StringAttribute({ alias: "OnlyOnTwo" })
        public readonly onlyOnTwo: string;
      }

      @Entity
      class ModelThree extends MockTable {
        declare readonly type: "ModelThree";
      }
    });

    it("enforces the foreign key target to match the BelongsTo target when nullable", () => {
      @Entity
      class ModelOne extends MockTable {
        declare readonly type: "ModelOne";

        @ForeignKeyAttribute(() => ModelTwo, { alias: "Key1", nullable: true })
        public key1?: NullableForeignKey<ModelTwo>;

        // @ts-expect-error: foreign key target must match the BelongsTo target
        @BelongsTo(() => ModelThree, { foreignKey: "key1" })
        public modelThreeRel?: ModelThree;
      }

      @Entity
      class ModelTwo extends MockTable {
        declare readonly type: "ModelTwo";

        @StringAttribute({ alias: "OnlyOnTwo" })
        public readonly onlyOnTwo: string;
      }

      @Entity
      class ModelThree extends MockTable {
        declare readonly type: "ModelThree";
      }
    });

    it("does not all the foreign key attribute to be defined on the associated model", () => {
      @Entity
      class ModelOne extends MockTable {
        declare readonly type: "ModelOne";

        @ForeignKeyAttribute(() => ModelTwo, { alias: "Key1" })
        public key1: ForeignKey<ModelTwo>;

        // @ts-expect-error: foreign key can only be linked to a key on itself
        @BelongsTo(() => ModelTwo, { foreignKey: "key2" })
        public modelTwoRel: ModelTwo;
      }

      @Entity
      class ModelTwo extends MockTable {
        declare readonly type: "ModelTwo";

        @StringAttribute({ alias: "Key2" })
        public key2: string;

        @HasOne(() => ModelOne, { foreignKey: "key1" })
        public modelOneRel: ModelOne;
      }
    });

    it("does not all the foreign key attribute to be a relationship attribute", () => {
      @Entity
      class ModelOne extends MockTable {
        declare readonly type: "ModelOne";

        @ForeignKeyAttribute(() => ModelTwo, { alias: "Key1" })
        public key1: ForeignKey<ModelTwo>;

        @ForeignKeyAttribute(() => ModelThree, { alias: "Key3" })
        public key3: ForeignKey<ModelThree>;

        // @ts-expect-error: foreign key cannot be a relationship key
        @BelongsTo(() => ModelTwo, { foreignKey: "modelThreeRel" })
        public modelTwoRel: ModelTwo;

        @BelongsTo(() => ModelThree, { foreignKey: "key3" })
        public modelThreeRel: ModelThree;
      }

      @Entity
      class ModelTwo extends MockTable {
        declare readonly type: "ModelTwo";

        @HasOne(() => ModelOne, { foreignKey: "key1" })
        public modelOneRel: ModelOne;
      }

      @Entity
      class ModelThree extends MockTable {
        declare readonly type: "ModelThree";

        @HasOne(() => ModelOne, { foreignKey: "key3" })
        public modelOneRel: ModelOne;
      }
    });

    it("does not allow the foreign key to be a function key", () => {
      @Entity
      class ModelOne extends MockTable {
        declare readonly type: "ModelOne";

        @ForeignKeyAttribute(() => ModelTwo, { alias: "Key1" })
        public key1: ForeignKey<ModelTwo>;

        // @ts-expect-error: foreign key must not be linked to a function key
        @BelongsTo(() => ModelTwo, { foreignKey: "someFunction" })
        public modelTwoRel: ModelTwo;

        public someFunction(): string {
          return "123";
        }
      }

      @Entity
      class ModelTwo extends MockTable {
        declare readonly type: "ModelTwo";

        @HasOne(() => ModelOne, { foreignKey: "key1" })
        public modelOneRel: ModelOne;
      }
    });

    it("does not allow the attribute of BelongsTo to be an array", () => {
      @Entity
      class ModelOne extends MockTable {
        declare readonly type: "ModelOne";

        @ForeignKeyAttribute(() => ModelTwo, { alias: "Key1" })
        public key1: ForeignKey<ModelTwo>;

        // @ts-expect-error: a BelongsTo rel cannot be an array
        @BelongsTo(() => ModelTwo, { foreignKey: "key1" })
        public modelTwoRel: ModelTwo[];
      }

      @Entity
      class ModelTwo extends MockTable {
        declare readonly type: "ModelTwo";

        @HasOne(() => ModelOne, { foreignKey: "key1" })
        public modelOneRel: ModelOne;
      }
    });

    describe("polymorphic", () => {
      it("accepts the foreign key's classes with the property typed as their union", () => {
        @Entity
        class ModelOne extends MockTable {
          declare readonly type: "ModelOne";

          @ForeignKeyAttribute(() => [Customer, Pet])
          public readonly ownerId: ForeignKey<Customer | Pet>;

          @TypeFieldAttribute({ foreignKey: "ownerId" })
          public readonly ownerType: TypeField<Customer | Pet, "ownerId">;

          // @ts-expect-no-error: same classes as the foreign key, typed as their union
          @BelongsTo(() => [Customer, Pet], { foreignKey: "ownerId" })
          public readonly owner: Customer | Pet;
        }
      });

      it("accepts the classes in any order", () => {
        @Entity
        class ModelOne extends MockTable {
          declare readonly type: "ModelOne";

          @ForeignKeyAttribute(() => [Customer, Pet])
          public readonly ownerId: ForeignKey<Customer | Pet>;

          @TypeFieldAttribute({ foreignKey: "ownerId" })
          public readonly ownerType: TypeField<Customer | Pet, "ownerId">;

          // @ts-expect-no-error: order of the listed classes does not matter
          @BelongsTo(() => [Pet, Customer], { foreignKey: "ownerId" })
          public readonly owner: Customer | Pet;
        }
      });

      it("rejects classes that differ from the foreign key's", () => {
        @Entity
        class ModelOne extends MockTable {
          declare readonly type: "ModelOne";

          @ForeignKeyAttribute(() => [Customer, Pet])
          public readonly ownerId: ForeignKey<Customer | Pet>;

          @TypeFieldAttribute({ foreignKey: "ownerId" })
          public readonly ownerType: TypeField<Customer | Pet, "ownerId">;

          // @ts-expect-error: Order is not a target of the foreign key
          @BelongsTo(() => [Customer, Order], { foreignKey: "ownerId" })
          public readonly owner: Customer | Pet;
        }
      });

      it("rejects a property typed narrower than the targets", () => {
        @Entity
        class ModelOne extends MockTable {
          declare readonly type: "ModelOne";

          @ForeignKeyAttribute(() => [Customer, Pet])
          public readonly ownerId: ForeignKey<Customer | Pet>;

          @TypeFieldAttribute({ foreignKey: "ownerId" })
          public readonly ownerType: TypeField<Customer | Pet, "ownerId">;

          // @ts-expect-error: the property must be typed as Customer | Pet
          @BelongsTo(() => [Customer, Pet], { foreignKey: "ownerId" })
          public readonly owner: Customer;
        }
      });

      it("rejects a single class on a polymorphic foreign key", () => {
        @Entity
        class ModelOne extends MockTable {
          declare readonly type: "ModelOne";

          @ForeignKeyAttribute(() => [Customer, Pet])
          public readonly ownerId: ForeignKey<Customer | Pet>;

          @TypeFieldAttribute({ foreignKey: "ownerId" })
          public readonly ownerType: TypeField<Customer | Pet, "ownerId">;

          // @ts-expect-error: a polymorphic foreign key needs every class listed
          @BelongsTo(() => Customer, { foreignKey: "ownerId" })
          public readonly owner: Customer | Pet;
        }
      });

      it("rejects a list of classes on a single-target foreign key", () => {
        @Entity
        class ModelOne extends MockTable {
          declare readonly type: "ModelOne";

          @ForeignKeyAttribute(() => Customer)
          public readonly customerId: ForeignKey<Customer>;

          // @ts-expect-error: the foreign key targets only Customer
          @BelongsTo(() => [Customer, Pet], { foreignKey: "customerId" })
          public readonly customer: Customer;
        }
      });

      it("requires the property to be optional for a nullable foreign key", () => {
        @Entity
        class ModelOne extends MockTable {
          declare readonly type: "ModelOne";

          @ForeignKeyAttribute(() => [Customer, Pet], {
            nullable: true
          })
          public readonly ownerId?: NullableForeignKey<Customer | Pet>;

          @TypeFieldAttribute({ foreignKey: "ownerId" })
          public readonly ownerType?: TypeField<Customer | Pet, "ownerId">;

          // @ts-expect-no-error: optional for a nullable foreign key
          @BelongsTo(() => [Customer, Pet], { foreignKey: "ownerId" })
          public readonly owner?: Customer | Pet;

          // @ts-expect-error: a nullable foreign key's parent may be absent
          @BelongsTo(() => [Customer, Pet], { foreignKey: "ownerId" })
          public readonly ownerRequired: Customer | Pet;
        }
      });

      it("requires the property for a non-nullable foreign key", () => {
        @Entity
        class ModelOne extends MockTable {
          declare readonly type: "ModelOne";

          @ForeignKeyAttribute(() => [Customer, Pet])
          public readonly ownerId: ForeignKey<Customer | Pet>;

          @TypeFieldAttribute({ foreignKey: "ownerId" })
          public readonly ownerType: TypeField<Customer | Pet, "ownerId">;

          // @ts-expect-error: a non-nullable foreign key always has a parent
          @BelongsTo(() => [Customer, Pet], { foreignKey: "ownerId" })
          public readonly owner?: Customer | Pet;
        }
      });

      it("narrows the parent on its type", () => {
        const check = (photo: Photo): void => {
          if (photo.owner.type === "Showroom") {
            // @ts-expect-no-error: narrowed to Showroom
            Logger.log(photo.owner.name);
            // @ts-expect-error: title is a Product attribute
            Logger.log(photo.owner.title);
          }
        };
        expect(check).toBeDefined();
      });
    });
  });
});
