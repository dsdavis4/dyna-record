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
  Customer,
  Pet,
  Order
} from "../../integration/mockModels.js";
import Metadata from "../../../src/metadata/index.js";
import { ZodEnum, ZodNullable } from "zod";
import { tableItemToEntity } from "../../../src/utils.js";

// Defined at module load so their metadata registers before the first lookup
@Entity
class Leaflet extends MockTable {
  declare readonly type: "Leaflet";

  // Declared above its foreign key: pairing waits for metadata initialization
  @TypeFieldAttribute({ foreignKey: "placementId" })
  public readonly placementType?: TypeField<Customer | Pet, "placementId">;

  @ForeignKeyAttribute(() => [Customer, Pet], { nullable: true })
  public readonly placementId?: NullableForeignKey<Customer | Pet>;
}

describe("TypeFieldAttribute", () => {
  it("registers the type field as an enum of its foreign key's target names, under its alias", () => {
    expect.assertions(3);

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
      type: expect.any(ZodEnum),
      createType: expect.any(ZodEnum)
    });
    expect(typeField.type.safeParse("Order").success).toBe(false);
    expect(Metadata.getEntityTableAttributes(Photo.name).OwnerType.name).toBe(
      "ownerType"
    );
  });

  it("names the type field on its foreign key's metadata", () => {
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
      type: expect.anything(),
      createType: expect.anything()
    });
  });

  it("stores the type field under its property name when no alias is given", () => {
    expect.assertions(2);

    expect(Metadata.getEntityAttributes(Leaflet.name).placementType.alias).toBe(
      "placementType"
    );
    expect(
      Metadata.getEntityTableAttributes(Leaflet.name).placementType.name
    ).toBe("placementType");
  });

  it("takes its nullability from its foreign key", () => {
    expect.assertions(3);

    const attrs = Metadata.getEntityAttributes(Leaflet.name);
    expect(attrs.placementId.nullable).toBe(true);
    expect(attrs.placementType.nullable).toBe(true);
    expect(attrs.placementType.type).toBeInstanceOf(ZodNullable);
  });

  it("pairs a type field declared above its foreign key", () => {
    expect.assertions(2);

    const attrs = Metadata.getEntityAttributes(Leaflet.name);
    expect(attrs.placementId.typeField).toBe("placementType");
    expect(attrs.placementType.typeFieldFor).toBe("placementId");
  });

  it("keeps the foreign key paired with its type field after new instances register it again", () => {
    expect.assertions(2);

    // Each instance runs the decorators' initializers, which register the
    // foreign key again without knowing its type field
    Metadata.getEntityAttributes(Leaflet.name);
    new Leaflet();
    new Photo();

    expect(
      Metadata.getEntityAttributes(Leaflet.name).placementId.typeField
    ).toBe("placementType");
    expect(
      Metadata.getEntity(Photo.name).polymorphicForeignKeyAttributes
    ).toEqual([
      expect.objectContaining({ name: "ownerId", typeField: "ownerType" })
    ]);
  });

  it("reads the type field back from a table item, under its alias", () => {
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

  describe("types", () => {
    it("accepts a type field naming its foreign key", () => {
      @Entity
      class ModelOne extends MockTable {
        declare readonly type: "ModelOne";

        @ForeignKeyAttribute(() => [Customer, Pet])
        public readonly ownerId: ForeignKey<Customer | Pet>;

        // @ts-expect-no-error: the type field names its foreign key and its targets
        @TypeFieldAttribute({ foreignKey: "ownerId" })
        public readonly ownerType: TypeField<Customer | Pet, "ownerId">;
      }
    });

    it("accepts an alias", () => {
      @Entity
      class ModelOne extends MockTable {
        declare readonly type: "ModelOne";

        @ForeignKeyAttribute(() => [Customer, Pet])
        public readonly ownerId: ForeignKey<Customer | Pet>;

        // @ts-expect-no-error: alias is an option
        @TypeFieldAttribute({ foreignKey: "ownerId", alias: "OwnerType" })
        public readonly ownerType: TypeField<Customer | Pet, "ownerId">;
      }
    });

    it("requires the foreignKey option", () => {
      @Entity
      class ModelOne extends MockTable {
        declare readonly type: "ModelOne";

        @ForeignKeyAttribute(() => [Customer, Pet])
        public readonly ownerId: ForeignKey<Customer | Pet>;

        // @ts-expect-error: foreignKey is required
        @TypeFieldAttribute({ alias: "OwnerType" })
        public readonly ownerType: TypeField<Customer | Pet, "ownerId">;
      }
    });

    it("has no nullable option: the type field takes its foreign key's", () => {
      @Entity
      class ModelOne extends MockTable {
        declare readonly type: "ModelOne";

        @ForeignKeyAttribute(() => [Customer, Pet], { nullable: true })
        public readonly ownerId?: NullableForeignKey<Customer | Pet>;

        // @ts-expect-error: nullable is not an option
        @TypeFieldAttribute({ foreignKey: "ownerId", nullable: true })
        public readonly ownerType?: TypeField<Customer | Pet, "ownerId">;
      }
    });

    it("rejects a property not declared as TypeField", () => {
      @Entity
      class ModelOne extends MockTable {
        declare readonly type: "ModelOne";

        // @ts-expect-error: ownerId has no type field
        @ForeignKeyAttribute(() => [Customer, Pet])
        public readonly ownerId: ForeignKey<Customer | Pet>;

        // @ts-expect-error: the property must be declared as TypeField
        @TypeFieldAttribute({ foreignKey: "ownerId" })
        public readonly ownerType: "Customer" | "Pet";
      }
    });

    it("rejects a foreignKey other than the one its type names", () => {
      @Entity
      class ModelOne extends MockTable {
        declare readonly type: "ModelOne";

        @ForeignKeyAttribute(() => [Customer, Pet])
        public readonly ownerId: ForeignKey<Customer | Pet>;

        @TypeFieldAttribute({ foreignKey: "ownerId" })
        public readonly ownerType: TypeField<Customer | Pet, "ownerId">;

        // @ts-expect-error: sponsorId has no type field
        @ForeignKeyAttribute(() => [Customer, Pet])
        public readonly sponsorId: ForeignKey<Customer | Pet>;

        // @ts-expect-error: the type names ownerId, the option sponsorId
        @TypeFieldAttribute({ foreignKey: "sponsorId" })
        public readonly sponsorType: TypeField<Customer | Pet, "ownerId">;
      }
    });

    it("rejects a foreignKey naming no property", () => {
      @Entity
      class ModelOne extends MockTable {
        declare readonly type: "ModelOne";

        // @ts-expect-error: the entity has no ownerId foreign key
        @TypeFieldAttribute({ foreignKey: "ownerId" })
        public readonly ownerType: TypeField<Customer | Pet, "ownerId">;
      }
    });

    it("rejects a foreignKey naming a single-target foreign key", () => {
      @Entity
      class ModelOne extends MockTable {
        declare readonly type: "ModelOne";

        @ForeignKeyAttribute(() => Customer)
        public readonly ownerId: ForeignKey<Customer>;

        // @ts-expect-error: ownerId references only Customer
        @TypeFieldAttribute({ foreignKey: "ownerId" })
        public readonly ownerType: TypeField<Customer | Pet, "ownerId">;
      }
    });

    it("rejects a foreignKey naming a string attribute", () => {
      @Entity
      class ModelOne extends MockTable {
        declare readonly type: "ModelOne";

        @StringAttribute()
        public readonly ownerId: string;

        // @ts-expect-error: ownerId is not a foreign key
        @TypeFieldAttribute({ foreignKey: "ownerId" })
        public readonly ownerType: TypeField<Customer | Pet, "ownerId">;
      }
    });

    it("rejects a type field over other targets than its foreign key's", () => {
      @Entity
      class ModelOne extends MockTable {
        declare readonly type: "ModelOne";

        // @ts-expect-error: no type field covers Customer | Pet
        @ForeignKeyAttribute(() => [Customer, Pet])
        public readonly ownerId: ForeignKey<Customer | Pet>;

        // @ts-expect-error: ownerId references Customer | Pet, not Customer | Order
        @TypeFieldAttribute({ foreignKey: "ownerId" })
        public readonly ownerType: TypeField<Customer | Order, "ownerId">;
      }
    });

    it("rejects an optional type field for a required foreign key", () => {
      @Entity
      class ModelOne extends MockTable {
        declare readonly type: "ModelOne";

        @ForeignKeyAttribute(() => [Customer, Pet])
        public readonly ownerId: ForeignKey<Customer | Pet>;

        // @ts-expect-error: a required foreign key's type field is required
        @TypeFieldAttribute({ foreignKey: "ownerId" })
        public readonly ownerType?: TypeField<Customer | Pet, "ownerId">;
      }
    });

    it("rejects a required type field for a nullable foreign key", () => {
      @Entity
      class ModelOne extends MockTable {
        declare readonly type: "ModelOne";

        @ForeignKeyAttribute(() => [Customer, Pet], { nullable: true })
        public readonly ownerId?: NullableForeignKey<Customer | Pet>;

        // @ts-expect-error: a nullable foreign key's type field is optional
        @TypeFieldAttribute({ foreignKey: "ownerId" })
        public readonly ownerType: TypeField<Customer | Pet, "ownerId">;
      }
    });

    it("types the type field as the targets' type names", () => {
      const check = (photo: Photo): void => {
        // @ts-expect-no-error: the type field reads as the target type names
        const name: "Product" | "Showroom" = photo.ownerType;
        // @ts-expect-error: 'Order' is not one of the targets
        const other: typeof photo.ownerType = "Order";
      };
      expect(check).toBeDefined();
    });
  });
});
