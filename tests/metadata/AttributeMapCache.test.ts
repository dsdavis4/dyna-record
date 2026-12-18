/* eslint-disable @typescript-eslint/no-unused-vars */
import { z } from "zod";
import type {
  ForeignKey,
  PartitionKey,
  SortKey,
  TypeField
} from "../../src/index.js";

/**
 * Loads a fresh module registry so each scenario gets its own MetadataStorage
 * instance, and so metadata initialization happens when the scenario says
 */
const loadFresh = async () => {
  vi.resetModules();
  const dynaRecord = await import("../../index.js");
  const metadata = await import("../../src/metadata/index.js");
  const utils = await import("../../src/utils.js");
  return {
    ...dynaRecord,
    Metadata: metadata.default,
    tableItemToEntity: utils.tableItemToEntity
  };
};

type FreshModules = Awaited<ReturnType<typeof loadFresh>>;

const freshTable = (modules: FreshModules, keyAlias = "") => {
  const {
    default: DynaRecord,
    Table,
    PartitionKeyAttribute,
    SortKeyAttribute
  } = modules;

  @Table({ name: "fresh-table" })
  abstract class FreshTable extends DynaRecord {
    @PartitionKeyAttribute({ alias: `PK${keyAlias}` })
    public readonly pk: PartitionKey;

    @SortKeyAttribute({ alias: `SK${keyAlias}` })
    public readonly sk: SortKey;
  }

  return FreshTable;
};

