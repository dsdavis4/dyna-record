import { QueryCommand, TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import { TransactionCanceledException } from "@aws-sdk/client-dynamodb";
import { generateId } from "../../../src/id.js";
import {
  Entity,
  NumberAttribute,
  StringAttribute
} from "../../../src/decorators/index.js";
import {
  EntityNotFoundError,
  FilterError,
  OptimisticLockError,
  TransactionWriteFailedError,
  ValidationError
} from "../../../src/index.js";
import type {
  EntityAttributesInstance,
  EntityAttributesOnly,
  PreparedWrite
} from "../../../src/operations/index.js";
import Logger from "../../../src/Logger.js";
import {
  Car,
  MockTable,
  OtherTable,
  Person,
  Pet,
  Teacher,
  Vehicle
} from "../../integration/mockModels.js";
import type { MockTableEntityTableItem } from "../../integration/utils.js";

vi.mock("../../../src/id");

const mockSend = vi.fn();
const mockQuery = vi.fn();
const mockTransact = vi.fn();
const mockedQueryCommand = vi.mocked(QueryCommand);
const mockTransactWriteCommand = vi.mocked(TransactWriteCommand);
const mockedGenerateId = vi.mocked(generateId);

vi.mock("@aws-sdk/client-dynamodb", () => {
  return {
    TransactionCanceledException: vi.fn().mockImplementation(function (
      ...params
    ) {
      const obj = Object.create(TransactionCanceledException.prototype);
      Object.assign(obj, ...params);
      return obj;
    }),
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
          send: vi.fn().mockImplementation(async command => {
            mockSend(command);

            if (command.name === "QueryCommand") {
              return await Promise.resolve(mockQuery());
            }

            if (command.name === "TransactWriteCommand") {
              return await Promise.resolve(mockTransact());
            }
          })
        };
      })
    },
    QueryCommand: vi.fn().mockImplementation(function () {
      return { name: "QueryCommand" };
    }),
    TransactWriteCommand: vi.fn().mockImplementation(function () {
      return { name: "TransactWriteCommand" };
    })
  };
});

@Entity
class Cart extends MockTable {
  declare readonly type: "Cart";

  @StringAttribute({ alias: "Status" })
  public readonly status: string;
}

@Entity
class Wishlist extends MockTable {
  declare readonly type: "Wishlist";

  @StringAttribute({ alias: "Name" })
  public readonly name: string;

  @NumberAttribute({ alias: "ItemCount" })
  public readonly itemCount: number;
}

const storedCart: MockTableEntityTableItem<Cart> = {
  PK: "Cart#cart-1",
  SK: "Cart",
  Id: "cart-1",
  Type: "Cart",
  Status: "open",
  CreatedAt: "2026-01-01T00:00:00.000Z",
  UpdatedAt: "2026-01-02T00:00:00.000Z"
};

const storedWishlist: MockTableEntityTableItem<Wishlist> = {
  PK: "Wishlist#wishlist-1",
  SK: "Wishlist",
  Id: "wishlist-1",
  Type: "Wishlist",
  Name: "Birthday",
  ItemCount: 3,
  CreatedAt: "2026-01-01T00:00:00.000Z",
  UpdatedAt: "2026-01-02T00:00:00.000Z"
};

const cart = Cart.tableItemToEntity(storedCart);

/**
 * The query a delete reads its entity's partition with
 */
const partitionQuery = (partitionKey: string): Record<string, unknown> => ({
  TableName: "mock-table",
  KeyConditionExpression: "#PK = :PK1",
  ExpressionAttributeNames: { "#PK": "PK" },
  ExpressionAttributeValues: { ":PK1": partitionKey },
  ConsistentRead: true
});

/**
 * Runs a call made for its types. An ill-typed call may also fail at run
 * time, which a type test does not exercise
 */
const typesOnly = async (call: () => Promise<unknown>): Promise<void> => {
  await call().catch(() => {
    Logger.log("Testing types");
  });
};

