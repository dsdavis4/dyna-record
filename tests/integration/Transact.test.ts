import DynaRecord from "../../index.js";
import { TransactionCanceledException } from "@aws-sdk/client-dynamodb";
import { marshall } from "@aws-sdk/util-dynamodb";
import { generateId } from "../../src/id.js";
import {
  BelongsTo,
  Entity,
  ForeignKeyAttribute,
  HasAndBelongsToMany,
  HasMany,
  IdAttribute,
  NumberAttribute,
  StringAttribute
} from "../../src/decorators/index.js";
import {
  ForeignKeyConstraintError,
  OptimisticLockError,
  TransactionWriteFailedError,
  WriteConditionFailedError
} from "../../src/dynamo-utils/index.js";
import {
  NullConstraintViolationError,
  ValidationError
} from "../../src/index.js";
import type {
  EntityAttributesInstance,
  EntityAttributesOnly,
  PreparedWrite
} from "../../src/operations/index.js";
import { JoinTable } from "../../src/relationships/index.js";
import type { ForeignKey, NullableForeignKey } from "../../src/types.js";
import Logger from "../../src/Logger.js";
import {
  Article,
  Course,
  type Customer,
  GalleryTable,
  Listing,
  MockTable,
  Order,
  OtherTable,
  PaymentMethod,
  Photo,
  Product,
  SearchTable,
  Student,
  StudentCourse,
  Swatch,
  Teacher,
  mockArticleEmbeddingProviderCalls,
  mockEmbeddingProviderCalls
} from "./mockModels.js";
import type { MockTableEntityTableItem } from "./utils.js";

vi.mock("../../src/id");

const mockSend = vi.fn();
const mockQuery = vi.fn();
const mockTransactGetItems = vi.fn();
const mockTransactWriteItems = vi.fn();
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

            if (command.name === "TransactGetCommand") {
              return await Promise.resolve(mockTransactGetItems());
            }

            if (command.name === "TransactWriteCommand") {
              return await Promise.resolve(mockTransactWriteItems());
            }
          })
        };
      })
    },
    // Each command carries its input, so the calls to send record every
    // command in order with exactly what it sent
    QueryCommand: vi.fn().mockImplementation(function (input) {
      return { name: "QueryCommand", input };
    }),
    TransactGetCommand: vi.fn().mockImplementation(function (input) {
      return { name: "TransactGetCommand", input };
    }),
    TransactWriteCommand: vi.fn().mockImplementation(function (input) {
      return { name: "TransactWriteCommand", input };
    })
  };
});

// A Shopper's Baskets (nullable foreign key) and GiftCards (required foreign
// key) each belong to it, and its Brands are linked through a join table
// whose keys are typed, so a write condition can guard either linked entity
@Entity
class Shopper extends MockTable {
  declare readonly type: "Shopper";

  @StringAttribute({ alias: "Name" })
  public readonly name: string;

  @StringAttribute({ alias: "Status" })
  public readonly status: string;

  @StringAttribute({ alias: "Nickname", nullable: true })
  public readonly nickname?: string;

  @NumberAttribute({ alias: "Points" })
  public readonly points: number;

  @HasMany(() => Basket, { foreignKey: "shopperId" })
  public readonly baskets: Basket[];

  @HasMany(() => GiftCard, { foreignKey: "shopperId" })
  public readonly giftCards: GiftCard[];

  @HasAndBelongsToMany(() => Brand, {
    targetKey: "shoppers",
    through: () => ({ joinTable: ShopperBrand, foreignKey: "shopperId" })
  })
  public readonly brands: Brand[];
}

@Entity
class Basket extends MockTable {
  declare readonly type: "Basket";

  @StringAttribute({ alias: "Label" })
  public readonly label: string;

  @ForeignKeyAttribute(() => Shopper, { alias: "ShopperId", nullable: true })
  public readonly shopperId?: NullableForeignKey<Shopper>;

  @BelongsTo(() => Shopper, { foreignKey: "shopperId" })
  public readonly shopper?: Shopper;
}

@Entity
class GiftCard extends MockTable {
  declare readonly type: "GiftCard";

  @NumberAttribute({ alias: "Balance" })
  public readonly balance: number;

  @ForeignKeyAttribute(() => Shopper, { alias: "ShopperId" })
  public readonly shopperId: ForeignKey<Shopper>;

  @BelongsTo(() => Shopper, { foreignKey: "shopperId" })
  public readonly shopper: Shopper;
}

@Entity
class Brand extends MockTable {
  declare readonly type: "Brand";

  @StringAttribute({ alias: "Name" })
  public readonly name: string;

  @HasAndBelongsToMany(() => Shopper, {
    targetKey: "brands",
    through: () => ({ joinTable: ShopperBrand, foreignKey: "brandId" })
  })
  public readonly shoppers: Shopper[];

  @HasAndBelongsToMany(() => Member, {
    targetKey: "brands",
    through: () => ({ joinTable: MemberBrand, foreignKey: "brandId" })
  })
  public readonly members: Member[];
}

class ShopperBrand extends JoinTable<Shopper, Brand> {
  public readonly shopperId: ForeignKey<Shopper>;
  public readonly brandId: ForeignKey<Brand>;
}

// A Member's id is its email, through @IdAttribute, so a caller knows the id
// of a Member it is about to create and can try to reference it in the same
// set
@Entity
class Member extends MockTable {
  declare readonly type: "Member";

  @IdAttribute
  @StringAttribute({ alias: "Email" })
  public readonly email: IdAttribute;

  @StringAttribute({ alias: "Name" })
  public readonly name: string;

  @HasMany(() => Voucher, { foreignKey: "memberId" })
  public readonly vouchers: Voucher[];

  @HasAndBelongsToMany(() => Brand, {
    targetKey: "members",
    through: () => ({ joinTable: MemberBrand, foreignKey: "memberId" })
  })
  public readonly brands: Brand[];
}

@Entity
class Voucher extends MockTable {
  declare readonly type: "Voucher";

  @StringAttribute({ alias: "Code" })
  public readonly code: string;

  @ForeignKeyAttribute(() => Member, { alias: "MemberId" })
  public readonly memberId: ForeignKey<Member>;

  @BelongsTo(() => Member, { foreignKey: "memberId" })
  public readonly member: Member;
}

class MemberBrand extends JoinTable<Member, Brand> {
  public readonly memberId: ForeignKey<Member>;
  public readonly brandId: ForeignKey<Brand>;
}

const now = "2026-10-06T12:00:00.000Z";
const created = "2026-01-01T00:00:00.000Z";

const shopper: MockTableEntityTableItem<Shopper> = {
  PK: "Shopper#s1",
  SK: "Shopper",
  Id: "s1",
  Type: "Shopper",
  Name: "Jane",
  Status: "active",
  Points: 120,
  CreatedAt: created,
  UpdatedAt: "2026-02-01T00:00:00.000Z"
};

const basket = (id: string): MockTableEntityTableItem<Basket> => ({
  PK: `Basket#${id}`,
  SK: "Basket",
  Id: id,
  Type: "Basket",
  Label: "weekly",
  ShopperId: "s1",
  CreatedAt: created,
  UpdatedAt: "2026-02-02T00:00:00.000Z"
});

const giftCard = (id: string): MockTableEntityTableItem<GiftCard> => ({
  PK: `GiftCard#${id}`,
  SK: "GiftCard",
  Id: id,
  Type: "GiftCard",
  Balance: 50,
  ShopperId: "s1",
  CreatedAt: created,
  UpdatedAt: "2026-02-03T00:00:00.000Z"
});

const brand: MockTableEntityTableItem<Brand> = {
  PK: "Brand#br1",
  SK: "Brand",
  Id: "br1",
  Type: "Brand",
  Name: "Acme",
  CreatedAt: created,
  UpdatedAt: "2026-02-04T00:00:00.000Z"
};

const customer: MockTableEntityTableItem<Customer> = {
  PK: "Customer#c1",
  SK: "Customer",
  Id: "c1",
  Type: "Customer",
  Name: "Jane",
  Address: "11 Main St",
  CreatedAt: created,
  UpdatedAt: "2026-02-05T00:00:00.000Z"
};

const paymentMethod = (
  id: string
): MockTableEntityTableItem<PaymentMethod> => ({
  PK: `PaymentMethod#${id}`,
  SK: "PaymentMethod",
  Id: id,
  Type: "PaymentMethod",
  LastFour: "1234",
  CustomerId: "c1",
  CreatedAt: created,
  UpdatedAt: "2026-02-06T00:00:00.000Z"
});

const order: MockTableEntityTableItem<Order> = {
  PK: "Order#o1",
  SK: "Order",
  Id: "o1",
  Type: "Order",
  CustomerId: "c1",
  PaymentMethodId: "pm1",
  OrderDate: "2026-10-01T00:00:00.000Z",
  CreatedAt: created,
  UpdatedAt: "2026-02-07T00:00:00.000Z"
};

/**
 * The vector each searchable write stores: the store index's provider fills
 * 0.1, the article index's 0.7
 */
const storeVector = new Array<number>(1024).fill(0.1);
const articleVector = new Array<number>(1024).fill(0.7);

/**
 * Makes DynamoDB cancel the next transaction, failing the ConditionCheck on
 * the row with the given partition key and every other item succeeding
 * @param partitionKey - The partition key of the row whose check fails
 * @param item - The row DynamoDB returns as it stood, or none for a missing row
 */
const cancelOnRow = (
  partitionKey: string,
  item?: Record<string, unknown>
): void => {
  mockTransactWriteItems.mockImplementationOnce(() => {
    const [[command]] = mockSend.mock.calls.slice(-1);
    const { TransactItems } = command.input;

    throw new TransactionCanceledException({
      message: "MockMessage",
      $metadata: {},
      CancellationReasons: TransactItems.map(
        (transactItem: Record<string, { Key?: { PK: string } }>) =>
          transactItem.ConditionCheck?.Key?.PK === partitionKey
            ? {
                Code: "ConditionalCheckFailed",
                ...(item !== undefined && { Item: marshall(item) })
              }
            : { Code: "None" }
      )
    });
  });
};

/**
 * Runs a call made for its types. An ill-typed call may also fail at run
 * time, which a type test does not exercise
 */
const typesOnly = async (call: () => Promise<unknown>): Promise<void> => {
  await call().catch(() => {
    Logger.log("Testing types");
  });
};

