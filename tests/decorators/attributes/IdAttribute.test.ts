/* eslint-disable @typescript-eslint/no-unused-vars */
import {
  Entity,
  ForeignKeyAttribute,
  IdAttribute,
  NumberAttribute,
  StringAttribute,
  TypeFieldAttribute,
  type ForeignKey,
  type TypeField
} from "../../../src/index.js";
import Metadata from "../../../src/metadata/index.js";
import {
  GalleryTable,
  MockTable,
  Product,
  Showroom,
  Vendor
} from "../../integration/mockModels.js";

@Entity
class CustomIdModel extends MockTable {
  declare readonly type: "CustomIdModel";

  @IdAttribute
  @StringAttribute({ alias: "MyAttribute" })
  public myAttribute: IdAttribute;

  public someMethod(): string {
    return "abc123";
  }
}

@Entity
class DefaultIdModel extends MockTable {
  declare readonly type: "DefaultIdModel";

  @StringAttribute({ alias: "MyAttribute" })
  public myAttribute: string;

  public someMethod(): string {
    return "abc123";
  }
}

describe("IdAttribute", () => {
  it("will set idField in entity metadata", () => {
    expect.assertions(2);

    // id override field present when IdAttribute decorator is applied
    expect(Metadata.getEntity(CustomIdModel.name).idField).toEqual(
      "myAttribute"
    );

    // id override field undefined when IdAttribute decorator is not applied
    expect(Metadata.getEntity(DefaultIdModel.name).idField).toEqual(undefined);
  });

  it("can only be applied to string fields", () => {
    class MyModel extends MockTable {
      // @ts-expect-no-error: IdAttribute can only be applied to strings
      @IdAttribute
      @StringAttribute({ alias: "MyAttribute" })
      public myAttribute: IdAttribute;

      public someMethod(): string {
        return "abc123";
      }
    }

    class OtherModel extends MockTable {
      // @ts-expect-error: IdAttribute can only be applied to strings
      @IdAttribute
      @NumberAttribute({ alias: "MyAttribute" })
      public myAttribute: number;

      public someMethod(): string {
        return "abc123";
      }
    }
  });

  describe("types", () => {
    it("requires the property to be declared as IdAttribute", () => {
      class Unmarked extends MockTable {
        // @ts-expect-error: the property must be declared as IdAttribute
        @IdAttribute
        @StringAttribute({ alias: "Code" })
        public readonly code: string;
      }

      class Marked extends MockTable {
        // @ts-expect-no-error: the property is declared as IdAttribute
        @IdAttribute
        @StringAttribute({ alias: "Code" })
        public readonly code: IdAttribute;
      }
    });

    it("accepts a foreign key declared as IdAttribute, and rejects one that is not", () => {
      class UnmarkedSettings extends MockTable {
        // @ts-expect-error: the property must be declared as IdAttribute
        @IdAttribute
        @ForeignKeyAttribute(() => Vendor, { alias: "VendorId" })
        public readonly vendorId: ForeignKey<Vendor>;
      }

      class MarkedSettings extends MockTable {
        // @ts-expect-no-error: a foreign key used as the id
        @IdAttribute
        @ForeignKeyAttribute(() => Vendor, { alias: "VendorId" })
        public readonly vendorId: IdAttribute<ForeignKey<Vendor>>;
      }
    });

    it("accepts a polymorphic foreign key declared as IdAttribute, with its type field", () => {
      class Badge extends GalleryTable {
        declare readonly type: "Badge";

        // @ts-expect-no-error: a polymorphic foreign key used as the id
        @IdAttribute
        @ForeignKeyAttribute(() => [Product, Showroom], { alias: "OwnerId" })
        public readonly ownerId: IdAttribute<ForeignKey<Product | Showroom>>;

        // @ts-expect-no-error: the type field of a polymorphic id
        @TypeFieldAttribute({ foreignKey: "ownerId", alias: "OwnerType" })
        public readonly ownerType: TypeField<Product | Showroom, "ownerId">;
      }
    });

    it("still rejects a polymorphic id declared with the wrong targets", () => {
      class Badge extends GalleryTable {
        declare readonly type: "Badge";

        @IdAttribute
        // @ts-expect-error: the declared targets do not match the listed classes
        @ForeignKeyAttribute(() => [Product, Showroom], { alias: "OwnerId" })
        public readonly ownerId: IdAttribute<ForeignKey<Product>>;

        // @ts-expect-error: the foreign key is not declared for the same targets
        @TypeFieldAttribute({ foreignKey: "ownerId", alias: "OwnerType" })
        public readonly ownerType: TypeField<Product | Showroom, "ownerId">;
      }
    });

    it("reads as its underlying type", () => {
      class Sku extends MockTable {
        declare readonly type: "Sku";

        @IdAttribute
        @StringAttribute({ alias: "Code" })
        public readonly code: IdAttribute;
      }

      // @ts-expect-no-error: an id field is assignable to its underlying type
      const codeOf = (sku: Sku): string => sku.code;

      expect(codeOf).toBeDefined();
    });
  });

  it("is not optional", () => {
    class MyModel extends MockTable {
      // @ts-expect-error: IdAttribute cannot be applied to optional properties
      @IdAttribute
      @StringAttribute({ alias: "MyAttribute", nullable: true })
      public myAttribute?: string;

      public someMethod(): string {
        return "abc123";
      }
    }
  });
});
