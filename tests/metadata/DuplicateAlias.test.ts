/* eslint-disable @typescript-eslint/no-unused-vars */
import type {
  ForeignKey,
  IdAttribute as IdAttributeValue,
  InferObjectSchema,
  NullableForeignKey,
  ObjectSchema,
  PartitionKey,
  Searchable as SearchableText,
  SearchFilterable as SearchFilterableValue,
  SortKey,
  TypeField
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

type DefaultFields = NonNullable<
  Parameters<FreshModules["Table"]>[0]["defaultFields"]
>;

interface FreshTableOptions {
  defaultFields?: DefaultFields;
  partitionKeyAlias?: string;
  sortKeyAlias?: string;
}

/**
 * A table class with keys aliased PK and SK unless overridden, and the
 * library's default field aliases unless `defaultFields` is given
 */
const freshTable = (modules: FreshModules, options: FreshTableOptions = {}) => {
  const {
    default: DynaRecord,
    Table,
    PartitionKeyAttribute,
    SortKeyAttribute
  } = modules;

  @Table({ name: "fresh-table", defaultFields: options.defaultFields })
  abstract class FreshTable extends DynaRecord {
    @PartitionKeyAttribute({ alias: options.partitionKeyAlias ?? "PK" })
    public readonly pk: PartitionKey;

    @SortKeyAttribute({ alias: options.sortKeyAlias ?? "SK" })
    public readonly sk: SortKey;
  }

  return FreshTable;
};

describe("a table's default fields and keys must each have their own alias", () => {
  it("throws when two default fields share an alias", async () => {
    expect.assertions(2);
    const modules = await loadFresh();
    const { Entity } = modules;
    const FreshTable = freshTable(modules, {
      defaultFields: {
        createdAt: { alias: "Timestamp" },
        updatedAt: { alias: "Timestamp" }
      }
    });

    @Entity
    class Order extends FreshTable {
      declare readonly type: "Order";
    }

    const error = new Error(
      "Table FreshTable stores default field createdAt and default field updatedAt under the same table attribute 'Timestamp': give each its own alias"
    );
    expect(() => FreshTable.metadata()).toThrow(error);
    // The failure is cached and rethrown on every later metadata access
    expect(() => Order.metadata()).toThrow(error);
  });

  it("throws when a default field is aliased to the partition key's alias", async () => {
    expect.assertions(1);
    const modules = await loadFresh();
    const { Entity } = modules;
    const FreshTable = freshTable(modules, {
      defaultFields: { id: { alias: "PK" } }
    });

    @Entity
    class Order extends FreshTable {
      declare readonly type: "Order";
    }

    expect(() => FreshTable.metadata()).toThrow(
      new Error(
        "Table FreshTable stores default field id and partition key pk under the same table attribute 'PK': give each its own alias"
      )
    );
  });

  it("throws when a default field is aliased to the sort key's alias", async () => {
    expect.assertions(1);
    const modules = await loadFresh();
    const { Entity } = modules;
    const FreshTable = freshTable(modules, {
      defaultFields: { type: { alias: "SK" } }
    });

    @Entity
    class Order extends FreshTable {
      declare readonly type: "Order";
    }

    expect(() => FreshTable.metadata()).toThrow(
      new Error(
        "Table FreshTable stores default field type and sort key sk under the same table attribute 'SK': give each its own alias"
      )
    );
  });

  it("throws when a default field is aliased to another default field's unaliased name", async () => {
    expect.assertions(1);
    const modules = await loadFresh();
    const { Entity } = modules;
    const FreshTable = freshTable(modules, {
      defaultFields: { id: { alias: "type" } }
    });

    @Entity
    class Order extends FreshTable {
      declare readonly type: "Order";
    }

    expect(() => FreshTable.metadata()).toThrow(
      new Error(
        "Table FreshTable stores default field id and default field type under the same table attribute 'type': give each its own alias"
      )
    );
  });

  it("throws when the partition and sort keys share an alias", async () => {
    expect.assertions(1);
    const modules = await loadFresh();
    const { Entity } = modules;
    const FreshTable = freshTable(modules, {
      partitionKeyAlias: "Key",
      sortKeyAlias: "Key"
    });

    @Entity
    class Order extends FreshTable {
      declare readonly type: "Order";
    }

    expect(() => FreshTable.metadata()).toThrow(
      new Error(
        "Table FreshTable stores partition key pk and sort key sk under the same table attribute 'Key': give each its own alias"
      )
    );
  });

  it("loads a table with every default field and key aliased apart", async () => {
    expect.assertions(1);
    const modules = await loadFresh();
    const { Entity } = modules;
    const FreshTable = freshTable(modules, {
      defaultFields: {
        id: { alias: "Id" },
        type: { alias: "Type" },
        createdAt: { alias: "CreatedAt" },
        updatedAt: { alias: "UpdatedAt" }
      }
    });

    @Entity
    class Order extends FreshTable {
      declare readonly type: "Order";
    }

    expect(() => FreshTable.metadata()).not.toThrow();
  });

  it("loads a table with no entities yet whose default field takes the alias its keys' placeholders hold", async () => {
    expect.assertions(1);
    const modules = await loadFresh();
    // Its keys are registered when an entity on it is first constructed, so
    // until then the table holds placeholder keys aliased PK and SK
    const FreshTable = freshTable(modules, {
      defaultFields: { id: { alias: "PK" } },
      partitionKeyAlias: "pk",
      sortKeyAlias: "sk"
    });

    expect(() => FreshTable.metadata()).not.toThrow();
  });

  it("loads a table that keeps the library's default field names", async () => {
    expect.assertions(1);
    const modules = await loadFresh();
    const { Entity } = modules;
    const FreshTable = freshTable(modules);

    @Entity
    class Order extends FreshTable {
      declare readonly type: "Order";
    }

    expect(() => FreshTable.metadata()).not.toThrow();
  });
});

/**
 * The error for two properties of one entity stored under one table attribute
 * name
 */
const entityClash = (
  entity: string,
  first: string,
  second: string,
  alias: string
): Error =>
  new Error(
    `${entity} stores ${first} and ${second} under the same table attribute '${alias}': give each its own alias`
  );

const addressSchema = {
  street: { type: "string" },
  city: { type: "string" }
} as const satisfies ObjectSchema;

describe("an entity's properties must each be stored under their own table attribute", () => {
  describe("attributes the entity defines", () => {
    it("throws when two attributes share an alias", async () => {
      expect.assertions(2);
      const modules = await loadFresh();
      const { Entity, StringAttribute } = modules;
      const FreshTable = freshTable(modules);

      @Entity
      class Order extends FreshTable {
        declare readonly type: "Order";

        @StringAttribute({ alias: "Name" })
        public readonly name: string;

        @StringAttribute({ alias: "Name" })
        public readonly title: string;
      }

      const error = entityClash("Order", "Order.name", "Order.title", "Name");
      expect(() => FreshTable.metadata()).toThrow(error);
      // The failure is cached and rethrown on every later metadata access
      expect(() => FreshTable.metadata()).toThrow(error);
    });

    it("throws when an attribute is aliased to another attribute's unaliased name", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const { Entity, StringAttribute } = modules;
      const FreshTable = freshTable(modules);

      @Entity
      class Order extends FreshTable {
        declare readonly type: "Order";

        @StringAttribute()
        public readonly status: string;

        @StringAttribute({ alias: "status" })
        public readonly state: string;
      }

      expect(() => FreshTable.metadata()).toThrow(
        entityClash("Order", "Order.status", "Order.state", "status")
      );
    });

    it("throws when nullable attributes share an alias", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const { Entity, StringAttribute } = modules;
      const FreshTable = freshTable(modules);

      @Entity
      class Order extends FreshTable {
        declare readonly type: "Order";

        @StringAttribute({ alias: "Note", nullable: true })
        public readonly note?: string;

        @StringAttribute({ alias: "Note", nullable: true })
        public readonly giftNote?: string;
      }

      expect(() => FreshTable.metadata()).toThrow(
        entityClash("Order", "Order.note", "Order.giftNote", "Note")
      );
    });

    it("throws for a number attribute sharing a string attribute's alias", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const { Entity, StringAttribute, NumberAttribute } = modules;
      const FreshTable = freshTable(modules);

      @Entity
      class Order extends FreshTable {
        declare readonly type: "Order";

        @StringAttribute({ alias: "Total" })
        public readonly totalLabel: string;

        @NumberAttribute({ alias: "Total" })
        public readonly total: number;
      }

      expect(() => FreshTable.metadata()).toThrow(
        entityClash("Order", "Order.totalLabel", "Order.total", "Total")
      );
    });

    it("throws for a boolean attribute sharing a string attribute's alias", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const { Entity, StringAttribute, BooleanAttribute } = modules;
      const FreshTable = freshTable(modules);

      @Entity
      class Order extends FreshTable {
        declare readonly type: "Order";

        @StringAttribute({ alias: "Gift" })
        public readonly giftMessage: string;

        @BooleanAttribute({ alias: "Gift" })
        public readonly isGift: boolean;
      }

      expect(() => FreshTable.metadata()).toThrow(
        entityClash("Order", "Order.giftMessage", "Order.isGift", "Gift")
      );
    });

    it("throws for a date attribute sharing a string attribute's alias", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const { Entity, StringAttribute, DateAttribute } = modules;
      const FreshTable = freshTable(modules);

      @Entity
      class Order extends FreshTable {
        declare readonly type: "Order";

        @StringAttribute({ alias: "Shipped" })
        public readonly shippedBy: string;

        @DateAttribute({ alias: "Shipped" })
        public readonly shippedAt: Date;
      }

      expect(() => FreshTable.metadata()).toThrow(
        entityClash("Order", "Order.shippedBy", "Order.shippedAt", "Shipped")
      );
    });

    it("throws for an enum attribute sharing a string attribute's alias", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const { Entity, StringAttribute, EnumAttribute } = modules;
      const FreshTable = freshTable(modules);

      @Entity
      class Order extends FreshTable {
        declare readonly type: "Order";

        @StringAttribute({ alias: "Status" })
        public readonly statusNote: string;

        @EnumAttribute({ alias: "Status", values: ["pending", "shipped"] })
        public readonly status: "pending" | "shipped";
      }

      expect(() => FreshTable.metadata()).toThrow(
        entityClash("Order", "Order.statusNote", "Order.status", "Status")
      );
    });

    it("throws for an object attribute sharing a string attribute's alias", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const { Entity, StringAttribute, ObjectAttribute } = modules;
      const FreshTable = freshTable(modules);

      @Entity
      class Order extends FreshTable {
        declare readonly type: "Order";

        @StringAttribute({ alias: "Address" })
        public readonly addressLine: string;

        @ObjectAttribute({ alias: "Address", schema: addressSchema })
        public readonly address: InferObjectSchema<typeof addressSchema>;
      }

      expect(() => FreshTable.metadata()).toThrow(
        entityClash("Order", "Order.addressLine", "Order.address", "Address")
      );
    });

    it("throws for the attribute an @IdAttribute marks sharing another attribute's alias", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const { Entity, StringAttribute, IdAttribute } = modules;
      const FreshTable = freshTable(modules);

      @Entity
      class Customer extends FreshTable {
        declare readonly type: "Customer";

        @IdAttribute
        @StringAttribute({ alias: "Email" })
        public readonly email: IdAttributeValue;

        @StringAttribute({ alias: "Email" })
        public readonly backupEmail: string;
      }

      expect(() => FreshTable.metadata()).toThrow(
        entityClash(
          "Customer",
          "Customer.email",
          "Customer.backupEmail",
          "Email"
        )
      );
    });

    it("throws for a @Searchable attribute sharing another attribute's alias", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const { Entity, StringAttribute, Searchable } = modules;
      const FreshTable = freshTable(modules);

      @Entity
      class Listing extends FreshTable {
        declare readonly type: "Listing";

        @Searchable()
        @StringAttribute({ alias: "Description" })
        public readonly description: SearchableText;

        @StringAttribute({ alias: "Description" })
        public readonly summary: string;
      }

      expect(() => FreshTable.metadata()).toThrow(
        entityClash(
          "Listing",
          "Listing.description",
          "Listing.summary",
          "Description"
        )
      );
    });

    it("throws for a @SearchFilterable attribute sharing another attribute's alias", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const { Entity, StringAttribute, SearchFilterable } = modules;
      const FreshTable = freshTable(modules);

      @Entity
      class Listing extends FreshTable {
        declare readonly type: "Listing";

        @SearchFilterable()
        @StringAttribute({ alias: "Category" })
        public readonly category: SearchFilterableValue;

        @StringAttribute({ alias: "Category" })
        public readonly categoryLabel: string;
      }

      expect(() => FreshTable.metadata()).toThrow(
        entityClash(
          "Listing",
          "Listing.category",
          "Listing.categoryLabel",
          "Category"
        )
      );
    });
  });

  describe("foreign keys and type fields", () => {
    it("throws when a foreign key shares another attribute's alias", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const { Entity, StringAttribute, ForeignKeyAttribute } = modules;
      const FreshTable = freshTable(modules);

      @Entity
      class Customer extends FreshTable {
        declare readonly type: "Customer";
      }

      @Entity
      class Order extends FreshTable {
        declare readonly type: "Order";

        @StringAttribute({ alias: "CustomerId" })
        public readonly customerRef: string;

        @ForeignKeyAttribute(() => Customer, { alias: "CustomerId" })
        public readonly customerId: ForeignKey<Customer>;
      }

      expect(() => FreshTable.metadata()).toThrow(
        entityClash(
          "Order",
          "Order.customerRef",
          "Order.customerId",
          "CustomerId"
        )
      );
    });

    it("throws when two foreign keys share an alias", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const { Entity, ForeignKeyAttribute } = modules;
      const FreshTable = freshTable(modules);

      @Entity
      class Customer extends FreshTable {
        declare readonly type: "Customer";
      }

      @Entity
      class Store extends FreshTable {
        declare readonly type: "Store";
      }

      @Entity
      class Order extends FreshTable {
        declare readonly type: "Order";

        @ForeignKeyAttribute(() => Customer, { alias: "ParentId" })
        public readonly customerId: ForeignKey<Customer>;

        @ForeignKeyAttribute(() => Store, { alias: "ParentId", nullable: true })
        public readonly storeId?: NullableForeignKey<Store>;
      }

      expect(() => FreshTable.metadata()).toThrow(
        entityClash("Order", "Order.customerId", "Order.storeId", "ParentId")
      );
    });

    it("throws when a type field shares another attribute's alias", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const {
        Entity,
        StringAttribute,
        ForeignKeyAttribute,
        TypeFieldAttribute
      } = modules;
      const FreshTable = freshTable(modules);

      @Entity
      class Customer extends FreshTable {
        declare readonly type: "Customer";
      }

      @Entity
      class Store extends FreshTable {
        declare readonly type: "Store";
      }

      @Entity
      class Review extends FreshTable {
        declare readonly type: "Review";

        @StringAttribute({ alias: "SubjectKind" })
        public readonly subjectNote: string;

        @ForeignKeyAttribute(() => [Customer, Store], { alias: "SubjectId" })
        public readonly subjectId: ForeignKey<Customer | Store>;

        @TypeFieldAttribute({ foreignKey: "subjectId", alias: "SubjectKind" })
        public readonly subjectType: TypeField<Customer | Store, "subjectId">;
      }

      expect(() => FreshTable.metadata()).toThrow(
        entityClash(
          "Review",
          "Review.subjectNote",
          "Review.subjectType",
          "SubjectKind"
        )
      );
    });

    it("throws when a type field shares its own foreign key's alias", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const { Entity, ForeignKeyAttribute, TypeFieldAttribute } = modules;
      const FreshTable = freshTable(modules);

      @Entity
      class Customer extends FreshTable {
        declare readonly type: "Customer";
      }

      @Entity
      class Store extends FreshTable {
        declare readonly type: "Store";
      }

      @Entity
      class Review extends FreshTable {
        declare readonly type: "Review";

        @ForeignKeyAttribute(() => [Customer, Store], { alias: "Subject" })
        public readonly subjectId: ForeignKey<Customer | Store>;

        @TypeFieldAttribute({ foreignKey: "subjectId", alias: "Subject" })
        public readonly subjectType: TypeField<Customer | Store, "subjectId">;
      }

      expect(() => FreshTable.metadata()).toThrow(
        entityClash(
          "Review",
          "Review.subjectId",
          "Review.subjectType",
          "Subject"
        )
      );
    });

    it("throws when a type field is aliased to the type default field's alias", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const { Entity, ForeignKeyAttribute, TypeFieldAttribute } = modules;
      const FreshTable = freshTable(modules, {
        defaultFields: { type: { alias: "Type" } }
      });

      @Entity
      class Customer extends FreshTable {
        declare readonly type: "Customer";
      }

      @Entity
      class Store extends FreshTable {
        declare readonly type: "Store";
      }

      @Entity
      class Review extends FreshTable {
        declare readonly type: "Review";

        @ForeignKeyAttribute(() => [Customer, Store], { alias: "SubjectId" })
        public readonly subjectId: ForeignKey<Customer | Store>;

        @TypeFieldAttribute({ foreignKey: "subjectId", alias: "Type" })
        public readonly subjectType: TypeField<Customer | Store, "subjectId">;
      }

      expect(() => FreshTable.metadata()).toThrow(
        entityClash(
          "Review",
          "default field type",
          "Review.subjectType",
          "Type"
        )
      );
    });

    it("loads a polymorphic foreign key and its type field under their own aliases", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const { Entity, ForeignKeyAttribute, TypeFieldAttribute } = modules;
      const FreshTable = freshTable(modules);

      @Entity
      class Customer extends FreshTable {
        declare readonly type: "Customer";
      }

      @Entity
      class Store extends FreshTable {
        declare readonly type: "Store";
      }

      @Entity
      class Review extends FreshTable {
        declare readonly type: "Review";

        @ForeignKeyAttribute(() => [Customer, Store], { alias: "SubjectId" })
        public readonly subjectId: ForeignKey<Customer | Store>;

        @TypeFieldAttribute({ foreignKey: "subjectId", alias: "SubjectType" })
        public readonly subjectType: TypeField<Customer | Store, "subjectId">;
      }

      expect(() => FreshTable.metadata()).not.toThrow();
    });
  });

  describe("attributes against the fields dyna-record manages", () => {
    it.each([
      ["id", "Id"],
      ["type", "Type"],
      ["createdAt", "CreatedAt"],
      ["updatedAt", "UpdatedAt"]
    ] as const)(
      "throws when an attribute is aliased to the %s default field's alias",
      async (field, alias) => {
        expect.assertions(1);
        const modules = await loadFresh();
        const { Entity, StringAttribute } = modules;
        const FreshTable = freshTable(modules, {
          defaultFields: {
            id: { alias: "Id" },
            type: { alias: "Type" },
            createdAt: { alias: "CreatedAt" },
            updatedAt: { alias: "UpdatedAt" }
          }
        });

        @Entity
        class Order extends FreshTable {
          declare readonly type: "Order";

          @StringAttribute({ alias })
          public readonly reference: string;
        }

        expect(() => FreshTable.metadata()).toThrow(
          entityClash(
            "Order",
            `default field ${field}`,
            "Order.reference",
            alias
          )
        );
      }
    );

    it("throws when an attribute's unaliased name is a default field's alias", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const { Entity, StringAttribute } = modules;
      const FreshTable = freshTable(modules, {
        defaultFields: { id: { alias: "Id" } }
      });

      @Entity
      class Order extends FreshTable {
        declare readonly type: "Order";

        @StringAttribute()
        public readonly Id: string;
      }

      expect(() => FreshTable.metadata()).toThrow(
        entityClash("Order", "default field id", "Order.Id", "Id")
      );
    });

    it("throws when an attribute is aliased to the partition key's alias", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const { Entity, StringAttribute } = modules;
      const FreshTable = freshTable(modules);

      @Entity
      class Order extends FreshTable {
        declare readonly type: "Order";

        @StringAttribute({ alias: "PK" })
        public readonly code: string;
      }

      expect(() => FreshTable.metadata()).toThrow(
        entityClash("Order", "Order.code", "partition key pk", "PK")
      );
    });

    it("throws when an attribute is aliased to the sort key's alias", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const { Entity, StringAttribute } = modules;
      const FreshTable = freshTable(modules);

      @Entity
      class Order extends FreshTable {
        declare readonly type: "Order";

        @StringAttribute({ alias: "SK" })
        public readonly code: string;
      }

      expect(() => FreshTable.metadata()).toThrow(
        entityClash("Order", "Order.code", "sort key sk", "SK")
      );
    });

    it("loads an attribute aliased to a default field's name when the table aliased that field elsewhere", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const { Entity, StringAttribute } = modules;
      const FreshTable = freshTable(modules, {
        defaultFields: { id: { alias: "Id" } }
      });

      @Entity
      class Order extends FreshTable {
        declare readonly type: "Order";

        @StringAttribute({ alias: "id" })
        public readonly externalId: string;
      }

      expect(() => FreshTable.metadata()).not.toThrow();
    });
  });

  describe("the attribute an @IdAttribute marks, against the fields dyna-record manages", () => {
    it("throws when the id field shares the default id field's alias", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const { Entity, StringAttribute, IdAttribute } = modules;
      const FreshTable = freshTable(modules, {
        defaultFields: { id: { alias: "Id" } }
      });

      @Entity
      class Customer extends FreshTable {
        declare readonly type: "Customer";

        @IdAttribute
        @StringAttribute({ alias: "Id" })
        public readonly email: IdAttributeValue;
      }

      expect(() => FreshTable.metadata()).toThrow(
        entityClash("Customer", "default field id", "Customer.email", "Id")
      );
    });

    it("throws when the id field shares the library's default alias for id", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const { Entity, StringAttribute, IdAttribute } = modules;
      const FreshTable = freshTable(modules);

      @Entity
      class Customer extends FreshTable {
        declare readonly type: "Customer";

        @IdAttribute
        @StringAttribute({ alias: "id" })
        public readonly email: IdAttributeValue;
      }

      expect(() => FreshTable.metadata()).toThrow(
        entityClash("Customer", "default field id", "Customer.email", "id")
      );
    });

    it("throws when a foreign key used as the id shares the default id field's alias", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const { Entity, StringAttribute, IdAttribute, ForeignKeyAttribute } =
        modules;
      const FreshTable = freshTable(modules, {
        defaultFields: { id: { alias: "Id" } }
      });

      @Entity
      class Store extends FreshTable {
        declare readonly type: "Store";

        @StringAttribute({ alias: "Name" })
        public readonly name: string;
      }

      @Entity
      class StoreSettings extends FreshTable {
        declare readonly type: "StoreSettings";

        @IdAttribute
        @ForeignKeyAttribute(() => Store, { alias: "Id" })
        public readonly storeId: IdAttributeValue<ForeignKey<Store>>;
      }

      expect(() => FreshTable.metadata()).toThrow(
        entityClash(
          "StoreSettings",
          "default field id",
          "StoreSettings.storeId",
          "Id"
        )
      );
    });

    it.each([
      ["type", "Type"],
      ["createdAt", "CreatedAt"],
      ["updatedAt", "UpdatedAt"]
    ] as const)(
      "throws when the id field is aliased to the %s default field's alias",
      async (field, alias) => {
        expect.assertions(1);
        const modules = await loadFresh();
        const { Entity, StringAttribute, IdAttribute } = modules;
        const FreshTable = freshTable(modules, {
          defaultFields: {
            id: { alias: "Id" },
            type: { alias: "Type" },
            createdAt: { alias: "CreatedAt" },
            updatedAt: { alias: "UpdatedAt" }
          }
        });

        @Entity
        class Customer extends FreshTable {
          declare readonly type: "Customer";

          @IdAttribute
          @StringAttribute({ alias })
          public readonly email: IdAttributeValue;
        }

        expect(() => FreshTable.metadata()).toThrow(
          entityClash(
            "Customer",
            `default field ${field}`,
            "Customer.email",
            alias
          )
        );
      }
    );

    it("throws when the id field is aliased to the partition key's alias", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const { Entity, StringAttribute, IdAttribute } = modules;
      const FreshTable = freshTable(modules);

      @Entity
      class Customer extends FreshTable {
        declare readonly type: "Customer";

        @IdAttribute
        @StringAttribute({ alias: "PK" })
        public readonly email: IdAttributeValue;
      }

      expect(() => FreshTable.metadata()).toThrow(
        entityClash("Customer", "Customer.email", "partition key pk", "PK")
      );
    });

    it("throws when an attribute that is not the id field shares the default id field's alias", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const { Entity, StringAttribute, IdAttribute } = modules;
      const FreshTable = freshTable(modules, {
        defaultFields: { id: { alias: "Id" } }
      });

      @Entity
      class Customer extends FreshTable {
        declare readonly type: "Customer";

        @IdAttribute
        @StringAttribute({ alias: "Email" })
        public readonly email: IdAttributeValue;

        @StringAttribute({ alias: "Id" })
        public readonly reference: string;
      }

      expect(() => FreshTable.metadata()).toThrow(
        entityClash("Customer", "default field id", "Customer.reference", "Id")
      );
    });
  });

  describe("inherited attributes", () => {
    it("throws when a subclass of a concrete entity reuses an inherited attribute's alias", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const { Entity, StringAttribute } = modules;
      const FreshTable = freshTable(modules);

      @Entity
      class Order extends FreshTable {
        declare readonly type: "Order" | "GiftOrder";

        @StringAttribute({ alias: "Note" })
        public readonly note: string;
      }

      @Entity
      class GiftOrder extends Order {
        declare readonly type: "GiftOrder";

        @StringAttribute({ alias: "Note" })
        public readonly giftNote: string;
      }

      expect(() => FreshTable.metadata()).toThrow(
        entityClash("GiftOrder", "GiftOrder.note", "GiftOrder.giftNote", "Note")
      );
    });

    it("throws when an entity reuses the alias of an attribute declared on an abstract base class", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const { Entity, StringAttribute } = modules;
      const FreshTable = freshTable(modules);

      abstract class Product extends FreshTable {
        @StringAttribute({ alias: "Name" })
        public readonly name: string;
      }

      @Entity
      class Sneaker extends Product {
        declare readonly type: "Sneaker";

        @StringAttribute({ alias: "Name" })
        public readonly model: string;
      }

      expect(() => FreshTable.metadata()).toThrow(
        entityClash("Sneaker", "Sneaker.name", "Sneaker.model", "Name")
      );
    });

    it("loads a concrete subclass that inherits attributes unchanged, and keeps loading after instances register them again", async () => {
      expect.assertions(2);
      const modules = await loadFresh();
      const { Entity, StringAttribute } = modules;
      const FreshTable = freshTable(modules);

      @Entity
      class Order extends FreshTable {
        declare readonly type: "Order" | "GiftOrder";

        @StringAttribute({ alias: "Note" })
        public readonly note: string;
      }

      @Entity
      class GiftOrder extends Order {
        declare readonly type: "GiftOrder";

        @StringAttribute({ alias: "GiftNote" })
        public readonly giftNote: string;
      }

      expect(() => FreshTable.metadata()).not.toThrow();
      new Order();
      new GiftOrder();
      expect(() => FreshTable.metadata()).not.toThrow();
    });
  });

  describe("names reused across entities", () => {
    it("loads two entities on one table that store different properties under the same name", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const { Entity, StringAttribute, EnumAttribute } = modules;
      const FreshTable = freshTable(modules);

      @Entity
      class Order extends FreshTable {
        declare readonly type: "Order";

        @EnumAttribute({ alias: "Status", values: ["pending", "shipped"] })
        public readonly status: "pending" | "shipped";
      }

      @Entity
      class Customer extends FreshTable {
        declare readonly type: "Customer";

        @StringAttribute({ alias: "Status" })
        public readonly standing: string;
      }

      expect(() => FreshTable.metadata()).not.toThrow();
    });

    it("loads an entity with attributes of every kind under distinct aliases", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const {
        Entity,
        StringAttribute,
        NumberAttribute,
        BooleanAttribute,
        DateAttribute,
        EnumAttribute,
        ObjectAttribute,
        ForeignKeyAttribute
      } = modules;
      const FreshTable = freshTable(modules);

      @Entity
      class Customer extends FreshTable {
        declare readonly type: "Customer";
      }

      @Entity
      class Order extends FreshTable {
        declare readonly type: "Order";

        @StringAttribute({ alias: "Name" })
        public readonly name: string;

        @NumberAttribute({ alias: "Total" })
        public readonly total: number;

        @BooleanAttribute({ alias: "IsGift" })
        public readonly isGift: boolean;

        @DateAttribute({ alias: "ShippedAt" })
        public readonly shippedAt: Date;

        @EnumAttribute({ alias: "Status", values: ["pending", "shipped"] })
        public readonly status: "pending" | "shipped";

        @ObjectAttribute({ alias: "Address", schema: addressSchema })
        public readonly address: InferObjectSchema<typeof addressSchema>;

        @ForeignKeyAttribute(() => Customer, { alias: "CustomerId" })
        public readonly customerId: ForeignKey<Customer>;
      }

      expect(() => FreshTable.metadata()).not.toThrow();
    });
  });

  describe("which clash is reported", () => {
    it("reports a table's clash before an entity's", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const { Entity, StringAttribute } = modules;
      const FreshTable = freshTable(modules, {
        defaultFields: {
          createdAt: { alias: "Timestamp" },
          updatedAt: { alias: "Timestamp" }
        }
      });

      @Entity
      class Order extends FreshTable {
        declare readonly type: "Order";

        @StringAttribute({ alias: "Name" })
        public readonly name: string;

        @StringAttribute({ alias: "Name" })
        public readonly title: string;
      }

      expect(() => FreshTable.metadata()).toThrow(
        new Error(
          "Table FreshTable stores default field createdAt and default field updatedAt under the same table attribute 'Timestamp': give each its own alias"
        )
      );
    });

    it("reports the clash of the entity registered first", async () => {
      expect.assertions(1);
      const modules = await loadFresh();
      const { Entity, StringAttribute } = modules;
      const FreshTable = freshTable(modules);

      @Entity
      class Order extends FreshTable {
        declare readonly type: "Order";

        @StringAttribute({ alias: "Name" })
        public readonly name: string;

        @StringAttribute({ alias: "Name" })
        public readonly title: string;
      }

      @Entity
      class Customer extends FreshTable {
        declare readonly type: "Customer";

        @StringAttribute({ alias: "Email" })
        public readonly email: string;

        @StringAttribute({ alias: "Email" })
        public readonly contact: string;
      }

      expect(() => FreshTable.metadata()).toThrow(
        entityClash("Order", "Order.name", "Order.title", "Name")
      );
    });
  });
});
