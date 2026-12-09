import { TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import { TransactionCanceledException } from "@aws-sdk/client-dynamodb";
import { marshall } from "@aws-sdk/util-dynamodb";
import DynamoClient from "../../../src/dynamo-utils/DynamoClient.js";
import TransactWriteBuilder from "../../../src/dynamo-utils/TransactWriteBuilder.js";
import {
  EntityNotFoundError,
  ForeignKeyConstraintError,
  OptimisticLockError,
  TransactionWriteFailedError
} from "../../../src/dynamo-utils/index.js";
import {
  concurrentlyDeletedRow,
  existingEntityRow,
  joinTableWrite,
  pinParentReference,
  pinUpdatedAt
} from "../../../src/operations/utils/index.js";
import {
  Course,
  Customer,
  Order,
  Photo,
  Product
} from "../../integration/mockModels.js";

vi.mock("@aws-sdk/lib-dynamodb", () => {
  return {
    TransactWriteCommand: vi.fn().mockImplementation(function (input) {
      return { name: "TransactWriteCommand", input };
    })
  };
});

const mockedTransactWriteCommand = vi.mocked(TransactWriteCommand);
const mockSend = vi.fn();

const newBuilder = (): TransactWriteBuilder =>
  new TransactWriteBuilder(
    new DynamoClient({ send: async command => await mockSend(command) })
  );

const orderKey = { PK: "Order#o1", SK: "Order" };
const orderChanged =
  "Order with ID 'o1' was changed by a concurrent write after it was read";

/**
 * The input of each TransactWriteItems command the builders sent
 */
const sentItems = (): unknown =>
  mockedTransactWriteCommand.mock.calls.map(([input]) => input);

describe("updatedAtPins", () => {
  beforeEach(() => {
    mockSend.mockResolvedValue({});
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  describe("pinUpdatedAt", () => {
    it("pins the stored updatedAt string under the table's alias", async () => {
      expect.assertions(1);

      const builder = newBuilder();
      pinUpdatedAt(
        Order,
        "o1",
        { ...orderKey, UpdatedAt: "2026-01-01T00:00:00.000Z" },
        builder
      );
      await builder.executeTransaction();

      expect(sentItems()).toEqual([
        {
          TransactItems: [
            {
              ConditionCheck: {
                TableName: "mock-table",
                Key: orderKey,
                ConditionExpression:
                  "attribute_exists(PK) AND (#UpdatedAt = :wc1_UpdatedAt)",
                ExpressionAttributeNames: { "#UpdatedAt": "UpdatedAt" },
                ExpressionAttributeValues: {
                  ":wc1_UpdatedAt": "2026-01-01T00:00:00.000Z"
                },
                ReturnValuesOnConditionCheckFailure: "ALL_OLD"
              }
            }
          ]
        }
      ]);
    });

    it("pins under the default alias on a table that does not rename updatedAt", async () => {
      expect.assertions(1);

      const builder = newBuilder();
      pinUpdatedAt(
        Course,
        "co1",
        {
          myPk: "Course|co1",
          mySk: "Course",
          updatedAt: "2026-01-01T00:00:00.000Z"
        },
        builder
      );
      await builder.executeTransaction();

      expect(sentItems()).toEqual([
        {
          TransactItems: [
            {
              ConditionCheck: {
                TableName: "other-table",
                Key: { myPk: "Course|co1", mySk: "Course" },
                ConditionExpression:
                  "attribute_exists(myPk) AND (#updatedAt = :wc1_updatedAt)",
                ExpressionAttributeNames: { "#updatedAt": "updatedAt" },
                ExpressionAttributeValues: {
                  ":wc1_updatedAt": "2026-01-01T00:00:00.000Z"
                },
                ReturnValuesOnConditionCheckFailure: "ALL_OLD"
              }
            }
          ]
        }
      ]);
    });

    it("pins a string written outside the library exactly as stored", async () => {
      expect.assertions(1);

      const builder = newBuilder();
      pinUpdatedAt(
        Order,
        "o1",
        { ...orderKey, UpdatedAt: "2024-01-01" },
        builder
      );
      await builder.executeTransaction();

      expect(sentItems()).toEqual([
        {
          TransactItems: [
            {
              ConditionCheck: {
                TableName: "mock-table",
                Key: orderKey,
                ConditionExpression:
                  "attribute_exists(PK) AND (#UpdatedAt = :wc1_UpdatedAt)",
                ExpressionAttributeNames: { "#UpdatedAt": "UpdatedAt" },
                ExpressionAttributeValues: { ":wc1_UpdatedAt": "2024-01-01" },
                ReturnValuesOnConditionCheckFailure: "ALL_OLD"
              }
            }
          ]
        }
      ]);
    });

    it("pins a row stored without updatedAt as still having none", async () => {
      expect.assertions(1);

      const builder = newBuilder();
      pinUpdatedAt(Order, "o1", { ...orderKey }, builder);
      await builder.executeTransaction();

      expect(sentItems()).toEqual([
        {
          TransactItems: [
            {
              ConditionCheck: {
                TableName: "mock-table",
                Key: orderKey,
                ConditionExpression:
                  "attribute_exists(PK) AND (attribute_not_exists(#UpdatedAt))",
                ExpressionAttributeNames: { "#UpdatedAt": "UpdatedAt" },
                ReturnValuesOnConditionCheckFailure: "ALL_OLD"
              }
            }
          ]
        }
      ]);
    });

    it.each([
      ["NULL", null],
      ["a number", 1767225600000]
    ])(
      "does not pin a row whose stored updatedAt is %s",
      async (_label, storedUpdatedAt) => {
        expect.assertions(1);

        const builder = newBuilder();
        builder.addPut({
          TableName: "mock-table",
          Item: { ...orderKey, Status: "pending" }
        });
        pinUpdatedAt(
          Order,
          "o1",
          { ...orderKey, UpdatedAt: storedUpdatedAt },
          builder
        );
        await builder.executeTransaction();

        expect(sentItems()).toEqual([
          {
            TransactItems: [
              {
                Put: {
                  TableName: "mock-table",
                  Item: { ...orderKey, Status: "pending" }
                }
              }
            ]
          }
        ]);
      }
    );

    it("allows the row to be missing when asked", async () => {
      expect.assertions(1);

      const builder = newBuilder();
      pinUpdatedAt(
        Order,
        "o1",
        { ...orderKey, UpdatedAt: "2026-01-01T00:00:00.000Z" },
        builder,
        { allowMissingRow: true }
      );
      await builder.executeTransaction();

      expect(sentItems()).toEqual([
        {
          TransactItems: [
            {
              ConditionCheck: {
                TableName: "mock-table",
                Key: orderKey,
                ConditionExpression:
                  "(attribute_not_exists(PK) OR #UpdatedAt = :wc1_UpdatedAt)",
                ExpressionAttributeNames: { "#UpdatedAt": "UpdatedAt" },
                ExpressionAttributeValues: {
                  ":wc1_UpdatedAt": "2026-01-01T00:00:00.000Z"
                },
                ReturnValuesOnConditionCheckFailure: "ALL_OLD"
              }
            }
          ]
        }
      ]);
    });

    it("reports a changed row as changed by a concurrent write, and a given row's missing-row message when it is gone", async () => {
      expect.assertions(2);

      const pinOrder = (): TransactWriteBuilder => {
        const builder = newBuilder();
        builder.addDelete({ TableName: "mock-table", Key: orderKey });
        pinUpdatedAt(
          Order,
          "o1",
          { ...orderKey, UpdatedAt: "2026-01-01T00:00:00.000Z" },
          builder,
          { row: concurrentlyDeletedRow(Order, "o1") }
        );
        return builder;
      };
      const failWith = (item?: Record<string, unknown>): void => {
        mockSend.mockRejectedValueOnce(
          new TransactionCanceledException({
            message: "MockMessage",
            CancellationReasons: [
              {
                Code: "ConditionalCheckFailed",
                ...(item !== undefined && { Item: marshall(item) })
              }
            ],
            $metadata: {}
          })
        );
      };

      failWith({ ...orderKey, UpdatedAt: "2026-01-02T00:00:00.000Z" });
      const changed = await pinOrder()
        .executeTransaction()
        .catch((e: unknown) => e);
      failWith();
      const deleted = await pinOrder()
        .executeTransaction()
        .catch((e: unknown) => e);

      expect(changed).toEqual(
        new TransactionWriteFailedError(
          [
            new OptimisticLockError(`ConditionalCheckFailed: ${orderChanged}`, {
              entity: "Order",
              id: "o1",
              reason: "rowChanged"
            })
          ],
          "Failed Conditional Checks"
        )
      );
      expect(deleted).toEqual(
        new TransactionWriteFailedError(
          [
            new EntityNotFoundError(
              "ConditionalCheckFailed: Order with ID 'o1' was deleted by a concurrent write after it was read",
              { entity: "Order", id: "o1" }
            )
          ],
          "Failed Conditional Checks"
        )
      );
    });
  });

  describe("pinParentReference", () => {
    it("pins a single-target child's foreign key to the parent's id", async () => {
      expect.assertions(1);

      const builder = newBuilder();
      pinParentReference(Order, "o1", "customerId", Customer, "c1", builder);
      await builder.executeTransaction();

      expect(sentItems()).toEqual([
        {
          TransactItems: [
            {
              ConditionCheck: {
                TableName: "mock-table",
                Key: orderKey,
                ConditionExpression:
                  "attribute_exists(PK) AND (#CustomerId = :wc1_CustomerId)",
                ExpressionAttributeNames: { "#CustomerId": "CustomerId" },
                ExpressionAttributeValues: { ":wc1_CustomerId": "c1" },
                ReturnValuesOnConditionCheckFailure: "ALL_OLD"
              }
            }
          ]
        }
      ]);
    });

    it("pins a polymorphic child's foreign key and type field to the parent's id and type", async () => {
      expect.assertions(1);

      const builder = newBuilder();
      pinParentReference(Photo, "ph1", "ownerId", Product, "p1", builder);
      await builder.executeTransaction();

      expect(sentItems()).toEqual([
        {
          TransactItems: [
            {
              ConditionCheck: {
                TableName: "gallery-table",
                Key: { PK: "Photo#ph1", SK: "Photo" },
                ConditionExpression:
                  "attribute_exists(PK) AND (#OwnerId = :wc1_OwnerId) AND (#OwnerType = :wc2_OwnerType)",
                ExpressionAttributeNames: {
                  "#OwnerId": "OwnerId",
                  "#OwnerType": "OwnerType"
                },
                ExpressionAttributeValues: {
                  ":wc1_OwnerId": "p1",
                  ":wc2_OwnerType": "Product"
                },
                ReturnValuesOnConditionCheckFailure: "ALL_OLD"
              }
            }
          ]
        }
      ]);
    });

    it("reports a child that references another parent as no longer referencing the parent", async () => {
      expect.assertions(1);

      const builder = newBuilder();
      pinParentReference(Photo, "ph1", "ownerId", Product, "p1", builder);
      mockSend.mockRejectedValueOnce(
        new TransactionCanceledException({
          message: "MockMessage",
          CancellationReasons: [
            {
              Code: "ConditionalCheckFailed",
              Item: marshall({
                PK: "Photo#ph1",
                SK: "Photo",
                OwnerId: "p1",
                OwnerType: "Showroom"
              })
            }
          ],
          $metadata: {}
        })
      );

      const error = await builder.executeTransaction().catch((e: unknown) => e);

      expect(error).toEqual(
        new TransactionWriteFailedError(
          [
            new OptimisticLockError(
              "ConditionalCheckFailed: Photo with ID 'ph1' no longer references Product with ID 'p1': it was changed by a concurrent write",
              {
                entity: "Photo",
                id: "ph1",
                write: { entity: "Product", id: "p1" },
                reason: "rowChanged"
              }
            )
          ],
          "Failed Conditional Checks"
        )
      );
    });

    it("reports a child deleted before the commit as a concurrent change, keeping its not-found message", async () => {
      expect.assertions(1);

      const builder = newBuilder();
      pinParentReference(Photo, "ph1", "ownerId", Product, "p1", builder);
      mockSend.mockRejectedValueOnce(
        new TransactionCanceledException({
          message: "MockMessage",
          CancellationReasons: [{ Code: "ConditionalCheckFailed" }],
          $metadata: {}
        })
      );

      const error = await builder.executeTransaction().catch((e: unknown) => e);

      expect(error).toEqual(
        new TransactionWriteFailedError(
          [
            new OptimisticLockError(
              "ConditionalCheckFailed: Photo with ID 'ph1' does not exist",
              {
                entity: "Photo",
                id: "ph1",
                write: { entity: "Product", id: "p1" },
                reason: "rowChanged"
              }
            )
          ],
          "Failed Conditional Checks"
        )
      );
    });
  });

  describe("existingEntityRow", () => {
    const cancelMissing = (): void => {
      mockSend.mockRejectedValueOnce(
        new TransactionCanceledException({
          message: "MockMessage",
          CancellationReasons: [{ Code: "ConditionalCheckFailed" }],
          $metadata: {}
        })
      );
    };

    it("reports the write's own row, missing at commit, as not found", async () => {
      expect.assertions(1);

      const builder = newBuilder();
      pinUpdatedAt(Order, "o1", { UpdatedAt: "2026-01-01" }, builder, {
        row: existingEntityRow(Order, "o1")
      });
      cancelMissing();

      const error = await builder.executeTransaction().catch((e: unknown) => e);

      expect(error).toEqual(
        new TransactionWriteFailedError(
          [
            new EntityNotFoundError(
              "ConditionalCheckFailed: Order with ID 'o1' does not exist",
              { entity: "Order", id: "o1" }
            )
          ],
          "Failed Conditional Checks"
        )
      );
    });

    it("reports a row the write references, missing at commit, as a broken foreign key naming the write", async () => {
      expect.assertions(1);

      const builder = newBuilder();
      pinUpdatedAt(Customer, "c1", { UpdatedAt: "2026-01-01" }, builder, {
        write: { entity: "Order", id: "o1" }
      });
      cancelMissing();

      const error = await builder.executeTransaction().catch((e: unknown) => e);

      expect(error).toEqual(
        new TransactionWriteFailedError(
          [
            new ForeignKeyConstraintError(
              "ConditionalCheckFailed: Customer with ID 'c1' does not exist",
              {
                entity: "Customer",
                id: "c1",
                write: { entity: "Order", id: "o1" }
              }
            )
          ],
          "Failed Conditional Checks"
        )
      );
    });
  });

  describe("joinTableWrite", () => {
    it("names a join table and its keys, sorted by foreign key", () => {
      expect.assertions(1);

      expect(
        joinTableWrite("StudentCourse", {
          studentId: "st1",
          courseId: "co1"
        })
      ).toEqual({
        entity: "StudentCourse",
        id: "courseId=co1, studentId=st1"
      });
    });
  });
});
