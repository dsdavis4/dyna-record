/* eslint-disable @typescript-eslint/no-unused-vars */
import {
  Entity,
  ForeignKeyAttribute,
  StringAttribute
} from "../../../src/decorators/index.js";
import type {
  NullableForeignKey,
  ForeignKey,
  EntityType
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
import { ZodEnum, ZodNullable, ZodOptional, ZodString } from "zod";
import { tableItemToEntity } from "../../../src/utils.js";

// Defined at module load so its metadata registers before the first lookup
@Entity
class Banner extends MockTable {
  declare readonly type: "Banner";

  @ForeignKeyAttribute(() => [Customer, Pet], {
    discriminator: "placementType",
    nullable: true
  })
  public readonly placementId?: NullableForeignKey<Customer | Pet>;

  declare readonly placementType?: EntityType<Customer | Pet, "placementId">;
}

describe("ForeignKeyAttribute", () => {
  it("uses the provided table alias as attribute metadata if one is provided", () => {
    expect.assertions(1);

    expect(Metadata.getEntityAttributes(Order.name).customerId).toEqual({
      name: "customerId",
      alias: "CustomerId",
      nullable: false,
      kind: "foreignKey",
      foreignKeyTarget: Customer,
      type: expect.any(ZodString)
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
      type: expect.any(ZodString)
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
      type: expect.any(ZodNullable)
    });
    expect(attr.type).toBeInstanceOf(ZodNullable);
    expect((attr.type as ZodNullable).unwrap()).toBeInstanceOf(ZodOptional);
    expect(
      ((attr.type as ZodNullable).unwrap() as ZodOptional).unwrap()
    ).toBeInstanceOf(ZodString);
  });

  describe("polymorphic foreign keys", () => {
    it("registers the foreign key with its targets and type field", () => {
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
        type: expect.any(ZodString)
      });
    });

    it("registers the type field as an enum of the target names with its alias", () => {
      expect.assertions(2);

      const typeField = Metadata.getEntityAttributes(Photo.name).ownerType;
      expect(typeField).toEqual({
        name: "ownerType",
        alias: "OwnerType",
        nullable: false,
        kind: "enum",
        foreignKeyTarget: undefined,
        foreignKeyTargets: undefined,
        typeField: undefined,
        typeFieldFor: "ownerId",
        enumValues: ["Product", "Showroom"],
        objectSchema: undefined,
        partialType: undefined,
        serializers: undefined,
        type: expect.any(ZodEnum)
      });
      expect(typeField.type.safeParse("Order").success).toBe(false);
    });

    it("finds the type field under its alias", () => {
      expect.assertions(1);

      expect(Metadata.getEntityTableAttributes(Photo.name).OwnerType.name).toBe(
        "ownerType"
      );
    });

    it("stores the type field under its property name when no discriminatorAlias is given", () => {
      expect.assertions(3);

      expect(
        Metadata.getEntityAttributes(Banner.name).placementType.alias
      ).toBe("placementType");
      expect(
        Metadata.getEntityTableAttributes(Banner.name).placementType.name
      ).toBe("placementType");

      const banner = tableItemToEntity(Banner, {
        PK: "Banner#1",
        SK: "Banner",
        Id: "1",
        Type: "Banner",
        placementId: "c1",
        placementType: "Customer",
        CreatedAt: "2026-12-01T00:00:00.000Z",
        UpdatedAt: "2026-12-01T00:00:00.000Z"
      });
      expect(banner.placementType).toBe("Customer");
    });

    it("makes the type field and foreign key nullable together", () => {
      expect.assertions(2);

      const attrs = Metadata.getEntityAttributes(Banner.name);
      expect(attrs.placementId.nullable).toBe(true);
      expect(attrs.placementType.nullable).toBe(true);
    });

    it("reads the declared type field back from a table item", () => {
      expect.assertions(2);

      const photo = tableItemToEntity(Photo, {
        PK: "Photo#1",
        SK: "Photo",
        id: "1",
        type: "Photo",
        OwnerId: "s1",
        OwnerType: "Showroom",
        Url: "cover.png",
        createdAt: "2026-12-01T00:00:00.000Z",
        updatedAt: "2026-12-01T00:00:00.000Z"
      });

      expect(photo).toBeInstanceOf(Photo);
      expect(photo.ownerType).toBe("Showroom");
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
          @ForeignKeyAttribute(() => [Customer, Pet], {
            discriminator: "ownerType"
          })
          public readonly ownerId: ForeignKey<Customer | Pet>;

          declare readonly ownerType: EntityType<Customer | Pet, "ownerId">;
        }
      });

      it("accepts the classes in any order", () => {
        @Entity
        class ModelOne extends MockTable {
          declare readonly type: "ModelOne";

          // @ts-expect-no-error: order of the listed classes does not matter
          @ForeignKeyAttribute(() => [Pet, Customer], {
            discriminator: "ownerType"
          })
          public readonly ownerId: ForeignKey<Customer | Pet>;

          declare readonly ownerType: EntityType<Customer | Pet, "ownerId">;
        }
      });

      it("rejects a foreign key to a different set of classes", () => {
        @Entity
        class ModelOne extends MockTable {
          declare readonly type: "ModelOne";

          // @ts-expect-error: the foreign key targets Order, which is not listed
          @ForeignKeyAttribute(() => [Customer, Pet], {
            discriminator: "ownerType"
          })
          public readonly ownerId: ForeignKey<Customer | Order>;

          declare readonly ownerType: EntityType<Customer | Pet, "ownerId">;
        }
      });

      it("rejects a foreign key to fewer classes than listed", () => {
        @Entity
        class ModelOne extends MockTable {
          declare readonly type: "ModelOne";

          // @ts-expect-error: the foreign key targets only Customer
          @ForeignKeyAttribute(() => [Customer, Pet], {
            discriminator: "ownerType"
          })
          public readonly ownerId: ForeignKey<Customer>;

          declare readonly ownerType: EntityType<Customer | Pet, "ownerId">;
        }
      });

      it("rejects a foreign key to more classes than listed", () => {
        @Entity
        class ModelOne extends MockTable {
          declare readonly type: "ModelOne";

          // @ts-expect-error: the foreign key also targets Order
          @ForeignKeyAttribute(() => [Customer, Pet], {
            discriminator: "ownerType"
          })
          public readonly ownerId: ForeignKey<Customer | Pet | Order>;

          declare readonly ownerType: EntityType<Customer | Pet, "ownerId">;
        }
      });

      it("requires discriminator", () => {
        @Entity
        class ModelOne extends MockTable {
          declare readonly type: "ModelOne";

          // @ts-expect-error: a polymorphic foreign key must name its type field
          @ForeignKeyAttribute(() => [Customer, Pet])
          public readonly ownerId: ForeignKey<Customer | Pet>;
        }
      });

      it("rejects a discriminator naming no property", () => {
        @Entity
        class ModelOne extends MockTable {
          declare readonly type: "ModelOne";

          // @ts-expect-error: 'ownerKind' is not declared on the entity
          @ForeignKeyAttribute(() => [Customer, Pet], {
            discriminator: "ownerKind"
          })
          public readonly ownerId: ForeignKey<Customer | Pet>;

          declare readonly ownerType: EntityType<Customer | Pet, "ownerId">;
        }
      });

      it("rejects a discriminator naming a plain string property", () => {
        @Entity
        class ModelOne extends MockTable {
          declare readonly type: "ModelOne";

          // @ts-expect-error: the type field must be declared as EntityType

          @ForeignKeyAttribute(() => [Customer, Pet], {
            discriminator: "ownerType"
          })
          public readonly ownerId: ForeignKey<Customer | Pet>;

          declare readonly ownerType: string;
        }
      });

      it("rejects a type field declared for other targets", () => {
        @Entity
        class ModelOne extends MockTable {
          declare readonly type: "ModelOne";

          // @ts-expect-error: the type field is declared for Customer | Order

          @ForeignKeyAttribute(() => [Customer, Pet], {
            discriminator: "ownerType"
          })
          public readonly ownerId: ForeignKey<Customer | Pet>;

          declare readonly ownerType: EntityType<Customer | Order, "ownerId">;
        }
      });

      it("rejects a type field declared for another foreign key", () => {
        @Entity
        class ModelOne extends MockTable {
          declare readonly type: "ModelOne";

          // @ts-expect-error: the type field belongs to 'otherId'

          @ForeignKeyAttribute(() => [Customer, Pet], {
            discriminator: "ownerType"
          })
          public readonly ownerId: ForeignKey<Customer | Pet>;

          declare readonly ownerType: EntityType<Customer | Pet, "otherId">;
        }
      });

      it("keeps two polymorphic foreign keys apart", () => {
        @Entity
        class ModelOne extends MockTable {
          declare readonly type: "ModelOne";

          // @ts-expect-no-error: each foreign key names its own type field
          @ForeignKeyAttribute(() => [Customer, Pet], {
            discriminator: "ownerType"
          })
          public readonly ownerId: ForeignKey<Customer | Pet>;

          declare readonly ownerType: EntityType<Customer | Pet, "ownerId">;

          // @ts-expect-no-error: each foreign key names its own type field
          @ForeignKeyAttribute(() => [Customer, Pet], {
            discriminator: "sponsorType"
          })
          public readonly sponsorId: ForeignKey<Customer | Pet>;

          declare readonly sponsorType: EntityType<Customer | Pet, "sponsorId">;
        }
      });

      it("rejects swapped type fields between two polymorphic foreign keys", () => {
        @Entity
        class ModelOne extends MockTable {
          declare readonly type: "ModelOne";

          // @ts-expect-error: 'sponsorType' belongs to 'sponsorId'

          @ForeignKeyAttribute(() => [Customer, Pet], {
            discriminator: "sponsorType"
          })
          public readonly ownerId: ForeignKey<Customer | Pet>;

          declare readonly ownerType: EntityType<Customer | Pet, "ownerId">;

          @ForeignKeyAttribute(() => [Customer, Pet], {
            discriminator: "sponsorType"
          })
          public readonly sponsorId: ForeignKey<Customer | Pet>;

          declare readonly sponsorType: EntityType<Customer | Pet, "sponsorId">;
        }
      });

      it("accepts a nullable foreign key with an optional type field", () => {
        @Entity
        class ModelOne extends MockTable {
          declare readonly type: "ModelOne";

          // @ts-expect-no-error: nullable foreign key and optional type field
          @ForeignKeyAttribute(() => [Customer, Pet], {
            discriminator: "ownerType",
            nullable: true
          })
          public readonly ownerId?: NullableForeignKey<Customer | Pet>;

          declare readonly ownerType?: EntityType<Customer | Pet, "ownerId">;
        }
      });

      it("rejects a nullable option on a ForeignKey", () => {
        @Entity
        class ModelOne extends MockTable {
          declare readonly type: "ModelOne";

          // @ts-expect-error: nullable requires a NullableForeignKey
          @ForeignKeyAttribute(() => [Customer, Pet], {
            discriminator: "ownerType",
            nullable: true
          })
          public readonly ownerId: ForeignKey<Customer | Pet>;

          declare readonly ownerType: EntityType<Customer | Pet, "ownerId">;
        }
      });

      it("rejects a NullableForeignKey without the nullable option", () => {
        @Entity
        class ModelOne extends MockTable {
          declare readonly type: "ModelOne";

          // @ts-expect-error: a NullableForeignKey requires nullable: true
          @ForeignKeyAttribute(() => [Customer, Pet], {
            discriminator: "ownerType"
          })
          public readonly ownerId?: NullableForeignKey<Customer | Pet>;

          declare readonly ownerType?: EntityType<Customer | Pet, "ownerId">;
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
