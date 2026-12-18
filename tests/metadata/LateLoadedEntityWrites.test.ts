/* eslint-disable @typescript-eslint/no-unused-vars */
import type {
  IdAttribute as IdAttributeValue,
  PartitionKey,
  SortKey
} from "../../src/index.js";

vi.mock("../../src/id");

vi.mock("@aws-sdk/client-dynamodb", () => {
  return {
    DynamoDBClient: vi.fn().mockImplementation(function () {
      return { key: "MockDynamoDBClient" };
    })
  };
});

vi.mock("@aws-sdk/lib-dynamodb", () => {
  return {
    DynamoDBDocumentClient: {
      from: vi.fn().mockImplementation(() => {
        return {
          send: vi.fn().mockImplementation(async () => {
            return await Promise.resolve({});
          })
        };
      })
    },
    TransactWriteCommand: vi.fn().mockImplementation(function () {
      return { name: "TransactWriteCommand" };
    })
  };
});

/**
 * Loads a fresh module registry so metadata initializes when each scenario
 * says, and returns the mocks the fresh modules use
 */
const loadFresh = async () => {
  vi.resetModules();
  const dynaRecord = await import("../../index.js");
  const metadata = await import("../../src/metadata/index.js");
  const { TransactWriteCommand } = await import("@aws-sdk/lib-dynamodb");
  const { generateId } = await import("../../src/id.js");
  vi.mocked(generateId).mockReturnValue("uuid1");
  return {
    ...dynaRecord,
    Metadata: metadata.default,
    mockTransactWriteCommand: vi.mocked(TransactWriteCommand)
  };
};

type FreshModules = Awaited<ReturnType<typeof loadFresh>>;

/**
 * A table with one entity whose metadata is initialized, and an entity whose
 * module loads afterwards and that nothing has constructed yet
 */
const lateLoadedEntity = (modules: FreshModules) => {
  const {
    default: DynaRecord,
    Table,
    Entity,
    PartitionKeyAttribute,
    SortKeyAttribute,
    StringAttribute,
    Metadata
  } = modules;

  @Table({ name: "fresh-table" })
  abstract class FreshTable extends DynaRecord {
    @PartitionKeyAttribute({ alias: "PK" })
    public readonly pk: PartitionKey;

    @SortKeyAttribute({ alias: "SK" })
    public readonly sk: SortKey;
  }

  @Entity
  class Early extends FreshTable {
    declare readonly type: "Early";
  }

  Metadata.getEntity("Early");

  @Entity
  class Late extends FreshTable {
    declare readonly type: "Late";

    @StringAttribute({ alias: "Note" })
    public readonly note: string;
  }

  return { FreshTable, Late };
};

describe("writes for an entity loaded after metadata initialization", () => {
  beforeEach(() => {
    vi.setSystemTime(new Date("2023-10-16T03:31:35.918Z"));
  });

  it("creates it with its own attributes when create is its first operation", async () => {
    expect.assertions(2);
    const modules = await loadFresh();
    const { Late } = lateLoadedEntity(modules);

    expect(await Late.create({ note: "first" })).toEqual({
      pk: "Late#uuid1",
      sk: "Late",
      id: "uuid1",
      type: "Late",
      note: "first",
      createdAt: new Date("2023-10-16T03:31:35.918Z"),
      updatedAt: new Date("2023-10-16T03:31:35.918Z")
    });
    expect(modules.mockTransactWriteCommand.mock.calls).toEqual([
      [
        {
          TransactItems: [
            {
              Put: {
                TableName: "fresh-table",
                Item: {
                  PK: "Late#uuid1",
                  SK: "Late",
                  id: "uuid1",
                  type: "Late",
                  Note: "first",
                  createdAt: "2023-10-16T03:31:35.918Z",
                  updatedAt: "2023-10-16T03:31:35.918Z"
                },
                ConditionExpression: "attribute_not_exists(PK)"
              }
            }
          ]
        }
      ]
    ]);
  });

  it("updates its own attributes when update is its first operation", async () => {
    expect.assertions(2);
    const modules = await loadFresh();
    const { Late } = lateLoadedEntity(modules);

    expect(await Late.update("123", { note: "changed" })).toBeUndefined();
    expect(modules.mockTransactWriteCommand.mock.calls).toEqual([
      [
        {
          TransactItems: [
            {
              Update: {
                TableName: "fresh-table",
                Key: { PK: "Late#123", SK: "Late" },
                ConditionExpression: "attribute_exists(PK)",
                ExpressionAttributeNames: {
                  "#Note": "Note",
                  "#updatedAt": "updatedAt"
                },
                ExpressionAttributeValues: {
                  ":Note": "changed",
                  ":updatedAt": "2023-10-16T03:31:35.918Z"
                },
                UpdateExpression: "SET #Note = :Note, #updatedAt = :updatedAt"
              }
            }
          ]
        }
      ]
    ]);
  });

  it("creates it with its own attributes when its first operation is a create in a transaction", async () => {
    expect.assertions(1);
    const modules = await loadFresh();
    const { FreshTable, Late } = lateLoadedEntity(modules);

    await FreshTable.transact([Late.prepare().create({ note: "first" })]);

    expect(modules.mockTransactWriteCommand.mock.calls).toEqual([
      [
        {
          TransactItems: [
            {
              Put: {
                TableName: "fresh-table",
                Item: {
                  PK: "Late#uuid1",
                  SK: "Late",
                  id: "uuid1",
                  type: "Late",
                  Note: "first",
                  createdAt: "2023-10-16T03:31:35.918Z",
                  updatedAt: "2023-10-16T03:31:35.918Z"
                },
                ConditionExpression: "attribute_not_exists(PK)"
              }
            }
          ]
        }
      ]
    ]);
  });

  it("rejects an update that sets its id field when update is its first operation", async () => {
    expect.assertions(3);
    const modules = await loadFresh();
    const {
      default: DynaRecord,
      Table,
      Entity,
      PartitionKeyAttribute,
      SortKeyAttribute,
      StringAttribute,
      IdAttribute,
      ValidationError,
      Metadata
    } = modules;

    @Table({ name: "fresh-table" })
    abstract class FreshTable extends DynaRecord {
      @PartitionKeyAttribute({ alias: "PK" })
      public readonly pk: PartitionKey;

      @SortKeyAttribute({ alias: "SK" })
      public readonly sk: SortKey;
    }

    @Entity
    class Early extends FreshTable {
      declare readonly type: "Early";
    }

    Metadata.getEntity("Early");

    @Entity
    class Account extends FreshTable {
      declare readonly type: "Account";

      @IdAttribute
      @StringAttribute({ alias: "Email" })
      public readonly email: IdAttributeValue<string>;
    }

    const error = new ValidationError(
      "Account.email is Account's id and cannot change: leave it out of the update"
    );

    await expect(
      // @ts-expect-error: an id field cannot be updated
      Account.update("a@example.com", { email: "b@example.com" })
    ).rejects.toThrow(error);
    expect(() =>
      // @ts-expect-error: an id field cannot be updated
      Account.prepare().update("a@example.com", { email: "b@example.com" })
    ).toThrow(error);
    expect(modules.mockTransactWriteCommand.mock.calls).toEqual([]);
  });
});