describe("merged attribute maps", () => {
  it("hydrates every attribute from the first row of an entity loaded after metadata initialization", async () => {
    expect.assertions(2);
    const modules = await loadFresh();
    const { Entity, StringAttribute, Metadata, tableItemToEntity } = modules;
    const FreshTable = freshTable(modules);

    @Entity
    class Early extends FreshTable {
      declare readonly type: "Early";
    }

    // Initializes metadata before the late entity's module loads
    Metadata.getEntity("Early");

    @Entity
    class Late extends FreshTable {
      declare readonly type: "Late";

      @StringAttribute({ alias: "Note" })
      public readonly note: string;
    }

    const row = { PK: "Late#1", SK: "Late", id: "1", type: "Late" };

    const first = tableItemToEntity(Late, { ...row, Note: "first" });
    const second = tableItemToEntity(Late, { ...row, Note: "second" });

    expect(first.note).toBe("first");
    expect(second.note).toBe("second");
  });

  it("includes the type field and its paired polymorphic foreign key", async () => {
    expect.assertions(3);
    const modules = await loadFresh();
    const { Entity, ForeignKeyAttribute, TypeFieldAttribute, Metadata } =
      modules;
    const FreshTable = freshTable(modules);

    @Entity
    class Customer extends FreshTable {
      declare readonly type: "Customer";
    }

    @Entity
    class Pet extends FreshTable {
      declare readonly type: "Pet";
    }

    @Entity
    class Sticker extends FreshTable {
      declare readonly type: "Sticker";

      @TypeFieldAttribute({ foreignKey: "ownerId", alias: "OwnerType" })
      public readonly ownerType: TypeField<Customer | Pet, "ownerId">;

      @ForeignKeyAttribute(() => [Customer, Pet])
      public readonly ownerId: ForeignKey<Customer | Pet>;
    }

    const attributes = Metadata.getEntityAttributes("Sticker");

    expect(attributes.ownerId.typeField).toBe("ownerType");
    expect(attributes.ownerType.alias).toBe("OwnerType");
    expect(Metadata.getEntityTableAttributes("Sticker").OwnerType).toBe(
      attributes.ownerType
    );
  });

  it("returns the same map from reads with no registration between them", async () => {
    expect.assertions(2);
    const modules = await loadFresh();
    const { Entity, StringAttribute, Metadata } = modules;
    const FreshTable = freshTable(modules);

    @Entity
    class Order extends FreshTable {
      declare readonly type: "Order";

      @StringAttribute()
      public readonly status: string;
    }

    expect(Metadata.getEntityAttributes("Order")).toBe(
      Metadata.getEntityAttributes("Order")
    );
    expect(Metadata.getEntityTableAttributes("Order")).toBe(
      Metadata.getEntityTableAttributes("Order")
    );
  });

  it("rebuilds the map after a registration that follows a read", async () => {
    expect.assertions(3);
    const modules = await loadFresh();
    const { Entity, StringAttribute, Metadata } = modules;
    const FreshTable = freshTable(modules);

    @Entity
    class Early extends FreshTable {
      declare readonly type: "Early";
    }

    Metadata.getEntity("Early");

    @Entity
    class Late extends FreshTable {
      declare readonly type: "Late";

      @StringAttribute()
      public readonly note: string;
    }

    const beforeConstruction = Metadata.getEntityAttributes("Late");
    new Late();
    const afterConstruction = Metadata.getEntityAttributes("Late");

    expect("note" in beforeConstruction).toBe(false);
    expect(afterConstruction).not.toBe(beforeConstruction);
    expect(afterConstruction.note.name).toBe("note");
  });

  it("rebuilds the map after an attribute registration on its own", async () => {
    expect.assertions(2);
    const modules = await loadFresh();
    const { Entity, Metadata } = modules;
    const FreshTable = freshTable(modules);

    @Entity
    class Order extends FreshTable {
      declare readonly type: "Order";
    }

    const before = Metadata.getEntityAttributes("Order");
    Metadata.addEntityAttribute("Order", {
      attributeName: "note",
      kind: "string",
      type: z.string()
    });

    expect("note" in before).toBe(false);
    expect(Metadata.getEntityAttributes("Order").note.name).toBe("note");
  });

  it("rebuilds the map after a partition key or sort key registration on its own", async () => {
    expect.assertions(4);
    const modules = await loadFresh();
    const { Entity, Metadata } = modules;
    const FreshTable = freshTable(modules);

    @Entity
    class Order extends FreshTable {
      declare readonly type: "Order";
    }

    const before = Metadata.getEntityTableAttributes("Order");
    Metadata.addPartitionKeyAttribute(new Order(), {
      attributeName: "pk",
      alias: "PartitionKey",
      kind: "string",
      type: z.string()
    });
    const afterPartitionKey = Metadata.getEntityTableAttributes("Order");
    Metadata.addSortKeyAttribute(new Order(), {
      attributeName: "sk",
      alias: "SortKey",
      kind: "string",
      type: z.string()
    });
    const afterSortKey = Metadata.getEntityTableAttributes("Order");

    expect("PartitionKey" in before).toBe(false);
    expect(afterPartitionKey.PartitionKey.name).toBe("pk");
    expect("SortKey" in afterPartitionKey).toBe(false);
    expect(afterSortKey.SortKey.name).toBe("sk");
  });

  it("rebuilds the map after a table registration on its own", async () => {
    expect.assertions(2);
    const modules = await loadFresh();
    const { Entity, Metadata } = modules;
    const FreshTable = freshTable(modules);

    @Entity
    class Order extends FreshTable {
      declare readonly type: "Order";
    }

    const before = Metadata.getEntityTableAttributes("Order");
    Metadata.addTable("FreshTable", {
      name: "fresh-table",
      defaultFields: { id: { alias: "Identifier" } }
    });

    expect("Identifier" in before).toBe(false);
    expect(Metadata.getEntityTableAttributes("Order").Identifier.name).toBe(
      "id"
    );
  });

  it("rebuilds the map after an entity registration on its own", async () => {
    expect.assertions(2);
    const modules = await loadFresh();
    const { Entity, StringAttribute, Metadata } = modules;
    const FreshTable = freshTable(modules);

    @Entity
    class Order extends FreshTable {
      declare readonly type: "Order";

      @StringAttribute()
      public readonly status: string;
    }

    const before = Metadata.getEntityAttributes("Order");
    // A new registration of the entity starts with no attributes of its own
    Metadata.addEntity(Order);

    expect(before.status.name).toBe("status");
    expect("status" in Metadata.getEntityAttributes("Order")).toBe(false);
  });

  it("carries a late-loaded table's real keys once one of its entities is constructed", async () => {
    expect.assertions(3);
    const modules = await loadFresh();
    const { Entity, Metadata } = modules;
    const EarlyTable = freshTable(modules);

    @Entity
    class Early extends EarlyTable {
      declare readonly type: "Early";
    }

    Metadata.getEntity("Early");

    const LateTable = freshTable(modules, "late");

    @Entity
    class Late extends LateTable {
      declare readonly type: "Late";
    }

    // Before any construction the table holds placeholder keys
    expect(Metadata.getEntityTableAttributes("Late").PK.name).toBe("");

    new Late();
    const tableAttributes = Metadata.getEntityTableAttributes("Late");

    expect(tableAttributes.PKlate.name).toBe("pk");
    expect(tableAttributes.SKlate.name).toBe("sk");
  });

  it("is frozen, so an attempt to change it throws", async () => {
    expect.assertions(2);
    const modules = await loadFresh();
    const { Entity, Metadata } = modules;
    const FreshTable = freshTable(modules);

    @Entity
    class Order extends FreshTable {
      declare readonly type: "Order";
    }

    const attributes = Metadata.getEntityAttributes("Order");
    const tableAttributes = Metadata.getEntityTableAttributes("Order");

    expect(() => {
      delete attributes.id;
    }).toThrow(TypeError);
    expect(() => {
      delete tableAttributes.id;
    }).toThrow(TypeError);
  });

  it("still throws a setup error from both reads and from hydration", async () => {
    expect.assertions(3);
    const modules = await loadFresh();
    const {
      default: DynaRecord,
      Table,
      Entity,
      PartitionKeyAttribute,
      SortKeyAttribute,
      Metadata,
      tableItemToEntity
    } = modules;

    // Two default fields under one alias, which metadata initialization rejects
    @Table({
      name: "fresh-table",
      defaultFields: {
        createdAt: { alias: "Timestamp" },
        updatedAt: { alias: "Timestamp" }
      }
    })
    abstract class FreshTable extends DynaRecord {
      @PartitionKeyAttribute({ alias: "PK" })
      public readonly pk: PartitionKey;

      @SortKeyAttribute({ alias: "SK" })
      public readonly sk: SortKey;
    }

    @Entity
    class Order extends FreshTable {
      declare readonly type: "Order";
    }

    const setupError = new Error(
      "Table FreshTable stores default field createdAt and default field updatedAt under the same table attribute 'Timestamp': give each its own alias"
    );

    expect(() => Metadata.getEntityAttributes("Order")).toThrow(setupError);
    expect(() => Metadata.getEntityTableAttributes("Order")).toThrow(
      setupError
    );
    expect(() => tableItemToEntity(Order, {})).toThrow(setupError);
  });
});
