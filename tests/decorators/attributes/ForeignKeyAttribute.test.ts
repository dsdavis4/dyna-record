/* eslint-disable @typescript-eslint/no-unused-vars */
import {
  Entity,
  ForeignKeyAttribute,
  TypeFieldAttribute,
  StringAttribute
} from "../../../src/decorators/index.js";
import type {
  NullableForeignKey,
  ForeignKey,
  TypeField
} from "../../../src/types.js";
import {
  MockTable,
  Photo,
  Product,
  Showroom,
  Pet,
  Order,
  Assignment,
  MyClassWithAllAttributeTypes,
  Customer,
  Course
} from "../../integration/mockModels.js";
import Metadata from "../../../src/metadata/index.js";
import Logger from "../../../src/Logger.js";
import { ZodNullable, ZodOptional, ZodString } from "zod";

describe("ForeignKeyAttribute", () => {
  it("uses the provided table alias as attribute metadata if one is provided", () => {
    expect.assertions(1);

    expect(Metadata.getEntityAttributes(Order.name).customerId).toEqual({
      name: "customerId",
      alias: "CustomerId",
      nullable: false,
      kind: "foreignKey",
      foreignKeyTarget: Customer,
      type: expect.any(ZodString),
      createType: expect.any(ZodString)
    });
  });

  it("defaults attribute metadata alias to the table key if alias is not provided", () => {
    expect.assertions(1);

    expect(Metadata.getEntityAttributes(Assignment.name).courseId).toEqual({
      name: "courseId",
      alias: "courseId",
      nullable: false,
      kind: "foreignKey",
      foreignKeyTarget: Course,
      type: expect.any(ZodString),
      createType: expect.any(ZodString)
    });
  });

  it("zod type is optional if nullable is true", () => {
    expect.assertions(4);

    const attr = Metadata.getEntityAttributes(
      MyClassWithAllAttributeTypes.name
    ).nullableForeignKeyAttribute;
    expect(attr).toEqual({
      name: "nullableForeignKeyAttribute",
      alias: "nullableForeignKeyAttribute",
      nullable: true,
      kind: "foreignKey",
      foreignKeyTarget: Customer,
      type: expect.any(ZodNullable),
      createType: expect.any(ZodOptional)
    });
    expect(attr.type).toBeInstanceOf(ZodNullable);
    expect((attr.type as ZodNullable).unwrap()).toBeInstanceOf(ZodOptional);
    expect(
      ((attr.type as ZodNullable).unwrap() as ZodOptional).unwrap()
    ).toBeInstanceOf(ZodString);
  });

  describe("polymorphic foreign keys", () => {
    it("registers the foreign key with its targets", () => {
      expect.assertions(1);

      expect(Metadata.getEntityAttributes(Photo.name).ownerId).toEqual({
        name: "ownerId",
        alias: "OwnerId",
        nullable: false,
        kind: "foreignKey",
        foreignKeyTarget: undefined,
        foreignKeyTargets: [Product, Showroom],
        typeField: "ownerType",
        typeFieldFor: undefined,
        enumValues: undefined,
        objectSchema: undefined,
        partialType: undefined,
        serializers: undefined,
        type: expect.any(ZodString),
        createType: expect.any(ZodString)
      });
    });
  });

  describe("types", () => {
    it("does not have an error if the decorator is applied to an attribute of type ForeignKey", () => {
      @Entity
      class ModelOne extends MockTable {
        declare readonly type: "ModelOne";

        // @ts-expect-no-error: Attribute can be applied to an attribute of type ForeignKey
        @ForeignKeyAttribute(() => Customer, { alias: "Key1" })
        public key1: ForeignKey<Customer>;
      }
    });

    it("has an error if the decorator is applied to an attribute of type NullableForeignKey when its not nullable", () => {
      @Entity
      class ModelOne extends MockTable {
        declare readonly type: "ModelOne";

        // @ts-expect-error: Attribute can not be applied to an attribute of type NullableForeignKey
        @ForeignKeyAttribute(() => Customer, { alias: "Key1" })
        public key1: NullableForeignKey<Customer>;
      }
    });

    it("has an error if the decorator is applied to an attribute of type ForeignKey when its nullable", () => {
      @Entity
      class ModelOne extends MockTable {
        declare readonly type: "ModelOne";

        // @ts-expect-error: Attribute can not be applied to an attribute of type NullableForeignKey
        @ForeignKeyAttribute(() => Customer, { alias: "Key1", nullable: true })
        public key1: ForeignKey<Customer>;
      }
    });

    it("has an error if the decorator is applied to an attribute of type string", () => {
      @Entity
      class ModelOne extends MockTable {
        declare readonly type: "ModelOne";

        // @ts-expect-error: Attribute can not be applied to an attribute of type string
        @ForeignKeyAttribute(() => Customer, { alias: "Key1" })
        public key1: string;
      }
    });

    it("has an error if the decorator is applied to an attribute of type ForeignKey but its optional", () => {
      @Entity
      class ModelOne extends MockTable {
        declare readonly type: "ModelOne";

        // @ts-expect-error: Attribute cannot be applied to an optional property
        @ForeignKeyAttribute(() => Customer, { alias: "Key1" })
        public key1?: ForeignKey<Customer>;
      }
    });

    it("'alias' is optional", () => {
      @Entity
      class ModelOne extends MockTable {
        declare readonly type: "ModelOne";

        // @ts-expect-no-error: 'alias' is optional
        @ForeignKeyAttribute(() => Customer)
        public key1: ForeignKey<Customer>;
      }
    });

    it("if nullable is false the attribute can is required", () => {
      @Entity
      class SomeModel extends MockTable {
        declare readonly type: "SomeModel";

        // @ts-expect-no-error: Nullable properties are required
        @ForeignKeyAttribute(() => Customer, { alias: "Key1", nullable: false })
        public key1: ForeignKey<Customer>;

        // @ts-expect-error: Nullable properties are required
        @ForeignKeyAttribute(() => Customer, { alias: "Key2", nullable: false })
        public key2?: ForeignKey<Customer>;
      }
    });

    it("nullable defaults to false and makes the property required", () => {
      @Entity
      class SomeModel extends MockTable {
        declare readonly type: "SomeModel";

        // @ts-expect-no-error: Nullable properties are required
        @ForeignKeyAttribute(() => Customer, { alias: "Key1" })
        public key1: ForeignKey<Customer>;

        // @ts-expect-error: Nullable properties are required
        @ForeignKeyAttribute(() => Customer, { alias: "Key2" })
        public key2?: ForeignKey<Customer>;
      }
    });

    it("when nullable is true, it will allow the property to be optional and be NullableForeignKey", () => {
      @Entity
      class SomeModel extends MockTable {
        declare readonly type: "SomeModel";

        // @ts-expect-no-error: Nullable properties are optional
        @ForeignKeyAttribute(() => Customer, { alias: "Key1", nullable: true })
        public key1?: NullableForeignKey<Customer>;
      }
    });

    it("ForeignKey target must be of type DynaRecord", () => {
      interface TargetTest1 {
        someThing: string;
      }

      @Entity
      class SomeModel extends MockTable {
        declare readonly type: "SomeModel";

        // @ts-expect-error: Target must be of type DynaRecord"
        @ForeignKeyAttribute(() => TargetTest1, { alias: "Key1" })
        // @ts-expect-error: Target must be of type DynaRecord"
        public key1: ForeignKey<TargetTest1>;
      }
    });

    it("ForeignKey target match decorator target", () => {
      @Entity
      class OtherModel1 extends MockTable {
        declare readonly type: "OtherModel1";

        @StringAttribute({ alias: "TheKey1" })
        public theKey1: string;
      }

      @Entity
      class OtherModel2 extends MockTable {
        declare readonly type: "OtherModel2";

        @StringAttribute({ alias: "TheKey2" })
        public theKey2: string;
      }

      @Entity
      class SomeModel extends MockTable {
        declare readonly type: "SomeModel";

        // @ts-expect-error: target match decorator target
        @ForeignKeyAttribute(() => OtherModel1, { alias: "Key1" })
        public key1: ForeignKey<OtherModel2>;
      }
    });

    it("NullableForeignKey target must be of type DynaRecord", () => {
      interface TargetTest2 {
        someThing: string;
      }

      @Entity
      class SomeModel extends MockTable {
        declare readonly type: "SomeModel";

        // @ts-expect-error: Target must be of type DynaRecord"
        @ForeignKeyAttribute(() => TargetTest2, {
          alias: "Key1",
          nullable: true
        })
        // @ts-expect-error: Target must be of type DynaRecord"
        public key1?: NullableForeignKey<TargetTest2>;
      }
    });

    it("NullableForeignKey target match decorator target", () => {
      @Entity
      class OtherModel1 extends MockTable {
        declare readonly type: "OtherModel1";

        @StringAttribute({ alias: "TheKey1" })
        public theKey1: string;
      }

      @Entity
      class OtherModel2 extends MockTable {
        declare readonly type: "OtherModel2";

        @StringAttribute({ alias: "TheKey2" })
        public theKey2: string;
      }

      @Entity
      class SomeModel extends MockTable {
        declare readonly type: "SomeModel";

        // @ts-expect-error: target match decorator target
        @ForeignKeyAttribute(() => OtherModel1, {
          alias: "Key1",
          nullable: true
        })
        public key1: NullableForeignKey<OtherModel2>;
      }
    });

    describe("polymorphic", () => {
      it("accepts a foreign key to exactly the listed classes with its type field", () => {
        @Entity
        class ModelOne extends MockTable {
          declare readonly type: "ModelOne";

          // @ts-expect-no-error: the foreign key targets exactly the listed classes
          @ForeignKeyAttribute(() => [Customer, Pet])
          public readonly ownerId: ForeignKey<Customer | Pet>;

          // @ts-expect-no-error: the type field names its foreign key and targets
          @TypeFieldAttribute({ foreignKey: "ownerId" })
          public readonly ownerType: TypeField<Customer | Pet, "ownerId">;
        }
      });

      it("accepts the classes in any order", () => {
        @Entity
        class ModelOne extends MockTable {
          declare readonly type: "ModelOne";

          // @ts-expect-no-error: order of the listed classes does not matter
          @ForeignKeyAttribute(() => [Pet, Customer])
          public readonly ownerId: ForeignKey<Customer | Pet>;

          @TypeFieldAttribute({ foreignKey: "ownerId" })
          public readonly ownerType: TypeField<Customer | Pet, "ownerId">;
        }
      });

      it("accepts a type field declared above its foreign key", () => {
        @Entity
        class ModelOne extends MockTable {
          declare readonly type: "ModelOne";

          // @ts-expect-no-error: declaration order does not matter
          @TypeFieldAttribute({ foreignKey: "ownerId" })
          public readonly ownerType: TypeField<Customer | Pet, "ownerId">;

          // @ts-expect-no-error: declaration order does not matter
          @ForeignKeyAttribute(() => [Customer, Pet])
          public readonly ownerId: ForeignKey<Customer | Pet>;
        }
      });

      it("rejects a foreign key to a different set of classes", () => {
        @Entity
        class ModelOne extends MockTable {
          declare readonly type: "ModelOne";

          // @ts-expect-error: the foreign key targets Order, which is not listed
          @ForeignKeyAttribute(() => [Customer, Pet])
          public readonly ownerId: ForeignKey<Customer | Order>;

          // @ts-expect-error: ownerId is not a foreign key to the type field's targets
          @TypeFieldAttribute({ foreignKey: "ownerId" })
          public readonly ownerType: TypeField<Customer | Pet, "ownerId">;
        }
      });

      it("rejects a foreign key to fewer classes than listed", () => {
        @Entity
        class ModelOne extends MockTable {
          declare readonly type: "ModelOne";

          // @ts-expect-error: the foreign key targets only Customer
          @ForeignKeyAttribute(() => [Customer, Pet])
          public readonly ownerId: ForeignKey<Customer>;

          // @ts-expect-error: ownerId is not a foreign key to the type field's targets
          @TypeFieldAttribute({ foreignKey: "ownerId" })
          public readonly ownerType: TypeField<Customer | Pet, "ownerId">;
        }
      });

      it("rejects a foreign key to more classes than listed", () => {
        @Entity
        class ModelOne extends MockTable {
          declare readonly type: "ModelOne";

          // @ts-expect-error: the foreign key also targets Order
          @ForeignKeyAttribute(() => [Customer, Pet])
          public readonly ownerId: ForeignKey<Customer | Pet | Order>;

          // @ts-expect-error: ownerId is not a foreign key to the type field's targets
          @TypeFieldAttribute({ foreignKey: "ownerId" })
          public readonly ownerType: TypeField<Customer | Pet, "ownerId">;
        }
      });

      it("requires a type field", () => {
        @Entity
        class ModelOne extends MockTable {
          declare readonly type: "ModelOne";

          // @ts-expect-error: a polymorphic foreign key must have a type field
          @ForeignKeyAttribute(() => [Customer, Pet])
          public readonly ownerId: ForeignKey<Customer | Pet>;
        }
      });

      it("requires a type field even when options are given", () => {
        @Entity
        class ModelOne extends MockTable {
          declare readonly type: "ModelOne";

          // @ts-expect-error: a polymorphic foreign key must have a type field
          @ForeignKeyAttribute(() => [Customer, Pet], { alias: "OwnerId" })
          public readonly ownerId: ForeignKey<Customer | Pet>;
        }
      });

      it("does not count a plain string property as the type field", () => {
        @Entity
        class ModelOne extends MockTable {
          declare readonly type: "ModelOne";

          // @ts-expect-error: the type field must be declared as TypeField
          @ForeignKeyAttribute(() => [Customer, Pet])
          public readonly ownerId: ForeignKey<Customer | Pet>;

          // @ts-expect-error: the type field must be declared as TypeField
          @TypeFieldAttribute({ foreignKey: "ownerId" })
          public readonly ownerType: string;
        }
      });

      it("does not count a type field declared for other targets", () => {
        @Entity
        class ModelOne extends MockTable {
          declare readonly type: "ModelOne";

          // @ts-expect-error: the only type field is declared for Customer | Order
          @ForeignKeyAttribute(() => [Customer, Pet])
          public readonly ownerId: ForeignKey<Customer | Pet>;

          // @ts-expect-error: ownerId is not a foreign key to Customer | Order
          @TypeFieldAttribute({ foreignKey: "ownerId" })
          public readonly ownerType: TypeField<Customer | Order, "ownerId">;
        }
      });

      it("does not count a type field declared for another foreign key", () => {
        @Entity
        class ModelOne extends MockTable {
          declare readonly type: "ModelOne";

          // @ts-expect-error: the only type field belongs to 'otherId'
          @ForeignKeyAttribute(() => [Customer, Pet])
          public readonly ownerId: ForeignKey<Customer | Pet>;

          // @ts-expect-error: the entity has no 'otherId' foreign key
          @TypeFieldAttribute({ foreignKey: "otherId" })
          public readonly ownerType: TypeField<Customer | Pet, "otherId">;
        }
      });

      it("keeps two polymorphic foreign keys apart", () => {
        @Entity
        class ModelOne extends MockTable {
          declare readonly type: "ModelOne";

          // @ts-expect-no-error: each foreign key has its own type field
          @ForeignKeyAttribute(() => [Customer, Pet])
          public readonly ownerId: ForeignKey<Customer | Pet>;

          @TypeFieldAttribute({ foreignKey: "ownerId" })
          public readonly ownerType: TypeField<Customer | Pet, "ownerId">;

          // @ts-expect-no-error: each foreign key has its own type field
          @ForeignKeyAttribute(() => [Customer, Pet])
          public readonly sponsorId: ForeignKey<Customer | Pet>;

          @TypeFieldAttribute({ foreignKey: "sponsorId" })
          public readonly sponsorType: TypeField<Customer | Pet, "sponsorId">;
        }
      });

      it("rejects one type field serving two polymorphic foreign keys", () => {
        @Entity
        class ModelOne extends MockTable {
          declare readonly type: "ModelOne";

          @ForeignKeyAttribute(() => [Customer, Pet])
          public readonly ownerId: ForeignKey<Customer | Pet>;

          @TypeFieldAttribute({ foreignKey: "ownerId" })
          public readonly ownerType: TypeField<Customer | Pet, "ownerId">;

          // @ts-expect-error: 'ownerType' belongs to 'ownerId', so sponsorId has none
          @ForeignKeyAttribute(() => [Customer, Pet])
          public readonly sponsorId: ForeignKey<Customer | Pet>;
        }
      });

      it("accepts a nullable foreign key with an optional type field", () => {
        @Entity
        class ModelOne extends MockTable {
          declare readonly type: "ModelOne";

          // @ts-expect-no-error: nullable foreign key and optional type field
          @ForeignKeyAttribute(() => [Customer, Pet], {
            nullable: true
          })
          public readonly ownerId?: NullableForeignKey<Customer | Pet>;

          // @ts-expect-no-error: nullable foreign key and optional type field
          @TypeFieldAttribute({ foreignKey: "ownerId" })
          public readonly ownerType?: TypeField<Customer | Pet, "ownerId">;
        }
      });

      it("rejects a nullable option on a ForeignKey", () => {
        @Entity
        class ModelOne extends MockTable {
          declare readonly type: "ModelOne";

          // @ts-expect-error: nullable requires a NullableForeignKey
          @ForeignKeyAttribute(() => [Customer, Pet], {
            nullable: true
          })
          public readonly ownerId: ForeignKey<Customer | Pet>;

          @TypeFieldAttribute({ foreignKey: "ownerId" })
          public readonly ownerType: TypeField<Customer | Pet, "ownerId">;
        }
      });

      it("rejects a NullableForeignKey without the nullable option", () => {
        @Entity
        class ModelOne extends MockTable {
          declare readonly type: "ModelOne";

          // @ts-expect-error: a NullableForeignKey requires nullable: true
          @ForeignKeyAttribute(() => [Customer, Pet])
          public readonly ownerId?: NullableForeignKey<Customer | Pet>;

          @TypeFieldAttribute({ foreignKey: "ownerId" })
          public readonly ownerType?: TypeField<Customer | Pet, "ownerId">;
        }
      });

      it("rejects a single class on a foreign key to several", () => {
        @Entity
        class ModelOne extends MockTable {
          declare readonly type: "ModelOne";

          // @ts-expect-error: a foreign key to several entities must list them all
          @ForeignKeyAttribute(() => Customer)
          public readonly ownerId: ForeignKey<Customer | Pet>;
        }
      });

      it("types the type field as the targets' type names", () => {
        const check = (photo: Photo): void => {
          // @ts-expect-no-error: the type field reads as the target type names
          const name: "Product" | "Showroom" = photo.ownerType;
          // @ts-expect-error: 'Order' is not one of the targets
          const other: typeof photo.ownerType = "Order";
          Logger.log(name, other);
        };
        expect(check).toBeDefined();
      });
    });
  });
});