describe("transact", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-06T12:00:00.000Z"));
    mockTransact.mockResolvedValue({});
  });

  afterEach(() => {
    vi.clearAllMocks();
    vi.useRealTimers();
  });

  it("commits every write in one transaction and resolves to each write's result by position", async () => {
    expect.assertions(4);

    mockedGenerateId.mockReturnValueOnce("cart-2");
    mockQuery.mockResolvedValueOnce({ Items: [storedWishlist] });

    const [created, removed, updated, updatedById] = await MockTable.transact([
      Cart.prepare().create({ status: "open" }),
      Wishlist.prepare().delete("wishlist-1"),
      cart.prepare().update({ status: "checked-out" }),
      Wishlist.prepare().update("wishlist-2", { itemCount: 4 })
    ]);

    expect([created, removed, updated, updatedById]).toEqual([
      {
        pk: "Cart#cart-2",
        sk: "Cart",
        id: "cart-2",
        type: "Cart",
        status: "open",
        createdAt: new Date("2026-10-06T12:00:00.000Z"),
        updatedAt: new Date("2026-10-06T12:00:00.000Z")
      },
      undefined,
      Cart.tableItemToEntity({
        ...storedCart,
        Status: "checked-out",
        UpdatedAt: "2026-10-06T12:00:00.000Z"
      }),
      undefined
    ]);
    expect(updated).toBeInstanceOf(Cart);
    expect(mockedQueryCommand.mock.calls).toEqual([
      [partitionQuery("Wishlist#wishlist-1")]
    ]);
    // What each write queues before its read lands first, in array order;
    // the delete builds from its read after them
    expect(mockTransactWriteCommand.mock.calls).toEqual([
      [
        {
          TransactItems: [
            {
              Put: {
                TableName: "mock-table",
                Item: {
                  PK: "Cart#cart-2",
                  SK: "Cart",
                  Id: "cart-2",
                  Type: "Cart",
                  Status: "open",
                  CreatedAt: "2026-10-06T12:00:00.000Z",
                  UpdatedAt: "2026-10-06T12:00:00.000Z"
                },
                ConditionExpression: "attribute_not_exists(PK)"
              }
            },
            {
              Update: {
                TableName: "mock-table",
                Key: { PK: "Cart#cart-1", SK: "Cart" },
                UpdateExpression:
                  "SET #Status = :Status, #UpdatedAt = :UpdatedAt",
                ConditionExpression: "attribute_exists(PK)",
                ExpressionAttributeNames: {
                  "#Status": "Status",
                  "#UpdatedAt": "UpdatedAt"
                },
                ExpressionAttributeValues: {
                  ":Status": "checked-out",
                  ":UpdatedAt": "2026-10-06T12:00:00.000Z"
                }
              }
            },
            {
              Update: {
                TableName: "mock-table",
                Key: { PK: "Wishlist#wishlist-2", SK: "Wishlist" },
                UpdateExpression:
                  "SET #ItemCount = :ItemCount, #UpdatedAt = :UpdatedAt",
                ConditionExpression: "attribute_exists(PK)",
                ExpressionAttributeNames: {
                  "#ItemCount": "ItemCount",
                  "#UpdatedAt": "UpdatedAt"
                },
                ExpressionAttributeValues: {
                  ":ItemCount": 4,
                  ":UpdatedAt": "2026-10-06T12:00:00.000Z"
                }
              }
            },
            {
              Delete: {
                TableName: "mock-table",
                Key: { PK: "Wishlist#wishlist-1", SK: "Wishlist" }
              }
            }
          ]
        }
      ]
    ]);
  });

  it("builds each write from its read in array order, whatever order the reads return in", async () => {
    expect.assertions(2);

    // The first write's read returns after the second's
    mockQuery
      .mockImplementationOnce(
        async () =>
          await new Promise(resolve => {
            setTimeout(() => {
              resolve({ Items: [storedWishlist] });
            }, 10);
          })
      )
      .mockResolvedValueOnce({ Items: [storedCart] });

    const transaction = MockTable.transact([
      Wishlist.prepare().delete("wishlist-1"),
      Cart.prepare().delete("cart-1")
    ]);
    await vi.advanceTimersByTimeAsync(10);
    const results = await transaction;

    expect(results).toEqual([undefined, undefined]);
    expect(mockTransactWriteCommand.mock.calls).toEqual([
      [
        {
          TransactItems: [
            {
              Delete: {
                TableName: "mock-table",
                Key: { PK: "Wishlist#wishlist-1", SK: "Wishlist" }
              }
            },
            {
              Delete: {
                TableName: "mock-table",
                Key: { PK: "Cart#cart-1", SK: "Cart" }
              }
            }
          ]
        }
      ]
    ]);
  });

  it("sends nothing for an empty array and resolves to an empty array", async () => {
    expect.assertions(2);

    const results = await MockTable.transact([]);

    expect(results).toEqual([]);
    expect(mockSend.mock.calls).toEqual([]);
  });

  describe("reusing a prepared write", () => {
    it("reads again each time the same prepared write is committed", async () => {
      expect.assertions(2);

      mockQuery
        .mockResolvedValueOnce({ Items: [storedWishlist] })
        .mockResolvedValueOnce({ Items: [storedWishlist] });
      const removeWishlist = Wishlist.prepare().delete("wishlist-1");

      await MockTable.transact([removeWishlist]);
      await MockTable.transact([removeWishlist]);

      expect(mockedQueryCommand.mock.calls).toEqual([
        [partitionQuery("Wishlist#wishlist-1")],
        [partitionQuery("Wishlist#wishlist-1")]
      ]);
      expect(mockTransactWriteCommand.mock.calls).toEqual([
        [
          {
            TransactItems: [
              {
                Delete: {
                  TableName: "mock-table",
                  Key: { PK: "Wishlist#wishlist-1", SK: "Wishlist" }
                }
              }
            ]
          }
        ],
        [
          {
            TransactItems: [
              {
                Delete: {
                  TableName: "mock-table",
                  Key: { PK: "Wishlist#wishlist-1", SK: "Wishlist" }
                }
              }
            ]
          }
        ]
      ]);
    });

    it("rejects the same prepared write twice in one set, as two writes of the same row", async () => {
      expect.assertions(2);

      const markOpen = Cart.prepare().update("cart-1", { status: "open" });

      const error = await MockTable.transact([markOpen, markOpen]).catch(
        (e: unknown) => e
      );

      expect(error).toEqual(
        new ValidationError(
          'The writes at index 0 (Cart.update) and index 1 (Cart.update) both touch the row with key {"PK":"Cart#cart-1","SK":"Cart"}, which at least one of them writes. A row one write in a transaction writes cannot be touched by another: commit them in separate transactions'
        )
      );
      expect(mockSend.mock.calls).toEqual([]);
    });
  });

  describe("failing before the transaction is sent", () => {
    it("throws the earliest position's error once every write has read, though a later write failed first", async () => {
      expect.assertions(4);

      // The delete's read finds nothing; the update's condition fails to
      // compile before any read returns
      mockQuery.mockResolvedValueOnce({ Items: [] });

      const error = await MockTable.transact([
        Wishlist.prepare().delete("wishlist-1"),
        Cart.prepare().update(
          "cart-1",
          { status: "open" },
          { condition: { status: undefined } }
        )
      ]).catch((e: unknown) => e);

      expect(error).toEqual(
        new TransactionWriteFailedError(
          [
            new EntityNotFoundError("Item does not exist: wishlist-1", {
              entity: "Wishlist",
              id: "wishlist-1",
              transactWrites: [{ index: 0, label: "Wishlist.delete" }]
            })
          ],
          "Failed Validations"
        )
      );
      expect(error).toBeInstanceOf(TransactionWriteFailedError);
      expect(mockedQueryCommand.mock.calls).toEqual([
        [partitionQuery("Wishlist#wishlist-1")]
      ]);
      expect(mockTransactWriteCommand.mock.calls).toEqual([]);
    });

    it("names the position and label of a write whose read finds its row missing", async () => {
      expect.assertions(2);

      mockedGenerateId.mockReturnValueOnce("cart-1");
      mockQuery.mockResolvedValueOnce({ Items: [] });

      const error = await MockTable.transact([
        Cart.prepare().create({ status: "open" }),
        Wishlist.prepare().delete("wishlist-1")
      ]).catch((e: unknown) => e);

      expect(error).toEqual(
        new TransactionWriteFailedError(
          [
            new EntityNotFoundError("Item does not exist: wishlist-1", {
              entity: "Wishlist",
              id: "wishlist-1",
              transactWrites: [{ index: 1, label: "Wishlist.delete" }]
            })
          ],
          "Failed Validations"
        )
      );
      expect(mockTransactWriteCommand.mock.calls).toEqual([]);
    });

    it("reports an invalid write condition from its position as the FilterError the write throws on its own", async () => {
      expect.assertions(4);

      mockQuery.mockResolvedValueOnce({ Items: [] });

      const prepared = await MockTable.transact([
        Cart.prepare().update(
          "cart-1",
          { status: "open" },
          { condition: { status: undefined } }
        ),
        Wishlist.prepare().delete("wishlist-1")
      ]).catch((e: unknown) => e);
      const standalone = await Cart.update(
        "cart-1",
        { status: "open" },
        { condition: { status: undefined } }
      ).catch((e: unknown) => e);

      expect(prepared).toBeInstanceOf(FilterError);
      expect(prepared).toEqual(standalone);
      // The delete still read before the set failed
      expect(mockedQueryCommand.mock.calls).toEqual([
        [partitionQuery("Wishlist#wishlist-1")]
      ]);
      expect(mockTransactWriteCommand.mock.calls).toEqual([]);
    });

    it("surfaces a parent delete's failed child re-read from its position, ahead of a later write that failed first", async () => {
      expect.assertions(3);

      const person: MockTableEntityTableItem<Person> = {
        PK: "Person#123",
        SK: "Person",
        Id: "123",
        Type: "Person",
        Name: "Jon Doe",
        CreatedAt: "2021-10-14T08:31:15.148Z",
        UpdatedAt: "2022-10-15T08:31:15.148Z"
      };
      const petPersonLink: MockTableEntityTableItem<Pet> = {
        PK: "Person#123",
        SK: "Pet#001",
        Id: "001",
        Type: "Pet",
        Name: "Pet-1",
        OwnerId: "123",
        CreatedAt: "2021-10-16T09:31:15.148Z",
        UpdatedAt: "2022-10-17T09:31:15.148Z"
      };

      // Each write reads at once; the Person delete re-reads its Pet in its
      // turn, after both reads, and finds it gone
      mockQuery
        .mockResolvedValueOnce({ Items: [person, petPersonLink] })
        .mockResolvedValueOnce({ Items: [] })
        .mockResolvedValueOnce({ Items: [] });

      const error = await MockTable.transact([
        Person.prepare().delete("123"),
        Wishlist.prepare().delete("wishlist-1")
      ]).catch((e: unknown) => e);

      expect(error).toEqual(
        new TransactionWriteFailedError(
          [
            new OptimisticLockError("Pet does not exist: 001", {
              entity: "Pet",
              id: "001",
              write: { entity: "Person", id: "123" },
              transactWrites: [{ index: 0, label: "Person.delete" }],
              reason: "rowChanged"
            })
          ],
          "Failed Validations"
        )
      );
      expect(mockedQueryCommand.mock.calls).toEqual([
        [partitionQuery("Person#123")],
        [partitionQuery("Wishlist#wishlist-1")],
        [
          {
            TableName: "mock-table",
            KeyConditionExpression: "#PK = :PK2",
            FilterExpression: "#Type IN (:Type1)",
            ExpressionAttributeNames: { "#PK": "PK", "#Type": "Type" },
            ExpressionAttributeValues: { ":PK2": "Pet#001", ":Type1": "Pet" },
            ConsistentRead: true
          }
        ]
      ]);
      expect(mockTransactWriteCommand.mock.calls).toEqual([]);
    });

    it("rejects two writes that touch a row one of them writes, naming both and the row", async () => {
      expect.assertions(2);

      mockQuery.mockResolvedValueOnce({ Items: [storedCart] });

      const error = await MockTable.transact([
        Cart.prepare().update("cart-1", { status: "checked-out" }),
        Cart.prepare().delete("cart-1")
      ]).catch((e: unknown) => e);

      expect(error).toEqual(
        new ValidationError(
          'The writes at index 0 (Cart.update) and index 1 (Cart.delete) both touch the row with key {"PK":"Cart#cart-1","SK":"Cart"}, which at least one of them writes. A row one write in a transaction writes cannot be touched by another: commit them in separate transactions'
        )
      );
      expect(mockTransactWriteCommand.mock.calls).toEqual([]);
    });
  });

  describe("failing when the transaction is sent", () => {
    it("passes DynamoDB's own error through unchanged, such as for a transaction past its limits", async () => {
      expect.assertions(1);

      const limitError = new Error(
        "Member must have length less than or equal to 100"
      );
      mockTransact.mockRejectedValueOnce(limitError);

      const error = await MockTable.transact([
        Cart.prepare().update("cart-1", { status: "open" }),
        Wishlist.prepare().update("wishlist-1", { itemCount: 1 })
      ]).catch((e: unknown) => e);

      expect(error).toBe(limitError);
    });
  });

  describe("runtime backstop", () => {
    it("rejects a call on an entity, naming its table class, before anything is read or sent", async () => {
      expect.assertions(2);

      await expect(
        // @ts-expect-error: transact is called on the table class; this exercises the runtime backstop
        Cart.transact([Cart.prepare().update("cart-1", { status: "open" })])
      ).rejects.toThrow(
        new ValidationError(
          "transact is called on a table class, not an entity: call MockTable.transact instead of Cart.transact"
        )
      );
      expect(mockSend.mock.calls).toEqual([]);
    });

    it("rejects a call on an abstract base class that is not a table class, which the types cannot tell apart, before anything is read or sent", async () => {
      expect.assertions(2);

      // Vehicle holds attributes shared by its entities and leaves type a
      // string, as a table class does
      await expect(
        Vehicle.transact([Car.prepare().delete("car-1")])
      ).rejects.toThrow(
        new ValidationError(
          "transact is called on a table class, decorated with @Table: Vehicle is not one"
        )
      );
      expect(mockSend.mock.calls).toEqual([]);
    });

    it("rejects a value that is not an array", async () => {
      expect.assertions(2);

      await expect(
        // @ts-expect-error: transact takes an array; this exercises the runtime backstop
        MockTable.transact(Cart.prepare().update("cart-1", { status: "open" }))
      ).rejects.toThrow(
        new ValidationError(
          "MockTable.transact takes an array of prepared writes, received an object"
        )
      );
      expect(mockSend.mock.calls).toEqual([]);
    });

    it("absorbs a write sent on its own even when the call is rejected before its values are checked", async () => {
      expect.assertions(3);

      // The standalone delete reads, finds nothing and rejects; transact is
      // rejected for being called on an entity before it checks the array,
      // and must still not leave the delete's rejection unhandled
      mockQuery.mockResolvedValueOnce({ Items: [] });
      const sentOnItsOwn = Wishlist.delete("wishlist-1");

      await expect(
        // @ts-expect-error: transact is called on the table class, and takes prepared writes; this exercises the runtime backstop
        Cart.transact([sentOnItsOwn])
      ).rejects.toThrow(
        new ValidationError(
          "transact is called on a table class, not an entity: call MockTable.transact instead of Cart.transact"
        )
      );
      await vi.runAllTimersAsync();

      // Its own call still reports its outcome
      await expect(sentOnItsOwn).rejects.toEqual(
        new TransactionWriteFailedError(
          [
            new EntityNotFoundError("Item does not exist: wishlist-1", {
              entity: "Wishlist",
              id: "wishlist-1"
            })
          ],
          "Failed Validations"
        )
      );
      expect(mockTransactWriteCommand.mock.calls).toEqual([]);
    });

    it("rejects a hole in a sparse array as undefined, naming its position, before anything is read or sent", async () => {
      expect.assertions(2);

      // Type-checks without a cast: index 0 is never assigned
      const writes: Array<PreparedWrite<Cart, undefined>> = [];
      writes[1] = Cart.prepare().update("cart-1", { status: "open" });

      await expect(MockTable.transact(writes)).rejects.toThrow(
        new ValidationError(
          "The value at index 0 is not a prepared write: transact takes only writes made by prepare(), and received undefined"
        )
      );
      expect(mockSend.mock.calls).toEqual([]);
    });

    it("rejects a write sent on its own, naming its position, and absorbs its rejection", async () => {
      expect.assertions(3);

      // The standalone delete reads, finds nothing and rejects; its own call
      // reports that, and transact must not leave it unhandled
      mockQuery.mockResolvedValueOnce({ Items: [] });

      await expect(
        MockTable.transact([
          Cart.prepare().update("cart-1", { status: "open" }),
          // @ts-expect-error: a write's promise is not a prepared write; this exercises the runtime backstop
          Wishlist.delete("wishlist-1")
        ])
      ).rejects.toThrow(
        new ValidationError(
          "The value at index 1 is a promise, not a prepared write: a write called without prepare() is sent on its own. Prepare it, such as Entity.prepare().create(...), to commit it in this transaction"
        )
      );
      await vi.runAllTimersAsync();

      // Only the standalone delete's own read was sent
      expect(mockSend.mock.calls).toEqual([[{ name: "QueryCommand" }]]);
      expect(mockTransactWriteCommand.mock.calls).toEqual([]);
    });

    it.each([
      ["null", null],
      ["undefined", undefined],
      ["a number", 1],
      ["a string", "Cart.update"],
      ["an array", []],
      [
        "an object",
        { __brand: { kind: "PreparedWrite", entity: cart, result: undefined } }
      ]
    ])(
      "rejects %s, naming its position, before anything is read or sent",
      async (received, value) => {
        expect.assertions(2);

        await expect(
          MockTable.transact([
            Cart.prepare().update("cart-1", { status: "open" }),
            // @ts-expect-error: only prepared writes are accepted; this exercises the runtime backstop
            value
          ])
        ).rejects.toThrow(
          new ValidationError(
            `The value at index 1 is not a prepared write: transact takes only writes made by prepare(), and received ${received}`
          )
        );
        expect(mockSend.mock.calls).toEqual([]);
      }
    );

    it("rejects a write on another table, naming its position, before anything is read or sent", async () => {
      expect.assertions(2);

      await expect(
        MockTable.transact([
          Cart.prepare().update("cart-1", { status: "open" }),
          // @ts-expect-error: a Teacher is on OtherTable; this exercises the runtime backstop
          Teacher.prepare().delete("teacher-1")
        ])
      ).rejects.toThrow(
        new ValidationError(
          "The write at index 1 (Teacher.delete) is on table OtherTable, not MockTable: a transaction commits writes on one table"
        )
      );
      expect(mockSend.mock.calls).toEqual([]);
    });
  });

  describe("types", () => {
    it("is called on a table class", async () => {
      // @ts-expect-no-error: MockTable is a table class
      await typesOnly(async () =>
        MockTable.transact([
          Cart.prepare().update("cart-1", { status: "open" })
        ])
      );

      await typesOnly(async () =>
        // @ts-expect-error: Cart is an entity
        Cart.transact([Cart.prepare().update("cart-1", { status: "open" })])
      );
    });

    it("takes only prepared writes for entities on the table", async () => {
      // @ts-expect-no-error: prepared writes on MockTable
      await typesOnly(async () =>
        MockTable.transact([
          Cart.prepare().update("cart-1", { status: "open" }),
          Wishlist.prepare().delete("wishlist-1")
        ])
      );

      await typesOnly(async () =>
        MockTable.transact([
          Cart.prepare().update("cart-1", { status: "open" }),
          // @ts-expect-error: a write's promise is not a prepared write
          Wishlist.delete("wishlist-1")
        ])
      );

      await typesOnly(async () =>
        MockTable.transact([
          // @ts-expect-error: a Teacher is on OtherTable
          Teacher.prepare().delete("teacher-1")
        ])
      );

      await typesOnly(async () =>
        // @ts-expect-error: the array holds prepared writes, not plain values
        MockTable.transact([{ id: "cart-1" }])
      );

      // @ts-expect-no-error: a Teacher is on OtherTable
      await typesOnly(async () =>
        OtherTable.transact([Teacher.prepare().delete("teacher-1")])
      );
    });

    it("types each position of an array literal by its write", async () => {
      await typesOnly(async () => {
        const [created, removed, updated] = await MockTable.transact([
          Cart.prepare().create({ status: "open" }),
          Wishlist.prepare().delete("wishlist-1"),
          cart.prepare().update({ status: "checked-out" })
        ]);

        // @ts-expect-no-error: a create resolves to the created entity
        const createdCart: EntityAttributesOnly<Cart> = created;
        // @ts-expect-no-error: a delete resolves to nothing
        const nothing: undefined = removed;
        // @ts-expect-no-error: an instance update resolves to the updated instance
        const updatedCart: EntityAttributesInstance<Cart> = updated;

        // @ts-expect-error: a delete resolves to nothing
        const removedAsCart: EntityAttributesOnly<Cart> = removed;
        // @ts-expect-error: a Cart is not a Wishlist
        const createdAsWishlist: EntityAttributesOnly<Wishlist> = created;

        Logger.log([
          createdCart,
          nothing,
          updatedCart,
          removedAsCart,
          createdAsWishlist
        ]);
      });
    });

    it("types an array built at run time as an array of its writes' results", async () => {
      await typesOnly(async () => {
        const deletes: Array<PreparedWrite<Cart, undefined>> = [];
        const mixed: Array<
          | PreparedWrite<Cart, EntityAttributesOnly<Cart>>
          | PreparedWrite<Wishlist, undefined>
        > = [];

        // @ts-expect-no-error: every write resolves to nothing
        const nothing: undefined[] = await MockTable.transact(deletes);
        // @ts-expect-no-error: each position is either write's result
        const either: Array<EntityAttributesOnly<Cart> | undefined> =
          await MockTable.transact(mixed);
        // @ts-expect-error: a position may hold undefined
        const carts: Array<EntityAttributesOnly<Cart>> =
          await MockTable.transact(mixed);

        Logger.log([nothing, either, carts]);
      });
    });
  });
});
