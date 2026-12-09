import TransactWriteBuilder, {
  type ConsumerGuard
} from "../../src/dynamo-utils/TransactWriteBuilder.js";
import DynamoClient from "../../src/dynamo-utils/DynamoClient.js";
import {
  ConditionalCheckFailedError,
  EntityNotFoundError,
  ForeignKeyConstraintError,
  HasOneConstraintError,
  OptimisticLockError,
  RelationshipConstraintError,
  TransactionWriteFailedError,
  UniqueConstraintError,
  WriteConditionFailedError,
  type CheckFailureSpec
} from "../../src/dynamo-utils/index.js";
import Logger from "../../src/Logger.js";
import { ValidationError } from "../../src/errors.js";
import { TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import {
  TransactionCanceledException,
  type CancellationReason
} from "@aws-sdk/client-dynamodb";
import { marshall } from "@aws-sdk/util-dynamodb";

const mockSend = vi.fn();

vi.mock("@aws-sdk/lib-dynamodb", () => {
  return {
    TransactWriteCommand: vi.fn().mockImplementation(function (input) {
      return { name: "TransactWriteCommand", input };
    })
  };
});

const mockedTransactWriteCommand = vi.mocked(TransactWriteCommand);

const tableName = "mock-table";

const orderKey = { PK: "Order#o1", SK: "Order" };
const otherOrderKey = { PK: "Order#o2", SK: "Order" };
const customerKey = { PK: "Customer#c1", SK: "Customer" };
const storeKey = { PK: "Store#s1", SK: "Store" };
const linkKey = { PK: "Student#st1", SK: "Course#co1" };
const courseKey = { PK: "Course#co1", SK: "Course" };

const orderNotFound = "Order with ID 'o1' does not exist";
const customerNotFound = "Customer with ID 'c1' does not exist";
const orderMoved =
  "Order with ID 'o1' was moved to a different Customer by a concurrent write";
const orderNotRelated =
  "Order with ID 'o2' is not related to Customer with ID 'c1' through 'orders'";
const courseNotLinked =
  "Course with ID 'co1' is not related to Student with ID 'st1' through 'courses'";

const orderNotFoundSpec: CheckFailureSpec = {
  kind: "entityNotFound",
  entity: "Order",
  id: "o1",
  message: orderNotFound
};
const customerMissingSpec: CheckFailureSpec = {
  kind: "foreignKeyConstraint",
  entity: "Customer",
  id: "c1",
  write: { entity: "Order", id: "o1" },
  message: customerNotFound
};
const orderMovedSpec: CheckFailureSpec = {
  kind: "optimisticLock",
  reason: "rowChanged",
  entity: "Order",
  id: "o1",
  message: orderMoved
};
const orderNotRelatedSpec: CheckFailureSpec = {
  kind: "relationshipConstraint",
  entity: "Order",
  id: "o2",
  write: { entity: "Customer", id: "c1" },
  message: orderNotRelated
};
const courseNotLinkedSpec: CheckFailureSpec = {
  kind: "relationshipConstraint",
  entity: "Course",
  id: "co1",
  write: { entity: "Student", id: "st1" },
  message: courseNotLinked
};
const orderExistsSpec: CheckFailureSpec = {
  kind: "uniqueConstraint",
  entity: "Order",
  id: "o1",
  message: "Order with ID 'o1' already exists"
};
const otherOrderNotFoundSpec: CheckFailureSpec = {
  kind: "entityNotFound",
  entity: "Order",
  id: "o2",
  message: "Order with ID 'o2' does not exist"
};
const storeMissingSpec: CheckFailureSpec = {
  kind: "foreignKeyConstraint",
  entity: "Store",
  id: "s1",
  write: { entity: "Order", id: "o1" },
  message: "Store with ID 's1' does not exist"
};
const courseMissingSpec: CheckFailureSpec = {
  kind: "foreignKeyConstraint",
  entity: "Course",
  id: "co1",
  write: { entity: "Student", id: "st1" },
  message: "Course with ID 'co1' does not exist"
};

const newBuilder = (): TransactWriteBuilder =>
  new TransactWriteBuilder(
    new DynamoClient({ send: async command => await mockSend(command) })
  );

/**
 * Rejects the next send with a cancellation carrying the given reasons
 */
const cancelWith = (reasons: CancellationReason[]): void => {
  mockSend.mockRejectedValueOnce(
    new TransactionCanceledException({
      message: "MockMessage",
      CancellationReasons: reasons,
      $metadata: {}
    })
  );
};

/**
 * Executes the transaction and returns what it threw
 */
const executeAndCatch = async (builder: TransactWriteBuilder): Promise<any> => {
  try {
    await builder.executeTransaction();
  } catch (e) {
    return e;
  }
  throw new Error("Expected the transaction to throw");
};

describe("TransactWriteBuilder", () => {
  beforeEach(() => {
    mockSend.mockResolvedValue({});
  });

  afterEach(() => {
    vi.clearAllMocks();
    mockSend.mockReset();
  });

  describe("placeholder prefixes", () => {
    it("vends a distinct value placeholder prefix on every call", () => {
      expect.assertions(1);

      const builder = newBuilder();

      expect([
        builder.nextPlaceholderPrefix(),
        builder.nextPlaceholderPrefix(),
        builder.nextPlaceholderPrefix()
      ]).toEqual(["wc1_", "wc2_", "wc3_"]);
    });
  });

  describe("merging guards by row", () => {
    it("ANDs a parenthesized fragment onto a queued Update into fresh maps", async () => {
      expect.assertions(3);

      const names = { "#Status": "Status", "#UpdatedAt": "UpdatedAt" };
      const values = { ":Status": "cancelled", ":UpdatedAt": "2023-10-16" };

      const builder = newBuilder();
      builder.addUpdate(
        {
          TableName: tableName,
          Key: orderKey,
          UpdateExpression: "SET #Status = :Status, #UpdatedAt = :UpdatedAt",
          ConditionExpression: "attribute_exists(PK)",
          ExpressionAttributeNames: names,
          ExpressionAttributeValues: values
        },
        orderNotFoundSpec
      );
      builder.addGuard(
        {
          TableName: tableName,
          Key: orderKey,
          missingRowFailure: orderNotFoundSpec
        },
        {
          entity: "Order",
          id: "o1",
          guard: { kind: "self" },
          condition: {
            ConditionExpression:
              "#Status = :wc1_Status1 OR #Total > :wc1_Total2",
            ExpressionAttributeNames: {
              "#Status": "Status",
              "#Total": "Total"
            },
            ExpressionAttributeValues: {
              ":wc1_Status1": "pending",
              ":wc1_Total2": 5
            }
          }
        }
      );

      await builder.executeTransaction();

      expect(mockedTransactWriteCommand.mock.calls).toEqual([
        [
          {
            TransactItems: [
              {
                Update: {
                  TableName: tableName,
                  Key: orderKey,
                  UpdateExpression:
                    "SET #Status = :Status, #UpdatedAt = :UpdatedAt",
                  ConditionExpression:
                    "attribute_exists(PK) AND (#Status = :wc1_Status1 OR #Total > :wc1_Total2)",
                  ExpressionAttributeNames: {
                    "#Status": "Status",
                    "#UpdatedAt": "UpdatedAt",
                    "#Total": "Total"
                  },
                  ExpressionAttributeValues: {
                    ":Status": "cancelled",
                    ":UpdatedAt": "2023-10-16",
                    ":wc1_Status1": "pending",
                    ":wc1_Total2": 5
                  },
                  ReturnValuesOnConditionCheckFailure: "ALL_OLD"
                }
              }
            ]
          }
        ]
      ]);
      // The canonical update's maps are shared with its link-row updates, so
      // the merge must never write into them
      expect(names).toEqual({ "#Status": "Status", "#UpdatedAt": "UpdatedAt" });
      expect(values).toEqual({
        ":Status": "cancelled",
        ":UpdatedAt": "2023-10-16"
      });
    });

    it("merges onto a queued Put, Delete and ConditionCheck, attaching maps only when the fragment has them", async () => {
      expect.assertions(1);

      const builder = newBuilder();
      builder.addPut(
        {
          TableName: tableName,
          Item: { ...orderKey, Id: "o1", Status: "pending" },
          ConditionExpression: "attribute_not_exists(PK)"
        },
        orderExistsSpec
      );
      builder.addDelete({ TableName: tableName, Key: otherOrderKey });
      builder.addConditionCheck(
        {
          TableName: tableName,
          Key: customerKey,
          ConditionExpression: "attribute_exists(PK)"
        },
        customerMissingSpec
      );

      builder.addGuard(
        {
          TableName: tableName,
          Key: orderKey,
          missingRowFailure: orderNotFoundSpec
        },
        {
          entity: "Order",
          id: "o1",
          guard: { kind: "self" },
          condition: {
            ConditionExpression: "#Status = :wc1_Status1",
            ExpressionAttributeNames: { "#Status": "Status" },
            ExpressionAttributeValues: { ":wc1_Status1": "pending" }
          }
        }
      );
      builder.addGuard(
        {
          TableName: tableName,
          Key: otherOrderKey,
          missingRowFailure: otherOrderNotFoundSpec
        },
        {
          entity: "Order",
          id: "o2",
          guard: { kind: "self" },
          condition: { ConditionExpression: "attribute_exists(PK)" }
        }
      );
      builder.addGuard(
        {
          TableName: tableName,
          Key: customerKey,
          missingRowFailure: customerMissingSpec
        },
        {
          entity: "Order",
          id: "o1",
          guard: { kind: "relationship", name: "customer" },
          condition: {
            ConditionExpression: "#Status = :wc2_Status1",
            ExpressionAttributeNames: { "#Status": "Status" },
            ExpressionAttributeValues: { ":wc2_Status1": "active" }
          }
        }
      );

      await builder.executeTransaction();

      expect(mockedTransactWriteCommand.mock.calls).toEqual([
        [
          {
            TransactItems: [
              {
                Put: {
                  TableName: tableName,
                  Item: { ...orderKey, Id: "o1", Status: "pending" },
                  ConditionExpression:
                    "attribute_not_exists(PK) AND (#Status = :wc1_Status1)",
                  ExpressionAttributeNames: { "#Status": "Status" },
                  ExpressionAttributeValues: { ":wc1_Status1": "pending" },
                  ReturnValuesOnConditionCheckFailure: "ALL_OLD"
                }
              },
              {
                Delete: {
                  TableName: tableName,
                  Key: otherOrderKey,
                  ConditionExpression: "(attribute_exists(PK))",
                  ReturnValuesOnConditionCheckFailure: "ALL_OLD"
                }
              },
              {
                ConditionCheck: {
                  TableName: tableName,
                  Key: customerKey,
                  ConditionExpression:
                    "attribute_exists(PK) AND (#Status = :wc2_Status1)",
                  ExpressionAttributeNames: { "#Status": "Status" },
                  ExpressionAttributeValues: { ":wc2_Status1": "active" },
                  ReturnValuesOnConditionCheckFailure: "ALL_OLD"
                }
              }
            ]
          }
        ]
      ]);
    });

    it("adds a ConditionCheck requiring the row's existence when nothing is queued on the row", async () => {
      expect.assertions(1);

      const builder = newBuilder();
      builder.addUpdate({
        TableName: tableName,
        Key: orderKey,
        UpdateExpression: "SET #Status = :Status",
        ExpressionAttributeNames: { "#Status": "Status" },
        ExpressionAttributeValues: { ":Status": "cancelled" }
      });
      builder.addGuard(
        {
          TableName: tableName,
          Key: customerKey,
          missingRowFailure: customerMissingSpec
        },
        {
          entity: "Order",
          id: "o1",
          guard: { kind: "relationship", name: "customer" },
          condition: {
            ConditionExpression: "#Status = :wc1_Status1",
            ExpressionAttributeNames: { "#Status": "Status" },
            ExpressionAttributeValues: { ":wc1_Status1": "active" }
          }
        }
      );

      await builder.executeTransaction();

      expect(mockedTransactWriteCommand.mock.calls).toEqual([
        [
          {
            TransactItems: [
              {
                Update: {
                  TableName: tableName,
                  Key: orderKey,
                  UpdateExpression: "SET #Status = :Status",
                  ExpressionAttributeNames: { "#Status": "Status" },
                  ExpressionAttributeValues: { ":Status": "cancelled" }
                }
              },
              {
                ConditionCheck: {
                  TableName: tableName,
                  Key: customerKey,
                  ConditionExpression:
                    "attribute_exists(PK) AND (#Status = :wc1_Status1)",
                  ExpressionAttributeNames: { "#Status": "Status" },
                  ExpressionAttributeValues: { ":wc1_Status1": "active" },
                  ReturnValuesOnConditionCheckFailure: "ALL_OLD"
                }
              }
            ]
          }
        ]
      ]);
    });

    it("parenthesizes each of two fragments on one row and keeps both operands of the same attribute", async () => {
      expect.assertions(1);

      const builder = newBuilder();
      const customerRow = {
        TableName: tableName,
        Key: customerKey,
        missingRowFailure: customerMissingSpec
      };
      builder.addGuard(customerRow, {
        entity: "Order",
        id: "o1",
        guard: { kind: "relationship", name: "customer" },
        condition: {
          ConditionExpression: "#Status = :wc1_Status1 OR #Tier = :wc1_Tier2",
          ExpressionAttributeNames: { "#Status": "Status", "#Tier": "Tier" },
          ExpressionAttributeValues: {
            ":wc1_Status1": "active",
            ":wc1_Tier2": "gold"
          }
        }
      });
      builder.addGuard(customerRow, {
        entity: "Order",
        id: "o1",
        guard: { kind: "foreignKey", name: "billingCustomerId" },
        condition: {
          ConditionExpression: "#Status <> :wc2_Status1",
          ExpressionAttributeNames: { "#Status": "Status" },
          ExpressionAttributeValues: { ":wc2_Status1": "suspended" }
        }
      });

      await builder.executeTransaction();

      expect(mockedTransactWriteCommand.mock.calls).toEqual([
        [
          {
            TransactItems: [
              {
                ConditionCheck: {
                  TableName: tableName,
                  Key: customerKey,
                  ConditionExpression:
                    "attribute_exists(PK) AND (#Status = :wc1_Status1 OR #Tier = :wc1_Tier2) AND (#Status <> :wc2_Status1)",
                  ExpressionAttributeNames: {
                    "#Status": "Status",
                    "#Tier": "Tier"
                  },
                  ExpressionAttributeValues: {
                    ":wc1_Status1": "active",
                    ":wc1_Tier2": "gold",
                    ":wc2_Status1": "suspended"
                  },
                  ReturnValuesOnConditionCheckFailure: "ALL_OLD"
                }
              }
            ]
          }
        ]
      ]);
    });

    describe("a fragment that is already one parenthesized group", () => {
      it("is ANDed on without a second pair, which DynamoDB rejects as redundant", async () => {
        expect.assertions(1);

        const builder = newBuilder();
        builder.addGuard(
          {
            TableName: tableName,
            Key: orderKey,
            missingRowFailure: orderNotFoundSpec
          },
          {
            entity: "Order",
            id: "o1",
            guard: { kind: "self" },
            // What a one-block $or that binds two values compiles to
            condition: {
              ConditionExpression:
                "(#Status = :wc1_Status1 AND #Tier = :wc1_Tier2)",
              ExpressionAttributeNames: {
                "#Status": "Status",
                "#Tier": "Tier"
              },
              ExpressionAttributeValues: {
                ":wc1_Status1": "active",
                ":wc1_Tier2": "gold"
              }
            }
          }
        );

        await builder.executeTransaction();

        expect(mockedTransactWriteCommand.mock.calls).toEqual([
          [
            {
              TransactItems: [
                {
                  ConditionCheck: {
                    TableName: tableName,
                    Key: orderKey,
                    ConditionExpression:
                      "attribute_exists(PK) AND (#Status = :wc1_Status1 AND #Tier = :wc1_Tier2)",
                    ExpressionAttributeNames: {
                      "#Status": "Status",
                      "#Tier": "Tier"
                    },
                    ExpressionAttributeValues: {
                      ":wc1_Status1": "active",
                      ":wc1_Tier2": "gold"
                    },
                    ReturnValuesOnConditionCheckFailure: "ALL_OLD"
                  }
                }
              ]
            }
          ]
        ]);
      });

      it.each([
        [
          "groups joined by OR",
          "(#Status = :wc1_Status1 AND #Tier = :wc1_Tier2) OR (#Status = :wc1_Status3 AND #Tier = :wc1_Tier4)"
        ],
        [
          "a group followed by a function call",
          "(#Status = :wc1_Status1) AND begins_with(#Tier, :wc1_Tier2)"
        ]
      ])(
        "still parenthesizes %s, which opens and closes with a parenthesis but is not one group",
        async (_, fragment) => {
          expect.assertions(1);

          const builder = newBuilder();
          builder.addGuard(
            {
              TableName: tableName,
              Key: orderKey,
              missingRowFailure: orderNotFoundSpec
            },
            {
              entity: "Order",
              id: "o1",
              guard: { kind: "self" },
              condition: { ConditionExpression: fragment }
            }
          );

          await builder.executeTransaction();

          expect(mockedTransactWriteCommand.mock.calls).toEqual([
            [
              {
                TransactItems: [
                  {
                    ConditionCheck: {
                      TableName: tableName,
                      Key: orderKey,
                      ConditionExpression: `attribute_exists(PK) AND (${fragment})`,
                      ReturnValuesOnConditionCheckFailure: "ALL_OLD"
                    }
                  }
                ]
              }
            ]
          ]);
        }
      );
    });

    it("merges a library pin as an equality on a fresh placeholder", async () => {
      expect.assertions(1);

      const builder = newBuilder();
      builder.addUpdate(
        {
          TableName: tableName,
          Key: orderKey,
          UpdateExpression: "SET #Status = :Status",
          ConditionExpression: "attribute_exists(PK)",
          ExpressionAttributeNames: { "#Status": "Status" },
          ExpressionAttributeValues: { ":Status": "cancelled" }
        },
        orderNotFoundSpec
      );
      builder.addPin(
        {
          TableName: tableName,
          Key: orderKey,
          missingRowFailure: orderNotFoundSpec
        },
        { attribute: "CustomerId", value: "c1", failure: orderMovedSpec }
      );

      await builder.executeTransaction();

      expect(mockedTransactWriteCommand.mock.calls).toEqual([
        [
          {
            TransactItems: [
              {
                Update: {
                  TableName: tableName,
                  Key: orderKey,
                  UpdateExpression: "SET #Status = :Status",
                  ConditionExpression:
                    "attribute_exists(PK) AND (#CustomerId = :wc1_CustomerId)",
                  ExpressionAttributeNames: {
                    "#Status": "Status",
                    "#CustomerId": "CustomerId"
                  },
                  ExpressionAttributeValues: {
                    ":Status": "cancelled",
                    ":wc1_CustomerId": "c1"
                  },
                  ReturnValuesOnConditionCheckFailure: "ALL_OLD"
                }
              }
            ]
          }
        ]
      ]);
    });

    it("merges a library pin with no value as the attribute's absence, binding no value", async () => {
      expect.assertions(1);

      const builder = newBuilder();
      builder.addUpdate(
        {
          TableName: tableName,
          Key: orderKey,
          UpdateExpression: "SET #Status = :Status",
          ConditionExpression: "attribute_exists(PK)",
          ExpressionAttributeNames: { "#Status": "Status" },
          ExpressionAttributeValues: { ":Status": "cancelled" }
        },
        orderNotFoundSpec
      );
      builder.addPin(
        {
          TableName: tableName,
          Key: orderKey,
          missingRowFailure: orderNotFoundSpec
        },
        { attribute: "CustomerId", failure: orderMovedSpec }
      );

      await builder.executeTransaction();

      expect(mockedTransactWriteCommand.mock.calls).toEqual([
        [
          {
            TransactItems: [
              {
                Update: {
                  TableName: tableName,
                  Key: orderKey,
                  UpdateExpression: "SET #Status = :Status",
                  ConditionExpression:
                    "attribute_exists(PK) AND (attribute_not_exists(#CustomerId))",
                  ExpressionAttributeNames: {
                    "#Status": "Status",
                    "#CustomerId": "CustomerId"
                  },
                  ExpressionAttributeValues: { ":Status": "cancelled" },
                  ReturnValuesOnConditionCheckFailure: "ALL_OLD"
                }
              }
            ]
          }
        ]
      ]);
    });

    it("adds a pin the row already carries only once, and keeps a conflicting one", async () => {
      expect.assertions(1);

      const builder = newBuilder();
      builder.addUpdate(
        {
          TableName: tableName,
          Key: orderKey,
          UpdateExpression: "SET #Status = :Status",
          ConditionExpression: "attribute_exists(PK)",
          ExpressionAttributeNames: { "#Status": "Status" },
          ExpressionAttributeValues: { ":Status": "cancelled" }
        },
        orderNotFoundSpec
      );
      const row = {
        TableName: tableName,
        Key: orderKey,
        missingRowFailure: orderNotFoundSpec
      };
      builder.addPin(row, {
        attribute: "CustomerId",
        value: "c1",
        failure: orderMovedSpec
      });
      builder.addPin(row, {
        attribute: "StoreId",
        failure: orderMovedSpec
      });
      // The same pins again, as a second library check would add them
      builder.addPin(row, {
        attribute: "CustomerId",
        value: "c1",
        failure: orderNotRelatedSpec
      });
      builder.addPin(row, {
        attribute: "StoreId",
        failure: orderNotRelatedSpec
      });
      // A different value on the same attribute is a different check
      builder.addPin(row, {
        attribute: "CustomerId",
        value: "c2",
        failure: orderMovedSpec
      });

      await builder.executeTransaction();

      expect(mockedTransactWriteCommand.mock.calls).toEqual([
        [
          {
            TransactItems: [
              {
                Update: {
                  TableName: tableName,
                  Key: orderKey,
                  UpdateExpression: "SET #Status = :Status",
                  ConditionExpression:
                    "attribute_exists(PK) AND (#CustomerId = :wc1_CustomerId) AND (attribute_not_exists(#StoreId)) AND (#CustomerId = :wc2_CustomerId)",
                  ExpressionAttributeNames: {
                    "#Status": "Status",
                    "#CustomerId": "CustomerId",
                    "#StoreId": "StoreId"
                  },
                  ExpressionAttributeValues: {
                    ":Status": "cancelled",
                    ":wc1_CustomerId": "c1",
                    ":wc2_CustomerId": "c2"
                  },
                  ReturnValuesOnConditionCheckFailure: "ALL_OLD"
                }
              }
            ]
          }
        ]
      ]);
    });

    describe("a pin that allows a missing row", () => {
      const customerRow = {
        TableName: tableName,
        Key: customerKey,
        missingRowFailure: customerMissingSpec
      };
      const customerChanged =
        "Customer with ID 'c1' was changed by a concurrent write";
      const customerChangedSpec: CheckFailureSpec = {
        kind: "optimisticLock",
        reason: "rowChanged",
        entity: "Customer",
        id: "c1",
        write: { entity: "Order", id: "o1" },
        message: customerChanged
      };
      const unchangedPin = {
        attribute: "UpdatedAt",
        value: "2026-01-01T00:00:00.000Z",
        allowMissingRow: true,
        failure: customerChangedSpec
      };
      const customerGuard: ConsumerGuard = {
        entity: "Order",
        id: "o1",
        guard: { kind: "relationship", name: "customer" },
        condition: {
          ConditionExpression: "attribute_not_exists(#Status)",
          ExpressionAttributeNames: { "#Status": "Status" }
        }
      };

      it("starts a ConditionCheck that does not require the row to exist", async () => {
        expect.assertions(1);

        const builder = newBuilder();
        builder.addPin(customerRow, unchangedPin);
        builder.addPin(customerRow, {
          attribute: "Tier",
          allowMissingRow: true,
          failure: customerChangedSpec
        });

        await builder.executeTransaction();

        expect(mockedTransactWriteCommand.mock.calls).toEqual([
          [
            {
              TransactItems: [
                {
                  ConditionCheck: {
                    TableName: tableName,
                    Key: customerKey,
                    ConditionExpression:
                      "(attribute_not_exists(PK) OR #UpdatedAt = :wc1_UpdatedAt) AND (attribute_not_exists(PK) OR attribute_not_exists(#Tier))",
                    ExpressionAttributeNames: {
                      "#UpdatedAt": "UpdatedAt",
                      "#Tier": "Tier"
                    },
                    ExpressionAttributeValues: {
                      ":wc1_UpdatedAt": "2026-01-01T00:00:00.000Z"
                    },
                    ReturnValuesOnConditionCheckFailure: "ALL_OLD"
                  }
                }
              ]
            }
          ]
        ]);
      });

      it("ANDs onto an item already queued on the row, keeping its condition", async () => {
        expect.assertions(1);

        const builder = newBuilder();
        builder.addConditionCheck(
          {
            TableName: tableName,
            Key: customerKey,
            ConditionExpression: "attribute_exists(PK)"
          },
          customerMissingSpec
        );
        builder.addPin(customerRow, unchangedPin);

        await builder.executeTransaction();

        expect(mockedTransactWriteCommand.mock.calls).toEqual([
          [
            {
              TransactItems: [
                {
                  ConditionCheck: {
                    TableName: tableName,
                    Key: customerKey,
                    ConditionExpression:
                      "attribute_exists(PK) AND (attribute_not_exists(PK) OR #UpdatedAt = :wc1_UpdatedAt)",
                    ExpressionAttributeNames: { "#UpdatedAt": "UpdatedAt" },
                    ExpressionAttributeValues: {
                      ":wc1_UpdatedAt": "2026-01-01T00:00:00.000Z"
                    },
                    ReturnValuesOnConditionCheckFailure: "ALL_OLD"
                  }
                }
              ]
            }
          ]
        ]);
      });

      it("keeps a strict pin on the same attribute and value as a separate check, and adds the existence condition back", async () => {
        expect.assertions(1);

        const builder = newBuilder();
        builder.addPin(customerRow, unchangedPin);
        // The same pin again collapses into the first
        builder.addPin(customerRow, unchangedPin);
        builder.addPin(customerRow, {
          ...unchangedPin,
          allowMissingRow: undefined
        });

        await builder.executeTransaction();

        expect(mockedTransactWriteCommand.mock.calls).toEqual([
          [
            {
              TransactItems: [
                {
                  ConditionCheck: {
                    TableName: tableName,
                    Key: customerKey,
                    ConditionExpression:
                      "(attribute_not_exists(PK) OR #UpdatedAt = :wc1_UpdatedAt) AND attribute_exists(PK) AND (#UpdatedAt = :wc2_UpdatedAt)",
                    ExpressionAttributeNames: { "#UpdatedAt": "UpdatedAt" },
                    ExpressionAttributeValues: {
                      ":wc1_UpdatedAt": "2026-01-01T00:00:00.000Z",
                      ":wc2_UpdatedAt": "2026-01-01T00:00:00.000Z"
                    },
                    ReturnValuesOnConditionCheckFailure: "ALL_OLD"
                  }
                }
              ]
            }
          ]
        ]);
      });

      it("requires the row to exist for a guard merged after it, so the guard never passes on a missing row", async () => {
        expect.assertions(1);

        const builder = newBuilder();
        builder.addPin(customerRow, unchangedPin);
        builder.addGuard(customerRow, customerGuard);

        await builder.executeTransaction();

        expect(mockedTransactWriteCommand.mock.calls).toEqual([
          [
            {
              TransactItems: [
                {
                  ConditionCheck: {
                    TableName: tableName,
                    Key: customerKey,
                    ConditionExpression:
                      "(attribute_not_exists(PK) OR #UpdatedAt = :wc1_UpdatedAt) AND attribute_exists(PK) AND (attribute_not_exists(#Status))",
                    ExpressionAttributeNames: {
                      "#UpdatedAt": "UpdatedAt",
                      "#Status": "Status"
                    },
                    ExpressionAttributeValues: {
                      ":wc1_UpdatedAt": "2026-01-01T00:00:00.000Z"
                    },
                    ReturnValuesOnConditionCheckFailure: "ALL_OLD"
                  }
                }
              ]
            }
          ]
        ]);
      });

      it("keeps a guard's existence condition when merged after the guard", async () => {
        expect.assertions(1);

        const builder = newBuilder();
        builder.addGuard(customerRow, customerGuard);
        builder.addPin(customerRow, unchangedPin);

        await builder.executeTransaction();

        expect(mockedTransactWriteCommand.mock.calls).toEqual([
          [
            {
              TransactItems: [
                {
                  ConditionCheck: {
                    TableName: tableName,
                    Key: customerKey,
                    ConditionExpression:
                      "attribute_exists(PK) AND (attribute_not_exists(#Status)) AND (attribute_not_exists(PK) OR #UpdatedAt = :wc1_UpdatedAt)",
                    ExpressionAttributeNames: {
                      "#Status": "Status",
                      "#UpdatedAt": "UpdatedAt"
                    },
                    ExpressionAttributeValues: {
                      ":wc1_UpdatedAt": "2026-01-01T00:00:00.000Z"
                    },
                    ReturnValuesOnConditionCheckFailure: "ALL_OLD"
                  }
                }
              ]
            }
          ]
        ]);
      });

      it("reports a returned row whose value changed as the pin's concurrent change", async () => {
        expect.assertions(2);

        const builder = newBuilder();
        builder.addPin(customerRow, unchangedPin);
        cancelWith([
          {
            Code: "ConditionalCheckFailed",
            Item: marshall({
              ...customerKey,
              UpdatedAt: "2026-01-02T00:00:00.000Z"
            })
          }
        ]);

        const error = await executeAndCatch(builder);

        expect(error.errors).toEqual([
          new OptimisticLockError(
            `ConditionalCheckFailed: ${customerChanged}`,
            {
              entity: "Customer",
              id: "c1",
              write: { entity: "Order", id: "o1" },
              reason: "rowChanged"
            }
          )
        ]);
        expect(error.errors[0]).not.toBeInstanceOf(WriteConditionFailedError);
      });

      it("reports the concurrent change, not the consumer-condition error, when it and a guard on its row both fail", async () => {
        expect.assertions(2);

        const builder = newBuilder();
        builder.addPin(customerRow, unchangedPin);
        builder.addGuard(customerRow, customerGuard);
        cancelWith([
          {
            Code: "ConditionalCheckFailed",
            Item: marshall({
              ...customerKey,
              Status: "suspended",
              UpdatedAt: "2026-01-02T00:00:00.000Z"
            })
          }
        ]);

        const error = await executeAndCatch(builder);

        expect(error.errors).toEqual([
          new OptimisticLockError(
            `ConditionalCheckFailed: ${customerChanged}`,
            {
              entity: "Customer",
              id: "c1",
              write: { entity: "Order", id: "o1" },
              reason: "rowChanged"
            }
          )
        ]);
        expect(error.errors[0]).not.toBeInstanceOf(WriteConditionFailedError);
      });

      it("reports a guard on its row that fails on a missing row as the row's missing-row message", async () => {
        expect.assertions(1);

        const builder = newBuilder();
        builder.addPin(customerRow, unchangedPin);
        builder.addGuard(customerRow, customerGuard);
        cancelWith([{ Code: "ConditionalCheckFailed" }]);

        const error = await executeAndCatch(builder);

        expect(error.errors).toEqual([
          new ForeignKeyConstraintError(
            `ConditionalCheckFailed: ${customerNotFound}`,
            {
              entity: "Customer",
              id: "c1",
              write: { entity: "Order", id: "o1" }
            }
          )
        ]);
      });
    });

    it("throws rather than rebind a queued value placeholder to a different value", () => {
      expect.assertions(1);

      const builder = newBuilder();
      builder.addUpdate({
        TableName: tableName,
        Key: orderKey,
        UpdateExpression: "SET #Line = :Line1",
        ExpressionAttributeNames: { "#Line": "Line" },
        ExpressionAttributeValues: { ":Line1": "updated" }
      });

      expect(() => {
        builder.addGuard(
          {
            TableName: tableName,
            Key: orderKey,
            missingRowFailure: orderNotFoundSpec
          },
          {
            entity: "Order",
            id: "o1",
            guard: { kind: "self" },
            condition: {
              ConditionExpression: "#Line = :Line1",
              ExpressionAttributeNames: { "#Line": "Line" },
              ExpressionAttributeValues: { ":Line1": "original" }
            }
          }
        );
      }).toThrow(
        new Error(
          'Write condition merge would rebind \':Line1\' on the item for key {"PK":"Order#o1","SK":"Order"} to a different value'
        )
      );
    });

    it("throws rather than rebind a queued name placeholder to a different attribute", () => {
      expect.assertions(1);

      const builder = newBuilder();
      builder.addUpdate({
        TableName: tableName,
        Key: orderKey,
        UpdateExpression: "SET #Status = :Status",
        ExpressionAttributeNames: { "#Status": "Status" },
        ExpressionAttributeValues: { ":Status": "cancelled" }
      });

      expect(() => {
        builder.addGuard(
          {
            TableName: tableName,
            Key: orderKey,
            missingRowFailure: orderNotFoundSpec
          },
          {
            entity: "Order",
            id: "o1",
            guard: { kind: "self" },
            condition: {
              ConditionExpression: "#Status = :wc1_State1",
              ExpressionAttributeNames: { "#Status": "State" },
              ExpressionAttributeValues: { ":wc1_State1": "open" }
            }
          }
        );
      }).toThrow(
        new Error(
          'Write condition merge would rebind \'#Status\' on the item for key {"PK":"Order#o1","SK":"Order"} to a different value'
        )
      );
    });

    it("throws when a library item is queued onto a row holding a guard-only ConditionCheck", () => {
      expect.assertions(2);

      const builder = newBuilder();
      builder.addGuard(
        {
          TableName: tableName,
          Key: customerKey,
          missingRowFailure: customerMissingSpec
        },
        {
          entity: "Order",
          id: "o1",
          guard: { kind: "relationship", name: "customer" },
          condition: { ConditionExpression: "attribute_exists(PK)" }
        }
      );

      const expected = new Error(
        'Cannot queue a second operation on the item for key {"PK":"Customer#c1","SK":"Customer"}, which already holds a write condition check'
      );
      expect(() => {
        builder.addUpdate({
          TableName: tableName,
          Key: customerKey,
          UpdateExpression: "SET #Name = :Name",
          ExpressionAttributeNames: { "#Name": "Name" },
          ExpressionAttributeValues: { ":Name": "renamed" }
        });
      }).toThrow(expected);
      expect(() => {
        builder.addPut({
          TableName: tableName,
          Item: { ...customerKey, Name: "renamed" }
        });
      }).toThrow(expected);
    });

    it("throws when a guard names a pin row that holds no queued item", () => {
      expect.assertions(1);

      const builder = newBuilder();

      expect(() => {
        builder.addGuard(
          {
            TableName: tableName,
            Key: customerKey,
            missingRowFailure: customerMissingSpec
          },
          {
            entity: "Order",
            id: "o1",
            guard: { kind: "relationship", name: "customer" },
            condition: { ConditionExpression: "attribute_exists(PK)" },
            pinnedBy: { TableName: tableName, Key: orderKey }
          }
        );
      }).toThrow(
        new Error(
          'A write condition\'s pin must be queued before its guard: no item for key {"PK":"Order#o1","SK":"Order"}'
        )
      );
    });
  });

  describe("attributing a cancellation", () => {
    /**
     * Queues the canonical update of Order o1, the way Update does, with
     * the given pins and guards merged onto it
     */
    const queueOrderUpdate = (builder: TransactWriteBuilder): void => {
      builder.addUpdate(
        {
          TableName: tableName,
          Key: orderKey,
          UpdateExpression: "SET #Status = :Status",
          ConditionExpression: "attribute_exists(PK)",
          ExpressionAttributeNames: { "#Status": "Status" },
          ExpressionAttributeValues: { ":Status": "cancelled" }
        },
        orderNotFoundSpec
      );
    };

    const orderRow = {
      TableName: tableName,
      Key: orderKey,
      missingRowFailure: orderNotFoundSpec
    };
    const customerRow = {
      TableName: tableName,
      Key: customerKey,
      missingRowFailure: customerMissingSpec
    };

    const selfGuard: ConsumerGuard = {
      entity: "Order",
      id: "o1",
      guard: { kind: "self" },
      condition: {
        ConditionExpression: "#Status = :wc1_Status1",
        ExpressionAttributeNames: { "#Status": "Status" },
        ExpressionAttributeValues: { ":wc1_Status1": "pending" }
      }
    };

    const customerGuard: ConsumerGuard = {
      entity: "Order",
      id: "o1",
      guard: { kind: "relationship", name: "customer" },
      condition: {
        ConditionExpression: "#Status = :wc2_Status1",
        ExpressionAttributeNames: { "#Status": "Status" },
        ExpressionAttributeValues: { ":wc2_Status1": "active" }
      },
      pinnedBy: { TableName: tableName, Key: orderKey }
    };

    const customerPin = {
      attribute: "CustomerId",
      value: "c1",
      failure: orderMovedSpec
    };

    it("reports a guarded own row that no longer exists as not found", async () => {
      expect.assertions(3);

      const builder = newBuilder();
      queueOrderUpdate(builder);
      builder.addGuard(orderRow, selfGuard);
      cancelWith([{ Code: "ConditionalCheckFailed" }]);

      const error = await executeAndCatch(builder);

      expect(error).toBeInstanceOf(TransactionWriteFailedError);
      expect(error.errors).toEqual([
        new EntityNotFoundError(`ConditionalCheckFailed: ${orderNotFound}`, {
          entity: "Order",
          id: "o1"
        })
      ]);
      expect(error.errors[0]).not.toBeInstanceOf(WriteConditionFailedError);
    });

    it("reports a guarded related row that does not exist as a referential-integrity failure", async () => {
      expect.assertions(2);

      const builder = newBuilder();
      queueOrderUpdate(builder);
      builder.addGuard(customerRow, {
        ...customerGuard,
        pinnedBy: undefined
      });
      cancelWith([{ Code: "None" }, { Code: "ConditionalCheckFailed" }]);

      const error = await executeAndCatch(builder);

      expect(error.errors).toEqual([
        new ForeignKeyConstraintError(
          `ConditionalCheckFailed: ${customerNotFound}`,
          { entity: "Customer", id: "c1", write: { entity: "Order", id: "o1" } }
        )
      ]);
      expect(error.errors[0]).not.toBeInstanceOf(WriteConditionFailedError);
    });

    it("reports a failed foreign-key pin as a concurrent change, not the consumer-condition error", async () => {
      expect.assertions(2);

      const builder = newBuilder();
      queueOrderUpdate(builder);
      builder.addPin(orderRow, customerPin);
      builder.addGuard(orderRow, selfGuard);
      cancelWith([
        {
          Code: "ConditionalCheckFailed",
          Item: marshall({ ...orderKey, Status: "pending", CustomerId: "c2" })
        }
      ]);

      const error = await executeAndCatch(builder);

      expect(error.errors).toEqual([
        new OptimisticLockError(`ConditionalCheckFailed: ${orderMoved}`, {
          entity: "Order",
          id: "o1",
          reason: "rowChanged"
        })
      ]);
      expect(error.errors[0]).not.toBeInstanceOf(WriteConditionFailedError);
    });

    it("reports a failed absence pin as a concurrent change when the attribute was set", async () => {
      expect.assertions(2);

      const builder = newBuilder();
      queueOrderUpdate(builder);
      builder.addPin(orderRow, {
        attribute: "CustomerId",
        failure: orderMovedSpec
      });
      cancelWith([
        {
          Code: "ConditionalCheckFailed",
          Item: marshall({ ...orderKey, Status: "pending", CustomerId: "c2" })
        }
      ]);

      const error = await executeAndCatch(builder);

      expect(error.errors).toEqual([
        new OptimisticLockError(`ConditionalCheckFailed: ${orderMoved}`, {
          entity: "Order",
          id: "o1",
          reason: "rowChanged"
        })
      ]);
      expect(error.errors[0]).not.toBeInstanceOf(WriteConditionFailedError);
    });

    it("reports a failed membership pin as a not-related failure naming the relationship and id", async () => {
      expect.assertions(2);

      const builder = newBuilder();
      const childRow = {
        TableName: tableName,
        Key: otherOrderKey,
        missingRowFailure: orderNotRelatedSpec
      };
      builder.addPin(childRow, {
        attribute: "CustomerId",
        value: "c1",
        failure: orderNotRelatedSpec
      });
      builder.addGuard(childRow, {
        entity: "Customer",
        id: "c1",
        guard: { kind: "relationship", name: "orders", id: "o2" },
        condition: {
          ConditionExpression: "#Status = :wc2_Status1",
          ExpressionAttributeNames: { "#Status": "Status" },
          ExpressionAttributeValues: { ":wc2_Status1": "pending" }
        }
      });
      cancelWith([
        {
          Code: "ConditionalCheckFailed",
          Item: marshall({
            ...otherOrderKey,
            Status: "pending",
            CustomerId: "c9"
          })
        }
      ]);

      const error = await executeAndCatch(builder);

      expect(error.errors).toEqual([
        new RelationshipConstraintError(
          `ConditionalCheckFailed: ${orderNotRelated}`,
          { entity: "Order", id: "o2", write: { entity: "Customer", id: "c1" } }
        )
      ]);
      expect(error.errors[0]).not.toBeInstanceOf(WriteConditionFailedError);
    });

    it("reports a failed guard whose pins hold as a WriteConditionFailedError naming the guard", async () => {
      expect.assertions(6);

      const builder = newBuilder();
      queueOrderUpdate(builder);
      builder.addPin(orderRow, customerPin);
      builder.addGuard(orderRow, selfGuard);
      cancelWith([
        {
          Code: "ConditionalCheckFailed",
          Item: marshall({ ...orderKey, Status: "shipped", CustomerId: "c1" })
        }
      ]);

      const error = await executeAndCatch(builder);

      expect(error).toBeInstanceOf(TransactionWriteFailedError);
      expect(error.errors).toHaveLength(1);
      const [failure] = error.errors;
      expect(failure).toBeInstanceOf(WriteConditionFailedError);
      expect(failure.message).toEqual(
        "ConditionalCheckFailed: Write condition failed on Order with ID 'o1': its own row"
      );
      expect(failure.code).toEqual("WriteConditionFailedError");
      expect({
        entity: failure.entity,
        id: failure.id,
        guards: failure.guards
      }).toEqual({ entity: "Order", id: "o1", guards: [{ kind: "self" }] });
    });

    it("names every consumer guard on a failed row", async () => {
      expect.assertions(3);

      const builder = newBuilder();
      builder.addGuard(customerRow, {
        ...customerGuard,
        pinnedBy: undefined
      });
      builder.addGuard(customerRow, {
        entity: "Order",
        id: "o1",
        guard: { kind: "foreignKey", name: "billingCustomerId" },
        condition: {
          ConditionExpression: "#Tier = :wc3_Tier1",
          ExpressionAttributeNames: { "#Tier": "Tier" },
          ExpressionAttributeValues: { ":wc3_Tier1": "gold" }
        }
      });
      cancelWith([
        {
          Code: "ConditionalCheckFailed",
          Item: marshall({ ...customerKey, Status: "active", Tier: "silver" })
        }
      ]);

      const error = await executeAndCatch(builder);

      const [failure] = error.errors;
      expect(failure).toBeInstanceOf(WriteConditionFailedError);
      expect(failure.message).toEqual(
        "ConditionalCheckFailed: Write condition failed on Order with ID 'o1': relationship 'customer', foreign key 'billingCustomerId'"
      );
      expect(failure.guards).toEqual([
        { kind: "relationship", name: "customer" },
        { kind: "foreignKey", name: "billingCustomerId" }
      ]);
    });

    it("reads the raw returned row but never logs it or keeps it on the error", async () => {
      expect.assertions(5);

      const logSpy = vi.spyOn(Logger, "log");
      const errorSpy = vi.spyOn(Logger, "error");
      const vector = [0.918273645, 0.192837465, 0.564738291];

      const builder = newBuilder();
      queueOrderUpdate(builder);
      builder.addPin(orderRow, customerPin);
      builder.addGuard(orderRow, selfGuard);
      cancelWith([
        {
          Code: "ConditionalCheckFailed",
          Item: marshall({
            ...orderKey,
            Status: "shipped",
            CustomerId: "c1",
            __dyna_vector: vector
          })
        }
      ]);

      const error = await executeAndCatch(builder);

      // The pin held, which is only knowable from the unmarshalled row
      expect(error.errors[0]).toBeInstanceOf(WriteConditionFailedError);
      expect(error.cause).toBeInstanceOf(TransactionCanceledException);
      expect(error.cause.CancellationReasons).toEqual([
        { Code: "ConditionalCheckFailed" }
      ]);
      const logged = JSON.stringify([logSpy.mock.calls, errorSpy.mock.calls]);
      expect(logged).not.toContain("918273645");
      expect(JSON.stringify(error.errors)).not.toContain("918273645");
    });

    it("reports a pin-only own row whose pin fails as a concurrent change, not as not found", async () => {
      expect.assertions(2);

      const builder = newBuilder();
      queueOrderUpdate(builder);
      builder.addPin(orderRow, customerPin);
      cancelWith([
        {
          Code: "ConditionalCheckFailed",
          Item: marshall({ ...orderKey, Status: "pending" })
        }
      ]);

      const error = await executeAndCatch(builder);

      expect(error.errors).toEqual([
        new OptimisticLockError(`ConditionalCheckFailed: ${orderMoved}`, {
          entity: "Order",
          id: "o1",
          reason: "rowChanged"
        })
      ]);
      expect(error.errors[0]).not.toBeInstanceOf(WriteConditionFailedError);
    });

    it("reports a pin-only row whose pins hold with its library message", async () => {
      expect.assertions(1);

      const builder = newBuilder();
      queueOrderUpdate(builder);
      builder.addPin(orderRow, customerPin);
      cancelWith([
        {
          Code: "ConditionalCheckFailed",
          Item: marshall({ ...orderKey, Status: "pending", CustomerId: "c1" })
        }
      ]);

      const error = await executeAndCatch(builder);

      expect(error.errors).toEqual([
        new EntityNotFoundError(`ConditionalCheckFailed: ${orderNotFound}`, {
          entity: "Order",
          id: "o1"
        })
      ]);
    });

    it("reports only the concurrent change when the foreign-key pin and the parent guard both fail", async () => {
      expect.assertions(1);

      const builder = newBuilder();
      queueOrderUpdate(builder);
      builder.addPin(orderRow, customerPin);
      builder.addGuard(customerRow, customerGuard);
      cancelWith([
        {
          Code: "ConditionalCheckFailed",
          Item: marshall({ ...orderKey, Status: "pending", CustomerId: "c2" })
        },
        {
          Code: "ConditionalCheckFailed",
          Item: marshall({ ...customerKey, Status: "suspended" })
        }
      ]);

      const error = await executeAndCatch(builder);

      expect(error.errors).toEqual([
        new OptimisticLockError(`ConditionalCheckFailed: ${orderMoved}`, {
          entity: "Order",
          id: "o1",
          reason: "rowChanged"
        })
      ]);
    });

    it("still reports a parent guard when its pin row failed only on a consumer guard", async () => {
      expect.assertions(3);

      const builder = newBuilder();
      queueOrderUpdate(builder);
      builder.addPin(orderRow, customerPin);
      builder.addGuard(orderRow, selfGuard);
      builder.addGuard(customerRow, customerGuard);
      cancelWith([
        {
          Code: "ConditionalCheckFailed",
          Item: marshall({ ...orderKey, Status: "shipped", CustomerId: "c1" })
        },
        {
          Code: "ConditionalCheckFailed",
          Item: marshall({ ...customerKey, Status: "suspended" })
        }
      ]);

      const error = await executeAndCatch(builder);

      expect(error.errors).toHaveLength(2);
      expect(
        error.errors.map((e: WriteConditionFailedError) => e.guards)
      ).toEqual([
        [{ kind: "self" }],
        [{ kind: "relationship", name: "customer" }]
      ]);
      expect(
        error.errors.every(
          (e: unknown) => e instanceof WriteConditionFailedError
        )
      ).toBe(true);
    });

    it("reports only the not-related failure when a join link is missing and the partner guard fails", async () => {
      expect.assertions(1);

      const builder = newBuilder();
      builder.addDelete({ TableName: tableName, Key: linkKey });
      const linkRow = {
        TableName: tableName,
        Key: linkKey,
        missingRowFailure: courseNotLinkedSpec
      };
      builder.addPin(linkRow, {
        attribute: "Id",
        value: "co1",
        failure: courseNotLinkedSpec
      });
      builder.addGuard(
        {
          TableName: tableName,
          Key: courseKey,
          missingRowFailure: courseMissingSpec
        },
        {
          entity: "Student",
          id: "st1",
          guard: { kind: "relationship", name: "courses", id: "co1" },
          condition: {
            ConditionExpression: "#Status = :wc2_Status1",
            ExpressionAttributeNames: { "#Status": "Status" },
            ExpressionAttributeValues: { ":wc2_Status1": "open" }
          },
          pinnedBy: { TableName: tableName, Key: linkKey }
        }
      );
      cancelWith([
        { Code: "ConditionalCheckFailed" },
        {
          Code: "ConditionalCheckFailed",
          Item: marshall({ ...courseKey, Status: "closed" })
        }
      ]);

      const error = await executeAndCatch(builder);

      expect(error.errors).toEqual([
        new RelationshipConstraintError(
          `ConditionalCheckFailed: ${courseNotLinked}`,
          {
            entity: "Course",
            id: "co1",
            write: { entity: "Student", id: "st1" }
          }
        )
      ]);
    });

    it("passes a cancellation without a failed condition through unchanged", async () => {
      expect.assertions(1);

      const builder = newBuilder();
      queueOrderUpdate(builder);
      builder.addGuard(orderRow, selfGuard);
      const conflict = new TransactionCanceledException({
        message: "MockMessage",
        CancellationReasons: [{ Code: "TransactionConflict" }],
        $metadata: {}
      });
      mockSend.mockRejectedValueOnce(conflict);

      const error = await executeAndCatch(builder);

      expect(error).toBe(conflict);
    });

    it("keeps today's messages and commands for items without a guard or pin", async () => {
      expect.assertions(3);

      const builder = newBuilder();
      queueOrderUpdate(builder);
      builder.addConditionCheck(
        {
          TableName: tableName,
          Key: storeKey,
          ConditionExpression: "attribute_exists(PK)"
        },
        storeMissingSpec
      );
      builder.addDelete({ TableName: tableName, Key: otherOrderKey });
      builder.addGuard(customerRow, { ...customerGuard, pinnedBy: undefined });
      cancelWith([
        { Code: "ConditionalCheckFailed" },
        { Code: "ConditionalCheckFailed" },
        {
          Code: "ConditionalCheckFailed",
          Message: "The conditional request failed"
        },
        { Code: "None" }
      ]);

      const error = await executeAndCatch(builder);

      expect(error.errors).toEqual([
        new EntityNotFoundError(`ConditionalCheckFailed: ${orderNotFound}`, {
          entity: "Order",
          id: "o1"
        }),
        new ForeignKeyConstraintError(
          "ConditionalCheckFailed: Store with ID 's1' does not exist",
          { entity: "Store", id: "s1", write: { entity: "Order", id: "o1" } }
        ),
        new ConditionalCheckFailedError(
          "ConditionalCheckFailed: The conditional request failed"
        )
      ]);
      expect(
        error.errors.some(
          (e: unknown) => e instanceof WriteConditionFailedError
        )
      ).toBe(false);
      expect(mockedTransactWriteCommand.mock.calls).toEqual([
        [
          {
            TransactItems: [
              {
                Update: {
                  TableName: tableName,
                  Key: orderKey,
                  UpdateExpression: "SET #Status = :Status",
                  ConditionExpression: "attribute_exists(PK)",
                  ExpressionAttributeNames: { "#Status": "Status" },
                  ExpressionAttributeValues: { ":Status": "cancelled" }
                }
              },
              {
                ConditionCheck: {
                  TableName: tableName,
                  Key: storeKey,
                  ConditionExpression: "attribute_exists(PK)"
                }
              },
              { Delete: { TableName: tableName, Key: otherOrderKey } },
              {
                ConditionCheck: {
                  TableName: tableName,
                  Key: customerKey,
                  ConditionExpression:
                    "attribute_exists(PK) AND (#Status = :wc2_Status1)",
                  ExpressionAttributeNames: { "#Status": "Status" },
                  ExpressionAttributeValues: { ":wc2_Status1": "active" },
                  ReturnValuesOnConditionCheckFailure: "ALL_OLD"
                }
              }
            ]
          }
        ]
      ]);
    });

    it("reports an overridden message for a queued update", async () => {
      expect.assertions(1);

      const builder = newBuilder();
      const update = {
        TableName: tableName,
        Key: orderKey,
        UpdateExpression: "SET #Status = :Status",
        ConditionExpression: "attribute_exists(PK)",
        ExpressionAttributeNames: { "#Status": "Status" },
        ExpressionAttributeValues: { ":Status": "cancelled" }
      };
      builder.addUpdate(update, orderNotFoundSpec);
      builder.overrideConditionFailure(update, {
        kind: "searchableValue",
        entity: "Order",
        id: "o1",
        message: "searchable value changed"
      });
      cancelWith([{ Code: "ConditionalCheckFailed" }]);

      const error = await executeAndCatch(builder);

      expect(error.errors).toEqual([
        new EntityNotFoundError(
          "ConditionalCheckFailed: searchable value changed",
          { entity: "Order", id: "o1" }
        )
      ]);
    });
  });

  describe("combining writes through per-write views", () => {
    const orderUpdate = { index: 0, label: "Order.update" };
    const cartUpdate = { index: 1, label: "Cart.update" };

    const newCombinedBuilder = (): TransactWriteBuilder =>
      new TransactWriteBuilder(
        new DynamoClient({ send: async command => await mockSend(command) }),
        { keyAttributes: ["PK", "SK"] }
      );

    const customerRow = {
      TableName: tableName,
      Key: customerKey,
      missingRowFailure: customerMissingSpec
    };

    const customerExists = {
      TableName: tableName,
      Key: customerKey,
      ConditionExpression: "attribute_exists(PK)"
    };

    const cartCustomerMissingSpec: CheckFailureSpec = {
      ...customerMissingSpec,
      write: { entity: "Cart", id: "ca1" }
    };
    const cartCustomerRow = {
      TableName: tableName,
      Key: customerKey,
      missingRowFailure: cartCustomerMissingSpec
    };
    const customerChanged = "Customer with ID 'c1' was changed";
    const customerChangedByOrderSpec: CheckFailureSpec = {
      kind: "optimisticLock",
      reason: "rowChanged",
      entity: "Customer",
      id: "c1",
      write: { entity: "Order", id: "o1" },
      message: customerChanged
    };
    const customerChangedByCartSpec: CheckFailureSpec = {
      ...customerChangedByOrderSpec,
      write: { entity: "Cart", id: "ca1" }
    };

    /**
     * A guard on the Customer row, as the write it belongs to compiles it
     */
    const customerGuard = (
      entity: string,
      id: string,
      prefix: string
    ): ConsumerGuard => ({
      entity,
      id,
      guard: { kind: "relationship", name: "customer" },
      condition: {
        ConditionExpression: `#Status = :${prefix}Status1`,
        ExpressionAttributeNames: { "#Status": "Status" },
        ExpressionAttributeValues: { [`:${prefix}Status1`]: "active" }
      }
    });

    const customerUpdate = {
      TableName: tableName,
      Key: customerKey,
      UpdateExpression: "SET #Name = :Name",
      ConditionExpression: "attribute_exists(PK)",
      ExpressionAttributeNames: { "#Name": "Name" },
      ExpressionAttributeValues: { ":Name": "Bob" }
    };

    const overlap = new ValidationError(
      `The writes at index 0 (Order.update) and index 1 (Cart.update) both touch the row with key {"PK":"Customer#c1","SK":"Customer"}, which at least one of them writes. A row one write in a transaction writes cannot be touched by another: commit them in separate transactions`
    );

    it("shares one placeholder counter across views", () => {
      expect.assertions(1);

      const builder = newCombinedBuilder();

      expect([
        builder.forWrite(orderUpdate).nextPlaceholderPrefix(),
        builder.forWrite(cartUpdate).nextPlaceholderPrefix(),
        builder.nextPlaceholderPrefix()
      ]).toEqual(["wc1_", "wc2_", "wc3_"]);
    });

    it("sends two writes' existence checks on one row as one ConditionCheck", async () => {
      expect.assertions(1);

      const builder = newCombinedBuilder();
      builder
        .forWrite(orderUpdate)
        .addConditionCheck(customerExists, customerMissingSpec);
      builder
        .forWrite(cartUpdate)
        .addConditionCheck(customerExists, cartCustomerMissingSpec);
      await builder.executeTransaction();

      expect(mockedTransactWriteCommand.mock.calls).toEqual([
        [{ TransactItems: [{ ConditionCheck: customerExists }] }]
      ]);
    });

    it("reports a missing row two writes' existence checks share once", async () => {
      expect.assertions(1);

      const builder = newCombinedBuilder();
      builder
        .forWrite(orderUpdate)
        .addConditionCheck(customerExists, customerMissingSpec);
      builder
        .forWrite(cartUpdate)
        .addConditionCheck(customerExists, cartCustomerMissingSpec);
      cancelWith([{ Code: "ConditionalCheckFailed" }]);

      const error = await executeAndCatch(builder);

      expect(error).toEqual(
        new TransactionWriteFailedError(
          [
            new ForeignKeyConstraintError(
              `ConditionalCheckFailed: ${customerNotFound}`,
              {
                entity: "Customer",
                id: "c1",
                write: { entity: "Order", id: "o1" },
                transactWrites: [orderUpdate, cartUpdate]
              }
            )
          ],
          "Failed Conditional Checks"
        )
      );
    });

    it("merges two writes' guards on one row into one ConditionCheck", async () => {
      expect.assertions(1);

      const builder = newCombinedBuilder();
      const order = builder.forWrite(orderUpdate);
      const cart = builder.forWrite(cartUpdate);
      order.addGuard(customerRow, customerGuard("Order", "o1", "wc1_"));
      cart.addGuard(cartCustomerRow, customerGuard("Cart", "ca1", "wc2_"));
      await builder.executeTransaction();

      expect(mockedTransactWriteCommand.mock.calls).toEqual([
        [
          {
            TransactItems: [
              {
                ConditionCheck: {
                  TableName: tableName,
                  Key: customerKey,
                  ConditionExpression:
                    "attribute_exists(PK) AND (#Status = :wc1_Status1) AND (#Status = :wc2_Status1)",
                  ExpressionAttributeNames: { "#Status": "Status" },
                  ExpressionAttributeValues: {
                    ":wc1_Status1": "active",
                    ":wc2_Status1": "active"
                  },
                  ReturnValuesOnConditionCheckFailure: "ALL_OLD"
                }
              }
            ]
          }
        ]
      ]);
    });

    it("merges an existence check onto another write's guard-only check, keeping one existence clause", async () => {
      expect.assertions(1);

      const builder = newCombinedBuilder();
      builder
        .forWrite(orderUpdate)
        .addGuard(customerRow, customerGuard("Order", "o1", "wc1_"));
      builder
        .forWrite(cartUpdate)
        .addConditionCheck(customerExists, cartCustomerMissingSpec);
      await builder.executeTransaction();

      expect(mockedTransactWriteCommand.mock.calls).toEqual([
        [
          {
            TransactItems: [
              {
                ConditionCheck: {
                  TableName: tableName,
                  Key: customerKey,
                  ConditionExpression:
                    "attribute_exists(PK) AND (#Status = :wc1_Status1)",
                  ExpressionAttributeNames: { "#Status": "Status" },
                  ExpressionAttributeValues: { ":wc1_Status1": "active" },
                  ReturnValuesOnConditionCheckFailure: "ALL_OLD"
                }
              }
            ]
          }
        ]
      ]);
    });

    it("requires the row again when an existence check lands on another write's check that allowed it to be missing", async () => {
      expect.assertions(1);

      const builder = newCombinedBuilder();
      builder.forWrite(orderUpdate).addPin(customerRow, {
        attribute: "UpdatedAt",
        value: "2026-01-01T00:00:00.000Z",
        allowMissingRow: true,
        failure: customerChangedByOrderSpec
      });
      builder
        .forWrite(cartUpdate)
        .addConditionCheck(customerExists, cartCustomerMissingSpec);
      await builder.executeTransaction();

      expect(mockedTransactWriteCommand.mock.calls).toEqual([
        [
          {
            TransactItems: [
              {
                ConditionCheck: {
                  TableName: tableName,
                  Key: customerKey,
                  ConditionExpression:
                    "(attribute_not_exists(PK) OR #UpdatedAt = :wc1_UpdatedAt) AND attribute_exists(PK)",
                  ExpressionAttributeNames: { "#UpdatedAt": "UpdatedAt" },
                  ExpressionAttributeValues: {
                    ":wc1_UpdatedAt": "2026-01-01T00:00:00.000Z"
                  },
                  ReturnValuesOnConditionCheckFailure: "ALL_OLD"
                }
              }
            ]
          }
        ]
      ]);
    });

    describe("rejecting a row one write writes and another touches", () => {
      it.each([
        [
          "an existence check onto another write's Update",
          (order: TransactWriteBuilder, cart: TransactWriteBuilder): void => {
            order.addUpdate(customerUpdate, customerMissingSpec);
            cart.addConditionCheck(customerExists, cartCustomerMissingSpec);
          }
        ],
        [
          "an Update onto another write's existence check",
          (order: TransactWriteBuilder, cart: TransactWriteBuilder): void => {
            order.addConditionCheck(customerExists, customerMissingSpec);
            cart.addUpdate(customerUpdate, cartCustomerMissingSpec);
          }
        ],
        [
          "a Delete onto another write's guard-only check",
          (order: TransactWriteBuilder, cart: TransactWriteBuilder): void => {
            order.addGuard(customerRow, customerGuard("Order", "o1", "wc1_"));
            cart.addDelete({ TableName: tableName, Key: customerKey });
          }
        ],
        [
          "a Put onto another write's Put",
          (order: TransactWriteBuilder, cart: TransactWriteBuilder): void => {
            order.addPut({
              TableName: tableName,
              Item: { ...customerKey, Name: "Bob" }
            });
            cart.addPut({
              TableName: tableName,
              Item: { ...customerKey, Name: "Ann" }
            });
          }
        ],
        [
          "a pin onto another write's Update",
          (order: TransactWriteBuilder, cart: TransactWriteBuilder): void => {
            order.addUpdate(customerUpdate, customerMissingSpec);
            cart.addPin(cartCustomerRow, {
              attribute: "UpdatedAt",
              value: "2026-01-01T00:00:00.000Z",
              failure: customerChangedByCartSpec
            });
          }
        ],
        [
          "a guard onto another write's Update",
          (order: TransactWriteBuilder, cart: TransactWriteBuilder): void => {
            order.addUpdate(customerUpdate, customerMissingSpec);
            cart.addGuard(
              cartCustomerRow,
              customerGuard("Cart", "ca1", "wc1_")
            );
          }
        ],
        [
          "a pin identical to one another write placed on its own Update",
          (order: TransactWriteBuilder, cart: TransactWriteBuilder): void => {
            const pin = {
              attribute: "UpdatedAt",
              value: "2026-01-01T00:00:00.000Z",
              failure: customerChangedByOrderSpec
            };
            // A copy: merging the pin onto the Update extends its condition
            order.addUpdate({ ...customerUpdate }, customerMissingSpec);
            order.addPin(customerRow, pin);
            // Not added again, as an identical pin checks nothing new, but
            // still rejected: the row is one the other write writes
            cart.addPin(cartCustomerRow, pin);
          }
        ]
      ])("throws for %s, naming both writes and the row", (_label, queue) => {
        expect.assertions(2);

        const builder = newCombinedBuilder();

        expect(() => {
          queue(builder.forWrite(orderUpdate), builder.forWrite(cartUpdate));
        }).toThrow(overlap);
        expect(mockSend).not.toHaveBeenCalled();
      });

      it("names the earlier write first when the later one queued first", () => {
        expect.assertions(1);

        const builder = newCombinedBuilder();
        builder.forWrite(cartUpdate).addUpdate(customerUpdate);

        expect(() => {
          builder
            .forWrite(orderUpdate)
            .addConditionCheck(customerExists, customerMissingSpec);
        }).toThrow(overlap);
      });

      it("lets one write check a row it writes, as a standalone write does", async () => {
        expect.assertions(1);

        const builder = newCombinedBuilder();
        const order = builder.forWrite(orderUpdate);
        order.addUpdate(customerUpdate, customerMissingSpec);
        order.addPin(customerRow, {
          attribute: "UpdatedAt",
          value: "2026-01-01T00:00:00.000Z",
          failure: customerChangedByOrderSpec
        });
        await builder.executeTransaction();

        expect(mockedTransactWriteCommand.mock.calls).toEqual([
          [
            {
              TransactItems: [
                {
                  Update: {
                    ...customerUpdate,
                    ConditionExpression:
                      "attribute_exists(PK) AND (#UpdatedAt = :wc1_UpdatedAt)",
                    ExpressionAttributeNames: {
                      "#Name": "Name",
                      "#UpdatedAt": "UpdatedAt"
                    },
                    ExpressionAttributeValues: {
                      ":Name": "Bob",
                      ":wc1_UpdatedAt": "2026-01-01T00:00:00.000Z"
                    },
                    ReturnValuesOnConditionCheckFailure: "ALL_OLD"
                  }
                }
              ]
            }
          ]
        ]);
      });
    });

    describe("attributing a cancellation on a merged row", () => {
      /**
       * Guards the Customer row from both writes
       */
      const guardFromBoth = (): TransactWriteBuilder => {
        const builder = newCombinedBuilder();
        builder
          .forWrite(orderUpdate)
          .addGuard(customerRow, customerGuard("Order", "o1", "wc1_"));
        builder
          .forWrite(cartUpdate)
          .addGuard(cartCustomerRow, customerGuard("Cart", "ca1", "wc2_"));
        return builder;
      };

      const guardError = (
        entity: string,
        id: string,
        write: { index: number; label: string }
      ): WriteConditionFailedError =>
        new WriteConditionFailedError(
          `ConditionalCheckFailed: Write condition failed on ${entity} with ID '${id}': relationship 'customer'`,
          {
            entity,
            id,
            guards: [{ kind: "relationship", name: "customer" }],
            transactWrites: [write]
          }
        );

      it("reports one WriteConditionFailedError for each write guarding the row", async () => {
        expect.assertions(1);

        const builder = guardFromBoth();
        // Only the Cart's guard could be false here, but DynamoDB reports the
        // row, not which guard failed
        cancelWith([
          {
            Code: "ConditionalCheckFailed",
            Item: marshall({ ...customerKey, Status: "inactive" })
          }
        ]);

        const error = await executeAndCatch(builder);

        expect(error).toEqual(
          new TransactionWriteFailedError(
            [
              guardError("Order", "o1", orderUpdate),
              guardError("Cart", "ca1", cartUpdate)
            ],
            "Failed Conditional Checks"
          )
        );
      });

      it("reports a failed library pin on the row instead of either write's guard", async () => {
        expect.assertions(1);

        const builder = guardFromBoth();
        builder.forWrite(orderUpdate).addPin(customerRow, {
          attribute: "UpdatedAt",
          value: "2026-01-01T00:00:00.000Z",
          failure: customerChangedByOrderSpec
        });
        cancelWith([
          {
            Code: "ConditionalCheckFailed",
            Item: marshall({
              ...customerKey,
              Status: "inactive",
              UpdatedAt: "2026-01-02T00:00:00.000Z"
            })
          }
        ]);

        const error = await executeAndCatch(builder);

        expect(error).toEqual(
          new TransactionWriteFailedError(
            [
              new OptimisticLockError(
                `ConditionalCheckFailed: ${customerChanged}`,
                {
                  entity: "Customer",
                  id: "c1",
                  write: { entity: "Order", id: "o1" },
                  reason: "rowChanged",
                  transactWrites: [orderUpdate, cartUpdate]
                }
              )
            ],
            "Failed Conditional Checks"
          )
        );
      });

      it("reports a missing merged row once", async () => {
        expect.assertions(1);

        const builder = guardFromBoth();
        cancelWith([{ Code: "ConditionalCheckFailed" }]);

        const error = await executeAndCatch(builder);

        expect(error).toEqual(
          new TransactionWriteFailedError(
            [
              new ForeignKeyConstraintError(
                `ConditionalCheckFailed: ${customerNotFound}`,
                {
                  entity: "Customer",
                  id: "c1",
                  write: { entity: "Order", id: "o1" },
                  transactWrites: [orderUpdate, cartUpdate]
                }
              )
            ],
            "Failed Conditional Checks"
          )
        );
      });
    });
  });

  describe("reporting failure specs", () => {
    const logoTaken = "Store with id: s1 already has an associated Logo";
    const logoLinkSpec: CheckFailureSpec = {
      kind: "hasOneLink",
      entity: "Store",
      id: "s1",
      write: { entity: "Logo", id: "l1" },
      childId: "l1",
      childIdAttribute: "Id",
      ownLink: "uniqueConstraint",
      message: logoTaken
    };
    const searchableChanged =
      "Order with ID 'o1' does not exist or its searchable value was changed by a concurrent write — retry the update";
    const searchableSpec: CheckFailureSpec = {
      kind: "searchableValue",
      entity: "Order",
      id: "o1",
      message: searchableChanged
    };

    const orderUpdateItem = {
      TableName: tableName,
      Key: orderKey,
      UpdateExpression: "SET #Status = :Status",
      ConditionExpression: "attribute_exists(PK)",
      ExpressionAttributeNames: { "#Status": "Status" },
      ExpressionAttributeValues: { ":Status": "cancelled" }
    };
    const orderRow = {
      TableName: tableName,
      Key: orderKey,
      missingRowFailure: orderNotFoundSpec
    };
    const customerRow = {
      TableName: tableName,
      Key: customerKey,
      missingRowFailure: customerMissingSpec
    };
    const logoLinkPut = {
      TableName: tableName,
      Item: { PK: "Store#s1", SK: "Logo", Id: "l1" },
      ConditionExpression: "attribute_not_exists(PK)",
      ReturnValuesOnConditionCheckFailure: "ALL_OLD" as const
    };

    it("reports a plain item's spec as its class, naming the checked row", async () => {
      expect.assertions(2);

      const builder = newBuilder();
      builder.addPut(
        {
          TableName: tableName,
          Item: { ...orderKey, Id: "o1" },
          ConditionExpression: "attribute_not_exists(PK)"
        },
        {
          kind: "uniqueConstraint",
          entity: "Order",
          id: "o1",
          message: "Order with id: o1 already exists"
        }
      );
      cancelWith([{ Code: "ConditionalCheckFailed" }]);

      const error = await executeAndCatch(builder);

      expect(error).toEqual(
        new TransactionWriteFailedError(
          [
            new UniqueConstraintError(
              "ConditionalCheckFailed: Order with id: o1 already exists",
              { entity: "Order", id: "o1" }
            )
          ],
          "Failed Conditional Checks"
        )
      );
      expect(Object.hasOwn(error.errors[0], "transactWrites")).toBe(false);
    });

    it("reports a guarded own row that returned nothing as its missing-row spec", async () => {
      expect.assertions(1);

      const builder = newBuilder();
      builder.addUpdate(orderUpdateItem, orderNotFoundSpec);
      builder.addPin(orderRow, {
        attribute: "UpdatedAt",
        value: "2026-01-01T00:00:00.000Z",
        failure: orderMovedSpec
      });
      cancelWith([{ Code: "ConditionalCheckFailed" }]);

      const error = await executeAndCatch(builder);

      expect(error.errors).toEqual([
        new EntityNotFoundError(`ConditionalCheckFailed: ${orderNotFound}`, {
          entity: "Order",
          id: "o1"
        })
      ]);
    });

    it("reports a guarded referenced row that returned nothing as a foreign-key failure naming the write", async () => {
      expect.assertions(1);

      const builder = newBuilder();
      builder.addUpdate(orderUpdateItem, orderNotFoundSpec);
      builder.addPin(customerRow, {
        attribute: "UpdatedAt",
        value: "2026-01-01T00:00:00.000Z",
        failure: orderMovedSpec
      });
      cancelWith([{ Code: "None" }, { Code: "ConditionalCheckFailed" }]);

      const error = await executeAndCatch(builder);

      expect(error.errors).toEqual([
        new ForeignKeyConstraintError(
          `ConditionalCheckFailed: ${customerNotFound}`,
          {
            entity: "Customer",
            id: "c1",
            write: { entity: "Order", id: "o1" }
          }
        )
      ]);
    });

    it("reports a returned row that breaks a pin as that pin's optimistic lock", async () => {
      expect.assertions(1);

      const builder = newBuilder();
      builder.addUpdate(orderUpdateItem, orderNotFoundSpec);
      builder.addPin(orderRow, {
        attribute: "UpdatedAt",
        value: "2026-01-01T00:00:00.000Z",
        failure: orderMovedSpec
      });
      cancelWith([
        {
          Code: "ConditionalCheckFailed",
          Item: marshall({ ...orderKey, UpdatedAt: "2026-01-02T00:00:00.000Z" })
        }
      ]);

      const error = await executeAndCatch(builder);

      expect(error.errors).toEqual([
        new OptimisticLockError(`ConditionalCheckFailed: ${orderMoved}`, {
          entity: "Order",
          id: "o1",
          reason: "rowChanged"
        })
      ]);
    });

    it("reports a create's has-one link held by the child being written as a duplicate", async () => {
      expect.assertions(1);

      const builder = newBuilder();
      builder.addPut(logoLinkPut, logoLinkSpec);
      cancelWith([
        {
          Code: "ConditionalCheckFailed",
          Item: marshall({ PK: "Store#s1", SK: "Logo", Id: "l1" })
        }
      ]);

      const error = await executeAndCatch(builder);

      expect(error.errors).toEqual([
        new UniqueConstraintError(`ConditionalCheckFailed: ${logoTaken}`, {
          entity: "Store",
          id: "s1",
          write: { entity: "Logo", id: "l1" }
        })
      ]);
    });

    it("reports an update's has-one link held by the child being written as a changed row", async () => {
      expect.assertions(1);

      const builder = newBuilder();
      builder.addPut(logoLinkPut, { ...logoLinkSpec, ownLink: "rowChanged" });
      cancelWith([
        {
          Code: "ConditionalCheckFailed",
          Item: marshall({ PK: "Store#s1", SK: "Logo", Id: "l1" })
        }
      ]);

      const error = await executeAndCatch(builder);

      expect(error.errors).toEqual([
        new OptimisticLockError(`ConditionalCheckFailed: ${logoTaken}`, {
          entity: "Store",
          id: "s1",
          write: { entity: "Logo", id: "l1" },
          reason: "rowChanged"
        })
      ]);
    });

    it("reports a has-one link held by a different child as a has-one conflict", async () => {
      expect.assertions(1);

      const builder = newBuilder();
      builder.addPut(logoLinkPut, logoLinkSpec);
      cancelWith([
        {
          Code: "ConditionalCheckFailed",
          Item: marshall({ PK: "Store#s1", SK: "Logo", Id: "l2" })
        }
      ]);

      const error = await executeAndCatch(builder);

      expect(error.errors).toEqual([
        new HasOneConstraintError(`ConditionalCheckFailed: ${logoTaken}`, {
          entity: "Store",
          id: "s1",
          write: { entity: "Logo", id: "l1" }
        })
      ]);
    });

    it("reports a has-one link whose stored child id is NULL as a has-one conflict, not an empty slot", async () => {
      expect.assertions(1);

      const builder = newBuilder();
      builder.addPut(logoLinkPut, logoLinkSpec);
      cancelWith([
        {
          Code: "ConditionalCheckFailed",
          Item: marshall({ PK: "Store#s1", SK: "Logo", Id: null })
        }
      ]);

      const error = await executeAndCatch(builder);

      expect(error.errors[0]).toBeInstanceOf(HasOneConstraintError);
    });

    it("reports the searchable check as not found when no row comes back", async () => {
      expect.assertions(1);

      const builder = newBuilder();
      builder.addUpdate(
        { ...orderUpdateItem, ReturnValuesOnConditionCheckFailure: "ALL_OLD" },
        searchableSpec
      );
      cancelWith([{ Code: "ConditionalCheckFailed" }]);

      const error = await executeAndCatch(builder);

      expect(error.errors).toEqual([
        new EntityNotFoundError(
          `ConditionalCheckFailed: ${searchableChanged}`,
          {
            entity: "Order",
            id: "o1"
          }
        )
      ]);
    });

    it("reports the searchable check as a searchable-value optimistic lock when the row comes back", async () => {
      expect.assertions(1);

      const builder = newBuilder();
      builder.addUpdate(
        { ...orderUpdateItem, ReturnValuesOnConditionCheckFailure: "ALL_OLD" },
        searchableSpec
      );
      cancelWith([
        {
          Code: "ConditionalCheckFailed",
          Item: marshall({ ...orderKey, Name: "changed" })
        }
      ]);

      const error = await executeAndCatch(builder);

      expect(error.errors).toEqual([
        new OptimisticLockError(
          `ConditionalCheckFailed: ${searchableChanged}`,
          {
            entity: "Order",
            id: "o1",
            reason: "searchableValueChanged"
          }
        )
      ]);
    });

    it("keeps no returned attribute on the error or its cause", async () => {
      expect.assertions(2);

      const builder = newBuilder();
      builder.addPut(logoLinkPut, logoLinkSpec);
      cancelWith([
        {
          Code: "ConditionalCheckFailed",
          Item: marshall({
            PK: "Store#s1",
            SK: "Logo",
            Id: "l2",
            Secret: "stored-value"
          })
        }
      ]);

      const error = await executeAndCatch(builder);

      expect(JSON.stringify(error.errors[0])).not.toContain("stored-value");
      expect(JSON.stringify(error.cause)).not.toContain("stored-value");
    });

    describe("inside a combined transaction", () => {
      const orderCreate = { index: 0, label: "Order.create" };
      const cartCreate = { index: 2, label: "Cart.create" };

      const newCombinedBuilder = (): TransactWriteBuilder =>
        new TransactWriteBuilder(
          new DynamoClient({ send: async command => await mockSend(command) }),
          { keyAttributes: ["PK", "SK"] }
        );

      const customerExists = {
        TableName: tableName,
        Key: customerKey,
        ConditionExpression: "attribute_exists(PK)"
      };

      it("names the write that queued a check", async () => {
        expect.assertions(1);

        const builder = newCombinedBuilder();
        builder
          .forWrite(orderCreate)
          .addConditionCheck({ ...customerExists }, customerMissingSpec);
        cancelWith([{ Code: "ConditionalCheckFailed" }]);

        const error = await executeAndCatch(builder);

        expect(error.errors).toEqual([
          new ForeignKeyConstraintError(
            `ConditionalCheckFailed: ${customerNotFound}`,
            {
              entity: "Customer",
              id: "c1",
              write: { entity: "Order", id: "o1" },
              transactWrites: [orderCreate]
            }
          )
        ]);
      });

      it("reports a check merged from two writes with the first write's spec, listing both writes", async () => {
        expect.assertions(1);

        const builder = newCombinedBuilder();
        builder
          .forWrite(orderCreate)
          .addConditionCheck({ ...customerExists }, customerMissingSpec);
        builder.forWrite(cartCreate).addConditionCheck(
          { ...customerExists },
          {
            ...customerMissingSpec,
            write: { entity: "Cart", id: "ca1" }
          }
        );
        cancelWith([{ Code: "ConditionalCheckFailed" }]);

        const error = await executeAndCatch(builder);

        expect(error.errors).toEqual([
          new ForeignKeyConstraintError(
            `ConditionalCheckFailed: ${customerNotFound}`,
            {
              entity: "Customer",
              id: "c1",
              write: { entity: "Order", id: "o1" },
              transactWrites: [orderCreate, cartCreate]
            }
          )
        ]);
      });

      it("names the write that queued a check when another write's pin on its row finds the row missing", async () => {
        expect.assertions(1);

        const builder = newCombinedBuilder();
        builder
          .forWrite(orderCreate)
          .addConditionCheck({ ...customerExists }, customerMissingSpec);
        builder.forWrite(cartCreate).addPin(
          {
            TableName: tableName,
            Key: customerKey,
            missingRowFailure: {
              ...customerMissingSpec,
              write: { entity: "Cart", id: "ca1" }
            }
          },
          {
            attribute: "UpdatedAt",
            value: "2026-01-01T00:00:00.000Z",
            failure: {
              kind: "optimisticLock",
              reason: "rowChanged",
              entity: "Customer",
              id: "c1",
              write: { entity: "Cart", id: "ca1" },
              message:
                "Customer with ID 'c1' was changed by a concurrent write after it was read"
            }
          }
        );
        cancelWith([{ Code: "ConditionalCheckFailed" }]);

        const error = await executeAndCatch(builder);

        expect(error.errors).toEqual([
          new ForeignKeyConstraintError(
            `ConditionalCheckFailed: ${customerNotFound}`,
            {
              entity: "Customer",
              id: "c1",
              write: { entity: "Order", id: "o1" },
              transactWrites: [orderCreate, cartCreate]
            }
          )
        ]);
      });

      it("names the write that queued a check, not a later write whose pin allows the row to be missing", async () => {
        expect.assertions(1);

        const builder = newCombinedBuilder();
        builder
          .forWrite(orderCreate)
          .addConditionCheck({ ...customerExists }, customerMissingSpec);
        builder.forWrite(cartCreate).addPin(
          {
            TableName: tableName,
            Key: customerKey,
            missingRowFailure: {
              ...customerMissingSpec,
              write: { entity: "Cart", id: "ca1" }
            }
          },
          {
            attribute: "UpdatedAt",
            value: "2026-01-01T00:00:00.000Z",
            allowMissingRow: true,
            failure: {
              kind: "optimisticLock",
              reason: "rowChanged",
              entity: "Customer",
              id: "c1",
              write: { entity: "Cart", id: "ca1" },
              message:
                "Customer with ID 'c1' was changed by a concurrent write after it was read"
            }
          }
        );
        cancelWith([{ Code: "ConditionalCheckFailed" }]);

        const error = await executeAndCatch(builder);

        expect(error.errors).toEqual([
          new ForeignKeyConstraintError(
            `ConditionalCheckFailed: ${customerNotFound}`,
            {
              entity: "Customer",
              id: "c1",
              write: { entity: "Order", id: "o1" },
              transactWrites: [orderCreate, cartCreate]
            }
          )
        ]);
      });

      it("exposes each view's write, and none on a standalone builder", () => {
        expect.assertions(2);

        expect(newCombinedBuilder().forWrite(cartCreate).transactWrite).toEqual(
          cartCreate
        );
        expect(newBuilder().transactWrite).toBeUndefined();
      });
    });
  });
});
