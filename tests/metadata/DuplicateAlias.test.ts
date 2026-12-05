/* eslint-disable @typescript-eslint/no-unused-vars */
import type { PartitionKey, SortKey } from "../../src/index.js";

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