describe("Transact", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(now));
    mockTransactWriteItems.mockResolvedValue({});
    mockEmbeddingProviderCalls.length = 0;
    mockArticleEmbeddingProviderCalls.length = 0;
  });

  afterEach(() => {
    vi.clearAllMocks();
    // Responses queued for a test that failed before reading them must not
    // reach the next test
    mockQuery.mockReset();
    mockTransactGetItems.mockReset();
    mockTransactWriteItems.mockReset();
    mockedGenerateId.mockReset();
    vi.useRealTimers();
  });

  describe("a set of one write", () => {
    const shopperInstance = (): EntityAttributesInstance<Shopper> =>
      Shopper.tableItemToEntity(shopper);

    it.each([
      [
        "a create with a condition",
        () => {
          mockedGenerateId.mockReturnValueOnce("b3");
          mockTransactGetItems.mockResolvedValueOnce({
            Responses: [{ Item: shopper }]
          });
        },
        async () =>
          await Basket.create(
            { label: "new", shopperId: "s1" },
            { condition: { shopper: { status: "active" } } }
          ),
        () =>
          Basket.prepare().create(
            { label: "new", shopperId: "s1" },
            { condition: { shopper: { status: "active" } } }
          )
      ],
      [
        "a static update that moves a foreign key",
        () => {
          mockQuery.mockResolvedValueOnce({ Items: [basket("b1")] });
          mockTransactGetItems.mockResolvedValueOnce({
            Responses: [{ Item: { ...shopper, PK: "Shopper#s2", Id: "s2" } }]
          });
        },
        async () =>
          await Basket.update(
            "b1",
            { shopperId: "s2" },
            { condition: { label: "weekly" } }
          ),
        () =>
          Basket.prepare().update(
            "b1",
            { shopperId: "s2" },
            { condition: { label: "weekly" } }
          )
      ],
      [
        "a delete with a condition",
        () => {
          mockQuery.mockResolvedValueOnce({ Items: [basket("b2")] });
        },
        async () =>
          await Basket.delete("b2", { condition: { label: "weekly" } }),
        () => Basket.prepare().delete("b2", { condition: { label: "weekly" } })
      ],
      [
        "an instance update with a condition",
        () => {
          mockQuery.mockResolvedValueOnce({ Items: [shopper] });
        },
        async () =>
          await shopperInstance().update(
            { points: 130 },
            { condition: { status: "active" } }
          ),
        () =>
          shopperInstance()
            .prepare()
            .update({ points: 130 }, { condition: { status: "active" } })
      ],
      [
        "a JoinTable create with a condition",
        () => {
          mockTransactGetItems.mockResolvedValueOnce({
            Responses: [{ Item: brand }, { Item: shopper }]
          });
        },
        async () => {
          await ShopperBrand.create(
            { shopperId: "s1", brandId: "br1" },
            { condition: { brandId: { target: { name: "Acme" } } } }
          );
        },
        () =>
          ShopperBrand.prepare().create(
            { shopperId: "s1", brandId: "br1" },
            { condition: { brandId: { target: { name: "Acme" } } } }
          )
      ],
      [
        "a JoinTable delete with a condition",
        () => undefined,
        async () => {
          await ShopperBrand.delete(
            { shopperId: "s1", brandId: "br1" },
            { condition: { shopperId: { target: { status: "active" } } } }
          );
        },
        () =>
          ShopperBrand.prepare().delete(
            { shopperId: "s1", brandId: "br1" },
            { condition: { shopperId: { target: { status: "active" } } } }
          )
      ]
    ])(
      "sends exactly what %s sends on its own, and resolves to the same result",
      async (_label, mockReads, callWrite, prepareWrite) => {
        expect.assertions(3);

        mockReads();
        const standaloneResult = await callWrite();
        const standaloneCommands = [...mockSend.mock.calls];
        mockSend.mockClear();

        mockReads();
        const [transactResult] = await MockTable.transact([prepareWrite()]);

        expect(standaloneCommands.length).toBeGreaterThan(0);
        expect(mockSend.mock.calls).toEqual(standaloneCommands);
        expect(transactResult).toEqual(standaloneResult);
      }
    );

    it("fails before anything is sent when a parent delete would clear a required foreign key, as the delete does on its own", async () => {
      expect.assertions(3);

      const mockDeleteReads = (): void => {
        mockQuery.mockResolvedValueOnce({
          Items: [
            shopper,
            { ...giftCard("g1"), PK: "Shopper#s1", SK: "GiftCard#g1" }
          ]
        });
      };

      mockDeleteReads();
      const standalone = await Shopper.delete("s1").catch((e: unknown) => e);
      mockSend.mockClear();

      mockQuery.mockResolvedValueOnce({ Items: [basket("b1")] });
      mockDeleteReads();
      const prepared = await MockTable.transact([
        Basket.prepare().update("b1", { label: "monthly" }),
        Shopper.prepare().delete("s1")
      ]).catch((e: unknown) => e);

      expect(prepared).toEqual(
        new TransactionWriteFailedError(
          [
            new NullConstraintViolationError(
              "Cannot set GiftCard with id: 'g1' attribute 'shopperId' to null"
            )
          ],
          "Failed Validations"
        )
      );
      expect(prepared).toEqual(standalone);
      // Both writes read; the transaction is never sent
      expect(mockSend.mock.calls.map(([command]) => command.name)).toEqual([
        "QueryCommand",
        "QueryCommand"
      ]);
    });
  });

  describe("a write condition whose target is missing before sending", () => {
    it("names the failing write's position, as a failure found at commit does", async () => {
      expect.assertions(3);

      mockQuery
        .mockResolvedValueOnce({ Items: [basket("b1")] })
        .mockResolvedValueOnce({
          Items: [{ ...basket("b9"), ShopperId: undefined }]
        });

      const e = await MockTable.transact([
        Basket.prepare().update("b1", { label: "monthly" }),
        Basket.prepare().update(
          "b9",
          { label: "gifts" },
          { condition: { shopper: { status: "active" } } }
        )
      ]).catch((error: unknown) => error);

      expect(e).toEqual(
        new TransactionWriteFailedError(
          [
            new WriteConditionFailedError(
              "Write condition failed on Basket with ID 'b9': relationship 'shopper' references no Shopper",
              {
                entity: "Basket",
                id: "b9",
                guards: [{ kind: "relationship", name: "shopper" }],
                transactWrites: [{ index: 1, label: "Basket.update" }]
              }
            )
          ],
          "Failed Validations"
        )
      );
      expect(mockSend.mock.calls.map(([command]) => command.name)).toEqual([
        "QueryCommand",
        "QueryCommand"
      ]);
      expect(mockTransactWriteItems.mock.calls).toEqual([]);
    });
  });

  describe("merging the checks the library adds", () => {
    it("sends one existence check and one pin on a parent two creates both copy (AE2)", async () => {
      expect.assertions(2);

      mockedGenerateId.mockReturnValueOnce("o1").mockReturnValueOnce("o2");
      mockTransactGetItems
        .mockResolvedValueOnce({
          Responses: [{ Item: customer }, { Item: paymentMethod("pm1") }]
        })
        .mockResolvedValueOnce({
          Responses: [{ Item: customer }, { Item: paymentMethod("pm2") }]
        });

      const results = await MockTable.transact([
        Order.prepare().create({
          customerId: "c1",
          paymentMethodId: "pm1",
          orderDate: new Date("2026-10-01")
        }),
        Order.prepare().create({
          customerId: "c1",
          paymentMethodId: "pm2",
          orderDate: new Date("2026-10-02")
        })
      ]);

      expect(results).toEqual([
        {
          pk: "Order#o1",
          sk: "Order",
          id: "o1",
          type: "Order",
          customerId: "c1",
          paymentMethodId: "pm1",
          orderDate: new Date("2026-10-01"),
          createdAt: new Date(now),
          updatedAt: new Date(now)
        },
        {
          pk: "Order#o2",
          sk: "Order",
          id: "o2",
          type: "Order",
          customerId: "c1",
          paymentMethodId: "pm2",
          orderDate: new Date("2026-10-02"),
          createdAt: new Date(now),
          updatedAt: new Date(now)
        }
      ]);
      // Each create checks the Customer exists and pins it unchanged since
      // its read: the second create's identical check and pin collapse into
      // the first's
      expect(mockSend.mock.calls).toEqual([
        [
          {
            name: "TransactGetCommand",
            input: {
              TransactItems: [
                {
                  Get: {
                    TableName: "mock-table",
                    Key: { PK: "Customer#c1", SK: "Customer" }
                  }
                },
                {
                  Get: {
                    TableName: "mock-table",
                    Key: { PK: "PaymentMethod#pm1", SK: "PaymentMethod" }
                  }
                }
              ]
            }
          }
        ],
        [
          {
            name: "TransactGetCommand",
            input: {
              TransactItems: [
                {
                  Get: {
                    TableName: "mock-table",
                    Key: { PK: "Customer#c1", SK: "Customer" }
                  }
                },
                {
                  Get: {
                    TableName: "mock-table",
                    Key: { PK: "PaymentMethod#pm2", SK: "PaymentMethod" }
                  }
                }
              ]
            }
          }
        ],
        [
          {
            name: "TransactWriteCommand",
            input: {
              TransactItems: [
                {
                  Put: {
                    TableName: "mock-table",
                    Item: {
                      PK: "Order#o1",
                      SK: "Order",
                      Id: "o1",
                      Type: "Order",
                      CreatedAt: "2026-10-06T12:00:00.000Z",
                      UpdatedAt: "2026-10-06T12:00:00.000Z",
                      CustomerId: "c1",
                      PaymentMethodId: "pm1",
                      OrderDate: "2026-10-01T00:00:00.000Z"
                    },
                    ConditionExpression: "attribute_not_exists(PK)"
                  }
                },
                {
                  ConditionCheck: {
                    TableName: "mock-table",
                    Key: { PK: "Customer#c1", SK: "Customer" },
                    ConditionExpression:
                      "attribute_exists(PK) AND (#UpdatedAt = :wc1_UpdatedAt)",
                    ExpressionAttributeNames: { "#UpdatedAt": "UpdatedAt" },
                    ExpressionAttributeValues: {
                      ":wc1_UpdatedAt": "2026-02-05T00:00:00.000Z"
                    },
                    ReturnValuesOnConditionCheckFailure: "ALL_OLD"
                  }
                },
                {
                  Put: {
                    TableName: "mock-table",
                    Item: {
                      PK: "Customer#c1",
                      SK: "Order#o1",
                      Id: "o1",
                      Type: "Order",
                      CreatedAt: "2026-10-06T12:00:00.000Z",
                      UpdatedAt: "2026-10-06T12:00:00.000Z",
                      CustomerId: "c1",
                      PaymentMethodId: "pm1",
                      OrderDate: "2026-10-01T00:00:00.000Z"
                    },
                    ConditionExpression: "attribute_not_exists(PK)"
                  }
                },
                {
                  ConditionCheck: {
                    TableName: "mock-table",
                    Key: { PK: "PaymentMethod#pm1", SK: "PaymentMethod" },
                    ConditionExpression:
                      "attribute_exists(PK) AND (#UpdatedAt = :wc2_UpdatedAt)",
                    ExpressionAttributeNames: { "#UpdatedAt": "UpdatedAt" },
                    ExpressionAttributeValues: {
                      ":wc2_UpdatedAt": "2026-02-06T00:00:00.000Z"
                    },
                    ReturnValuesOnConditionCheckFailure: "ALL_OLD"
                  }
                },
                {
                  Put: {
                    TableName: "mock-table",
                    Item: {
                      PK: "PaymentMethod#pm1",
                      SK: "Order#o1",
                      Id: "o1",
                      Type: "Order",
                      CreatedAt: "2026-10-06T12:00:00.000Z",
                      UpdatedAt: "2026-10-06T12:00:00.000Z",
                      CustomerId: "c1",
                      PaymentMethodId: "pm1",
                      OrderDate: "2026-10-01T00:00:00.000Z"
                    },
                    ConditionExpression: "attribute_not_exists(PK)"
                  }
                },
                {
                  Put: {
                    TableName: "mock-table",
                    Item: {
                      PK: "Order#o2",
                      SK: "Order",
                      Id: "o2",
                      Type: "Order",
                      CreatedAt: "2026-10-06T12:00:00.000Z",
                      UpdatedAt: "2026-10-06T12:00:00.000Z",
                      CustomerId: "c1",
                      PaymentMethodId: "pm2",
                      OrderDate: "2026-10-02T00:00:00.000Z"
                    },
                    ConditionExpression: "attribute_not_exists(PK)"
                  }
                },
                {
                  Put: {
                    TableName: "mock-table",
                    Item: {
                      PK: "Customer#c1",
                      SK: "Order#o2",
                      Id: "o2",
                      Type: "Order",
                      CreatedAt: "2026-10-06T12:00:00.000Z",
                      UpdatedAt: "2026-10-06T12:00:00.000Z",
                      CustomerId: "c1",
                      PaymentMethodId: "pm2",
                      OrderDate: "2026-10-02T00:00:00.000Z"
                    },
                    ConditionExpression: "attribute_not_exists(PK)"
                  }
                },
                {
                  ConditionCheck: {
                    TableName: "mock-table",
                    Key: { PK: "PaymentMethod#pm2", SK: "PaymentMethod" },
                    ConditionExpression:
                      "attribute_exists(PK) AND (#UpdatedAt = :wc3_UpdatedAt)",
                    ExpressionAttributeNames: { "#UpdatedAt": "UpdatedAt" },
                    ExpressionAttributeValues: {
                      ":wc3_UpdatedAt": "2026-02-06T00:00:00.000Z"
                    },
                    ReturnValuesOnConditionCheckFailure: "ALL_OLD"
                  }
                },
                {
                  Put: {
                    TableName: "mock-table",
                    Item: {
                      PK: "PaymentMethod#pm2",
                      SK: "Order#o2",
                      Id: "o2",
                      Type: "Order",
                      CreatedAt: "2026-10-06T12:00:00.000Z",
                      UpdatedAt: "2026-10-06T12:00:00.000Z",
                      CustomerId: "c1",
                      PaymentMethodId: "pm2",
                      OrderDate: "2026-10-02T00:00:00.000Z"
                    },
                    ConditionExpression: "attribute_not_exists(PK)"
                  }
                },
                {
                  Put: {
                    TableName: "mock-table",
                    Item: {
                      PK: "Order#o1",
                      SK: "Customer",
                      Id: "c1",
                      Type: "Customer",
                      Name: "Jane",
                      Address: "11 Main St",
                      CreatedAt: "2026-01-01T00:00:00.000Z",
                      UpdatedAt: "2026-02-05T00:00:00.000Z"
                    },
                    ConditionExpression: "attribute_not_exists(PK)"
                  }
                },
                {
                  Put: {
                    TableName: "mock-table",
                    Item: {
                      PK: "Order#o1",
                      SK: "PaymentMethod",
                      Id: "pm1",
                      Type: "PaymentMethod",
                      LastFour: "1234",
                      CustomerId: "c1",
                      CreatedAt: "2026-01-01T00:00:00.000Z",
                      UpdatedAt: "2026-02-06T00:00:00.000Z"
                    },
                    ConditionExpression: "attribute_not_exists(PK)"
                  }
                },
                {
                  Put: {
                    TableName: "mock-table",
                    Item: {
                      PK: "Order#o2",
                      SK: "Customer",
                      Id: "c1",
                      Type: "Customer",
                      Name: "Jane",
                      Address: "11 Main St",
                      CreatedAt: "2026-01-01T00:00:00.000Z",
                      UpdatedAt: "2026-02-05T00:00:00.000Z"
                    },
                    ConditionExpression: "attribute_not_exists(PK)"
                  }
                },
                {
                  Put: {
                    TableName: "mock-table",
                    Item: {
                      PK: "Order#o2",
                      SK: "PaymentMethod",
                      Id: "pm2",
                      Type: "PaymentMethod",
                      LastFour: "1234",
                      CustomerId: "c1",
                      CreatedAt: "2026-01-01T00:00:00.000Z",
                      UpdatedAt: "2026-02-06T00:00:00.000Z"
                    },
                    ConditionExpression: "attribute_not_exists(PK)"
                  }
                }
              ]
            }
          }
        ]
      ]);
    });

    it("keeps both pins when two writes read different versions of a parent, so the transaction fails as a concurrent change", async () => {
      expect.assertions(2);

      mockedGenerateId.mockReturnValueOnce("g2").mockReturnValueOnce("g3");
      mockTransactGetItems
        .mockResolvedValueOnce({ Responses: [{ Item: shopper }] })
        // The Shopper changed between the two reads
        .mockResolvedValueOnce({
          Responses: [
            { Item: { ...shopper, UpdatedAt: "2026-03-01T00:00:00.000Z" } }
          ]
        });
      cancelOnRow("Shopper#s1", {
        ...shopper,
        UpdatedAt: "2026-03-01T00:00:00.000Z"
      });

      const error = await MockTable.transact([
        GiftCard.prepare().create({ balance: 10, shopperId: "s1" }),
        GiftCard.prepare().create({ balance: 20, shopperId: "s1" })
      ]).catch((e: unknown) => e);

      expect(error).toEqual(
        new TransactionWriteFailedError(
          [
            new OptimisticLockError(
              "ConditionalCheckFailed: Shopper with ID 's1' was changed by a concurrent write after it was read",
              {
                entity: "Shopper",
                id: "s1",
                write: { entity: "GiftCard", id: "g2" },
                transactWrites: [
                  { index: 0, label: "GiftCard.create" },
                  { index: 1, label: "GiftCard.create" }
                ],
                reason: "rowChanged"
              }
            )
          ],
          "Failed Conditional Checks"
        )
      );
      expect(mockSend.mock.calls).toEqual([
        [
          {
            name: "TransactGetCommand",
            input: {
              TransactItems: [
                {
                  Get: {
                    TableName: "mock-table",
                    Key: { PK: "Shopper#s1", SK: "Shopper" }
                  }
                }
              ]
            }
          }
        ],
        [
          {
            name: "TransactGetCommand",
            input: {
              TransactItems: [
                {
                  Get: {
                    TableName: "mock-table",
                    Key: { PK: "Shopper#s1", SK: "Shopper" }
                  }
                }
              ]
            }
          }
        ],
        [
          {
            name: "TransactWriteCommand",
            input: {
              TransactItems: [
                {
                  Put: {
                    TableName: "mock-table",
                    Item: {
                      PK: "GiftCard#g2",
                      SK: "GiftCard",
                      Id: "g2",
                      Type: "GiftCard",
                      CreatedAt: "2026-10-06T12:00:00.000Z",
                      UpdatedAt: "2026-10-06T12:00:00.000Z",
                      Balance: 10,
                      ShopperId: "s1"
                    },
                    ConditionExpression: "attribute_not_exists(PK)"
                  }
                },
                {
                  ConditionCheck: {
                    TableName: "mock-table",
                    Key: { PK: "Shopper#s1", SK: "Shopper" },
                    ConditionExpression:
                      "attribute_exists(PK) AND (#UpdatedAt = :wc1_UpdatedAt) AND (#UpdatedAt = :wc2_UpdatedAt)",
                    ExpressionAttributeNames: { "#UpdatedAt": "UpdatedAt" },
                    ExpressionAttributeValues: {
                      ":wc1_UpdatedAt": "2026-02-01T00:00:00.000Z",
                      ":wc2_UpdatedAt": "2026-03-01T00:00:00.000Z"
                    },
                    ReturnValuesOnConditionCheckFailure: "ALL_OLD"
                  }
                },
                {
                  Put: {
                    TableName: "mock-table",
                    Item: {
                      PK: "Shopper#s1",
                      SK: "GiftCard#g2",
                      Id: "g2",
                      Type: "GiftCard",
                      CreatedAt: "2026-10-06T12:00:00.000Z",
                      UpdatedAt: "2026-10-06T12:00:00.000Z",
                      Balance: 10,
                      ShopperId: "s1"
                    },
                    ConditionExpression: "attribute_not_exists(PK)"
                  }
                },
                {
                  Put: {
                    TableName: "mock-table",
                    Item: {
                      PK: "GiftCard#g3",
                      SK: "GiftCard",
                      Id: "g3",
                      Type: "GiftCard",
                      CreatedAt: "2026-10-06T12:00:00.000Z",
                      UpdatedAt: "2026-10-06T12:00:00.000Z",
                      Balance: 20,
                      ShopperId: "s1"
                    },
                    ConditionExpression: "attribute_not_exists(PK)"
                  }
                },
                {
                  Put: {
                    TableName: "mock-table",
                    Item: {
                      PK: "Shopper#s1",
                      SK: "GiftCard#g3",
                      Id: "g3",
                      Type: "GiftCard",
                      CreatedAt: "2026-10-06T12:00:00.000Z",
                      UpdatedAt: "2026-10-06T12:00:00.000Z",
                      Balance: 20,
                      ShopperId: "s1"
                    },
                    ConditionExpression: "attribute_not_exists(PK)"
                  }
                },
                {
                  Put: {
                    TableName: "mock-table",
                    Item: {
                      PK: "GiftCard#g2",
                      SK: "Shopper",
                      Id: "s1",
                      Type: "Shopper",
                      Name: "Jane",
                      Status: "active",
                      Points: 120,
                      CreatedAt: "2026-01-01T00:00:00.000Z",
                      UpdatedAt: "2026-02-01T00:00:00.000Z"
                    },
                    ConditionExpression: "attribute_not_exists(PK)"
                  }
                },
                {
                  Put: {
                    TableName: "mock-table",
                    Item: {
                      PK: "GiftCard#g3",
                      SK: "Shopper",
                      Id: "s1",
                      Type: "Shopper",
                      Name: "Jane",
                      Status: "active",
                      Points: 120,
                      CreatedAt: "2026-01-01T00:00:00.000Z",
                      UpdatedAt: "2026-03-01T00:00:00.000Z"
                    },
                    ConditionExpression: "attribute_not_exists(PK)"
                  }
                }
              ]
            }
          }
        ]
      ]);
    });

    it("requires a parent one write copies without the referential integrity check when another write checks it exists", async () => {
      expect.assertions(1);

      mockedGenerateId.mockReturnValueOnce("g2").mockReturnValueOnce("b3");
      mockTransactGetItems
        .mockResolvedValueOnce({ Responses: [{ Item: shopper }] })
        .mockResolvedValueOnce({ Responses: [{ Item: shopper }] });

      await MockTable.transact([
        GiftCard.prepare().create(
          { balance: 10, shopperId: "s1" },
          { referentialIntegrityCheck: false }
        ),
        Basket.prepare().create({ label: "new", shopperId: "s1" })
      ]);

      // The first create's pin also holds for a missing Shopper; the second
      // requires it. The merged check keeps both pins and requires the row
      expect(mockSend.mock.calls).toEqual([
        [
          {
            name: "TransactGetCommand",
            input: {
              TransactItems: [
                {
                  Get: {
                    TableName: "mock-table",
                    Key: { PK: "Shopper#s1", SK: "Shopper" }
                  }
                }
              ]
            }
          }
        ],
        [
          {
            name: "TransactGetCommand",
            input: {
              TransactItems: [
                {
                  Get: {
                    TableName: "mock-table",
                    Key: { PK: "Shopper#s1", SK: "Shopper" }
                  }
                }
              ]
            }
          }
        ],
        [
          {
            name: "TransactWriteCommand",
            input: {
              TransactItems: [
                {
                  Put: {
                    TableName: "mock-table",
                    Item: {
                      PK: "GiftCard#g2",
                      SK: "GiftCard",
                      Id: "g2",
                      Type: "GiftCard",
                      CreatedAt: "2026-10-06T12:00:00.000Z",
                      UpdatedAt: "2026-10-06T12:00:00.000Z",
                      Balance: 10,
                      ShopperId: "s1"
                    },
                    ConditionExpression: "attribute_not_exists(PK)"
                  }
                },
                {
                  Put: {
                    TableName: "mock-table",
                    Item: {
                      PK: "Shopper#s1",
                      SK: "GiftCard#g2",
                      Id: "g2",
                      Type: "GiftCard",
                      CreatedAt: "2026-10-06T12:00:00.000Z",
                      UpdatedAt: "2026-10-06T12:00:00.000Z",
                      Balance: 10,
                      ShopperId: "s1"
                    },
                    ConditionExpression: "attribute_not_exists(PK)"
                  }
                },
                {
                  Put: {
                    TableName: "mock-table",
                    Item: {
                      PK: "Basket#b3",
                      SK: "Basket",
                      Id: "b3",
                      Type: "Basket",
                      CreatedAt: "2026-10-06T12:00:00.000Z",
                      UpdatedAt: "2026-10-06T12:00:00.000Z",
                      Label: "new",
                      ShopperId: "s1"
                    },
                    ConditionExpression: "attribute_not_exists(PK)"
                  }
                },
                {
                  ConditionCheck: {
                    TableName: "mock-table",
                    Key: { PK: "Shopper#s1", SK: "Shopper" },
                    ConditionExpression:
                      "attribute_exists(PK) AND (attribute_not_exists(PK) OR #UpdatedAt = :wc1_UpdatedAt) AND (#UpdatedAt = :wc2_UpdatedAt)",
                    ExpressionAttributeNames: { "#UpdatedAt": "UpdatedAt" },
                    ExpressionAttributeValues: {
                      ":wc1_UpdatedAt": "2026-02-01T00:00:00.000Z",
                      ":wc2_UpdatedAt": "2026-02-01T00:00:00.000Z"
                    },
                    ReturnValuesOnConditionCheckFailure: "ALL_OLD"
                  }
                },
                {
                  Put: {
                    TableName: "mock-table",
                    Item: {
                      PK: "Shopper#s1",
                      SK: "Basket#b3",
                      Id: "b3",
                      Type: "Basket",
                      CreatedAt: "2026-10-06T12:00:00.000Z",
                      UpdatedAt: "2026-10-06T12:00:00.000Z",
                      Label: "new",
                      ShopperId: "s1"
                    },
                    ConditionExpression: "attribute_not_exists(PK)"
                  }
                },
                {
                  Put: {
                    TableName: "mock-table",
                    Item: {
                      PK: "GiftCard#g2",
                      SK: "Shopper",
                      Id: "s1",
                      Type: "Shopper",
                      Name: "Jane",
                      Status: "active",
                      Points: 120,
                      CreatedAt: "2026-01-01T00:00:00.000Z",
                      UpdatedAt: "2026-02-01T00:00:00.000Z"
                    },
                    ConditionExpression: "attribute_not_exists(PK)"
                  }
                },
                {
                  Put: {
                    TableName: "mock-table",
                    Item: {
                      PK: "Basket#b3",
                      SK: "Shopper",
                      Id: "s1",
                      Type: "Shopper",
                      Name: "Jane",
                      Status: "active",
                      Points: 120,
                      CreatedAt: "2026-01-01T00:00:00.000Z",
                      UpdatedAt: "2026-02-01T00:00:00.000Z"
                    },
                    ConditionExpression: "attribute_not_exists(PK)"
                  }
                }
              ]
            }
          }
        ]
      ]);
    });

    it("merges a JoinTable create's checks on an entity with a create's checks on the same entity", async () => {
      expect.assertions(1);

      mockedGenerateId.mockReturnValueOnce("g2");
      mockTransactGetItems
        .mockResolvedValueOnce({
          Responses: [{ Item: brand }, { Item: shopper }]
        })
        .mockResolvedValueOnce({ Responses: [{ Item: shopper }] });

      await MockTable.transact([
        ShopperBrand.prepare().create({ shopperId: "s1", brandId: "br1" }),
        GiftCard.prepare().create({ balance: 10, shopperId: "s1" })
      ]);

      expect(mockSend.mock.calls).toEqual([
        [
          {
            name: "TransactGetCommand",
            input: {
              TransactItems: [
                {
                  Get: {
                    TableName: "mock-table",
                    Key: { PK: "Brand#br1", SK: "Brand" }
                  }
                },
                {
                  Get: {
                    TableName: "mock-table",
                    Key: { PK: "Shopper#s1", SK: "Shopper" }
                  }
                }
              ]
            }
          }
        ],
        [
          {
            name: "TransactGetCommand",
            input: {
              TransactItems: [
                {
                  Get: {
                    TableName: "mock-table",
                    Key: { PK: "Shopper#s1", SK: "Shopper" }
                  }
                }
              ]
            }
          }
        ],
        [
          {
            name: "TransactWriteCommand",
            input: {
              TransactItems: [
                {
                  Put: {
                    TableName: "mock-table",
                    Item: {
                      PK: "GiftCard#g2",
                      SK: "GiftCard",
                      Id: "g2",
                      Type: "GiftCard",
                      CreatedAt: "2026-10-06T12:00:00.000Z",
                      UpdatedAt: "2026-10-06T12:00:00.000Z",
                      Balance: 10,
                      ShopperId: "s1"
                    },
                    ConditionExpression: "attribute_not_exists(PK)"
                  }
                },
                {
                  ConditionCheck: {
                    TableName: "mock-table",
                    Key: { PK: "Shopper#s1", SK: "Shopper" },
                    ConditionExpression:
                      "attribute_exists(PK) AND (#UpdatedAt = :wc1_UpdatedAt)",
                    ExpressionAttributeNames: { "#UpdatedAt": "UpdatedAt" },
                    ExpressionAttributeValues: {
                      ":wc1_UpdatedAt": "2026-02-01T00:00:00.000Z"
                    },
                    ReturnValuesOnConditionCheckFailure: "ALL_OLD"
                  }
                },
                {
                  Put: {
                    TableName: "mock-table",
                    Item: {
                      PK: "Shopper#s1",
                      SK: "GiftCard#g2",
                      Id: "g2",
                      Type: "GiftCard",
                      CreatedAt: "2026-10-06T12:00:00.000Z",
                      UpdatedAt: "2026-10-06T12:00:00.000Z",
                      Balance: 10,
                      ShopperId: "s1"
                    },
                    ConditionExpression: "attribute_not_exists(PK)"
                  }
                },
                {
                  Put: {
                    TableName: "mock-table",
                    Item: {
                      PK: "Brand#br1",
                      SK: "Shopper#s1",
                      Id: "s1",
                      Type: "Shopper",
                      Name: "Jane",
                      Status: "active",
                      Points: 120,
                      CreatedAt: "2026-01-01T00:00:00.000Z",
                      UpdatedAt: "2026-02-01T00:00:00.000Z"
                    },
                    ConditionExpression: "attribute_not_exists(PK)"
                  }
                },
                {
                  ConditionCheck: {
                    TableName: "mock-table",
                    Key: { PK: "Brand#br1", SK: "Brand" },
                    ConditionExpression:
                      "attribute_exists(PK) AND (#UpdatedAt = :wc2_UpdatedAt)",
                    ExpressionAttributeNames: { "#UpdatedAt": "UpdatedAt" },
                    ExpressionAttributeValues: {
                      ":wc2_UpdatedAt": "2026-02-04T00:00:00.000Z"
                    },
                    ReturnValuesOnConditionCheckFailure: "ALL_OLD"
                  }
                },
                {
                  Put: {
                    TableName: "mock-table",
                    Item: {
                      PK: "Shopper#s1",
                      SK: "Brand#br1",
                      Id: "br1",
                      Type: "Brand",
                      Name: "Acme",
                      CreatedAt: "2026-01-01T00:00:00.000Z",
                      UpdatedAt: "2026-02-04T00:00:00.000Z"
                    },
                    ConditionExpression: "attribute_not_exists(PK)"
                  }
                },
                {
                  Put: {
                    TableName: "mock-table",
                    Item: {
                      PK: "GiftCard#g2",
                      SK: "Shopper",
                      Id: "s1",
                      Type: "Shopper",
                      Name: "Jane",
                      Status: "active",
                      Points: 120,
                      CreatedAt: "2026-01-01T00:00:00.000Z",
                      UpdatedAt: "2026-02-01T00:00:00.000Z"
                    },
                    ConditionExpression: "attribute_not_exists(PK)"
                  }
                }
              ]
            }
          }
        ]
      ]);
    });
  });

  describe("merging write conditions", () => {
    it("merges two writes' guards on their shared parent into one check (AE1)", async () => {
      expect.assertions(1);

      mockQuery
        .mockResolvedValueOnce({ Items: [order] })
        .mockResolvedValueOnce({ Items: [paymentMethod("pm2")] });

      await MockTable.transact([
        Order.prepare().update(
          "o1",
          { orderDate: new Date("2026-10-05") },
          { condition: { customer: { name: "Jane" } } }
        ),
        PaymentMethod.prepare().update(
          "pm2",
          { lastFour: "9999" },
          { condition: { customer: { address: { $contains: "Main" } } } }
        )
      ]);

      // Each guard is the clause its write sends on its own, ANDed onto one
      // ConditionCheck on the Customer
      expect(mockSend.mock.calls).toEqual([
        [
          {
            name: "QueryCommand",
            input: {
              TableName: "mock-table",
              FilterExpression: "#Type IN (:Type1)",
              KeyConditionExpression: "#PK = :PK2",
              ExpressionAttributeNames: { "#PK": "PK", "#Type": "Type" },
              ExpressionAttributeValues: {
                ":PK2": "Order#o1",
                ":Type1": "Order"
              },
              ConsistentRead: true
            }
          }
        ],
        [
          {
            name: "QueryCommand",
            input: {
              TableName: "mock-table",
              FilterExpression: "#Type IN (:Type1,:Type2,:Type3)",
              KeyConditionExpression: "#PK = :PK4",
              ExpressionAttributeNames: { "#PK": "PK", "#Type": "Type" },
              ExpressionAttributeValues: {
                ":PK4": "PaymentMethod#pm2",
                ":Type1": "PaymentMethod",
                ":Type2": "Order",
                ":Type3": "PaymentMethodProvider"
              },
              ConsistentRead: true
            }
          }
        ],
        [
          {
            name: "TransactWriteCommand",
            input: {
              TransactItems: [
                {
                  Update: {
                    TableName: "mock-table",
                    Key: { PK: "Order#o1", SK: "Order" },
                    ConditionExpression:
                      "attribute_exists(PK) AND (#CustomerId = :wc3_CustomerId)",
                    ExpressionAttributeValues: {
                      ":OrderDate": "2026-10-05T00:00:00.000Z",
                      ":UpdatedAt": "2026-10-06T12:00:00.000Z",
                      ":wc3_CustomerId": "c1"
                    },
                    ExpressionAttributeNames: {
                      "#OrderDate": "OrderDate",
                      "#UpdatedAt": "UpdatedAt",
                      "#CustomerId": "CustomerId"
                    },
                    UpdateExpression:
                      "SET #OrderDate = :OrderDate, #UpdatedAt = :UpdatedAt",
                    ReturnValuesOnConditionCheckFailure: "ALL_OLD"
                  }
                },
                {
                  Update: {
                    TableName: "mock-table",
                    Key: { PK: "PaymentMethod#pm2", SK: "PaymentMethod" },
                    ConditionExpression:
                      "attribute_exists(PK) AND (#CustomerId = :wc4_CustomerId)",
                    ExpressionAttributeValues: {
                      ":LastFour": "9999",
                      ":UpdatedAt": "2026-10-06T12:00:00.000Z",
                      ":wc4_CustomerId": "c1"
                    },
                    ExpressionAttributeNames: {
                      "#LastFour": "LastFour",
                      "#UpdatedAt": "UpdatedAt",
                      "#CustomerId": "CustomerId"
                    },
                    UpdateExpression:
                      "SET #LastFour = :LastFour, #UpdatedAt = :UpdatedAt",
                    ReturnValuesOnConditionCheckFailure: "ALL_OLD"
                  }
                },
                {
                  Update: {
                    TableName: "mock-table",
                    Key: { PK: "Customer#c1", SK: "Order#o1" },
                    ConditionExpression: "attribute_exists(PK)",
                    ExpressionAttributeValues: {
                      ":OrderDate": "2026-10-05T00:00:00.000Z",
                      ":UpdatedAt": "2026-10-06T12:00:00.000Z"
                    },
                    ExpressionAttributeNames: {
                      "#OrderDate": "OrderDate",
                      "#UpdatedAt": "UpdatedAt"
                    },
                    UpdateExpression:
                      "SET #OrderDate = :OrderDate, #UpdatedAt = :UpdatedAt"
                  }
                },
                {
                  Update: {
                    TableName: "mock-table",
                    Key: { PK: "PaymentMethod#pm1", SK: "Order#o1" },
                    ConditionExpression: "attribute_exists(PK)",
                    ExpressionAttributeValues: {
                      ":OrderDate": "2026-10-05T00:00:00.000Z",
                      ":UpdatedAt": "2026-10-06T12:00:00.000Z"
                    },
                    ExpressionAttributeNames: {
                      "#OrderDate": "OrderDate",
                      "#UpdatedAt": "UpdatedAt"
                    },
                    UpdateExpression:
                      "SET #OrderDate = :OrderDate, #UpdatedAt = :UpdatedAt"
                  }
                },
                {
                  ConditionCheck: {
                    TableName: "mock-table",
                    Key: { PK: "Customer#c1", SK: "Customer" },
                    ConditionExpression:
                      "attribute_exists(PK) AND (attribute_exists(PK) AND (#Name = :wc1_Name1)) AND (attribute_exists(PK) AND (contains(#Address, :wc2_Address1)))",
                    ExpressionAttributeNames: {
                      "#Name": "Name",
                      "#Address": "Address"
                    },
                    ExpressionAttributeValues: {
                      ":wc1_Name1": "Jane",
                      ":wc2_Address1": "Main"
                    },
                    ReturnValuesOnConditionCheckFailure: "ALL_OLD"
                  }
                },
                {
                  Update: {
                    TableName: "mock-table",
                    Key: { PK: "Customer#c1", SK: "PaymentMethod#pm2" },
                    ConditionExpression: "attribute_exists(PK)",
                    ExpressionAttributeValues: {
                      ":LastFour": "9999",
                      ":UpdatedAt": "2026-10-06T12:00:00.000Z"
                    },
                    ExpressionAttributeNames: {
                      "#LastFour": "LastFour",
                      "#UpdatedAt": "UpdatedAt"
                    },
                    UpdateExpression:
                      "SET #LastFour = :LastFour, #UpdatedAt = :UpdatedAt"
                  }
                }
              ]
            }
          }
        ]
      ]);
    });

    it("writes neither entity when one of two guards on a shared parent fails (AE1)", async () => {
      expect.assertions(2);

      mockQuery
        .mockResolvedValueOnce({ Items: [order] })
        .mockResolvedValueOnce({ Items: [paymentMethod("pm2")] });
      cancelOnRow("Customer#c1", { ...customer, Name: "John" });

      const error = await MockTable.transact([
        Order.prepare().update(
          "o1",
          { orderDate: new Date("2026-10-05") },
          { condition: { customer: { name: "Jane" } } }
        ),
        PaymentMethod.prepare().update(
          "pm2",
          { lastFour: "9999" },
          { condition: { customer: { address: { $contains: "Main" } } } }
        )
      ]).catch((e: unknown) => e);

      expect(error).toEqual(
        new TransactionWriteFailedError(
          [
            new WriteConditionFailedError(
              "ConditionalCheckFailed: Write condition failed on Order with ID 'o1': relationship 'customer'",
              {
                entity: "Order",
                id: "o1",
                guards: [{ kind: "relationship", name: "customer" }],
                transactWrites: [{ index: 0, label: "Order.update" }]
              }
            ),
            new WriteConditionFailedError(
              "ConditionalCheckFailed: Write condition failed on PaymentMethod with ID 'pm2': relationship 'customer'",
              {
                entity: "PaymentMethod",
                id: "pm2",
                guards: [{ kind: "relationship", name: "customer" }],
                transactWrites: [{ index: 1, label: "PaymentMethod.update" }]
              }
            )
          ],
          "Failed Conditional Checks"
        )
      );
      // One transaction, cancelled whole: nothing else is sent
      expect(mockSend.mock.calls.map(([command]) => command.name)).toEqual([
        "QueryCommand",
        "QueryCommand",
        "TransactWriteCommand"
      ]);
    });

    it("merges guards of every expression shape onto one check: $beginsWith, $or, null, and a JoinTable target's $between", async () => {
      expect.assertions(1);

      mockQuery
        .mockResolvedValueOnce({ Items: [basket("b1")] })
        .mockResolvedValueOnce({ Items: [giftCard("g1")] })
        .mockResolvedValueOnce({ Items: [basket("b2")] });
      mockTransactGetItems.mockResolvedValueOnce({
        Responses: [{ Item: brand }, { Item: shopper }]
      });

      await MockTable.transact([
        Basket.prepare().update(
          "b1",
          { label: "monthly" },
          { condition: { shopper: { name: { $beginsWith: "J" } } } }
        ),
        GiftCard.prepare().update(
          "g1",
          { balance: 40 },
          {
            condition: {
              shopper: {
                $or: [{ status: "active" }, { points: { $gte: 100 } }]
              }
            }
          }
        ),
        Basket.prepare().update(
          "b2",
          { label: "gifts" },
          { condition: { shopper: { nickname: null } } }
        ),
        ShopperBrand.prepare().create(
          { shopperId: "s1", brandId: "br1" },
          {
            condition: {
              shopperId: { target: { points: { $between: [100, 500] } } }
            }
          }
        )
      ]);

      // The JoinTable create's existence check on the Shopper lands on the
      // guards' check, followed by its pin and its own guard
      expect(mockSend.mock.calls).toEqual([
        [
          {
            name: "QueryCommand",
            input: {
              TableName: "mock-table",
              FilterExpression: "#Type IN (:Type1)",
              KeyConditionExpression: "#PK = :PK2",
              ExpressionAttributeNames: { "#PK": "PK", "#Type": "Type" },
              ExpressionAttributeValues: {
                ":PK2": "Basket#b1",
                ":Type1": "Basket"
              },
              ConsistentRead: true
            }
          }
        ],
        [
          {
            name: "QueryCommand",
            input: {
              TableName: "mock-table",
              FilterExpression: "#Type IN (:Type1)",
              KeyConditionExpression: "#PK = :PK2",
              ExpressionAttributeNames: { "#PK": "PK", "#Type": "Type" },
              ExpressionAttributeValues: {
                ":PK2": "GiftCard#g1",
                ":Type1": "GiftCard"
              },
              ConsistentRead: true
            }
          }
        ],
        [
          {
            name: "QueryCommand",
            input: {
              TableName: "mock-table",
              FilterExpression: "#Type IN (:Type1)",
              KeyConditionExpression: "#PK = :PK2",
              ExpressionAttributeNames: { "#PK": "PK", "#Type": "Type" },
              ExpressionAttributeValues: {
                ":PK2": "Basket#b2",
                ":Type1": "Basket"
              },
              ConsistentRead: true
            }
          }
        ],
        [
          {
            name: "TransactGetCommand",
            input: {
              TransactItems: [
                {
                  Get: {
                    TableName: "mock-table",
                    Key: { PK: "Brand#br1", SK: "Brand" }
                  }
                },
                {
                  Get: {
                    TableName: "mock-table",
                    Key: { PK: "Shopper#s1", SK: "Shopper" }
                  }
                }
              ]
            }
          }
        ],
        [
          {
            name: "TransactWriteCommand",
            input: {
              TransactItems: [
                {
                  Update: {
                    TableName: "mock-table",
                    Key: { PK: "Basket#b1", SK: "Basket" },
                    ConditionExpression:
                      "attribute_exists(PK) AND (#ShopperId = :wc5_ShopperId)",
                    ExpressionAttributeValues: {
                      ":Label": "monthly",
                      ":UpdatedAt": "2026-10-06T12:00:00.000Z",
                      ":wc5_ShopperId": "s1"
                    },
                    ExpressionAttributeNames: {
                      "#Label": "Label",
                      "#UpdatedAt": "UpdatedAt",
                      "#ShopperId": "ShopperId"
                    },
                    UpdateExpression:
                      "SET #Label = :Label, #UpdatedAt = :UpdatedAt",
                    ReturnValuesOnConditionCheckFailure: "ALL_OLD"
                  }
                },
                {
                  Update: {
                    TableName: "mock-table",
                    Key: { PK: "GiftCard#g1", SK: "GiftCard" },
                    ConditionExpression:
                      "attribute_exists(PK) AND (#ShopperId = :wc6_ShopperId)",
                    ExpressionAttributeValues: {
                      ":Balance": 40,
                      ":UpdatedAt": "2026-10-06T12:00:00.000Z",
                      ":wc6_ShopperId": "s1"
                    },
                    ExpressionAttributeNames: {
                      "#Balance": "Balance",
                      "#UpdatedAt": "UpdatedAt",
                      "#ShopperId": "ShopperId"
                    },
                    UpdateExpression:
                      "SET #Balance = :Balance, #UpdatedAt = :UpdatedAt",
                    ReturnValuesOnConditionCheckFailure: "ALL_OLD"
                  }
                },
                {
                  Update: {
                    TableName: "mock-table",
                    Key: { PK: "Basket#b2", SK: "Basket" },
                    ConditionExpression:
                      "attribute_exists(PK) AND (#ShopperId = :wc7_ShopperId)",
                    ExpressionAttributeValues: {
                      ":Label": "gifts",
                      ":UpdatedAt": "2026-10-06T12:00:00.000Z",
                      ":wc7_ShopperId": "s1"
                    },
                    ExpressionAttributeNames: {
                      "#Label": "Label",
                      "#UpdatedAt": "UpdatedAt",
                      "#ShopperId": "ShopperId"
                    },
                    UpdateExpression:
                      "SET #Label = :Label, #UpdatedAt = :UpdatedAt",
                    ReturnValuesOnConditionCheckFailure: "ALL_OLD"
                  }
                },
                {
                  Update: {
                    TableName: "mock-table",
                    Key: { PK: "Shopper#s1", SK: "Basket#b1" },
                    ConditionExpression: "attribute_exists(PK)",
                    ExpressionAttributeValues: {
                      ":Label": "monthly",
                      ":UpdatedAt": "2026-10-06T12:00:00.000Z"
                    },
                    ExpressionAttributeNames: {
                      "#Label": "Label",
                      "#UpdatedAt": "UpdatedAt"
                    },
                    UpdateExpression:
                      "SET #Label = :Label, #UpdatedAt = :UpdatedAt"
                  }
                },
                {
                  ConditionCheck: {
                    TableName: "mock-table",
                    Key: { PK: "Shopper#s1", SK: "Shopper" },
                    ConditionExpression:
                      "attribute_exists(PK) AND (attribute_exists(PK) AND (begins_with(#Name, :wc1_Name1))) AND (attribute_exists(PK) AND (#Status = :wc2_Status1 OR #Points >= :wc2_Points2)) AND (attribute_exists(PK) AND (attribute_not_exists(#Nickname))) AND (#UpdatedAt = :wc8_UpdatedAt) AND (attribute_exists(PK) AND (#Points BETWEEN :wc4_Points1 AND :wc4_Points2))",
                    ExpressionAttributeNames: {
                      "#Name": "Name",
                      "#Status": "Status",
                      "#Points": "Points",
                      "#Nickname": "Nickname",
                      "#UpdatedAt": "UpdatedAt"
                    },
                    ExpressionAttributeValues: {
                      ":wc1_Name1": "J",
                      ":wc2_Status1": "active",
                      ":wc2_Points2": 100,
                      ":wc8_UpdatedAt": "2026-02-01T00:00:00.000Z",
                      ":wc4_Points1": 100,
                      ":wc4_Points2": 500
                    },
                    ReturnValuesOnConditionCheckFailure: "ALL_OLD"
                  }
                },
                {
                  Update: {
                    TableName: "mock-table",
                    Key: { PK: "Shopper#s1", SK: "GiftCard#g1" },
                    ConditionExpression: "attribute_exists(PK)",
                    ExpressionAttributeValues: {
                      ":Balance": 40,
                      ":UpdatedAt": "2026-10-06T12:00:00.000Z"
                    },
                    ExpressionAttributeNames: {
                      "#Balance": "Balance",
                      "#UpdatedAt": "UpdatedAt"
                    },
                    UpdateExpression:
                      "SET #Balance = :Balance, #UpdatedAt = :UpdatedAt"
                  }
                },
                {
                  Update: {
                    TableName: "mock-table",
                    Key: { PK: "Shopper#s1", SK: "Basket#b2" },
                    ConditionExpression: "attribute_exists(PK)",
                    ExpressionAttributeValues: {
                      ":Label": "gifts",
                      ":UpdatedAt": "2026-10-06T12:00:00.000Z"
                    },
                    ExpressionAttributeNames: {
                      "#Label": "Label",
                      "#UpdatedAt": "UpdatedAt"
                    },
                    UpdateExpression:
                      "SET #Label = :Label, #UpdatedAt = :UpdatedAt"
                  }
                },
                {
                  Put: {
                    TableName: "mock-table",
                    Item: {
                      PK: "Brand#br1",
                      SK: "Shopper#s1",
                      Id: "s1",
                      Type: "Shopper",
                      Name: "Jane",
                      Status: "active",
                      Points: 120,
                      CreatedAt: "2026-01-01T00:00:00.000Z",
                      UpdatedAt: "2026-02-01T00:00:00.000Z"
                    },
                    ConditionExpression: "attribute_not_exists(PK)"
                  }
                },
                {
                  ConditionCheck: {
                    TableName: "mock-table",
                    Key: { PK: "Brand#br1", SK: "Brand" },
                    ConditionExpression:
                      "attribute_exists(PK) AND (#UpdatedAt = :wc9_UpdatedAt)",
                    ExpressionAttributeNames: { "#UpdatedAt": "UpdatedAt" },
                    ExpressionAttributeValues: {
                      ":wc9_UpdatedAt": "2026-02-04T00:00:00.000Z"
                    },
                    ReturnValuesOnConditionCheckFailure: "ALL_OLD"
                  }
                },
                {
                  Put: {
                    TableName: "mock-table",
                    Item: {
                      PK: "Shopper#s1",
                      SK: "Brand#br1",
                      Id: "br1",
                      Type: "Brand",
                      Name: "Acme",
                      CreatedAt: "2026-01-01T00:00:00.000Z",
                      UpdatedAt: "2026-02-04T00:00:00.000Z"
                    },
                    ConditionExpression: "attribute_not_exists(PK)"
                  }
                }
              ]
            }
          }
        ]
      ]);
    });

    it("merges a guard onto the existence check and pin another write queued first", async () => {
      expect.assertions(1);

      mockedGenerateId.mockReturnValueOnce("g2");
      mockTransactGetItems.mockResolvedValueOnce({
        Responses: [{ Item: shopper }]
      });
      mockQuery.mockResolvedValueOnce({ Items: [basket("b1")] });

      await MockTable.transact([
        GiftCard.prepare().create({ balance: 10, shopperId: "s1" }),
        Basket.prepare().update(
          "b1",
          { label: "monthly" },
          { condition: { shopper: { status: "active" } } }
        )
      ]);

      expect(mockSend.mock.calls).toEqual([
        [
          {
            name: "TransactGetCommand",
            input: {
              TransactItems: [
                {
                  Get: {
                    TableName: "mock-table",
                    Key: { PK: "Shopper#s1", SK: "Shopper" }
                  }
                }
              ]
            }
          }
        ],
        [
          {
            name: "QueryCommand",
            input: {
              TableName: "mock-table",
              FilterExpression: "#Type IN (:Type1)",
              KeyConditionExpression: "#PK = :PK2",
              ExpressionAttributeNames: { "#PK": "PK", "#Type": "Type" },
              ExpressionAttributeValues: {
                ":PK2": "Basket#b1",
                ":Type1": "Basket"
              },
              ConsistentRead: true
            }
          }
        ],
        [
          {
            name: "TransactWriteCommand",
            input: {
              TransactItems: [
                {
                  Put: {
                    TableName: "mock-table",
                    Item: {
                      PK: "GiftCard#g2",
                      SK: "GiftCard",
                      Id: "g2",
                      Type: "GiftCard",
                      CreatedAt: "2026-10-06T12:00:00.000Z",
                      UpdatedAt: "2026-10-06T12:00:00.000Z",
                      Balance: 10,
                      ShopperId: "s1"
                    },
                    ConditionExpression: "attribute_not_exists(PK)"
                  }
                },
                {
                  ConditionCheck: {
                    TableName: "mock-table",
                    Key: { PK: "Shopper#s1", SK: "Shopper" },
                    ConditionExpression:
                      "attribute_exists(PK) AND (#UpdatedAt = :wc2_UpdatedAt) AND (attribute_exists(PK) AND (#Status = :wc1_Status1))",
                    ExpressionAttributeNames: {
                      "#UpdatedAt": "UpdatedAt",
                      "#Status": "Status"
                    },
                    ExpressionAttributeValues: {
                      ":wc2_UpdatedAt": "2026-02-01T00:00:00.000Z",
                      ":wc1_Status1": "active"
                    },
                    ReturnValuesOnConditionCheckFailure: "ALL_OLD"
                  }
                },
                {
                  Put: {
                    TableName: "mock-table",
                    Item: {
                      PK: "Shopper#s1",
                      SK: "GiftCard#g2",
                      Id: "g2",
                      Type: "GiftCard",
                      CreatedAt: "2026-10-06T12:00:00.000Z",
                      UpdatedAt: "2026-10-06T12:00:00.000Z",
                      Balance: 10,
                      ShopperId: "s1"
                    },
                    ConditionExpression: "attribute_not_exists(PK)"
                  }
                },
                {
                  Update: {
                    TableName: "mock-table",
                    Key: { PK: "Basket#b1", SK: "Basket" },
                    ConditionExpression:
                      "attribute_exists(PK) AND (#ShopperId = :wc3_ShopperId)",
                    ExpressionAttributeValues: {
                      ":Label": "monthly",
                      ":UpdatedAt": "2026-10-06T12:00:00.000Z",
                      ":wc3_ShopperId": "s1"
                    },
                    ExpressionAttributeNames: {
                      "#Label": "Label",
                      "#UpdatedAt": "UpdatedAt",
                      "#ShopperId": "ShopperId"
                    },
                    UpdateExpression:
                      "SET #Label = :Label, #UpdatedAt = :UpdatedAt",
                    ReturnValuesOnConditionCheckFailure: "ALL_OLD"
                  }
                },
                {
                  Put: {
                    TableName: "mock-table",
                    Item: {
                      PK: "GiftCard#g2",
                      SK: "Shopper",
                      Id: "s1",
                      Type: "Shopper",
                      Name: "Jane",
                      Status: "active",
                      Points: 120,
                      CreatedAt: "2026-01-01T00:00:00.000Z",
                      UpdatedAt: "2026-02-01T00:00:00.000Z"
                    },
                    ConditionExpression: "attribute_not_exists(PK)"
                  }
                },
                {
                  Update: {
                    TableName: "mock-table",
                    Key: { PK: "Shopper#s1", SK: "Basket#b1" },
                    ConditionExpression: "attribute_exists(PK)",
                    ExpressionAttributeValues: {
                      ":Label": "monthly",
                      ":UpdatedAt": "2026-10-06T12:00:00.000Z"
                    },
                    ExpressionAttributeNames: {
                      "#Label": "Label",
                      "#UpdatedAt": "UpdatedAt"
                    },
                    UpdateExpression:
                      "SET #Label = :Label, #UpdatedAt = :UpdatedAt"
                  }
                }
              ]
            }
          }
        ]
      ]);
    });

    it("merges another write's existence check and pin onto a guard queued first", async () => {
      expect.assertions(1);

      mockedGenerateId.mockReturnValueOnce("g2");
      mockQuery.mockResolvedValueOnce({ Items: [basket("b1")] });
      mockTransactGetItems.mockResolvedValueOnce({
        Responses: [{ Item: shopper }]
      });

      await MockTable.transact([
        Basket.prepare().update(
          "b1",
          { label: "monthly" },
          { condition: { shopper: { status: "active" } } }
        ),
        GiftCard.prepare().create({ balance: 10, shopperId: "s1" })
      ]);

      // The create queues its existence check before any read returns, so it
      // leads the check even though the create is the later write
      expect(mockSend.mock.calls).toEqual([
        [
          {
            name: "QueryCommand",
            input: {
              TableName: "mock-table",
              FilterExpression: "#Type IN (:Type1)",
              KeyConditionExpression: "#PK = :PK2",
              ExpressionAttributeNames: { "#PK": "PK", "#Type": "Type" },
              ExpressionAttributeValues: {
                ":PK2": "Basket#b1",
                ":Type1": "Basket"
              },
              ConsistentRead: true
            }
          }
        ],
        [
          {
            name: "TransactGetCommand",
            input: {
              TransactItems: [
                {
                  Get: {
                    TableName: "mock-table",
                    Key: { PK: "Shopper#s1", SK: "Shopper" }
                  }
                }
              ]
            }
          }
        ],
        [
          {
            name: "TransactWriteCommand",
            input: {
              TransactItems: [
                {
                  Update: {
                    TableName: "mock-table",
                    Key: { PK: "Basket#b1", SK: "Basket" },
                    ConditionExpression:
                      "attribute_exists(PK) AND (#ShopperId = :wc2_ShopperId)",
                    ExpressionAttributeValues: {
                      ":Label": "monthly",
                      ":UpdatedAt": "2026-10-06T12:00:00.000Z",
                      ":wc2_ShopperId": "s1"
                    },
                    ExpressionAttributeNames: {
                      "#Label": "Label",
                      "#UpdatedAt": "UpdatedAt",
                      "#ShopperId": "ShopperId"
                    },
                    UpdateExpression:
                      "SET #Label = :Label, #UpdatedAt = :UpdatedAt",
                    ReturnValuesOnConditionCheckFailure: "ALL_OLD"
                  }
                },
                {
                  Put: {
                    TableName: "mock-table",
                    Item: {
                      PK: "GiftCard#g2",
                      SK: "GiftCard",
                      Id: "g2",
                      Type: "GiftCard",
                      CreatedAt: "2026-10-06T12:00:00.000Z",
                      UpdatedAt: "2026-10-06T12:00:00.000Z",
                      Balance: 10,
                      ShopperId: "s1"
                    },
                    ConditionExpression: "attribute_not_exists(PK)"
                  }
                },
                {
                  ConditionCheck: {
                    TableName: "mock-table",
                    Key: { PK: "Shopper#s1", SK: "Shopper" },
                    ConditionExpression:
                      "attribute_exists(PK) AND (attribute_exists(PK) AND (#Status = :wc1_Status1)) AND (#UpdatedAt = :wc3_UpdatedAt)",
                    ExpressionAttributeNames: {
                      "#Status": "Status",
                      "#UpdatedAt": "UpdatedAt"
                    },
                    ExpressionAttributeValues: {
                      ":wc1_Status1": "active",
                      ":wc3_UpdatedAt": "2026-02-01T00:00:00.000Z"
                    },
                    ReturnValuesOnConditionCheckFailure: "ALL_OLD"
                  }
                },
                {
                  Put: {
                    TableName: "mock-table",
                    Item: {
                      PK: "Shopper#s1",
                      SK: "GiftCard#g2",
                      Id: "g2",
                      Type: "GiftCard",
                      CreatedAt: "2026-10-06T12:00:00.000Z",
                      UpdatedAt: "2026-10-06T12:00:00.000Z",
                      Balance: 10,
                      ShopperId: "s1"
                    },
                    ConditionExpression: "attribute_not_exists(PK)"
                  }
                },
                {
                  Update: {
                    TableName: "mock-table",
                    Key: { PK: "Shopper#s1", SK: "Basket#b1" },
                    ConditionExpression: "attribute_exists(PK)",
                    ExpressionAttributeValues: {
                      ":Label": "monthly",
                      ":UpdatedAt": "2026-10-06T12:00:00.000Z"
                    },
                    ExpressionAttributeNames: {
                      "#Label": "Label",
                      "#UpdatedAt": "UpdatedAt"
                    },
                    UpdateExpression:
                      "SET #Label = :Label, #UpdatedAt = :UpdatedAt"
                  }
                },
                {
                  Put: {
                    TableName: "mock-table",
                    Item: {
                      PK: "GiftCard#g2",
                      SK: "Shopper",
                      Id: "s1",
                      Type: "Shopper",
                      Name: "Jane",
                      Status: "active",
                      Points: 120,
                      CreatedAt: "2026-01-01T00:00:00.000Z",
                      UpdatedAt: "2026-02-01T00:00:00.000Z"
                    },
                    ConditionExpression: "attribute_not_exists(PK)"
                  }
                }
              ]
            }
          }
        ]
      ]);
    });

    it("keeps identical guards from two writes as separate clauses, so each write's failure is its own", async () => {
      expect.assertions(1);

      mockQuery
        .mockResolvedValueOnce({ Items: [basket("b1")] })
        .mockResolvedValueOnce({ Items: [basket("b2")] });

      await MockTable.transact([
        Basket.prepare().update(
          "b1",
          { label: "monthly" },
          { condition: { shopper: { status: "active" } } }
        ),
        Basket.prepare().update(
          "b2",
          { label: "gifts" },
          { condition: { shopper: { status: "active" } } }
        )
      ]);

      expect(mockSend.mock.calls).toEqual([
        [
          {
            name: "QueryCommand",
            input: {
              TableName: "mock-table",
              FilterExpression: "#Type IN (:Type1)",
              KeyConditionExpression: "#PK = :PK2",
              ExpressionAttributeNames: { "#PK": "PK", "#Type": "Type" },
              ExpressionAttributeValues: {
                ":PK2": "Basket#b1",
                ":Type1": "Basket"
              },
              ConsistentRead: true
            }
          }
        ],
        [
          {
            name: "QueryCommand",
            input: {
              TableName: "mock-table",
              FilterExpression: "#Type IN (:Type1)",
              KeyConditionExpression: "#PK = :PK2",
              ExpressionAttributeNames: { "#PK": "PK", "#Type": "Type" },
              ExpressionAttributeValues: {
                ":PK2": "Basket#b2",
                ":Type1": "Basket"
              },
              ConsistentRead: true
            }
          }
        ],
        [
          {
            name: "TransactWriteCommand",
            input: {
              TransactItems: [
                {
                  Update: {
                    TableName: "mock-table",
                    Key: { PK: "Basket#b1", SK: "Basket" },
                    ConditionExpression:
                      "attribute_exists(PK) AND (#ShopperId = :wc3_ShopperId)",
                    ExpressionAttributeValues: {
                      ":Label": "monthly",
                      ":UpdatedAt": "2026-10-06T12:00:00.000Z",
                      ":wc3_ShopperId": "s1"
                    },
                    ExpressionAttributeNames: {
                      "#Label": "Label",
                      "#UpdatedAt": "UpdatedAt",
                      "#ShopperId": "ShopperId"
                    },
                    UpdateExpression:
                      "SET #Label = :Label, #UpdatedAt = :UpdatedAt",
                    ReturnValuesOnConditionCheckFailure: "ALL_OLD"
                  }
                },
                {
                  Update: {
                    TableName: "mock-table",
                    Key: { PK: "Basket#b2", SK: "Basket" },
                    ConditionExpression:
                      "attribute_exists(PK) AND (#ShopperId = :wc4_ShopperId)",
                    ExpressionAttributeValues: {
                      ":Label": "gifts",
                      ":UpdatedAt": "2026-10-06T12:00:00.000Z",
                      ":wc4_ShopperId": "s1"
                    },
                    ExpressionAttributeNames: {
                      "#Label": "Label",
                      "#UpdatedAt": "UpdatedAt",
                      "#ShopperId": "ShopperId"
                    },
                    UpdateExpression:
                      "SET #Label = :Label, #UpdatedAt = :UpdatedAt",
                    ReturnValuesOnConditionCheckFailure: "ALL_OLD"
                  }
                },
                {
                  Update: {
                    TableName: "mock-table",
                    Key: { PK: "Shopper#s1", SK: "Basket#b1" },
                    ConditionExpression: "attribute_exists(PK)",
                    ExpressionAttributeValues: {
                      ":Label": "monthly",
                      ":UpdatedAt": "2026-10-06T12:00:00.000Z"
                    },
                    ExpressionAttributeNames: {
                      "#Label": "Label",
                      "#UpdatedAt": "UpdatedAt"
                    },
                    UpdateExpression:
                      "SET #Label = :Label, #UpdatedAt = :UpdatedAt"
                  }
                },
                {
                  ConditionCheck: {
                    TableName: "mock-table",
                    Key: { PK: "Shopper#s1", SK: "Shopper" },
                    ConditionExpression:
                      "attribute_exists(PK) AND (attribute_exists(PK) AND (#Status = :wc1_Status1)) AND (attribute_exists(PK) AND (#Status = :wc2_Status1))",
                    ExpressionAttributeNames: { "#Status": "Status" },
                    ExpressionAttributeValues: {
                      ":wc1_Status1": "active",
                      ":wc2_Status1": "active"
                    },
                    ReturnValuesOnConditionCheckFailure: "ALL_OLD"
                  }
                },
                {
                  Update: {
                    TableName: "mock-table",
                    Key: { PK: "Shopper#s1", SK: "Basket#b2" },
                    ConditionExpression: "attribute_exists(PK)",
                    ExpressionAttributeValues: {
                      ":Label": "gifts",
                      ":UpdatedAt": "2026-10-06T12:00:00.000Z"
                    },
                    ExpressionAttributeNames: {
                      "#Label": "Label",
                      "#UpdatedAt": "UpdatedAt"
                    },
                    UpdateExpression:
                      "SET #Label = :Label, #UpdatedAt = :UpdatedAt"
                  }
                }
              ]
            }
          }
        ]
      ]);
    });

    it("continues one placeholder counter across a create, an update, a delete and a JoinTable create, each with a condition (AE8)", async () => {
      expect.assertions(2);

      mockedGenerateId.mockReturnValueOnce("b3");
      mockTransactGetItems
        .mockResolvedValueOnce({ Responses: [{ Item: shopper }] })
        .mockResolvedValueOnce({
          Responses: [{ Item: brand }, { Item: shopper }]
        });
      mockQuery
        .mockResolvedValueOnce({ Items: [giftCard("g1")] })
        .mockResolvedValueOnce({ Items: [basket("b2")] });

      const results = await MockTable.transact([
        Basket.prepare().create(
          { label: "new", shopperId: "s1" },
          { condition: { shopper: { status: "active" } } }
        ),
        GiftCard.prepare().update(
          "g1",
          { balance: 40 },
          { condition: { balance: { $gte: 40 } } }
        ),
        Basket.prepare().delete("b2", { condition: { label: "weekly" } }),
        ShopperBrand.prepare().create(
          { shopperId: "s1", brandId: "br1" },
          { condition: { brandId: { target: { name: "Acme" } } } }
        )
      ]);

      expect(results).toEqual([
        {
          pk: "Basket#b3",
          sk: "Basket",
          id: "b3",
          type: "Basket",
          label: "new",
          shopperId: "s1",
          createdAt: new Date(now),
          updatedAt: new Date(now)
        },
        undefined,
        undefined,
        undefined
      ]);
      // Conditions compile first, in array order (:wc1 to :wc4); the pins
      // each write adds once it has read continue the count
      expect(mockSend.mock.calls).toEqual([
        [
          {
            name: "TransactGetCommand",
            input: {
              TransactItems: [
                {
                  Get: {
                    TableName: "mock-table",
                    Key: { PK: "Shopper#s1", SK: "Shopper" }
                  }
                }
              ]
            }
          }
        ],
        [
          {
            name: "QueryCommand",
            input: {
              TableName: "mock-table",
              FilterExpression: "#Type IN (:Type1)",
              KeyConditionExpression: "#PK = :PK2",
              ExpressionAttributeNames: { "#PK": "PK", "#Type": "Type" },
              ExpressionAttributeValues: {
                ":PK2": "GiftCard#g1",
                ":Type1": "GiftCard"
              },
              ConsistentRead: true
            }
          }
        ],
        [
          {
            name: "QueryCommand",
            input: {
              TableName: "mock-table",
              KeyConditionExpression: "#PK = :PK1",
              ExpressionAttributeNames: { "#PK": "PK" },
              ExpressionAttributeValues: { ":PK1": "Basket#b2" },
              ConsistentRead: true
            }
          }
        ],
        [
          {
            name: "TransactGetCommand",
            input: {
              TransactItems: [
                {
                  Get: {
                    TableName: "mock-table",
                    Key: { PK: "Brand#br1", SK: "Brand" }
                  }
                },
                {
                  Get: {
                    TableName: "mock-table",
                    Key: { PK: "Shopper#s1", SK: "Shopper" }
                  }
                }
              ]
            }
          }
        ],
        [
          {
            name: "TransactWriteCommand",
            input: {
              TransactItems: [
                {
                  Put: {
                    TableName: "mock-table",
                    Item: {
                      PK: "Basket#b3",
                      SK: "Basket",
                      Id: "b3",
                      Type: "Basket",
                      CreatedAt: "2026-10-06T12:00:00.000Z",
                      UpdatedAt: "2026-10-06T12:00:00.000Z",
                      Label: "new",
                      ShopperId: "s1"
                    },
                    ConditionExpression: "attribute_not_exists(PK)"
                  }
                },
                {
                  ConditionCheck: {
                    TableName: "mock-table",
                    Key: { PK: "Shopper#s1", SK: "Shopper" },
                    ConditionExpression:
                      "attribute_exists(PK) AND (#UpdatedAt = :wc5_UpdatedAt) AND (attribute_exists(PK) AND (#Status = :wc1_Status1))",
                    ExpressionAttributeNames: {
                      "#UpdatedAt": "UpdatedAt",
                      "#Status": "Status"
                    },
                    ExpressionAttributeValues: {
                      ":wc5_UpdatedAt": "2026-02-01T00:00:00.000Z",
                      ":wc1_Status1": "active"
                    },
                    ReturnValuesOnConditionCheckFailure: "ALL_OLD"
                  }
                },
                {
                  Put: {
                    TableName: "mock-table",
                    Item: {
                      PK: "Shopper#s1",
                      SK: "Basket#b3",
                      Id: "b3",
                      Type: "Basket",
                      CreatedAt: "2026-10-06T12:00:00.000Z",
                      UpdatedAt: "2026-10-06T12:00:00.000Z",
                      Label: "new",
                      ShopperId: "s1"
                    },
                    ConditionExpression: "attribute_not_exists(PK)"
                  }
                },
                {
                  Update: {
                    TableName: "mock-table",
                    Key: { PK: "GiftCard#g1", SK: "GiftCard" },
                    ConditionExpression:
                      "attribute_exists(PK) AND (#Balance >= :wc2_Balance1)",
                    ExpressionAttributeValues: {
                      ":Balance": 40,
                      ":UpdatedAt": "2026-10-06T12:00:00.000Z",
                      ":wc2_Balance1": 40
                    },
                    ExpressionAttributeNames: {
                      "#Balance": "Balance",
                      "#UpdatedAt": "UpdatedAt"
                    },
                    UpdateExpression:
                      "SET #Balance = :Balance, #UpdatedAt = :UpdatedAt",
                    ReturnValuesOnConditionCheckFailure: "ALL_OLD"
                  }
                },
                {
                  Put: {
                    TableName: "mock-table",
                    Item: {
                      PK: "Basket#b3",
                      SK: "Shopper",
                      Id: "s1",
                      Type: "Shopper",
                      Name: "Jane",
                      Status: "active",
                      Points: 120,
                      CreatedAt: "2026-01-01T00:00:00.000Z",
                      UpdatedAt: "2026-02-01T00:00:00.000Z"
                    },
                    ConditionExpression: "attribute_not_exists(PK)"
                  }
                },
                {
                  Update: {
                    TableName: "mock-table",
                    Key: { PK: "Shopper#s1", SK: "GiftCard#g1" },
                    ConditionExpression: "attribute_exists(PK)",
                    ExpressionAttributeValues: {
                      ":Balance": 40,
                      ":UpdatedAt": "2026-10-06T12:00:00.000Z"
                    },
                    ExpressionAttributeNames: {
                      "#Balance": "Balance",
                      "#UpdatedAt": "UpdatedAt"
                    },
                    UpdateExpression:
                      "SET #Balance = :Balance, #UpdatedAt = :UpdatedAt"
                  }
                },
                {
                  Delete: {
                    TableName: "mock-table",
                    Key: { PK: "Basket#b2", SK: "Basket" },
                    ConditionExpression:
                      "attribute_exists(PK) AND (#Label = :wc3_Label1) AND (#UpdatedAt = :wc6_UpdatedAt)",
                    ExpressionAttributeNames: {
                      "#Label": "Label",
                      "#UpdatedAt": "UpdatedAt"
                    },
                    ExpressionAttributeValues: {
                      ":wc3_Label1": "weekly",
                      ":wc6_UpdatedAt": "2026-02-02T00:00:00.000Z"
                    },
                    ReturnValuesOnConditionCheckFailure: "ALL_OLD"
                  }
                },
                {
                  Delete: {
                    TableName: "mock-table",
                    Key: { PK: "Shopper#s1", SK: "Basket#b2" }
                  }
                },
                {
                  Put: {
                    TableName: "mock-table",
                    Item: {
                      PK: "Brand#br1",
                      SK: "Shopper#s1",
                      Id: "s1",
                      Type: "Shopper",
                      Name: "Jane",
                      Status: "active",
                      Points: 120,
                      CreatedAt: "2026-01-01T00:00:00.000Z",
                      UpdatedAt: "2026-02-01T00:00:00.000Z"
                    },
                    ConditionExpression: "attribute_not_exists(PK)"
                  }
                },
                {
                  ConditionCheck: {
                    TableName: "mock-table",
                    Key: { PK: "Brand#br1", SK: "Brand" },
                    ConditionExpression:
                      "attribute_exists(PK) AND (#UpdatedAt = :wc7_UpdatedAt) AND (attribute_exists(PK) AND (#Name = :wc4_Name1))",
                    ExpressionAttributeNames: {
                      "#UpdatedAt": "UpdatedAt",
                      "#Name": "Name"
                    },
                    ExpressionAttributeValues: {
                      ":wc7_UpdatedAt": "2026-02-04T00:00:00.000Z",
                      ":wc4_Name1": "Acme"
                    },
                    ReturnValuesOnConditionCheckFailure: "ALL_OLD"
                  }
                },
                {
                  Put: {
                    TableName: "mock-table",
                    Item: {
                      PK: "Shopper#s1",
                      SK: "Brand#br1",
                      Id: "br1",
                      Type: "Brand",
                      Name: "Acme",
                      CreatedAt: "2026-01-01T00:00:00.000Z",
                      UpdatedAt: "2026-02-04T00:00:00.000Z"
                    },
                    ConditionExpression: "attribute_not_exists(PK)"
                  }
                }
              ]
            }
          }
        ]
      ]);
    });

    it("merges polymorphic writes' checks and guards on their shared parent", async () => {
      expect.assertions(2);

      mockedGenerateId.mockReturnValueOnce("ph1").mockReturnValueOnce("sw1");
      mockTransactGetItems.mockResolvedValueOnce({
        Responses: [
          {
            Item: {
              PK: "Product#p1",
              SK: "Product",
              id: "p1",
              type: "Product",
              Title: "Lamp",
              createdAt: created,
              updatedAt: "2026-02-08T00:00:00.000Z"
            }
          }
        ]
      });

      const results = await GalleryTable.transact([
        Photo.prepare().create(
          { ownerId: "p1", ownerType: "Product", url: "lamp.png" },
          { condition: { owner: { Product: { title: "Lamp" } } } }
        ),
        Swatch.prepare().create(
          { sampleOfId: "p1", sampleOfType: "Product", color: "red" },
          {
            condition: {
              sampleOfId: {
                target: { Product: { title: { $beginsWith: "L" } } }
              }
            }
          }
        )
      ]);

      expect(results).toEqual([
        {
          pk: "Photo#ph1",
          sk: "Photo",
          id: "ph1",
          type: "Photo",
          ownerId: "p1",
          ownerType: "Product",
          url: "lamp.png",
          createdAt: new Date(now),
          updatedAt: new Date(now)
        },
        {
          pk: "Swatch#sw1",
          sk: "Swatch",
          id: "sw1",
          type: "Swatch",
          sampleOfId: "p1",
          sampleOfType: "Product",
          color: "red",
          createdAt: new Date(now),
          updatedAt: new Date(now)
        }
      ]);
      // Only the Photo copies the Product, so only it pins the Product; the
      // Swatch's foreign-key-only existence check collapses into the Photo's
      expect(mockSend.mock.calls).toEqual([
        [
          {
            name: "TransactGetCommand",
            input: {
              TransactItems: [
                {
                  Get: {
                    TableName: "gallery-table",
                    Key: { PK: "Product#p1", SK: "Product" }
                  }
                }
              ]
            }
          }
        ],
        [
          {
            name: "TransactWriteCommand",
            input: {
              TransactItems: [
                {
                  Put: {
                    TableName: "gallery-table",
                    Item: {
                      PK: "Photo#ph1",
                      SK: "Photo",
                      id: "ph1",
                      type: "Photo",
                      createdAt: "2026-10-06T12:00:00.000Z",
                      updatedAt: "2026-10-06T12:00:00.000Z",
                      OwnerId: "p1",
                      Url: "lamp.png",
                      OwnerType: "Product"
                    },
                    ConditionExpression: "attribute_not_exists(PK)"
                  }
                },
                {
                  ConditionCheck: {
                    TableName: "gallery-table",
                    Key: { PK: "Product#p1", SK: "Product" },
                    ConditionExpression:
                      "attribute_exists(PK) AND (#updatedAt = :wc3_updatedAt) AND (attribute_exists(PK) AND (#Title = :wc1_Title1)) AND (attribute_exists(PK) AND (begins_with(#Title, :wc2_Title1)))",
                    ExpressionAttributeNames: {
                      "#updatedAt": "updatedAt",
                      "#Title": "Title"
                    },
                    ExpressionAttributeValues: {
                      ":wc3_updatedAt": "2026-02-08T00:00:00.000Z",
                      ":wc1_Title1": "Lamp",
                      ":wc2_Title1": "L"
                    },
                    ReturnValuesOnConditionCheckFailure: "ALL_OLD"
                  }
                },
                {
                  Put: {
                    TableName: "gallery-table",
                    Item: {
                      PK: "Product#p1",
                      SK: "Photo#ph1",
                      id: "ph1",
                      type: "Photo",
                      createdAt: "2026-10-06T12:00:00.000Z",
                      updatedAt: "2026-10-06T12:00:00.000Z",
                      OwnerId: "p1",
                      Url: "lamp.png",
                      OwnerType: "Product"
                    },
                    ConditionExpression: "attribute_not_exists(PK)"
                  }
                },
                {
                  Put: {
                    TableName: "gallery-table",
                    Item: {
                      PK: "Swatch#sw1",
                      SK: "Swatch",
                      id: "sw1",
                      type: "Swatch",
                      createdAt: "2026-10-06T12:00:00.000Z",
                      updatedAt: "2026-10-06T12:00:00.000Z",
                      SampleOfId: "p1",
                      Color: "red",
                      SampleOfType: "Product"
                    },
                    ConditionExpression: "attribute_not_exists(PK)"
                  }
                },
                {
                  Put: {
                    TableName: "gallery-table",
                    Item: {
                      PK: "Product#p1",
                      SK: "Swatch#sw1",
                      id: "sw1",
                      type: "Swatch",
                      createdAt: "2026-10-06T12:00:00.000Z",
                      updatedAt: "2026-10-06T12:00:00.000Z",
                      SampleOfId: "p1",
                      Color: "red",
                      SampleOfType: "Product"
                    },
                    ConditionExpression: "attribute_not_exists(PK)"
                  }
                },
                {
                  Put: {
                    TableName: "gallery-table",
                    Item: {
                      PK: "Photo#ph1",
                      SK: "Product",
                      id: "p1",
                      type: "Product",
                      Title: "Lamp",
                      createdAt: "2026-01-01T00:00:00.000Z",
                      updatedAt: "2026-02-08T00:00:00.000Z"
                    },
                    ConditionExpression: "attribute_not_exists(PK)"
                  }
                }
              ]
            }
          }
        ]
      ]);
    });

    it("embeds each searchable write through its own index's provider", async () => {
      expect.assertions(3);

      mockedGenerateId.mockReturnValueOnce("l1").mockReturnValueOnce("a1");
      mockTransactGetItems.mockResolvedValueOnce({
        Responses: [
          {
            Item: {
              PK: "Store#st1",
              SK: "Store",
              Id: "st1",
              Type: "Store",
              Name: "Main",
              CreatedAt: created,
              UpdatedAt: "2026-02-09T00:00:00.000Z"
            }
          }
        ]
      });

      await SearchTable.transact([
        Listing.prepare().create({
          description: "Oak desk",
          category: "furniture",
          storeId: "st1"
        }),
        Article.prepare().create({ title: "Desks", content: "Picking a desk" }),
        Article.prepare().update("a2", { content: "Chairs guide" })
      ]);

      expect(mockEmbeddingProviderCalls).toEqual(["Oak desk"]);
      expect(mockArticleEmbeddingProviderCalls).toEqual([
        "Picking a desk",
        "Chairs guide"
      ]);
      // Each vector lands on its canonical row only, never on a copy
      expect(mockSend.mock.calls).toEqual([
        [
          {
            name: "TransactGetCommand",
            input: {
              TransactItems: [
                {
                  Get: {
                    TableName: "search-table",
                    Key: { PK: "Store#st1", SK: "Store" }
                  }
                }
              ]
            }
          }
        ],
        [
          {
            name: "TransactWriteCommand",
            input: {
              TransactItems: [
                {
                  Put: {
                    TableName: "search-table",
                    Item: {
                      PK: "Listing#l1",
                      SK: "Listing",
                      Id: "l1",
                      Type: "Listing",
                      CreatedAt: "2026-10-06T12:00:00.000Z",
                      UpdatedAt: "2026-10-06T12:00:00.000Z",
                      Description: "Oak desk",
                      Category: "furniture",
                      StoreId: "st1",
                      __dyna_vector: storeVector
                    },
                    ConditionExpression: "attribute_not_exists(PK)"
                  }
                },
                {
                  ConditionCheck: {
                    TableName: "search-table",
                    Key: { PK: "Store#st1", SK: "Store" },
                    ConditionExpression:
                      "attribute_exists(PK) AND (#UpdatedAt = :wc1_UpdatedAt)",
                    ExpressionAttributeNames: { "#UpdatedAt": "UpdatedAt" },
                    ExpressionAttributeValues: {
                      ":wc1_UpdatedAt": "2026-02-09T00:00:00.000Z"
                    },
                    ReturnValuesOnConditionCheckFailure: "ALL_OLD"
                  }
                },
                {
                  Put: {
                    TableName: "search-table",
                    Item: {
                      PK: "Store#st1",
                      SK: "Listing#l1",
                      Id: "l1",
                      Type: "Listing",
                      CreatedAt: "2026-10-06T12:00:00.000Z",
                      UpdatedAt: "2026-10-06T12:00:00.000Z",
                      Description: "Oak desk",
                      Category: "furniture",
                      StoreId: "st1"
                    },
                    ConditionExpression: "attribute_not_exists(PK)"
                  }
                },
                {
                  Put: {
                    TableName: "search-table",
                    Item: {
                      PK: "Article#a1",
                      SK: "Article",
                      Id: "a1",
                      Type: "Article",
                      CreatedAt: "2026-10-06T12:00:00.000Z",
                      UpdatedAt: "2026-10-06T12:00:00.000Z",
                      Title: "Desks",
                      Content: "Picking a desk",
                      __dyna_vector_articles: articleVector
                    },
                    ConditionExpression: "attribute_not_exists(PK)"
                  }
                },
                {
                  Update: {
                    TableName: "search-table",
                    Key: { PK: "Article#a2", SK: "Article" },
                    ConditionExpression: "attribute_exists(PK)",
                    ExpressionAttributeValues: {
                      ":Content": "Chairs guide",
                      ":UpdatedAt": "2026-10-06T12:00:00.000Z",
                      ":__dyna_vector_articles": articleVector
                    },
                    ExpressionAttributeNames: {
                      "#Content": "Content",
                      "#UpdatedAt": "UpdatedAt",
                      "#__dyna_vector_articles": "__dyna_vector_articles",
                      "#__dyna_vector": "__dyna_vector"
                    },
                    UpdateExpression:
                      "SET #Content = :Content, #UpdatedAt = :UpdatedAt, #__dyna_vector_articles = :__dyna_vector_articles REMOVE #__dyna_vector"
                  }
                },
                {
                  Put: {
                    TableName: "search-table",
                    Item: {
                      PK: "Listing#l1",
                      SK: "Store",
                      Id: "st1",
                      Type: "Store",
                      Name: "Main",
                      CreatedAt: "2026-01-01T00:00:00.000Z",
                      UpdatedAt: "2026-02-09T00:00:00.000Z"
                    },
                    ConditionExpression: "attribute_not_exists(PK)"
                  }
                }
              ]
            }
          }
        ]
      ]);
    });
  });

  describe("rejecting overlapping writes before the transaction is sent", () => {
    /**
     * The error transact rejects two writes with, both named by position
     */
    const overlap = (first: string, second: string, key: string): Error =>
      new ValidationError(
        `The writes at index 0 (${first}) and index 1 (${second}) both touch the row with key ${key}, which at least one of them writes. A row one write in a transaction writes cannot be touched by another: commit them in separate transactions`
      );

    it("rejects a create that checks its parent with an update of that parent (AE3)", async () => {
      expect.assertions(2);

      mockedGenerateId.mockReturnValueOnce("g2");
      mockTransactGetItems.mockResolvedValueOnce({
        Responses: [{ Item: shopper }]
      });

      const error = await MockTable.transact([
        GiftCard.prepare().create({ balance: 10, shopperId: "s1" }),
        Shopper.prepare().update("s1", { points: 130 })
      ]).catch((e: unknown) => e);

      expect(error).toEqual(
        overlap(
          "GiftCard.create",
          "Shopper.update",
          '{"PK":"Shopper#s1","SK":"Shopper"}'
        )
      );
      // The update's item meets the create's check before the update reads
      expect(mockSend.mock.calls.map(([command]) => command.name)).toEqual([
        "TransactGetCommand"
      ]);
    });

    it("rejects an update of a parent with a later create that checks it (AE3)", async () => {
      expect.assertions(2);

      mockedGenerateId.mockReturnValueOnce("g2");
      mockQuery.mockResolvedValueOnce({ Items: [shopper] });

      const error = await MockTable.transact([
        Shopper.prepare().update("s1", { points: 130 }),
        GiftCard.prepare().create({ balance: 10, shopperId: "s1" })
      ]).catch((e: unknown) => e);

      expect(error).toEqual(
        overlap(
          "Shopper.update",
          "GiftCard.create",
          '{"PK":"Shopper#s1","SK":"Shopper"}'
        )
      );
      expect(mockSend.mock.calls.map(([command]) => command.name)).toEqual([
        "QueryCommand"
      ]);
    });

    it("rejects an update carrying a condition on its own row with a guard from another write on that row", async () => {
      expect.assertions(2);

      mockQuery
        .mockResolvedValueOnce({ Items: [shopper] })
        .mockResolvedValueOnce({ Items: [basket("b1")] });

      const error = await MockTable.transact([
        Shopper.prepare().update(
          "s1",
          { points: 130 },
          { condition: { status: "active" } }
        ),
        Basket.prepare().update(
          "b1",
          { label: "monthly" },
          { condition: { shopper: { status: "active" } } }
        )
      ]).catch((e: unknown) => e);

      expect(error).toEqual(
        overlap(
          "Shopper.update",
          "Basket.update",
          '{"PK":"Shopper#s1","SK":"Shopper"}'
        )
      );
      // Both writes read before the guard met the update
      expect(mockSend.mock.calls.map(([command]) => command.name)).toEqual([
        "QueryCommand",
        "QueryCommand"
      ]);
    });

    it("rejects an update and a delete of the same entity (AE4)", async () => {
      expect.assertions(2);

      mockQuery
        .mockResolvedValueOnce({ Items: [basket("b1")] })
        .mockResolvedValueOnce({ Items: [basket("b1")] });

      const error = await MockTable.transact([
        Basket.prepare().update("b1", { label: "monthly" }),
        Basket.prepare().delete("b1")
      ]).catch((e: unknown) => e);

      expect(error).toEqual(
        overlap(
          "Basket.update",
          "Basket.delete",
          '{"PK":"Basket#b1","SK":"Basket"}'
        )
      );
      expect(mockSend.mock.calls.map(([command]) => command.name)).toEqual([
        "QueryCommand",
        "QueryCommand"
      ]);
    });

    it("rejects two deletes of the same entity", async () => {
      expect.assertions(2);

      mockQuery
        .mockResolvedValueOnce({ Items: [brand] })
        .mockResolvedValueOnce({ Items: [brand] });

      const error = await MockTable.transact([
        Brand.prepare().delete("br1"),
        Brand.prepare().delete("br1")
      ]).catch((e: unknown) => e);

      expect(error).toEqual(
        overlap(
          "Brand.delete",
          "Brand.delete",
          '{"PK":"Brand#br1","SK":"Brand"}'
        )
      );
      expect(mockSend.mock.calls.map(([command]) => command.name)).toEqual([
        "QueryCommand",
        "QueryCommand"
      ]);
    });

    it("rejects two instance updates of the same entity", async () => {
      expect.assertions(2);

      mockQuery
        .mockResolvedValueOnce({ Items: [shopper] })
        .mockResolvedValueOnce({ Items: [shopper] });
      const instance = Shopper.tableItemToEntity(shopper);

      const error = await MockTable.transact([
        instance.prepare().update({ points: 130 }),
        instance.prepare().update({ points: 140 })
      ]).catch((e: unknown) => e);

      expect(error).toEqual(
        overlap(
          "Shopper.update",
          "Shopper.update",
          '{"PK":"Shopper#s1","SK":"Shopper"}'
        )
      );
      // The second update's item meets the first's before it reads
      expect(mockSend.mock.calls.map(([command]) => command.name)).toEqual([
        "QueryCommand"
      ]);
    });

    it("rejects two creates of the same entity", async () => {
      expect.assertions(2);

      mockedGenerateId.mockReturnValue("g2");
      // Without the referential integrity check a create still reads the
      // parent it copies
      mockTransactGetItems.mockResolvedValueOnce({
        Responses: [{ Item: shopper }]
      });

      const error = await MockTable.transact([
        GiftCard.prepare().create(
          { balance: 10, shopperId: "s1" },
          { referentialIntegrityCheck: false }
        ),
        GiftCard.prepare().create(
          { balance: 20, shopperId: "s1" },
          { referentialIntegrityCheck: false }
        )
      ]).catch((e: unknown) => e);

      expect(error).toEqual(
        overlap(
          "GiftCard.create",
          "GiftCard.create",
          '{"PK":"GiftCard#g2","SK":"GiftCard"}'
        )
      );
      expect(mockSend.mock.calls.map(([command]) => command.name)).toEqual([
        "TransactGetCommand"
      ]);
    });

    it("rejects a JoinTable create with an update of an entity it links", async () => {
      expect.assertions(2);

      mockTransactGetItems.mockResolvedValueOnce({
        Responses: [{ Item: brand }, { Item: shopper }]
      });
      mockQuery.mockResolvedValueOnce({ Items: [brand] });

      const error = await MockTable.transact([
        ShopperBrand.prepare().create({ shopperId: "s1", brandId: "br1" }),
        Brand.prepare().update("br1", { name: "Acme Co" })
      ]).catch((e: unknown) => e);

      expect(error).toEqual(
        overlap(
          "ShopperBrand.create",
          "Brand.update",
          '{"PK":"Brand#br1","SK":"Brand"}'
        )
      );
      expect(mockSend.mock.calls.map(([command]) => command.name)).toEqual([
        "TransactGetCommand",
        "QueryCommand"
      ]);
    });

    it("rejects a JoinTable delete guarding an entity with an update of that entity, before anything is read", async () => {
      expect.assertions(2);

      const error = await MockTable.transact([
        ShopperBrand.prepare().delete(
          { shopperId: "s1", brandId: "br1" },
          { condition: { brandId: { target: { name: "Acme" } } } }
        ),
        Brand.prepare().update("br1", { name: "Acme Co" })
      ]).catch((e: unknown) => e);

      expect(error).toEqual(
        overlap(
          "ShopperBrand.delete",
          "Brand.update",
          '{"PK":"Brand#br1","SK":"Brand"}'
        )
      );
      // The unlink reads nothing and queues its guard at once
      expect(mockSend.mock.calls).toEqual([]);
    });

    it("rejects a create that references an entity created in the same set by its known id, as the writes are independent", async () => {
      expect.assertions(2);

      mockedGenerateId.mockReturnValueOnce("v1");

      const error = await MockTable.transact([
        Member.prepare().create({ email: "ann@example.com", name: "Ann" }),
        Voucher.prepare().create({
          code: "WELCOME",
          memberId: "ann@example.com"
        })
      ]).catch((e: unknown) => e);

      expect(error).toEqual(
        overlap(
          "Member.create",
          "Voucher.create",
          '{"PK":"Member#ann@example.com","SK":"Member"}'
        )
      );
      // The Voucher's existence check on the Member met the Member's Put
      // before anything was read
      expect(mockSend.mock.calls).toEqual([]);
    });

    it("commits a create without the referential integrity check that references an entity created in the same set, without a copy of it", async () => {
      expect.assertions(2);

      mockedGenerateId.mockReturnValueOnce("v1");
      // The Voucher reads its Member before the transaction, and finds nothing
      mockTransactGetItems.mockResolvedValueOnce({ Responses: [{}] });

      const results = await MockTable.transact([
        Member.prepare().create({ email: "ann@example.com", name: "Ann" }),
        Voucher.prepare().create(
          { code: "WELCOME", memberId: "ann@example.com" },
          { referentialIntegrityCheck: false }
        )
      ]);

      expect(results).toEqual([
        {
          pk: "Member#ann@example.com",
          sk: "Member",
          id: "ann@example.com",
          type: "Member",
          email: "ann@example.com",
          name: "Ann",
          createdAt: new Date(now),
          updatedAt: new Date(now)
        },
        {
          pk: "Voucher#v1",
          sk: "Voucher",
          id: "v1",
          type: "Voucher",
          code: "WELCOME",
          memberId: "ann@example.com",
          createdAt: new Date(now),
          updatedAt: new Date(now)
        }
      ]);
      // The link lands in the Member's partition, but no copy of the Member
      // is written into the Voucher's, as when the Voucher is created first
      expect(mockSend.mock.calls).toEqual([
        [
          {
            name: "TransactGetCommand",
            input: {
              TransactItems: [
                {
                  Get: {
                    TableName: "mock-table",
                    Key: { PK: "Member#ann@example.com", SK: "Member" }
                  }
                }
              ]
            }
          }
        ],
        [
          {
            name: "TransactWriteCommand",
            input: {
              TransactItems: [
                {
                  Put: {
                    TableName: "mock-table",
                    Item: {
                      PK: "Member#ann@example.com",
                      SK: "Member",
                      Id: "ann@example.com",
                      Type: "Member",
                      CreatedAt: now,
                      UpdatedAt: now,
                      Email: "ann@example.com",
                      Name: "Ann"
                    },
                    ConditionExpression: "attribute_not_exists(PK)"
                  }
                },
                {
                  Put: {
                    TableName: "mock-table",
                    Item: {
                      PK: "Voucher#v1",
                      SK: "Voucher",
                      Id: "v1",
                      Type: "Voucher",
                      CreatedAt: now,
                      UpdatedAt: now,
                      Code: "WELCOME",
                      MemberId: "ann@example.com"
                    },
                    ConditionExpression: "attribute_not_exists(PK)"
                  }
                },
                {
                  Put: {
                    TableName: "mock-table",
                    Item: {
                      PK: "Member#ann@example.com",
                      SK: "Voucher#v1",
                      Id: "v1",
                      Type: "Voucher",
                      CreatedAt: now,
                      UpdatedAt: now,
                      Code: "WELCOME",
                      MemberId: "ann@example.com"
                    },
                    ConditionExpression: "attribute_not_exists(PK)"
                  }
                }
              ]
            }
          }
        ]
      ]);
    });

    it("rejects a JoinTable create that links an entity created in the same set, as its read finds the entity missing", async () => {
      expect.assertions(2);

      // The link reads both entities before the transaction; the Member does
      // not exist yet
      mockTransactGetItems.mockResolvedValueOnce({
        Responses: [{}, { Item: brand }]
      });

      const error = await MockTable.transact([
        Member.prepare().create({ email: "ann@example.com", name: "Ann" }),
        MemberBrand.prepare().create({
          memberId: "ann@example.com",
          brandId: "br1"
        })
      ]).catch((e: unknown) => e);

      expect(error).toEqual(
        new TransactionWriteFailedError(
          [
            new ForeignKeyConstraintError(
              "Member with ID 'ann@example.com' does not exist",
              {
                entity: "Member",
                id: "ann@example.com",
                write: {
                  entity: "MemberBrand",
                  id: "brandId=br1, memberId=ann@example.com"
                },
                transactWrites: [{ index: 1, label: "MemberBrand.create" }]
              }
            )
          ],
          "Failed Validations"
        )
      );
      // Only the link's read was sent; the transaction never was
      expect(mockSend.mock.calls).toEqual([
        [
          {
            name: "TransactGetCommand",
            input: {
              TransactItems: [
                {
                  Get: {
                    TableName: "mock-table",
                    Key: { PK: "Member#ann@example.com", SK: "Member" }
                  }
                },
                {
                  Get: {
                    TableName: "mock-table",
                    Key: { PK: "Brand#br1", SK: "Brand" }
                  }
                }
              ]
            }
          }
        ]
      ]);
    });

    it("rejects a parent delete whose child clear touches a row another write writes", async () => {
      expect.assertions(2);

      mockQuery
        .mockResolvedValueOnce({ Items: [basket("b1")] })
        .mockResolvedValueOnce({
          Items: [
            shopper,
            { ...basket("b1"), PK: "Shopper#s1", SK: "Basket#b1" }
          ]
        });

      const error = await MockTable.transact([
        Basket.prepare().update("b1", { label: "monthly" }),
        Shopper.prepare().delete("s1")
      ]).catch((e: unknown) => e);

      expect(error).toEqual(
        overlap(
          "Basket.update",
          "Shopper.delete",
          '{"PK":"Basket#b1","SK":"Basket"}'
        )
      );
      // In the delete's turn, its clear of the Basket's foreign key queues its
      // update before re-reading the Basket, and meets the other update
      expect(mockSend.mock.calls.map(([command]) => command.name)).toEqual([
        "QueryCommand",
        "QueryCommand"
      ]);
    });
  });

  describe("reporting a cancelled transaction", () => {
    const guardedTwice = async (): Promise<unknown> =>
      await MockTable.transact([
        Basket.prepare().update(
          "b1",
          { label: "monthly" },
          { condition: { shopper: { status: "active" } } }
        ),
        GiftCard.prepare().update(
          "g1",
          { balance: 40 },
          { condition: { shopper: { points: { $gte: 100 } } } }
        )
      ]).catch((e: unknown) => e);

    const bothGuardsFailed = new TransactionWriteFailedError(
      [
        new WriteConditionFailedError(
          "ConditionalCheckFailed: Write condition failed on Basket with ID 'b1': relationship 'shopper'",
          {
            entity: "Basket",
            id: "b1",
            guards: [{ kind: "relationship", name: "shopper" }],
            transactWrites: [{ index: 0, label: "Basket.update" }]
          }
        ),
        new WriteConditionFailedError(
          "ConditionalCheckFailed: Write condition failed on GiftCard with ID 'g1': relationship 'shopper'",
          {
            entity: "GiftCard",
            id: "g1",
            guards: [{ kind: "relationship", name: "shopper" }],
            transactWrites: [{ index: 1, label: "GiftCard.update" }]
          }
        )
      ],
      "Failed Conditional Checks"
    );

    beforeEach(() => {
      mockQuery
        .mockResolvedValueOnce({ Items: [basket("b1")] })
        .mockResolvedValueOnce({ Items: [giftCard("g1")] });
    });

    it.each([
      ["both guards fail", { Status: "closed", Points: 50 }],
      // DynamoDB reports the row, not the clause, so a guard that held is
      // reported with the one that failed
      ["only the first guard fails", { Status: "closed" }],
      ["only the second guard fails", { Points: 50 }]
    ])(
      "reports one WriteConditionFailedError per write guarding a failed merged row when %s",
      async (_label, changed) => {
        expect.assertions(3);

        cancelOnRow("Shopper#s1", { ...shopper, ...changed });

        const error = await guardedTwice();

        expect(error).toEqual(bothGuardsFailed);
        expect(error).toBeInstanceOf(TransactionWriteFailedError);
        // The failures carry each write's own entity, id and guards
        expect(
          error instanceof TransactionWriteFailedError
            ? error.errors.map(failure =>
                failure instanceof WriteConditionFailedError
                  ? [failure.entity, failure.id, failure.guards]
                  : failure
              )
            : error
        ).toEqual([
          ["Basket", "b1", [{ kind: "relationship", name: "shopper" }]],
          ["GiftCard", "g1", [{ kind: "relationship", name: "shopper" }]]
        ]);
      }
    );

    it("reports a missing merged row once, in place of the guards", async () => {
      expect.assertions(1);

      cancelOnRow("Shopper#s1");

      const error = await guardedTwice();

      expect(error).toEqual(
        new TransactionWriteFailedError(
          [
            new ForeignKeyConstraintError(
              "ConditionalCheckFailed: Shopper with ID 's1' does not exist",
              {
                entity: "Shopper",
                id: "s1",
                write: { entity: "Basket", id: "b1" },
                transactWrites: [
                  { index: 0, label: "Basket.update" },
                  { index: 1, label: "GiftCard.update" }
                ]
              }
            )
          ],
          "Failed Conditional Checks"
        )
      );
    });
  });

  describe("reporting a cancelled transaction against library checks", () => {
    it("reports a failed pin on a merged row as a concurrent change, in place of another write's guard", async () => {
      expect.assertions(1);

      mockedGenerateId.mockReturnValueOnce("g2");
      mockTransactGetItems.mockResolvedValueOnce({
        Responses: [{ Item: shopper }]
      });
      mockQuery.mockResolvedValueOnce({ Items: [basket("b1")] });
      // Changed since the create read it, and failing the guard too
      cancelOnRow("Shopper#s1", {
        ...shopper,
        Status: "closed",
        UpdatedAt: "2026-05-01T00:00:00.000Z"
      });

      const error = await MockTable.transact([
        GiftCard.prepare().create({ balance: 10, shopperId: "s1" }),
        Basket.prepare().update(
          "b1",
          { label: "monthly" },
          { condition: { shopper: { status: "active" } } }
        )
      ]).catch((e: unknown) => e);

      expect(error).toEqual(
        new TransactionWriteFailedError(
          [
            new OptimisticLockError(
              "ConditionalCheckFailed: Shopper with ID 's1' was changed by a concurrent write after it was read",
              {
                entity: "Shopper",
                id: "s1",
                write: { entity: "GiftCard", id: "g2" },
                transactWrites: [
                  { index: 0, label: "GiftCard.create" },
                  { index: 1, label: "Basket.update" }
                ],
                reason: "rowChanged"
              }
            )
          ],
          "Failed Conditional Checks"
        )
      );
    });

    it("reports a row only one write guards exactly as that write does on its own", async () => {
      expect.assertions(1);

      mockQuery.mockResolvedValueOnce({ Items: [basket("b1")] });
      mockTransactGetItems.mockResolvedValueOnce({
        Responses: [{ Item: brand }, { Item: shopper }]
      });
      cancelOnRow("Brand#br1", { ...brand, Name: "Other" });

      const error = await MockTable.transact([
        Basket.prepare().update(
          "b1",
          { label: "monthly" },
          { condition: { shopper: { status: "active" } } }
        ),
        ShopperBrand.prepare().create(
          { shopperId: "s1", brandId: "br1" },
          {
            condition: {
              brandId: { target: { name: "Acme" } },
              shopperId: { target: { status: "active" } }
            }
          }
        )
      ]).catch((e: unknown) => e);

      expect(error).toEqual(
        new TransactionWriteFailedError(
          [
            new WriteConditionFailedError(
              "ConditionalCheckFailed: Write condition failed on ShopperBrand with ID 'brandId=br1, shopperId=s1': foreign key 'brandId'",
              {
                entity: "ShopperBrand",
                id: "brandId=br1, shopperId=s1",
                guards: [{ kind: "foreignKey", name: "brandId" }],
                transactWrites: [{ index: 1, label: "ShopperBrand.create" }]
              }
            )
          ],
          "Failed Conditional Checks"
        )
      );
    });
  });

  describe("runtime backstop", () => {
    it("rejects a prepared create passing null for a nullable attribute when it is prepared, as create does", () => {
      expect.assertions(4);

      try {
        Basket.prepare().create({
          label: "weekly",
          // @ts-expect-error: create takes no null; this exercises the runtime backstop
          shopperId: null
        });
      } catch (e: any) {
        expect(e).toBeInstanceOf(ValidationError);
        expect(e.message).toEqual("Validation errors");
        expect(e.cause).toEqual([
          {
            code: "invalid_type",
            expected: "string",
            message: "Invalid input: expected string, received null",
            path: ["shopperId"]
          }
        ]);
        expect(mockSend.mock.calls).toEqual([]);
      }
    });

    it("rejects a prepared update setting the id field when it is prepared, as update does", () => {
      expect.assertions(2);

      expect(() =>
        // @ts-expect-error: the id field cannot change; this exercises the runtime backstop
        Member.prepare().update("a@example.com", { email: "b@example.com" })
      ).toThrow(
        new ValidationError(
          "Member.email is Member's id and cannot change: leave it out of the update"
        )
      );
      expect(mockSend.mock.calls).toEqual([]);
    });

    it("rejects a prepared instance update setting the id field when it is prepared", () => {
      expect.assertions(2);

      const member = Member.tableItemToEntity({
        PK: "Member#a@example.com",
        SK: "Member",
        Id: "a@example.com",
        Type: "Member",
        Email: "a@example.com",
        Name: "Jane",
        CreatedAt: created,
        UpdatedAt: created
      });

      expect(() =>
        // @ts-expect-error: the id field cannot change; this exercises the runtime backstop
        member.prepare().update({ email: "b@example.com" })
      ).toThrow(
        new ValidationError(
          "Member.email is Member's id and cannot change: leave it out of the update"
        )
      );
      expect(mockSend.mock.calls).toEqual([]);
    });

    it("rejects a call on DynaRecord itself, which the types cannot tell from a table class", async () => {
      expect.assertions(2);

      await expect(
        DynaRecord.transact([Basket.prepare().delete("b1")])
      ).rejects.toThrow(
        new ValidationError(
          "transact is called on a table class, decorated with @Table: DynaRecord is not one"
        )
      );
      expect(mockSend.mock.calls).toEqual([]);
    });

    it.each([
      [
        "an entity write",
        () => Teacher.prepare().delete("t1"),
        "Teacher.delete",
        "OtherTable"
      ],
      [
        "an instance write",
        () =>
          Course.tableItemToEntity({
            myPk: "Course|co1",
            mySk: "Course",
            id: "co1",
            type: "Course",
            name: "Math",
            createdAt: created,
            updatedAt: created
          })
            .prepare()
            .update({ name: "Algebra" }),
        "Course.update",
        "OtherTable"
      ],
      [
        "a JoinTable write",
        () =>
          StudentCourse.prepare().create({ studentId: "st1", courseId: "co1" }),
        "StudentCourse.create",
        "OtherTable"
      ],
      [
        "a polymorphic write",
        () => Photo.prepare().delete("ph1"),
        "Photo.delete",
        "GalleryTable"
      ]
    ])(
      "rejects %s on another table at any position, before anything is read or sent",
      async (_label, prepareWrite, writeLabel, tableClassName) => {
        expect.assertions(2);

        await expect(
          MockTable.transact([
            Basket.prepare().delete("b1"),
            Shopper.prepare().delete("s1"),
            // @ts-expect-error: the write is on another table; this exercises the runtime backstop
            prepareWrite()
          ])
        ).rejects.toThrow(
          new ValidationError(
            `The write at index 2 (${writeLabel}) is on table ${tableClassName}, not MockTable: a transaction commits writes on one table`
          )
        );
        expect(mockSend.mock.calls).toEqual([]);
      }
    );

    it("reports the earliest of several invalid values", async () => {
      expect.assertions(2);

      await expect(
        MockTable.transact([
          Basket.prepare().delete("b1"),
          // @ts-expect-error: the write is on another table; this exercises the runtime backstop
          Teacher.prepare().delete("t1"),
          // @ts-expect-error: only prepared writes are accepted; this exercises the runtime backstop
          null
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
    const shopperInstance = Shopper.tableItemToEntity(shopper);

    it("never takes the id field in a prepared update", () => {
      // @ts-expect-no-error: the other attributes of an entity with an id field
      Member.prepare().update("a@example.com", { name: "Jane" });

      expect(() =>
        // @ts-expect-error: the id field cannot change
        Member.prepare().update("a@example.com", { email: "b@example.com" })
      ).toThrow(ValidationError);

      const member = new Member();

      // @ts-expect-no-error: the other attributes of an entity with an id field
      member.prepare().update({ name: "Jane" });

      expect(() =>
        // @ts-expect-error: the id field cannot change
        member.prepare().update({ email: "b@example.com" })
      ).toThrow(ValidationError);
    });

    it("takes each table's own writes, of every kind", async () => {
      // @ts-expect-no-error: entity, instance and JoinTable writes on MockTable
      await typesOnly(async () =>
        MockTable.transact([
          Shopper.prepare().create({
            name: "Jane",
            status: "active",
            points: 0
          }),
          Basket.prepare().update("b1", { label: "monthly" }),
          GiftCard.prepare().delete("g1"),
          shopperInstance.prepare().update({ points: 1 }),
          ShopperBrand.prepare().create({ shopperId: "s1", brandId: "br1" }),
          ShopperBrand.prepare().delete({ shopperId: "s1", brandId: "br1" })
        ])
      );

      // @ts-expect-no-error: OtherTable's entity and JoinTable writes
      await typesOnly(async () =>
        OtherTable.transact([
          Teacher.prepare().delete("t1"),
          StudentCourse.prepare().create({ studentId: "st1", courseId: "co1" })
        ])
      );

      // @ts-expect-no-error: GalleryTable's polymorphic writes
      await typesOnly(async () =>
        GalleryTable.transact([
          Photo.prepare().create({
            ownerId: "p1",
            ownerType: "Product",
            url: "lamp.png"
          }),
          Product.prepare().delete("p1")
        ])
      );

      // @ts-expect-no-error: SearchTable's searchable writes
      await typesOnly(async () =>
        SearchTable.transact([
          Article.prepare().create({ title: "Desks" }),
          Listing.prepare().delete("l1")
        ])
      );
    });

    it("rejects a write on another table at any position", async () => {
      await typesOnly(async () =>
        MockTable.transact([
          // @ts-expect-error: a Teacher is on OtherTable
          Teacher.prepare().delete("t1"),
          Basket.prepare().delete("b1")
        ])
      );

      await typesOnly(async () =>
        MockTable.transact([
          Basket.prepare().delete("b1"),
          // @ts-expect-error: a Course is on OtherTable
          Course.prepare().delete("co1"),
          GiftCard.prepare().delete("g1")
        ])
      );

      await typesOnly(async () =>
        MockTable.transact([
          Basket.prepare().delete("b1"),
          // @ts-expect-error: a JoinTable linking OtherTable entities is on OtherTable
          StudentCourse.prepare().delete({ studentId: "st1", courseId: "co1" })
        ])
      );

      await typesOnly(async () =>
        OtherTable.transact([
          // @ts-expect-error: a Basket is on MockTable
          Basket.prepare().delete("b1")
        ])
      );

      await typesOnly(async () =>
        OtherTable.transact([
          // @ts-expect-error: an instance write takes its entity's table
          shopperInstance.prepare().update({ points: 1 })
        ])
      );
    });

    it("cannot tell apart tables whose classes have the same shape, which the runtime check rejects", async () => {
      // TypeScript compares classes by shape: MockTable and GalleryTable both
      // declare only pk and sk, so a GalleryTable entity type-checks as a
      // MockTable one. The runtime backstop rejects the write instead

      // @ts-expect-no-error: a Photo is on GalleryTable, which has MockTable's shape
      await typesOnly(async () =>
        MockTable.transact([Photo.prepare().delete("ph1")])
      );

      // @ts-expect-no-error: a Basket is on MockTable, which has GalleryTable's shape
      await typesOnly(async () =>
        GalleryTable.transact([Basket.prepare().delete("b1")])
      );
    });

    it("rejects every kind of write sent on its own", async () => {
      await typesOnly(async () =>
        MockTable.transact([
          // @ts-expect-error: a create's promise is not a prepared write
          GiftCard.create({ balance: 1, shopperId: "s1" })
        ])
      );

      await typesOnly(async () =>
        MockTable.transact([
          // @ts-expect-error: an update's promise is not a prepared write
          Basket.update("b1", { label: "monthly" })
        ])
      );

      await typesOnly(async () =>
        MockTable.transact([
          // @ts-expect-error: a delete's promise is not a prepared write
          Basket.delete("b1")
        ])
      );

      await typesOnly(async () =>
        MockTable.transact([
          // @ts-expect-error: an instance update's promise is not a prepared write
          shopperInstance.update({ points: 1 })
        ])
      );

      await typesOnly(async () =>
        MockTable.transact([
          // @ts-expect-error: a JoinTable create's promise is not a prepared write
          ShopperBrand.create({ shopperId: "s1", brandId: "br1" })
        ])
      );
    });

    it("rejects a write typed only as some entity's, whose table is unknown", async () => {
      const looselyTyped: PreparedWrite<DynaRecord, unknown> =
        Basket.prepare().delete("b1");

      await typesOnly(async () =>
        // @ts-expect-error: a write for any entity may be on any table
        MockTable.transact([looselyTyped])
      );
    });

    it("is not callable on an entity, of any kind", async () => {
      await typesOnly(async () =>
        // @ts-expect-error: Shopper is an entity
        Shopper.transact([Basket.prepare().delete("b1")])
      );

      await typesOnly(async () =>
        // @ts-expect-error: Photo is an entity
        Photo.transact([Photo.prepare().delete("ph1")])
      );

      await typesOnly(async () =>
        // @ts-expect-error: Student is an entity
        Student.transact([Teacher.prepare().delete("t1")])
      );
    });

    it("takes exactly one array", async () => {
      await typesOnly(async () =>
        // @ts-expect-error: the writes are passed as one array
        MockTable.transact(Basket.prepare().delete("b1"))
      );

      await typesOnly(async () =>
        // @ts-expect-error: the writes are passed as one array, not as arguments
        MockTable.transact([Basket.prepare().delete("b1")], [])
      );

      await typesOnly(async () =>
        // @ts-expect-error: the array is required
        MockTable.transact()
      );
    });

    it("types each position of an array literal or readonly tuple by its write", async () => {
      await typesOnly(async () => {
        const [
          createdGiftCard,
          updatedBasket,
          deletedBasket,
          updatedShopper,
          link
        ] = await MockTable.transact([
          GiftCard.prepare().create({ balance: 1, shopperId: "s1" }),
          Basket.prepare().update("b1", { label: "monthly" }),
          Basket.prepare().delete("b2"),
          shopperInstance.prepare().update({ points: 1 }),
          ShopperBrand.prepare().create({ shopperId: "s1", brandId: "br1" })
        ]);

        // @ts-expect-no-error: a create resolves to the created entity
        const giftCardResult: EntityAttributesOnly<GiftCard> = createdGiftCard;
        // @ts-expect-no-error: a static update resolves to nothing
        const updateResult: undefined = updatedBasket;
        // @ts-expect-no-error: a delete resolves to nothing
        const deleteResult: undefined = deletedBasket;
        // @ts-expect-no-error: an instance update resolves to the updated instance
        const shopperResult: EntityAttributesInstance<Shopper> = updatedShopper;
        // @ts-expect-no-error: a JoinTable write resolves to nothing
        const linkResult: undefined = link;

        // @ts-expect-error: a GiftCard is not a Basket
        const wrongEntity: EntityAttributesOnly<Basket> = createdGiftCard;
        // @ts-expect-error: an instance update does not resolve to nothing
        const wrongResult: undefined = updatedShopper;

        const writes = [
          Basket.prepare().delete("b1"),
          GiftCard.prepare().create({ balance: 1, shopperId: "s1" })
        ] as const;
        const [fromTuple, createdFromTuple] = await MockTable.transact(writes);
        // @ts-expect-no-error: a readonly tuple types each position too
        const tupleResults: [undefined, EntityAttributesOnly<GiftCard>] = [
          fromTuple,
          createdFromTuple
        ];

        Logger.log([
          giftCardResult,
          updateResult,
          deleteResult,
          shopperResult,
          linkResult,
          wrongEntity,
          wrongResult,
          tupleResults
        ]);
      });
    });

    it("types an empty array as an empty result", async () => {
      await typesOnly(async () => {
        // @ts-expect-no-error: nothing in, nothing out
        const results: [] = await MockTable.transact([]);
        // @ts-expect-error: an empty result has no first position
        const first: undefined = results[0];

        Logger.log([results, first]);
      });
    });

    it("types an array built at run time as an array of its writes' results", async () => {
      await typesOnly(async () => {
        const deletes = ["b1", "b2"].map(id => Basket.prepare().delete(id));
        const creates = [1, 2].map(balance =>
          GiftCard.prepare().create({ balance, shopperId: "s1" })
        );

        // @ts-expect-no-error: every delete resolves to nothing
        const nothing: undefined[] = await MockTable.transact(deletes);
        // @ts-expect-no-error: every create resolves to its GiftCard
        const giftCards: Array<EntityAttributesOnly<GiftCard>> =
          await MockTable.transact(creates);
        // @ts-expect-no-error: a spread of both types each position as either
        const either: Array<EntityAttributesOnly<GiftCard> | undefined> =
          await MockTable.transact([...deletes, ...creates]);
        // @ts-expect-error: a spread position may hold undefined
        const onlyGiftCards: Array<EntityAttributesOnly<GiftCard>> =
          await MockTable.transact([...deletes, ...creates]);

        Logger.log([nothing, giftCards, either, onlyGiftCards]);
      });
    });
  });
});
