import {
  Assignment,
  Book,
  ContactInformation,
  Course,
  Customer,
  ArrayOfObjectsEntity,
  DeepNestedEntity,
  DiscriminatedUnionEntity,
  DuplicateFieldEntity,
  ArrayOfUnionsEntity,
  Employee,
  Festival,
  Founder,
  MockTable,
  MyClassWithAllAttributeTypes,
  Order,
  PaymentMethod,
  PaymentMethodProvider,
  Person,
  Pet,
  Sponsor,
  Teacher,
  Warehouse,
  Photo,
  Product,
  Showroom,
  User,
  Discovery
} from "./mockModels.js";
import { QueryCommand } from "@aws-sdk/lib-dynamodb";
import {
  type OtherTableEntityTableItem,
  type MockTableEntityTableItem
} from "./utils.js";
import {
  Query,
  type QueryResults,
  type EntityAttributesInstance,
  type TypedFilterParams,
  type SKScopedFilterParams
} from "../../src/operations/index.js";
import Logger from "../../src/Logger.js";
import { FilterError } from "../../src/errors.js";
import type { FilterParams } from "../../src/filter-utils/index.js";
import { Entity, ObjectAttribute } from "../../src/decorators/index.js";
import type {
  InferObjectSchema,
  ObjectSchema
} from "../../src/decorators/index.js";

const mockSend = vi.fn();
const mockQuery = vi.fn();
const mockedQueryCommand = vi.mocked(QueryCommand);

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
          send: vi.fn().mockImplementation(async command => {
            mockSend(command);
            if (command.name === "QueryCommand") {
              return await Promise.resolve(mockQuery());
            }
          })
        };
      })
    },
    QueryCommand: vi.fn().mockImplementation(function () {
      return { name: "QueryCommand" };
    })
  };
});

/**
 * Nullable lists whose elements are not plain objects: a list of lists and a
 * list of discriminated-union elements
 */
const nullableListsSchema = {
  bays: {
    type: "array",
    items: { type: "array", items: { type: "number" } },
    nullable: true
  },
  promos: {
    type: "array",
    items: {
      type: "discriminatedUnion",
      discriminator: "kind",
      variants: {
        discount: { percent: { type: "number" }, endsAt: { type: "date" } },
        bundle: {
          sku: { type: "string" },
          label: { type: "string", nullable: true }
        }
      }
    },
    nullable: true
  }
} as const satisfies ObjectSchema;

@Entity
class NullableListsEntity extends MockTable {
  declare readonly type: "NullableListsEntity";

  @ObjectAttribute({ alias: "Shelf", schema: nullableListsSchema })
  public shelf: InferObjectSchema<typeof nullableListsSchema>;
}

/**
 * Lists of objects below the attribute's root: a list inside a nested object
 * field, whose elements hold a nested object and a list of objects of their
 * own, each with a nullable field
 */
const nestedListsSchema = {
  section: {
    type: "object",
    fields: {
      entries: {
        type: "array",
        items: {
          type: "object",
          fields: {
            sku: { type: "string" },
            note: { type: "string", nullable: true },
            placement: {
              type: "object",
              fields: {
                aisle: { type: "string" },
                bin: { type: "string", nullable: true }
              }
            },
            restocks: {
              type: "array",
              items: {
                type: "object",
                fields: {
                  at: { type: "date" },
                  note: { type: "string", nullable: true }
                }
              }
            }
          }
        }
      }
    }
  }
} as const satisfies ObjectSchema;

@Entity
class NestedListsEntity extends MockTable {
  declare readonly type: "NestedListsEntity";

  @ObjectAttribute({ alias: "Layout", schema: nestedListsSchema })
  public layout: InferObjectSchema<typeof nestedListsSchema>;
}

describe("Query", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  describe("an entity partition with its stored items", () => {
    const customerItem = {
      PK: "Customer#123",
      SK: "Customer",
      Id: "123",
      Type: "Customer",
      Name: "Some Customer",
      Address: "11 Some St",
      CreatedAt: "2021-09-15T04:26:31.148Z",
      // Written outside the library, in a form a Date would not turn back into
      UpdatedAt: "2022-09-15"
    };
    const orderItem = {
      PK: "Customer#123",
      SK: "Order#001",
      Id: "001",
      Type: "Order",
      CustomerId: "123",
      PaymentMethodId: "987",
      OrderDate: "2022-10-17T09:31:15.148Z",
      CreatedAt: "2021-10-15T09:31:15.148Z",
      UpdatedAt: "2022-10-16T09:31:15.148Z"
    };

    it("sends the query an entity id query sends and returns each entity with the item as stored", async () => {
      expect.assertions(4);

      mockQuery.mockResolvedValue({ Items: [customerItem, orderItem] });

      await Customer.query("123", {
        consistentRead: true,
        filter: { type: ["Customer", "Order"] }
      });
      const results = await new Query(Customer).runWithStoredItems("123", {
        consistentRead: true,
        filter: { type: ["Customer", "Order"] }
      });

      const [publicQuery, storedItemsQuery] = mockedQueryCommand.mock.calls;
      expect(storedItemsQuery).toEqual(publicQuery);
      expect(results).toEqual([
        {
          entity: {
            pk: "Customer#123",
            sk: "Customer",
            id: "123",
            type: "Customer",
            name: "Some Customer",
            address: "11 Some St",
            createdAt: new Date("2021-09-15T04:26:31.148Z"),
            updatedAt: new Date("2022-09-15")
          },
          item: customerItem
        },
        {
          entity: {
            pk: "Customer#123",
            sk: "Order#001",
            id: "001",
            type: "Order",
            customerId: "123",
            paymentMethodId: "987",
            orderDate: new Date("2022-10-17T09:31:15.148Z"),
            createdAt: new Date("2021-10-15T09:31:15.148Z"),
            updatedAt: new Date("2022-10-16T09:31:15.148Z")
          },
          item: orderItem
        }
      ]);
      expect(results[0].entity).toBeInstanceOf(Customer);
      expect(results[1].entity).toBeInstanceOf(Order);
    });
  });

  describe("polymorphic foreign keys", () => {
    const at = "2024-01-01T00:00:00.000Z";

    it("filters on an id field with a plain value", async () => {
      expect.assertions(2);

      mockQuery.mockResolvedValueOnce({
        Items: [
          {
            PK: "User#a@example.com",
            SK: "User",
            Id: "a@example.com",
            Type: "User",
            Email: "a@example.com",
            Name: "Jane",
            CreatedAt: "2021-09-15T04:26:31.148Z",
            UpdatedAt: "2021-09-15T04:26:31.148Z"
          }
        ]
      });

      // @ts-expect-no-error: a filter on the id field takes a plain string
      const results = await User.query("a@example.com", {
        filter: { email: "a@example.com" }
      });

      expect(results).toEqual([
        {
          pk: "User#a@example.com",
          sk: "User",
          id: "a@example.com",
          type: "User",
          email: "a@example.com",
          name: "Jane",
          createdAt: new Date("2021-09-15T04:26:31.148Z"),
          updatedAt: new Date("2021-09-15T04:26:31.148Z")
        }
      ]);
      expect(mockedQueryCommand.mock.calls).toEqual([
        [
          {
            TableName: "mock-table",
            KeyConditionExpression: "#PK = :PK2",
            FilterExpression: "#Email = :Email1",
            ExpressionAttributeNames: { "#PK": "PK", "#Email": "Email" },
            ExpressionAttributeValues: {
              ":PK2": "User#a@example.com",
              ":Email1": "a@example.com"
            },
            ConsistentRead: false
          }
        ]
      ]);
    });

    it("filters on a foreign key used as the id with a plain value", async () => {
      expect.assertions(1);

      mockQuery.mockResolvedValueOnce({ Items: [] });

      // @ts-expect-no-error: a filter on a foreign key id takes a plain string
      await Discovery.query("v1", { filter: { vendorId: "v1" } });

      expect(mockedQueryCommand.mock.calls).toEqual([
        [
          {
            TableName: "mock-table",
            KeyConditionExpression: "#PK = :PK2",
            FilterExpression: "#VendorId = :VendorId1",
            ExpressionAttributeNames: { "#PK": "PK", "#VendorId": "VendorId" },
            ExpressionAttributeValues: {
              ":PK2": "Discovery#v1",
              ":VendorId1": "v1"
            },
            ConsistentRead: false
          }
        ]
      ]);
    });

    it("returns a child with its type field and its parent's copy as that parent's class", async () => {
      expect.assertions(3);

      mockQuery.mockResolvedValueOnce({
        Items: [
          {
            PK: "Photo#1",
            SK: "Photo",
            id: "1",
            type: "Photo",
            OwnerId: "s1",
            OwnerType: "Showroom",
            Url: "a.png",
            createdAt: at,
            updatedAt: at
          },
          {
            PK: "Photo#1",
            SK: "Showroom",
            id: "s1",
            type: "Showroom",
            Name: "N",
            createdAt: at,
            updatedAt: at
          }
        ]
      });

      const results = await Photo.query("1");

      expect(results.map(result => result.constructor)).toEqual([
        Photo,
        Showroom
      ]);
      expect(results).toEqual([
        {
          pk: "Photo#1",
          sk: "Photo",
          id: "1",
          type: "Photo",
          ownerId: "s1",
          ownerType: "Showroom",
          url: "a.png",
          createdAt: new Date(at),
          updatedAt: new Date(at)
        },
        {
          pk: "Photo#1",
          sk: "Showroom",
          id: "s1",
          type: "Showroom",
          name: "N",
          createdAt: new Date(at),
          updatedAt: new Date(at)
        }
      ]);
      expect(mockedQueryCommand.mock.calls).toEqual([
        [
          {
            TableName: "gallery-table",
            KeyConditionExpression: "#PK = :PK1",
            ExpressionAttributeNames: { "#PK": "PK" },
            ExpressionAttributeValues: { ":PK1": "Photo#1" },
            ConsistentRead: false
          }
        ]
      ]);
    });

    it("filters a parent's partition on its children's type field through the field's alias", async () => {
      expect.assertions(2);

      mockQuery.mockResolvedValueOnce({
        Items: [
          {
            PK: "Product#p1",
            SK: "Swatch#9",
            id: "9",
            type: "Swatch",
            SampleOfId: "p1",
            SampleOfType: "Product",
            Color: "c",
            createdAt: at,
            updatedAt: at
          }
        ]
      });

      const results = await Product.query("p1", {
        filter: { type: "Swatch", sampleOfType: "Product" }
      });

      expect(results).toEqual([
        {
          pk: "Product#p1",
          sk: "Swatch#9",
          id: "9",
          type: "Swatch",
          sampleOfId: "p1",
          sampleOfType: "Product",
          color: "c",
          createdAt: new Date(at),
          updatedAt: new Date(at)
        }
      ]);
      expect(mockedQueryCommand.mock.calls).toEqual([
        [
          {
            TableName: "gallery-table",
            KeyConditionExpression: "#PK = :PK3",
            FilterExpression:
              "#type = :type1 AND #SampleOfType = :SampleOfType2",
            ExpressionAttributeNames: {
              "#PK": "PK",
              "#type": "type",
              "#SampleOfType": "SampleOfType"
            },
            ExpressionAttributeValues: {
              ":PK3": "Product#p1",
              ":type1": "Swatch",
              ":SampleOfType2": "Product"
            },
            ConsistentRead: false
          }
        ]
      ]);
    });

    it("rejects a type field filter value that is not a target before sending", async () => {
      expect.assertions(2);

      await expect(
        // @ts-expect-error: 'Order' is not a target; this exercises the runtime backstop
        Photo.query("1", { filter: { type: "Photo", ownerType: "Order" } })
      ).rejects.toThrow(FilterError);
      expect(mockSend).not.toHaveBeenCalled();
    });
  });

  describe("deserializes object attributes from JSON strings", () => {
    it("will deserialize serialized attributes in query results", async () => {
      expect.assertions(4);

      const objectTableVal = {
        name: "John",
        email: "john@example.com",
        tags: ["work", "vip"],
        status: "active",
        createdDate: "2023-10-16T03:31:35.918Z"
      };
      const addressVal = {
        street: "123 Main St",
        city: "Springfield",
        zip: 12345,
        geo: { lat: 40.7128, lng: -74.006 },
        scores: [95, 87, 100]
      };

      mockQuery.mockResolvedValueOnce({
        Items: [
          {
            PK: "MyClassWithAllAttributeTypes#123",
            SK: "MyClassWithAllAttributeTypes",
            Id: "123",
            Type: "MyClassWithAllAttributeTypes",
            CreatedAt: "2023-10-16T03:31:35.918Z",
            UpdatedAt: "2023-10-16T03:31:35.918Z",
            stringAttribute: "some-string",
            dateAttribute: "2023-10-16T03:31:35.918Z",
            boolAttribute: true,
            numberAttribute: 9,
            foreignKeyAttribute: "111",
            enumAttribute: "val-1",
            objectAttribute: objectTableVal,
            addressAttribute: addressVal
          }
        ]
      });

      const results = await MyClassWithAllAttributeTypes.query("123");

      expect(results).toHaveLength(1);
      expect(results[0]).toBeInstanceOf(MyClassWithAllAttributeTypes);
      expect(results[0]).toEqual({
        boolAttribute: true,
        createdAt: new Date("2023-10-16T03:31:35.918Z"),
        dateAttribute: new Date("2023-10-16T03:31:35.918Z"),
        enumAttribute: "val-1",
        foreignKeyAttribute: "111",
        id: "123",
        nullableBoolAttribute: undefined,
        nullableDateAttribute: undefined,
        nullableEnumAttribute: undefined,
        nullableForeignKeyAttribute: undefined,
        nullableNumberAttribute: undefined,
        addressAttribute: {
          city: "Springfield",
          geo: { lat: 40.7128, lng: -74.006 },
          scores: [95, 87, 100],
          street: "123 Main St",
          zip: 12345
        },
        nullableStringAttribute: undefined,
        numberAttribute: 9,
        objectAttribute: {
          email: "john@example.com",
          name: "John",
          tags: ["work", "vip"],
          status: "active",
          createdDate: new Date("2023-10-16T03:31:35.918Z")
        },
        pk: "MyClassWithAllAttributeTypes#123",
        sk: "MyClassWithAllAttributeTypes",
        stringAttribute: "some-string",
        type: "MyClassWithAllAttributeTypes",
        updatedAt: new Date("2023-10-16T03:31:35.918Z")
      });
      // Verify objects are stored/returned as native maps, not JSON strings
      expect(typeof results[0].objectAttribute).not.toBe("string");
    });
  });

  describe("filters on nested Map and List attributes", () => {
    const mockItem = {
      PK: "MyClassWithAllAttributeTypes#123",
      SK: "MyClassWithAllAttributeTypes",
      Id: "123",
      Type: "MyClassWithAllAttributeTypes",
      CreatedAt: "2023-10-16T03:31:35.918Z",
      UpdatedAt: "2023-10-16T03:31:35.918Z",
      stringAttribute: "some-string",
      dateAttribute: "2023-10-16T03:31:35.918Z",
      boolAttribute: true,
      numberAttribute: 9,
      foreignKeyAttribute: "111",
      enumAttribute: "val-1",
      objectAttribute: {
        name: "John",
        email: "john@example.com",
        tags: ["work", "vip"],
        status: "active",
        createdDate: "2023-10-16T03:31:35.918Z",
        deletedAt: null
      },
      addressAttribute: {
        street: "123 Main St",
        city: "Springfield",
        zip: 12345,
        geo: { lat: 40.7128, lng: -74.006 },
        scores: [95, 87, 100]
      }
    };

    const expectedEntity = {
      pk: "MyClassWithAllAttributeTypes#123",
      sk: "MyClassWithAllAttributeTypes",
      id: "123",
      type: "MyClassWithAllAttributeTypes",
      createdAt: new Date("2023-10-16T03:31:35.918Z"),
      updatedAt: new Date("2023-10-16T03:31:35.918Z"),
      stringAttribute: "some-string",
      dateAttribute: new Date("2023-10-16T03:31:35.918Z"),
      boolAttribute: true,
      numberAttribute: 9,
      foreignKeyAttribute: "111",
      enumAttribute: "val-1",
      objectAttribute: {
        name: "John",
        email: "john@example.com",
        tags: ["work", "vip"],
        status: "active",
        createdDate: new Date("2023-10-16T03:31:35.918Z")
      },
      addressAttribute: {
        street: "123 Main St",
        city: "Springfield",
        zip: 12345,
        geo: { lat: 40.7128, lng: -74.006 },
        scores: [95, 87, 100]
      }
    };

    beforeEach(() => {
      mockQuery.mockResolvedValueOnce({
        Items: [mockItem]
      });
    });

    it("can filter on a nested Map string field using dot-path equality", async () => {
      expect.assertions(5);

      const results = await MyClassWithAllAttributeTypes.query("123", {
        filter: {
          "objectAttribute.name": "John"
        }
      });

      expect(results).toEqual([expectedEntity]);
      expect(results).toHaveLength(1);
      expect(results[0]).toBeInstanceOf(MyClassWithAllAttributeTypes);
      expect(mockedQueryCommand.mock.calls).toEqual([
        [
          {
            TableName: "mock-table",
            KeyConditionExpression: "#PK = :PK2",
            FilterExpression: "#objectAttribute.#name = :objectAttributename1",
            ExpressionAttributeNames: {
              "#PK": "PK",
              "#objectAttribute": "objectAttribute",
              "#name": "name"
            },
            ExpressionAttributeValues: {
              ":objectAttributename1": "John",
              ":PK2": "MyClassWithAllAttributeTypes#123"
            },
            ConsistentRead: false
          }
        ]
      ]);
      expect(mockSend.mock.calls).toEqual([[{ name: "QueryCommand" }]]);
    });

    it("can filter on a nested Map number field using dot-path equality", async () => {
      expect.assertions(5);

      const results = await MyClassWithAllAttributeTypes.query("123", {
        filter: {
          "addressAttribute.zip": 12345
        }
      });

      expect(results).toEqual([expectedEntity]);
      expect(results).toHaveLength(1);
      expect(results[0]).toBeInstanceOf(MyClassWithAllAttributeTypes);
      expect(mockedQueryCommand.mock.calls).toEqual([
        [
          {
            TableName: "mock-table",
            KeyConditionExpression: "#PK = :PK2",
            FilterExpression: "#addressAttribute.#zip = :addressAttributezip1",
            ExpressionAttributeNames: {
              "#PK": "PK",
              "#addressAttribute": "addressAttribute",
              "#zip": "zip"
            },
            ExpressionAttributeValues: {
              ":addressAttributezip1": 12345,
              ":PK2": "MyClassWithAllAttributeTypes#123"
            },
            ConsistentRead: false
          }
        ]
      ]);
      expect(mockSend.mock.calls).toEqual([[{ name: "QueryCommand" }]]);
    });

    it("can filter on a deeply nested Map field using dot-path equality", async () => {
      expect.assertions(5);

      const results = await MyClassWithAllAttributeTypes.query("123", {
        filter: {
          "addressAttribute.geo.lat": 40.7128
        }
      });

      expect(results).toEqual([expectedEntity]);
      expect(results).toHaveLength(1);
      expect(results[0]).toBeInstanceOf(MyClassWithAllAttributeTypes);
      expect(mockedQueryCommand.mock.calls).toEqual([
        [
          {
            TableName: "mock-table",
            KeyConditionExpression: "#PK = :PK2",
            FilterExpression:
              "#addressAttribute.#geo.#lat = :addressAttributegeolat1",
            ExpressionAttributeNames: {
              "#PK": "PK",
              "#addressAttribute": "addressAttribute",
              "#geo": "geo",
              "#lat": "lat"
            },
            ExpressionAttributeValues: {
              ":addressAttributegeolat1": 40.7128,
              ":PK2": "MyClassWithAllAttributeTypes#123"
            },
            ConsistentRead: false
          }
        ]
      ]);
      expect(mockSend.mock.calls).toEqual([[{ name: "QueryCommand" }]]);
    });

    it("can filter on one element of a nested List using a list index", async () => {
      expect.assertions(5);

      // A List index is DynamoDB's own document-path syntax, and it attaches to
      // the path rather than to the name: `#tags[0]`, never `#tags_0`
      const results = await MyClassWithAllAttributeTypes.query("123", {
        filter: {
          "objectAttribute.tags[0]": "vip"
        }
      });

      expect(results).toEqual([expectedEntity]);
      expect(results).toHaveLength(1);
      expect(results[0]).toBeInstanceOf(MyClassWithAllAttributeTypes);
      expect(mockedQueryCommand.mock.calls).toEqual([
        [
          {
            TableName: "mock-table",
            KeyConditionExpression: "#PK = :PK2",
            FilterExpression:
              "#objectAttribute.#tags[0] = :objectAttributetags01",
            ExpressionAttributeNames: {
              "#PK": "PK",
              "#objectAttribute": "objectAttribute",
              "#tags": "tags"
            },
            ExpressionAttributeValues: {
              ":objectAttributetags01": "vip",
              ":PK2": "MyClassWithAllAttributeTypes#123"
            },
            ConsistentRead: false
          }
        ]
      ]);
      expect(mockSend.mock.calls).toEqual([[{ name: "QueryCommand" }]]);
    });

    it("can filter using $contains on a nested List attribute", async () => {
      expect.assertions(5);

      const results = await MyClassWithAllAttributeTypes.query("123", {
        filter: {
          "objectAttribute.tags": { $contains: "vip" }
        }
      });

      expect(results).toEqual([expectedEntity]);
      expect(results).toHaveLength(1);
      expect(results[0]).toBeInstanceOf(MyClassWithAllAttributeTypes);
      expect(mockedQueryCommand.mock.calls).toEqual([
        [
          {
            TableName: "mock-table",
            KeyConditionExpression: "#PK = :PK2",
            FilterExpression:
              "contains(#objectAttribute.#tags, :objectAttributetags1)",
            ExpressionAttributeNames: {
              "#PK": "PK",
              "#objectAttribute": "objectAttribute",
              "#tags": "tags"
            },
            ExpressionAttributeValues: {
              ":objectAttributetags1": "vip",
              ":PK2": "MyClassWithAllAttributeTypes#123"
            },
            ConsistentRead: false
          }
        ]
      ]);
      expect(mockSend.mock.calls).toEqual([[{ name: "QueryCommand" }]]);
    });

    it("can filter using $contains on a nested number List attribute", async () => {
      expect.assertions(5);

      const results = await MyClassWithAllAttributeTypes.query("123", {
        filter: {
          "addressAttribute.scores": { $contains: 95 }
        }
      });

      expect(results).toEqual([expectedEntity]);
      expect(results).toHaveLength(1);
      expect(results[0]).toBeInstanceOf(MyClassWithAllAttributeTypes);
      expect(mockedQueryCommand.mock.calls).toEqual([
        [
          {
            TableName: "mock-table",
            KeyConditionExpression: "#PK = :PK2",
            FilterExpression:
              "contains(#addressAttribute.#scores, :addressAttributescores1)",
            ExpressionAttributeNames: {
              "#PK": "PK",
              "#addressAttribute": "addressAttribute",
              "#scores": "scores"
            },
            ExpressionAttributeValues: {
              ":addressAttributescores1": 95,
              ":PK2": "MyClassWithAllAttributeTypes#123"
            },
            ConsistentRead: false
          }
        ]
      ]);
      expect(mockSend.mock.calls).toEqual([[{ name: "QueryCommand" }]]);
    });

    it("can filter using $contains with a Date on a nested List of dates", async () => {
      expect.assertions(5);

      const results = await MyClassWithAllAttributeTypes.query("123", {
        filter: {
          "objectAttribute.contactedAt": {
            $contains: new Date("2023-01-01T00:00:00.000Z")
          }
        }
      });

      expect(results).toEqual([expectedEntity]);
      expect(results).toHaveLength(1);
      expect(results[0]).toBeInstanceOf(MyClassWithAllAttributeTypes);
      expect(mockedQueryCommand.mock.calls).toEqual([
        [
          {
            TableName: "mock-table",
            KeyConditionExpression: "#PK = :PK2",
            FilterExpression:
              "contains(#objectAttribute.#contactedAt, :objectAttributecontactedAt1)",
            ExpressionAttributeNames: {
              "#PK": "PK",
              "#objectAttribute": "objectAttribute",
              "#contactedAt": "contactedAt"
            },
            ExpressionAttributeValues: {
              ":objectAttributecontactedAt1": "2023-01-01T00:00:00.000Z",
              ":PK2": "MyClassWithAllAttributeTypes#123"
            },
            ConsistentRead: false
          }
        ]
      ]);
      expect(mockSend.mock.calls).toEqual([[{ name: "QueryCommand" }]]);
    });

    it("can filter using $contains with a whole element on a nested List of objects", async () => {
      expect.assertions(5);

      const results = await MyClassWithAllAttributeTypes.query("123", {
        filter: {
          "objectAttribute.history": {
            $contains: {
              at: new Date("2023-01-01T00:00:00.000Z"),
              actor: "ann"
            }
          }
        }
      });

      expect(results).toEqual([expectedEntity]);
      expect(results).toHaveLength(1);
      expect(results[0]).toBeInstanceOf(MyClassWithAllAttributeTypes);
      expect(mockedQueryCommand.mock.calls).toEqual([
        [
          {
            TableName: "mock-table",
            KeyConditionExpression: "#PK = :PK2",
            FilterExpression:
              "contains(#objectAttribute.#history, :objectAttributehistory1)",
            ExpressionAttributeNames: {
              "#PK": "PK",
              "#objectAttribute": "objectAttribute",
              "#history": "history"
            },
            ExpressionAttributeValues: {
              ":objectAttributehistory1": {
                at: "2023-01-01T00:00:00.000Z",
                actor: "ann"
              },
              ":PK2": "MyClassWithAllAttributeTypes#123"
            },
            ConsistentRead: false
          }
        ]
      ]);
      expect(mockSend.mock.calls).toEqual([[{ name: "QueryCommand" }]]);
    });

    it("can filter using $contains on a top-level string attribute", async () => {
      expect.assertions(5);

      const results = await MyClassWithAllAttributeTypes.query("123", {
        filter: {
          stringAttribute: { $contains: "some" }
        }
      });

      expect(results).toEqual([expectedEntity]);
      expect(results).toHaveLength(1);
      expect(results[0]).toBeInstanceOf(MyClassWithAllAttributeTypes);
      expect(mockedQueryCommand.mock.calls).toEqual([
        [
          {
            TableName: "mock-table",
            KeyConditionExpression: "#PK = :PK2",
            FilterExpression: "contains(#stringAttribute, :stringAttribute1)",
            ExpressionAttributeNames: {
              "#PK": "PK",
              "#stringAttribute": "stringAttribute"
            },
            ExpressionAttributeValues: {
              ":stringAttribute1": "some",
              ":PK2": "MyClassWithAllAttributeTypes#123"
            },
            ConsistentRead: false
          }
        ]
      ]);
      expect(mockSend.mock.calls).toEqual([[{ name: "QueryCommand" }]]);
    });

    it("can filter using $beginsWith on a nested Map string field", async () => {
      expect.assertions(5);

      const results = await MyClassWithAllAttributeTypes.query("123", {
        filter: {
          "objectAttribute.email": { $beginsWith: "john" }
        }
      });

      expect(results).toEqual([expectedEntity]);
      expect(results).toHaveLength(1);
      expect(results[0]).toBeInstanceOf(MyClassWithAllAttributeTypes);
      expect(mockedQueryCommand.mock.calls).toEqual([
        [
          {
            TableName: "mock-table",
            KeyConditionExpression: "#PK = :PK2",
            FilterExpression:
              "begins_with(#objectAttribute.#email, :objectAttributeemail1)",
            ExpressionAttributeNames: {
              "#PK": "PK",
              "#objectAttribute": "objectAttribute",
              "#email": "email"
            },
            ExpressionAttributeValues: {
              ":objectAttributeemail1": "john",
              ":PK2": "MyClassWithAllAttributeTypes#123"
            },
            ConsistentRead: false
          }
        ]
      ]);
      expect(mockSend.mock.calls).toEqual([[{ name: "QueryCommand" }]]);
    });

    it("can filter using IN on a nested Map field", async () => {
      expect.assertions(5);

      const results = await MyClassWithAllAttributeTypes.query("123", {
        filter: {
          "addressAttribute.city": ["Springfield", "Shelbyville"]
        }
      });

      expect(results).toEqual([expectedEntity]);
      expect(results).toHaveLength(1);
      expect(results[0]).toBeInstanceOf(MyClassWithAllAttributeTypes);
      expect(mockedQueryCommand.mock.calls).toEqual([
        [
          {
            TableName: "mock-table",
            KeyConditionExpression: "#PK = :PK3",
            FilterExpression:
              "#addressAttribute.#city IN (:addressAttributecity1,:addressAttributecity2)",
            ExpressionAttributeNames: {
              "#PK": "PK",
              "#addressAttribute": "addressAttribute",
              "#city": "city"
            },
            ExpressionAttributeValues: {
              ":addressAttributecity1": "Springfield",
              ":addressAttributecity2": "Shelbyville",
              ":PK3": "MyClassWithAllAttributeTypes#123"
            },
            ConsistentRead: false
          }
        ]
      ]);
      expect(mockSend.mock.calls).toEqual([[{ name: "QueryCommand" }]]);
    });

    it("can combine multiple dot-path filters with AND", async () => {
      expect.assertions(5);

      const results = await MyClassWithAllAttributeTypes.query("123", {
        filter: {
          "objectAttribute.name": "John",
          "addressAttribute.city": "Springfield"
        }
      });

      expect(results).toEqual([expectedEntity]);
      expect(results).toHaveLength(1);
      expect(results[0]).toBeInstanceOf(MyClassWithAllAttributeTypes);
      expect(mockedQueryCommand.mock.calls).toEqual([
        [
          {
            TableName: "mock-table",
            KeyConditionExpression: "#PK = :PK3",
            FilterExpression:
              "#objectAttribute.#name = :objectAttributename1 AND #addressAttribute.#city = :addressAttributecity2",
            ExpressionAttributeNames: {
              "#PK": "PK",
              "#objectAttribute": "objectAttribute",
              "#name": "name",
              "#addressAttribute": "addressAttribute",
              "#city": "city"
            },
            ExpressionAttributeValues: {
              ":objectAttributename1": "John",
              ":addressAttributecity2": "Springfield",
              ":PK3": "MyClassWithAllAttributeTypes#123"
            },
            ConsistentRead: false
          }
        ]
      ]);
      expect(mockSend.mock.calls).toEqual([[{ name: "QueryCommand" }]]);
    });

    it("can combine dot-path, $contains, and $beginsWith filters with AND/OR", async () => {
      expect.assertions(5);

      const results = await MyClassWithAllAttributeTypes.query("123", {
        filter: {
          "objectAttribute.name": "John",
          $or: [
            { "objectAttribute.tags": { $contains: "work" } },
            { "objectAttribute.email": { $beginsWith: "john" } }
          ]
        }
      });

      expect(results).toEqual([expectedEntity]);
      expect(results).toHaveLength(1);
      expect(results[0]).toBeInstanceOf(MyClassWithAllAttributeTypes);
      expect(mockedQueryCommand.mock.calls).toEqual([
        [
          {
            TableName: "mock-table",
            KeyConditionExpression: "#PK = :PK4",
            FilterExpression:
              "(contains(#objectAttribute.#tags, :objectAttributetags1) OR begins_with(#objectAttribute.#email, :objectAttributeemail2)) AND (#objectAttribute.#name = :objectAttributename3)",
            ExpressionAttributeNames: {
              "#PK": "PK",
              "#objectAttribute": "objectAttribute",
              "#tags": "tags",
              "#email": "email",
              "#name": "name"
            },
            ExpressionAttributeValues: {
              ":objectAttributetags1": "work",
              ":objectAttributeemail2": "john",
              ":objectAttributename3": "John",
              ":PK4": "MyClassWithAllAttributeTypes#123"
            },
            ConsistentRead: false
          }
        ]
      ]);
      expect(mockSend.mock.calls).toEqual([[{ name: "QueryCommand" }]]);
    });

    it("can use $contains inside $or with top-level AND filters", async () => {
      expect.assertions(5);

      const results = await MyClassWithAllAttributeTypes.query("123", {
        filter: {
          stringAttribute: "some-string",
          $or: [
            { "objectAttribute.tags": { $contains: "vip" } },
            { "addressAttribute.scores": { $contains: 95 } }
          ]
        }
      });

      expect(results).toEqual([expectedEntity]);
      expect(results).toHaveLength(1);
      expect(results[0]).toBeInstanceOf(MyClassWithAllAttributeTypes);
      expect(mockedQueryCommand.mock.calls).toEqual([
        [
          {
            TableName: "mock-table",
            KeyConditionExpression: "#PK = :PK4",
            FilterExpression:
              "(contains(#objectAttribute.#tags, :objectAttributetags1) OR contains(#addressAttribute.#scores, :addressAttributescores2)) AND (#stringAttribute = :stringAttribute3)",
            ExpressionAttributeNames: {
              "#PK": "PK",
              "#objectAttribute": "objectAttribute",
              "#tags": "tags",
              "#addressAttribute": "addressAttribute",
              "#scores": "scores",
              "#stringAttribute": "stringAttribute"
            },
            ExpressionAttributeValues: {
              ":objectAttributetags1": "vip",
              ":addressAttributescores2": 95,
              ":stringAttribute3": "some-string",
              ":PK4": "MyClassWithAllAttributeTypes#123"
            },
            ConsistentRead: false
          }
        ]
      ]);
      expect(mockSend.mock.calls).toEqual([[{ name: "QueryCommand" }]]);
    });

    it("can mix dot-path IN with top-level equality in AND/OR", async () => {
      expect.assertions(5);

      const results = await MyClassWithAllAttributeTypes.query("123", {
        filter: {
          "addressAttribute.city": ["Springfield", "Shelbyville"],
          $or: [
            { "objectAttribute.name": "John" },
            { stringAttribute: { $beginsWith: "some" } }
          ]
        }
      });

      expect(results).toEqual([expectedEntity]);
      expect(results).toHaveLength(1);
      expect(results[0]).toBeInstanceOf(MyClassWithAllAttributeTypes);
      expect(mockedQueryCommand.mock.calls).toEqual([
        [
          {
            TableName: "mock-table",
            KeyConditionExpression: "#PK = :PK5",
            FilterExpression:
              "(#objectAttribute.#name = :objectAttributename1 OR begins_with(#stringAttribute, :stringAttribute2)) AND (#addressAttribute.#city IN (:addressAttributecity3,:addressAttributecity4))",
            ExpressionAttributeNames: {
              "#PK": "PK",
              "#objectAttribute": "objectAttribute",
              "#name": "name",
              "#stringAttribute": "stringAttribute",
              "#addressAttribute": "addressAttribute",
              "#city": "city"
            },
            ExpressionAttributeValues: {
              ":objectAttributename1": "John",
              ":stringAttribute2": "some",
              ":addressAttributecity3": "Springfield",
              ":addressAttributecity4": "Shelbyville",
              ":PK5": "MyClassWithAllAttributeTypes#123"
            },
            ConsistentRead: false
          }
        ]
      ]);
      expect(mockSend.mock.calls).toEqual([[{ name: "QueryCommand" }]]);
    });

    it("can combine all filter operations in a single complex query: dot-path equality, $contains, $beginsWith, IN, deeply nested path, and AND/OR", async () => {
      expect.assertions(5);

      const results = await MyClassWithAllAttributeTypes.query("123", {
        filter: {
          "objectAttribute.name": "John",
          "addressAttribute.city": ["Springfield", "Shelbyville"],
          "addressAttribute.geo.lat": 40,
          $or: [
            {
              "objectAttribute.tags": { $contains: "vip" },
              "objectAttribute.email": { $beginsWith: "john" }
            },
            {
              "addressAttribute.scores": { $contains: 95 },
              stringAttribute: "some-string"
            }
          ]
        }
      });

      expect(results).toEqual([expectedEntity]);
      expect(results).toHaveLength(1);
      expect(results[0]).toBeInstanceOf(MyClassWithAllAttributeTypes);
      expect(mockedQueryCommand.mock.calls).toEqual([
        [
          {
            TableName: "mock-table",
            KeyConditionExpression: "#PK = :PK9",
            FilterExpression:
              "((contains(#objectAttribute.#tags, :objectAttributetags1) AND begins_with(#objectAttribute.#email, :objectAttributeemail2)) OR (contains(#addressAttribute.#scores, :addressAttributescores3) AND #stringAttribute = :stringAttribute4)) AND (#objectAttribute.#name = :objectAttributename5 AND #addressAttribute.#city IN (:addressAttributecity6,:addressAttributecity7) AND #addressAttribute.#geo.#lat = :addressAttributegeolat8)",
            ExpressionAttributeNames: {
              "#PK": "PK",
              "#objectAttribute": "objectAttribute",
              "#tags": "tags",
              "#email": "email",
              "#addressAttribute": "addressAttribute",
              "#scores": "scores",
              "#stringAttribute": "stringAttribute",
              "#name": "name",
              "#city": "city",
              "#geo": "geo",
              "#lat": "lat"
            },
            ExpressionAttributeValues: {
              ":objectAttributetags1": "vip",
              ":objectAttributeemail2": "john",
              ":addressAttributescores3": 95,
              ":stringAttribute4": "some-string",
              ":objectAttributename5": "John",
              ":addressAttributecity6": "Springfield",
              ":addressAttributecity7": "Shelbyville",
              ":addressAttributegeolat8": 40,
              ":PK9": "MyClassWithAllAttributeTypes#123"
            },
            ConsistentRead: false
          }
        ]
      ]);
      expect(mockSend.mock.calls).toEqual([[{ name: "QueryCommand" }]]);
    });
  });

  describe("a filter rejected before sending", () => {
    it("rejects a $contains element outside the enum of a nested List of enums before sending anything", async () => {
      expect.assertions(3);

      await expect(
        // @ts-expect-error: admin is not a member of the roles enum
        MyClassWithAllAttributeTypes.query("123", {
          filter: { "objectAttribute.roles": { $contains: "admin" } }
        })
      ).rejects.toThrow(
        new FilterError(
          'Invalid filter value for attribute "objectAttribute.roles": $contains on a list looks for one of its elements, and this operand is not a value the list\'s elements can hold'
        )
      );
      expect(mockSend.mock.calls).toEqual([]);
      expect(mockedQueryCommand.mock.calls).toEqual([]);
    });

    describe("a whole-value object operand naming a field its schema does not declare", () => {
      // Before this was refused, the operand was converted to its stored form,
      // which strips a field the schema does not declare: `{ ..., region: "west" }`
      // was sent as `{ ... }` and matched rows the caller's operand does not
      // describe
      const undeclared = (attr: string, path: string): FilterError =>
        new FilterError(
          `Invalid filter value for attribute "${attr}": "${path}" is not a field the attribute declares. An object is compared whole, so no stored value can equal this operand`
        );

      const geo = { lat: 39.7, lng: -104.9, accuracy: "precise" as const };

      it("rejects one at the top level of an object attribute, sending no QueryCommand", async () => {
        expect.assertions(3);

        await expect(
          // @ts-expect-error: region is not a field the location declares
          Warehouse.query("w1", {
            filter: {
              location: { city: "Denver", state: "CO", region: "west" }
            }
          })
        ).rejects.toThrow(undeclared("location", "region"));
        expect(mockSend.mock.calls).toEqual([]);
        expect(mockedQueryCommand.mock.calls).toEqual([]);
      });

      it("rejects one inside a nested object, in an IN element and inside an $or block, sending no QueryCommand", async () => {
        expect.assertions(5);

        await expect(
          // @ts-expect-error: alt is not a field the geo declares
          MyClassWithAllAttributeTypes.query("123", {
            filter: {
              addressAttribute: {
                street: "1 Main St",
                city: "Denver",
                geo: { ...geo, alt: 1600 },
                scores: [1]
              }
            }
          })
        ).rejects.toThrow(undeclared("addressAttribute", "geo.alt"));
        await expect(
          // @ts-expect-error: alt is not a field the geo declares
          MyClassWithAllAttributeTypes.query("123", {
            filter: { "addressAttribute.geo": [geo, { ...geo, alt: 1600 }] }
          })
        ).rejects.toThrow(undeclared("addressAttribute.geo", "alt"));
        await expect(
          // @ts-expect-error: alt is not a field the geo declares
          MyClassWithAllAttributeTypes.query("123", {
            filter: {
              $or: [
                { stringAttribute: "a" },
                { "addressAttribute.geo": { ...geo, alt: 1600 } }
              ]
            }
          })
        ).rejects.toThrow(undeclared("addressAttribute.geo", "alt"));
        expect(mockSend.mock.calls).toEqual([]);
        expect(mockedQueryCommand.mock.calls).toEqual([]);
      });
    });
    describe("a filter key the entity does not declare", () => {
      // The partition's attributes, which the query builder resolves a filter
      // key against: the Warehouse's own and those of its Shipments
      const unknownKey = (key: string, attribute: string): FilterError =>
        new FilterError(
          `Invalid filter key "${key}": attribute "${attribute}" does not exist on this entity. Valid attributes are: id, type, createdAt, updatedAt, destination, dimensions, warehouseId, pk, sk, name, location`
        );

      it("throws a FilterError for an undeclared attribute, sending no QueryCommand", async () => {
        expect.assertions(3);

        await expect(
          // @ts-expect-error: region is not an attribute of the partition
          Warehouse.query("w1", { filter: { region: "west" } })
        ).rejects.toEqual(unknownKey("region", "region"));
        expect(mockSend.mock.calls).toEqual([]);
        expect(mockedQueryCommand.mock.calls).toEqual([]);
      });

      it("throws a FilterError for a dot path whose attribute is undeclared, sending no QueryCommand", async () => {
        expect.assertions(3);

        await expect(
          // @ts-expect-error: colour is not an attribute of the partition
          Warehouse.query("w1", { filter: { "colour.shade": "red" } })
        ).rejects.toEqual(unknownKey("colour.shade", "colour"));
        expect(mockSend.mock.calls).toEqual([]);
        expect(mockedQueryCommand.mock.calls).toEqual([]);
      });

      it("throws a FilterError for an undeclared attribute inside an $or block, sending no QueryCommand", async () => {
        expect.assertions(3);

        await expect(
          // @ts-expect-error: region is not an attribute of the partition
          Warehouse.query("w1", {
            filter: { $or: [{ name: "Main" }, { region: "west" }] }
          })
        ).rejects.toEqual(unknownKey("region", "region"));
        expect(mockSend.mock.calls).toEqual([]);
        expect(mockedQueryCommand.mock.calls).toEqual([]);
      });

      it("throws a FilterError for an $or nested directly in an $or block, sending no QueryCommand", async () => {
        expect.assertions(3);

        // Only an untyped caller can write this: the block's key "$or" names
        // no attribute, so it is refused like any other undeclared key
        await expect(
          // @ts-expect-error: an $or block takes attribute keys, not another $or
          Warehouse.query("w1", {
            filter: { $or: [{ $or: [{ name: "Main" }] }] }
          })
        ).rejects.toEqual(unknownKey("$or", "$or"));
        expect(mockSend.mock.calls).toEqual([]);
        expect(mockedQueryCommand.mock.calls).toEqual([]);
      });
    });
  });

  describe("queries by PK only", () => {
    const operationSharedAssertions = (
      result: QueryResults<Customer>
    ): void => {
      expect(result).toEqual([
        {
          pk: "Customer#123",
          sk: "Customer",
          id: "123",
          type: "Customer",
          address: "11 Some St",
          name: "Some Customer",
          createdAt: new Date("2021-09-15T04:26:31.148Z"),
          updatedAt: new Date("2022-09-15T04:26:31.148Z")
        },
        {
          pk: "Customer#123",
          sk: "Order#001",
          id: "001",
          type: "Order",
          customerId: "123",
          orderDate: new Date("2022-10-17T09:31:15.148Z"),
          paymentMethodId: "987",
          createdAt: new Date("2021-10-15T09:31:15.148Z"),
          updatedAt: new Date("2022-10-16T09:31:15.148Z")
        },
        {
          pk: "Customer#123",
          sk: "Order#002",
          id: "002",
          type: "Order",
          customerId: "123",
          orderDate: new Date("2022-10-30T09:31:15.148Z"),
          paymentMethodId: "654",
          createdAt: new Date("2021-10-21T09:31:15.148Z"),
          updatedAt: new Date("2022-10-22T09:31:15.148Z")
        },
        {
          pk: "Customer#123",
          sk: "Order#003",
          id: "003",
          type: "Order",
          customerId: "123",
          orderDate: new Date("2022-11-30T09:31:15.148Z"),
          paymentMethodId: "321",
          createdAt: new Date("2021-11-21T09:31:15.148Z"),
          updatedAt: new Date("2022-11-22T09:31:15.148Z")
        },
        {
          pk: "Customer#123",
          sk: "PaymentMethod#004",
          id: "004",
          type: "PaymentMethod",
          customerId: "123",
          lastFour: "9876",
          createdAt: new Date("2021-10-01T12:31:21.148Z"),
          updatedAt: new Date("2022-10-02T12:31:21.148Z")
        },
        {
          pk: "Customer#123",
          sk: "PaymentMethod#005",
          id: "005",
          type: "PaymentMethod",
          customerId: "123",
          lastFour: "6543",
          createdAt: new Date("2021-10-04T12:31:21.148Z"),
          updatedAt: new Date("2022-10-05T12:31:21.148Z")
        }
      ]);

      result.forEach((res, _index) => {
        if (res.type === "Customer") expect(res).toBeInstanceOf(Customer);
        else if (res.type === "Order") expect(res).toBeInstanceOf(Order);
        else if (res.type === "PaymentMethod")
          expect(res).toBeInstanceOf(PaymentMethod);
        else throw new Error("Unexpected test type");
      });

      expect(mockedQueryCommand.mock.calls).toEqual([
        [
          {
            TableName: "mock-table",
            KeyConditionExpression: "#PK = :PK1",
            ExpressionAttributeNames: { "#PK": "PK" },
            ExpressionAttributeValues: { ":PK1": "Customer#123" },
            ConsistentRead: false
          }
        ]
      ]);
      expect(mockSend.mock.calls).toEqual([[{ name: "QueryCommand" }]]);
    };

    beforeEach(() => {
      const customer: MockTableEntityTableItem<Customer> = {
        PK: "Customer#123",
        SK: "Customer",
        Id: "123",
        Name: "Some Customer",
        Address: "11 Some St",
        Type: "Customer",
        CreatedAt: "2021-09-15T04:26:31.148Z",
        UpdatedAt: "2022-09-15T04:26:31.148Z"
      };

      // Denormalized Order in Customer Partition
      const order1: MockTableEntityTableItem<Order> = {
        PK: "Customer#123",
        SK: "Order#001",
        Id: "001",
        Type: "Order",
        CustomerId: customer.Id,
        PaymentMethodId: "987",
        OrderDate: "2022-10-17T09:31:15.148Z",
        CreatedAt: "2021-10-15T09:31:15.148Z",
        UpdatedAt: "2022-10-16T09:31:15.148Z"
      };

      // Denormalized Order in Customer Partition
      const order2: MockTableEntityTableItem<Order> = {
        PK: "Customer#123",
        SK: "Order#002",
        Id: "002",
        Type: "Order",
        CustomerId: customer.Id,
        PaymentMethodId: "654",
        OrderDate: "2022-10-30T09:31:15.148Z",
        CreatedAt: "2021-10-21T09:31:15.148Z",
        UpdatedAt: "2022-10-22T09:31:15.148Z"
      };

      // Denormalized Order in Customer Partition
      const order3: MockTableEntityTableItem<Order> = {
        PK: "Customer#123",
        SK: "Order#003",
        Id: "003",
        Type: "Order",
        CustomerId: customer.Id,
        PaymentMethodId: "321",
        OrderDate: "2022-11-30T09:31:15.148Z",
        CreatedAt: "2021-11-21T09:31:15.148Z",
        UpdatedAt: "2022-11-22T09:31:15.148Z"
      };

      // Denormalized PaymentMethod in Customer Partition
      const paymentMethod1: MockTableEntityTableItem<PaymentMethod> = {
        PK: "Customer#123",
        SK: "PaymentMethod#004",
        Id: "004",
        Type: "PaymentMethod",
        LastFour: "9876",
        CustomerId: customer.Id,
        CreatedAt: "2021-10-01T12:31:21.148Z",
        UpdatedAt: "2022-10-02T12:31:21.148Z"
      };

      // Denormalized PaymentMethod in Customer Partition
      const paymentMethod2: MockTableEntityTableItem<PaymentMethod> = {
        PK: "Customer#123",
        SK: "PaymentMethod#005",
        Id: "005",
        Type: "PaymentMethod",
        LastFour: "6543",
        CustomerId: customer.Id,
        CreatedAt: "2021-10-04T12:31:21.148Z",
        UpdatedAt: "2022-10-05T12:31:21.148Z"
      };

      mockQuery.mockResolvedValueOnce({
        Items: [
          customer,
          order1,
          order2,
          order3,
          paymentMethod1,
          paymentMethod2
        ]
      });
    });

    it("queryByKeys", async () => {
      expect.assertions(9);

      const result = await Customer.query({ pk: "Customer#123" });

      operationSharedAssertions(result);
    });

    it("queryByEntity", async () => {
      expect.assertions(9);

      const result = await Customer.query("123");

      operationSharedAssertions(result);
    });
  });

  describe("queries by PK and SK", () => {
    const operationSharedAssertions = (
      result: QueryResults<Customer>
    ): void => {
      expect(result).toEqual([
        {
          pk: "Customer#123",
          sk: "Order#001",
          id: "001",
          type: "Order",
          customerId: "123",
          orderDate: new Date("2022-10-17T09:31:15.148Z"),
          paymentMethodId: "987",
          createdAt: new Date("2021-10-15T09:31:15.148Z"),
          updatedAt: new Date("2022-10-16T09:31:15.148Z")
        }
      ]);
      expect(result[0]).toBeInstanceOf(Order);

      expect(mockedQueryCommand.mock.calls).toEqual([
        [
          {
            TableName: "mock-table",
            KeyConditionExpression: "#PK = :PK1 AND #SK = :SK2",
            ExpressionAttributeNames: { "#PK": "PK", "#SK": "SK" },
            ExpressionAttributeValues: {
              ":PK1": "Customer#123",
              ":SK2": "Order#001"
            },
            ConsistentRead: false
          }
        ]
      ]);
      expect(mockSend.mock.calls).toEqual([[{ name: "QueryCommand" }]]);
    };

    beforeEach(() => {
      // Denormalized Order in Customer Partition
      const order: MockTableEntityTableItem<Order> = {
        PK: "Customer#123",
        SK: "Order#001",
        Id: "001",
        Type: "Order",
        CustomerId: "123",
        PaymentMethodId: "987",
        OrderDate: "2022-10-17T09:31:15.148Z",
        CreatedAt: "2021-10-15T09:31:15.148Z",
        UpdatedAt: "2022-10-16T09:31:15.148Z"
      };

      mockQuery.mockResolvedValueOnce({
        Items: [order]
      });
    });

    it("queryByKeys", async () => {
      expect.assertions(4);

      const result = await Customer.query({
        pk: "Customer#123",
        sk: "Order#001"
      });

      operationSharedAssertions(result);
    });

    it("queryByEntity", async () => {
      expect.assertions(4);

      const result = await Customer.query("123", {
        skCondition: "Order#001"
      });

      operationSharedAssertions(result);
    });
  });

  describe("queries by PK SK begins with", () => {
    const operationSharedAssertions = (
      result: QueryResults<Customer>
    ): void => {
      expect(result).toEqual([
        {
          pk: "Customer#123",
          sk: "Order#001",
          id: "001",
          type: "Order",
          customerId: "123",
          orderDate: new Date("2022-10-17T09:31:15.148Z"),
          paymentMethodId: "987",
          createdAt: new Date("2021-10-15T09:31:15.148Z"),
          updatedAt: new Date("2022-10-16T09:31:15.148Z")
        },
        {
          pk: "Customer#123",
          sk: "Order#002",
          id: "002",
          type: "Order",
          customerId: "123",
          orderDate: new Date("2022-10-30T09:31:15.148Z"),
          paymentMethodId: "654",
          createdAt: new Date("2021-10-21T09:31:15.148Z"),
          updatedAt: new Date("2022-10-22T09:31:15.148Z")
        },
        {
          pk: "Customer#123",
          sk: "Order#003",
          id: "003",
          type: "Order",
          customerId: "123",
          orderDate: new Date("2022-11-30T09:31:15.148Z"),
          paymentMethodId: "321",
          createdAt: new Date("2021-11-21T09:31:15.148Z"),
          updatedAt: new Date("2022-11-22T09:31:15.148Z")
        }
      ]);
      result.forEach(res => {
        expect(res).toBeInstanceOf(Order);
      });

      expect(mockedQueryCommand.mock.calls).toEqual([
        [
          {
            TableName: "mock-table",
            KeyConditionExpression: "#PK = :PK1 AND begins_with(#SK, :SK2)",
            ExpressionAttributeNames: { "#PK": "PK", "#SK": "SK" },
            ExpressionAttributeValues: {
              ":PK1": "Customer#123",
              ":SK2": "Order"
            },
            ConsistentRead: false
          }
        ]
      ]);
      expect(mockSend.mock.calls).toEqual([[{ name: "QueryCommand" }]]);
    };

    beforeEach(() => {
      // Denormalized Order in Customer Partition
      const order1: MockTableEntityTableItem<Order> = {
        PK: "Customer#123",
        SK: "Order#001",
        Id: "001",
        Type: "Order",
        CustomerId: "123",
        PaymentMethodId: "987",
        OrderDate: "2022-10-17T09:31:15.148Z",
        CreatedAt: "2021-10-15T09:31:15.148Z",
        UpdatedAt: "2022-10-16T09:31:15.148Z"
      };

      // Denormalized Order in Customer Partition
      const order2: MockTableEntityTableItem<Order> = {
        PK: "Customer#123",
        SK: "Order#002",
        Id: "002",
        Type: "Order",
        CustomerId: "123",
        PaymentMethodId: "654",
        OrderDate: "2022-10-30T09:31:15.148Z",
        CreatedAt: "2021-10-21T09:31:15.148Z",
        UpdatedAt: "2022-10-22T09:31:15.148Z"
      };

      // Denormalized Order in Customer Partition
      const order3: MockTableEntityTableItem<Order> = {
        PK: "Customer#123",
        SK: "Order#003",
        Id: "003",
        Type: "Order",
        CustomerId: "123",
        PaymentMethodId: "321",
        OrderDate: "2022-11-30T09:31:15.148Z",
        CreatedAt: "2021-11-21T09:31:15.148Z",
        UpdatedAt: "2022-11-22T09:31:15.148Z"
      };

      mockQuery.mockResolvedValueOnce({
        Items: [order1, order2, order3]
      });
    });

    it("queryByKeys", async () => {
      expect.assertions(6);

      const result = await Customer.query({
        pk: "Customer#123",
        sk: { $beginsWith: "Order" }
      });

      operationSharedAssertions(result);
    });

    it("queryByEntity", async () => {
      expect.assertions(6);

      const result = await Customer.query("123", {
        skCondition: { $beginsWith: "Order" }
      });

      operationSharedAssertions(result);
    });
  });

  describe("queries with filter on attributes that are part of included entities", () => {
    const operationSharedAssertions = (
      result: QueryResults<Customer>
    ): void => {
      expect(result).toEqual([
        {
          pk: "Customer#123",
          sk: "PaymentMethod#004",
          id: "004",
          type: "PaymentMethod",
          customerId: "123",
          lastFour: "9876",
          createdAt: new Date("2021-10-01T12:31:21.148Z"),
          updatedAt: new Date("2022-10-02T12:31:21.148Z")
        }
      ]);

      result.forEach(res => {
        expect(res).toBeInstanceOf(PaymentMethod);
      });

      expect(mockedQueryCommand.mock.calls).toEqual([
        [
          {
            ExpressionAttributeNames: {
              "#PK": "PK",
              "#Type": "Type",
              "#LastFour": "LastFour"
            },
            ExpressionAttributeValues: {
              ":PK3": "Customer#123",
              ":Type1": "PaymentMethod",
              ":LastFour2": "9876"
            },
            FilterExpression: "#Type = :Type1 AND #LastFour = :LastFour2",
            KeyConditionExpression: "#PK = :PK3",
            TableName: "mock-table",
            ConsistentRead: false
          }
        ]
      ]);
      expect(mockSend.mock.calls).toEqual([[{ name: "QueryCommand" }]]);
    };

    beforeEach(() => {
      // Denormalized PaymentMethod in Customer Partition
      const paymentMethod: MockTableEntityTableItem<PaymentMethod> = {
        PK: "Customer#123",
        SK: "PaymentMethod#004",
        Id: "004",
        Type: "PaymentMethod",
        LastFour: "9876",
        CustomerId: "123",
        CreatedAt: "2021-10-01T12:31:21.148Z",
        UpdatedAt: "2022-10-02T12:31:21.148Z"
      };

      mockQuery.mockResolvedValueOnce({
        Items: [paymentMethod]
      });
    });

    it("queryByKeys", async () => {
      expect.assertions(4);

      const result = await Customer.query(
        { pk: "Customer#123" },
        {
          filter: {
            type: "PaymentMethod",
            lastFour: "9876"
          }
        }
      );

      operationSharedAssertions(result);
    });

    it("queryByEntity", async () => {
      expect.assertions(4);

      const result = await Customer.query("123", {
        filter: {
          type: "PaymentMethod",
          lastFour: "9876"
        }
      });

      operationSharedAssertions(result);
    });
  });

  describe("can perform complex queries (arbitrary example)", () => {
    const operationSharedAssertions = (
      result: QueryResults<Customer>
    ): void => {
      expect(result).toEqual([
        {
          pk: "Customer#123",
          sk: "Customer",
          address: "11 Some St",
          id: "123",
          name: "Some Customer",
          type: "Customer",
          createdAt: new Date("2021-09-15T04:26:31.148Z"),
          updatedAt: new Date("2022-09-15T04:26:31.148Z")
        }
      ]);
      result.forEach((res, _index) => {
        expect(res).toBeInstanceOf(Customer);
      });

      expect(mockedQueryCommand.mock.calls).toEqual([
        [
          {
            TableName: "mock-table",
            KeyConditionExpression: "#PK = :PK7 AND begins_with(#SK, :SK8)",
            ExpressionAttributeNames: {
              "#Address": "Address",
              "#Name": "Name",
              "#PK": "PK",
              "#SK": "SK",
              "#Type": "Type",
              "#CreatedAt": "CreatedAt"
            },
            ExpressionAttributeValues: {
              ":Address1": "11 Some St",
              ":Address2": "22 Other St",
              ":Name6": "Some Customer",
              ":PK7": "Customer#123",
              ":SK8": "Order",
              ":Type4": "Order",
              ":Type5": "PaymentMethod",
              ":CreatedAt3": "2021-09-15T"
            },
            // The one $or block is one group already; a second pair around it
            // is rejected by DynamoDB as redundant parentheses
            FilterExpression:
              "(#Address IN (:Address1,:Address2) AND begins_with(#CreatedAt, :CreatedAt3)) AND (#Type IN (:Type4,:Type5) AND #Name = :Name6)",
            ConsistentRead: false
          }
        ]
      ]);
      expect(mockSend.mock.calls).toEqual([[{ name: "QueryCommand" }]]);
    };

    beforeEach(() => {
      const customer: MockTableEntityTableItem<Customer> = {
        PK: "Customer#123",
        SK: "Customer",
        Id: "123",
        Name: "Some Customer",
        Address: "11 Some St",
        Type: "Customer",
        CreatedAt: "2021-09-15T04:26:31.148Z",
        UpdatedAt: "2022-09-15T04:26:31.148Z"
      };

      mockQuery.mockResolvedValueOnce({
        Items: [customer]
      });
    });

    it("queryByKeys", async () => {
      expect.assertions(4);

      const result = await Customer.query(
        {
          pk: "Customer#123",
          sk: { $beginsWith: "Order" }
        },
        {
          filter: {
            type: ["Order", "PaymentMethod"],
            name: "Some Customer",
            $or: [
              {
                address: ["11 Some St", "22 Other St"],
                createdAt: { $beginsWith: "2021-09-15T" }
              }
            ]
          }
        }
      );

      operationSharedAssertions(result);
    });

    it("queryByEntity", async () => {
      expect.assertions(4);

      const result = await Customer.query("123", {
        skCondition: { $beginsWith: "Order" },
        filter: {
          type: "Order",
          customerId: "cust-1",
          $or: [
            {
              orderDate: { $beginsWith: "2023-01-15" },
              paymentMethodId: "pm-1"
            },
            {
              createdAt: { $beginsWith: "2021-09-15T" }
            }
          ]
        }
      });

      expect(result).toEqual([
        {
          pk: "Customer#123",
          sk: "Customer",
          address: "11 Some St",
          id: "123",
          name: "Some Customer",
          type: "Customer",
          createdAt: new Date("2021-09-15T04:26:31.148Z"),
          updatedAt: new Date("2022-09-15T04:26:31.148Z")
        }
      ]);
      result.forEach(res => {
        expect(res).toBeInstanceOf(Customer);
      });

      expect(mockedQueryCommand.mock.calls).toEqual([
        [
          {
            TableName: "mock-table",
            KeyConditionExpression: "#PK = :PK6 AND begins_with(#SK, :SK7)",
            ExpressionAttributeNames: {
              "#CreatedAt": "CreatedAt",
              "#CustomerId": "CustomerId",
              "#OrderDate": "OrderDate",
              "#PK": "PK",
              "#PaymentMethodId": "PaymentMethodId",
              "#SK": "SK",
              "#Type": "Type"
            },
            ExpressionAttributeValues: {
              ":CreatedAt3": "2021-09-15T",
              ":CustomerId5": "cust-1",
              ":OrderDate1": "2023-01-15",
              ":PK6": "Customer#123",
              ":PaymentMethodId2": "pm-1",
              ":SK7": "Order",
              ":Type4": "Order"
            },
            FilterExpression:
              "((begins_with(#OrderDate, :OrderDate1) AND #PaymentMethodId = :PaymentMethodId2) OR begins_with(#CreatedAt, :CreatedAt3)) AND (#Type = :Type4 AND #CustomerId = :CustomerId5)",
            ConsistentRead: false
          }
        ]
      ]);
      expect(mockSend.mock.calls).toEqual([[{ name: "QueryCommand" }]]);
    });
  });

  describe("can perform complete queries with 'OR' (arbitrary example)", () => {
    const operationSharedAssertions = (result: QueryResults<Course>): void => {
      expect(result).toEqual([
        {
          myPk: "Course|123",
          mySk: "Course",
          id: "123",
          type: "Course",
          name: "Potions",
          createdAt: new Date("2021-09-15T04:26:31.148Z"),
          updatedAt: new Date("2022-09-15T04:26:31.148Z")
        },
        {
          myPk: "Course|123",
          mySk: "Assignment|003",
          id: "003",
          type: "Assignment",
          title: "Assignment-1",
          courseId: "123",
          createdAt: new Date("2023-01-15T12:12:18.123Z"),
          updatedAt: new Date("2023-02-15T08:31:15.148Z")
        }
      ]);
      expect(result[0]).toBeInstanceOf(Course);
      expect(result[1]).toBeInstanceOf(Assignment);
      expect(mockedQueryCommand.mock.calls).toEqual([
        [
          {
            TableName: "other-table",
            KeyConditionExpression: "#myPk = :myPk11",
            ExpressionAttributeNames: {
              "#createdAt": "createdAt",
              "#id": "id",
              "#myPk": "myPk",
              "#name": "name",
              "#title": "title",
              "#type": "type",
              "#updatedAt": "updatedAt"
            },
            ExpressionAttributeValues: {
              ":createdAt10": "202",
              ":createdAt5": "2023",
              ":id7": "123",
              ":myPk11": "Course|123",
              ":name1": "Defense Against The Dark Arts",
              ":title3": "Assignment-1",
              ":title4": "Assignment-2",
              ":type6": "Assignment",
              ":type8": "Course",
              ":type9": "Assignment",
              ":updatedAt2": "2023-02-15"
            },
            FilterExpression:
              "((#name = :name1 AND begins_with(#updatedAt, :updatedAt2)) OR (#title IN (:title3,:title4) AND begins_with(#createdAt, :createdAt5) AND #type = :type6) OR #id = :id7) AND (#type IN (:type8,:type9) AND begins_with(#createdAt, :createdAt10))",
            ConsistentRead: false
          }
        ]
      ]);
      expect(mockSend.mock.calls).toEqual([[{ name: "QueryCommand" }]]);
    };

    beforeEach(() => {
      // Entity representing the partition being queried on
      const course: OtherTableEntityTableItem<Course> = {
        myPk: "Course|123",
        mySk: "Course",
        id: "123",
        type: "Course",
        name: "Potions",
        createdAt: "2021-09-15T04:26:31.148Z",
        updatedAt: "2022-09-15T04:26:31.148Z"
      };

      // Assignment record denormalized to Course partition
      const assignment: OtherTableEntityTableItem<Assignment> = {
        myPk: "Course|123",
        mySk: "Assignment|003",
        id: "003",
        title: "Assignment-1",
        type: "Assignment",
        courseId: course.id,
        createdAt: "2023-01-15T12:12:18.123Z",
        updatedAt: "2023-02-15T08:31:15.148Z"
      };

      mockQuery.mockResolvedValueOnce({
        Items: [course, assignment]
      });
    });

    it("queryByKeys", async () => {
      expect.assertions(5);

      const result = await Course.query(
        {
          myPk: "Course|123"
        },
        {
          filter: {
            type: ["Course", "Assignment"],
            createdAt: { $beginsWith: "202" },
            $or: [
              {
                name: "Defense Against The Dark Arts",
                updatedAt: { $beginsWith: "2023-02-15" }
              },
              {
                title: ["Assignment-1", "Assignment-2"],
                createdAt: { $beginsWith: "2023" },
                type: "Assignment"
              },
              {
                id: "123"
              }
            ]
          }
        }
      );

      operationSharedAssertions(result);
    });

    it("queryByEntity", async () => {
      expect.assertions(5);

      const result = await Course.query("123", {
        filter: {
          type: ["Course", "Assignment"],
          createdAt: { $beginsWith: "202" },
          $or: [
            {
              name: "Defense Against The Dark Arts",
              updatedAt: { $beginsWith: "2023-02-15" }
            },
            {
              title: ["Assignment-1", "Assignment-2"],
              createdAt: { $beginsWith: "2023" },
              type: "Assignment"
            },
            {
              id: "123"
            }
          ]
        }
      });

      operationSharedAssertions(result);
    });
  });

  describe("can query with consistent reads", () => {
    const operationSharedAssertions = (
      result: QueryResults<Customer>
    ): void => {
      expect(result).toEqual([
        {
          pk: "Customer#123",
          sk: "Customer",
          id: "123",
          type: "Customer",
          address: "11 Some St",
          name: "Some Customer",
          createdAt: new Date("2021-09-15T04:26:31.148Z"),
          updatedAt: new Date("2022-09-15T04:26:31.148Z")
        },
        {
          pk: "Customer#123",
          sk: "Order#001",
          id: "001",
          type: "Order",
          customerId: "123",
          orderDate: new Date("2022-10-17T09:31:15.148Z"),
          paymentMethodId: "987",
          createdAt: new Date("2021-10-15T09:31:15.148Z"),
          updatedAt: new Date("2022-10-16T09:31:15.148Z")
        },
        {
          pk: "Customer#123",
          sk: "Order#002",
          id: "002",
          type: "Order",
          customerId: "123",
          orderDate: new Date("2022-10-30T09:31:15.148Z"),
          paymentMethodId: "654",
          createdAt: new Date("2021-10-21T09:31:15.148Z"),
          updatedAt: new Date("2022-10-22T09:31:15.148Z")
        },
        {
          pk: "Customer#123",
          sk: "Order#003",
          id: "003",
          type: "Order",
          customerId: "123",
          orderDate: new Date("2022-11-30T09:31:15.148Z"),
          paymentMethodId: "321",
          createdAt: new Date("2021-11-21T09:31:15.148Z"),
          updatedAt: new Date("2022-11-22T09:31:15.148Z")
        },
        {
          pk: "Customer#123",
          sk: "PaymentMethod#004",
          id: "004",
          type: "PaymentMethod",
          customerId: "123",
          lastFour: "9876",
          createdAt: new Date("2021-10-01T12:31:21.148Z"),
          updatedAt: new Date("2022-10-02T12:31:21.148Z")
        },
        {
          pk: "Customer#123",
          sk: "PaymentMethod#005",
          id: "005",
          type: "PaymentMethod",
          customerId: "123",
          lastFour: "6543",
          createdAt: new Date("2021-10-04T12:31:21.148Z"),
          updatedAt: new Date("2022-10-05T12:31:21.148Z")
        }
      ]);

      result.forEach((res, _index) => {
        if (res.type === "Customer") expect(res).toBeInstanceOf(Customer);
        else if (res.type === "Order") expect(res).toBeInstanceOf(Order);
        else if (res.type === "PaymentMethod")
          expect(res).toBeInstanceOf(PaymentMethod);
        else throw new Error("Unexpected test type");
      });

      expect(mockedQueryCommand.mock.calls).toEqual([
        [
          {
            TableName: "mock-table",
            KeyConditionExpression: "#PK = :PK1",
            ExpressionAttributeNames: { "#PK": "PK" },
            ExpressionAttributeValues: { ":PK1": "Customer#123" },
            ConsistentRead: true
          }
        ]
      ]);
      expect(mockSend.mock.calls).toEqual([[{ name: "QueryCommand" }]]);
    };

    beforeEach(() => {
      const customer: MockTableEntityTableItem<Customer> = {
        PK: "Customer#123",
        SK: "Customer",
        Id: "123",
        Name: "Some Customer",
        Address: "11 Some St",
        Type: "Customer",
        CreatedAt: "2021-09-15T04:26:31.148Z",
        UpdatedAt: "2022-09-15T04:26:31.148Z"
      };

      // Denormalized Order in Customer Partition
      const order1: MockTableEntityTableItem<Order> = {
        PK: "Customer#123",
        SK: "Order#001",
        Id: "001",
        Type: "Order",
        CustomerId: customer.Id,
        PaymentMethodId: "987",
        OrderDate: "2022-10-17T09:31:15.148Z",
        CreatedAt: "2021-10-15T09:31:15.148Z",
        UpdatedAt: "2022-10-16T09:31:15.148Z"
      };

      // Denormalized Order in Customer Partition
      const order2: MockTableEntityTableItem<Order> = {
        PK: "Customer#123",
        SK: "Order#002",
        Id: "002",
        Type: "Order",
        CustomerId: customer.Id,
        PaymentMethodId: "654",
        OrderDate: "2022-10-30T09:31:15.148Z",
        CreatedAt: "2021-10-21T09:31:15.148Z",
        UpdatedAt: "2022-10-22T09:31:15.148Z"
      };

      // Denormalized Order in Customer Partition
      const order3: MockTableEntityTableItem<Order> = {
        PK: "Customer#123",
        SK: "Order#003",
        Id: "003",
        Type: "Order",
        CustomerId: customer.Id,
        PaymentMethodId: "321",
        OrderDate: "2022-11-30T09:31:15.148Z",
        CreatedAt: "2021-11-21T09:31:15.148Z",
        UpdatedAt: "2022-11-22T09:31:15.148Z"
      };

      // Denormalized PaymentMethod in Customer Partition
      const paymentMethod1: MockTableEntityTableItem<PaymentMethod> = {
        PK: "Customer#123",
        SK: "PaymentMethod#004",
        Id: "004",
        Type: "PaymentMethod",
        LastFour: "9876",
        CustomerId: customer.Id,
        CreatedAt: "2021-10-01T12:31:21.148Z",
        UpdatedAt: "2022-10-02T12:31:21.148Z"
      };

      // Denormalized PaymentMethod in Customer Partition
      const paymentMethod2: MockTableEntityTableItem<PaymentMethod> = {
        PK: "Customer#123",
        SK: "PaymentMethod#005",
        Id: "005",
        Type: "PaymentMethod",
        LastFour: "6543",
        CustomerId: customer.Id,
        CreatedAt: "2021-10-04T12:31:21.148Z",
        UpdatedAt: "2022-10-05T12:31:21.148Z"
      };

      mockQuery.mockResolvedValueOnce({
        Items: [
          customer,
          order1,
          order2,
          order3,
          paymentMethod1,
          paymentMethod2
        ]
      });
    });

    it("queryByKeys", async () => {
      expect.assertions(9);

      const result = await Customer.query(
        { pk: "Customer#123" },
        { consistentRead: true }
      );

      operationSharedAssertions(result);
    });

    it("queryByEntity", async () => {
      expect.assertions(9);

      const result = await Customer.query("123", { consistentRead: true });

      operationSharedAssertions(result);
    });
  });

  describe("queryByKeys specific test", () => {
    it("can query on an index", async () => {
      expect.assertions(6);

      // Denormalized Order in Customer Partition
      const order1: MockTableEntityTableItem<Order> = {
        PK: "Customer#123",
        SK: "Order#001",
        Id: "001",
        Type: "Order",
        CustomerId: "123",
        PaymentMethodId: "987",
        OrderDate: "2022-10-17T09:31:15.148Z",
        CreatedAt: "2021-10-15T09:31:15.148Z",
        UpdatedAt: "2022-10-16T09:31:15.148Z"
      };

      // Denormalized Order in Customer Partition
      const order2: MockTableEntityTableItem<Order> = {
        PK: "Customer#123",
        SK: "Order#002",
        Id: "002",
        Type: "Order",
        CustomerId: "123",
        PaymentMethodId: "654",
        OrderDate: "2022-10-30T09:31:15.148Z",
        CreatedAt: "2021-10-21T09:31:15.148Z",
        UpdatedAt: "2022-10-22T09:31:15.148Z"
      };

      // Denormalized Order in Customer Partition
      const order3: MockTableEntityTableItem<Order> = {
        PK: "Customer#123",
        SK: "Order#003",
        Id: "003",
        Type: "Order",
        CustomerId: "123",
        PaymentMethodId: "321",
        OrderDate: "2022-11-30T09:31:15.148Z",
        CreatedAt: "2021-11-21T09:31:15.148Z",
        UpdatedAt: "2022-11-22T09:31:15.148Z"
      };

      mockQuery.mockResolvedValueOnce({
        Items: [order1, order2, order3]
      });

      const result = await Customer.query(
        {
          pk: "Customer#123",
          sk: { $beginsWith: "Order" }
        },
        { indexName: "myIndex" }
      );

      expect(result).toEqual([
        {
          pk: "Customer#123",
          sk: "Order#001",
          id: "001",
          type: "Order",
          customerId: "123",
          orderDate: new Date("2022-10-17T09:31:15.148Z"),
          paymentMethodId: "987",
          createdAt: new Date("2021-10-15T09:31:15.148Z"),
          updatedAt: new Date("2022-10-16T09:31:15.148Z")
        },
        {
          pk: "Customer#123",
          sk: "Order#002",
          id: "002",
          type: "Order",
          customerId: "123",
          orderDate: new Date("2022-10-30T09:31:15.148Z"),
          paymentMethodId: "654",
          createdAt: new Date("2021-10-21T09:31:15.148Z"),
          updatedAt: new Date("2022-10-22T09:31:15.148Z")
        },
        {
          pk: "Customer#123",
          sk: "Order#003",
          id: "003",
          type: "Order",
          customerId: "123",
          orderDate: new Date("2022-11-30T09:31:15.148Z"),
          paymentMethodId: "321",
          createdAt: new Date("2021-11-21T09:31:15.148Z"),
          updatedAt: new Date("2022-11-22T09:31:15.148Z")
        }
      ]);
      result.forEach(res => {
        expect(res).toBeInstanceOf(Order);
      });

      expect(mockedQueryCommand.mock.calls).toEqual([
        [
          {
            TableName: "mock-table",
            IndexName: "myIndex",
            KeyConditionExpression: "#PK = :PK1 AND begins_with(#SK, :SK2)",
            ExpressionAttributeNames: { "#PK": "PK", "#SK": "SK" },
            ExpressionAttributeValues: {
              ":PK1": "Customer#123",
              ":SK2": "Order"
            },
            ConsistentRead: false
          }
        ]
      ]);
      expect(mockSend.mock.calls).toEqual([[{ name: "QueryCommand" }]]);
    });

    describe("types", () => {
      beforeEach(() => {
        mockQuery.mockResolvedValueOnce({
          Items: []
        });
      });

      it("types a polymorphic type field in results and filters", async () => {
        // @ts-expect-no-error: the type field filters on the target type names
        const results = await Photo.query("1", {
          filter: { type: "Photo", ownerType: "Showroom" }
        });

        // @ts-expect-error: 'Order' is not a target of ownerId
        await Photo.query("1", {
          filter: { type: "Photo", ownerType: "Order" }
        }).catch(() => {
          Logger.log("Testing types");
        });

        const photo = results.find(item => item.type === "Photo");
        if (photo?.type === "Photo") {
          // @ts-expect-no-error: the type field reads as the target type names
          const name: "Product" | "Showroom" = photo.ownerType;
          Logger.log(name);
        }
      });

      it("does not serialize relationships", async () => {
        const result = await PaymentMethod.query({
          pk: "PaymentMethod#123"
        });

        const paymentMethod = result[0];

        if (paymentMethod !== undefined) {
          // @ts-expect-error: Query does not include HasOne or BelongsTo associations
          Logger.log(paymentMethod.customer);

          // @ts-expect-error: Query does not include HasMany relationship associations
          Logger.log(paymentMethod.orders);
        }
      });

      it("return value includes objectAttribute with correct nested types", async () => {
        const result = await MyClassWithAllAttributeTypes.query({
          pk: "MyClassWithAllAttributeTypes#123"
        });

        const item = result[0];

        if (item !== undefined) {
          // @ts-expect-no-error: objectAttribute is accessible on return value
          Logger.log(item.objectAttribute);

          // @ts-expect-no-error: nested string field is accessible
          Logger.log(item.objectAttribute.name);

          // @ts-expect-no-error: nested string field is accessible
          Logger.log(item.objectAttribute.email);

          // @ts-expect-no-error: nested array field is accessible
          Logger.log(item.objectAttribute.tags);

          // @ts-expect-no-error: array item is a string
          Logger.log(item.objectAttribute.tags[0]);
        }
      });

      it("return value objectAttribute fields have correct types (rejects wrong type assignments)", async () => {
        const result = await MyClassWithAllAttributeTypes.query({
          pk: "MyClassWithAllAttributeTypes#123"
        });

        const item = result[0];

        if (item !== undefined) {
          // @ts-expect-error: name is string, not number
          const nameAsNum: number = item.objectAttribute.name;
          Logger.log(nameAsNum);

          // @ts-expect-error: tags is string[], not number[]
          const tagsAsNums: number[] = item.objectAttribute.tags;
          Logger.log(tagsAsNums);

          // @ts-expect-error: nonExistent is not in the schema
          Logger.log(item.objectAttribute.nonExistent);
        }
      });

      it("return value addressAttribute is accessible directly (non-nullable)", async () => {
        const result = await MyClassWithAllAttributeTypes.query({
          pk: "MyClassWithAllAttributeTypes#123"
        });

        const item = result[0];

        if (item !== undefined) {
          // @ts-expect-no-error: addressAttribute is non-nullable, direct access is valid
          Logger.log(item.addressAttribute.city);
        }
      });

      it("return value addressAttribute is accessible directly and has correct nested types", async () => {
        const result = await MyClassWithAllAttributeTypes.query({
          pk: "MyClassWithAllAttributeTypes#123"
        });

        const item = result[0];

        if (item !== undefined) {
          // @ts-expect-no-error: direct access on non-nullable attribute
          Logger.log(item.addressAttribute.street);

          // @ts-expect-no-error: nested string field
          Logger.log(item.addressAttribute.city);

          // @ts-expect-no-error: nested nullable field can be number or undefined
          Logger.log(item.addressAttribute.zip);

          // @ts-expect-no-error: nested object field
          Logger.log(item.addressAttribute.geo.lat);

          // @ts-expect-no-error: nested object field
          Logger.log(item.addressAttribute.geo.lng);

          // @ts-expect-no-error: nested array field
          Logger.log(item.addressAttribute.scores);

          // @ts-expect-no-error: array item is a number
          Logger.log(item.addressAttribute.scores[0]);
        }
      });

      it("return value addressAttribute nested fields have correct types (rejects wrong assignments)", async () => {
        const result = await MyClassWithAllAttributeTypes.query({
          pk: "MyClassWithAllAttributeTypes#123"
        });

        const item = result[0];

        if (item !== undefined) {
          // @ts-expect-error: city is string, not number
          const cityAsNum: number = item.addressAttribute.city;
          Logger.log(cityAsNum);

          // @ts-expect-error: geo.lat is number, not string
          const latAsStr: string = item.addressAttribute.geo.lat;
          Logger.log(latAsStr);

          // @ts-expect-error: scores is number[], not string[]
          const scoresAsStrs: string[] = item.addressAttribute.scores;
          Logger.log(scoresAsStrs);

          // @ts-expect-error: nonExistent is not in the schema
          Logger.log(item.addressAttribute.nonExistent);
        }
      });

      it("return value objectAttribute enum field is typed as union of values", async () => {
        const result = await MyClassWithAllAttributeTypes.query({
          pk: "MyClassWithAllAttributeTypes#123"
        });

        const item = result[0];

        if (item !== undefined) {
          // @ts-expect-no-error: status is "active" | "inactive"
          const status: "active" | "inactive" = item.objectAttribute.status;
          Logger.log(status);

          // @ts-expect-error: status is "active" | "inactive", not number
          const statusAsNum: number = item.objectAttribute.status;
          Logger.log(statusAsNum);
        }
      });

      it("return value nested objectAttribute enum field is typed correctly", async () => {
        const result = await MyClassWithAllAttributeTypes.query({
          pk: "MyClassWithAllAttributeTypes#123"
        });

        const item = result[0];

        if (item !== undefined) {
          // @ts-expect-no-error: accuracy is "precise" | "approximate"
          const acc: "precise" | "approximate" =
            item.addressAttribute.geo.accuracy;
          Logger.log(acc);

          // @ts-expect-error: accuracy is "precise" | "approximate", not number
          const accAsNum: number = item.addressAttribute.geo.accuracy;
          Logger.log(accAsNum);
        }
      });

      it("return value nullable enum field supports null and undefined", async () => {
        const result = await MyClassWithAllAttributeTypes.query({
          pk: "MyClassWithAllAttributeTypes#123"
        });

        const item = result[0];

        // @ts-expect-no-error: enum field via direct access
        Logger.log(item?.addressAttribute.category);

        if (item !== undefined) {
          // @ts-expect-no-error: category is "home" | "work" | "other" | undefined
          const cat: "home" | "work" | "other" | undefined =
            item.addressAttribute.category;
          Logger.log(cat);
        }
      });

      it("return value date field on objectAttribute is typed as Date", async () => {
        const result = await MyClassWithAllAttributeTypes.query({
          pk: "MyClassWithAllAttributeTypes#123"
        });

        const item = result[0];

        if (item !== undefined) {
          // @ts-expect-no-error: createdDate is Date
          const d: Date = item.objectAttribute.createdDate;
          Logger.log(d);

          // @ts-expect-error: createdDate is Date, not string
          const dStr: string = item.objectAttribute.createdDate;
          Logger.log(dStr);
        }
      });

      it("allows query to be on both partition key and sort key", async () => {
        // @ts-expect-no-error: Can query on both partition key and sort key
        await Customer.query({ pk: "123", sk: "Order#001" });
      });

      it("allows query to be on both partition key and sort key with a beginsWithCondition", async () => {
        // @ts-expect-no-error: Can query on both partition key and sort key
        await Customer.query({ pk: "123", sk: { $beginsWith: "Order" } });
      });

      it("does not allow the partition key value if its the wrong type", async () => {
        expect.assertions(1);

        await expect(
          // @ts-expect-error: PartitionKey value must be a string
          Customer.query({ pk: 123, sk: "SomeVal" })
        ).rejects.toThrow(
          'Invalid filter value for attribute "pk": the value does not match the attribute\'s type'
        );
      });

      it("does not allow the sort key value if its the wrong type", async () => {
        expect.assertions(1);

        await expect(
          // @ts-expect-error: SortKey value must be a string
          Customer.query({ pk: "123", sk: 456 })
        ).rejects.toThrow(
          'Invalid filter value for attribute "sk": the value does not match the attribute\'s type'
        );
      });

      it("sort key is optional", async () => {
        // @ts-expect-no-error: SortKey is optional
        await Customer.query({ pk: "123" });
      });

      it("PartitionKey is required (Can't query on sort key only)", async () => {
        // @ts-expect-error: SortKey is optional
        await Customer.query({ sk: "123" });
      });

      it("key condition accepts key values", async () => {
        // @ts-expect-no-error: pk and sk are valid key conditions
        await Customer.query({ pk: "123", sk: "Order" });
      });

      it("key condition can only include key values", async () => {
        // @ts-expect-error: Can only query on keys for key condition
        await Customer.query({ pk: "123", name: "Testing" });
      });

      describe("index key condition values", () => {
        it("accepts a $beginsWith condition on an index attribute", async () => {
          // @ts-expect-no-error: $beginsWith is a valid condition on an indexed attribute
          await Customer.query(
            { name: { $beginsWith: "Test" } },
            { indexName: "MyIndex" }
          ).catch(() => {});
        });

        it("accepts a $between across two members of an enum index attribute", async () => {
          // @ts-expect-no-error: both bounds are declared members
          await MyClassWithAllAttributeTypes.query(
            { enumAttribute: { $between: ["val-1", "val-2"] } },
            { indexName: "MyIndex" }
          ).catch(() => {});
        });

        it("rejects a $between bound an enum index attribute does not declare", async () => {
          // @ts-expect-error: "val-3" is not a declared member
          await MyClassWithAllAttributeTypes.query(
            { enumAttribute: { $between: ["val-1", "val-3"] } },
            { indexName: "MyIndex" }
          ).catch(() => {});
        });

        it("rejects a nested key-conditions record as an attribute's condition", async () => {
          // Before 3.3.0 every index attribute was typed as a whole
          // KeyConditions record rather than a condition on that attribute,
          // and KeyConditions itself constrained nothing
          // @ts-expect-error: an index attribute takes a condition, not a record of conditions
          await Customer.query(
            { name: { someOtherAttribute: "Testing" } },
            { indexName: "MyIndex" }
          ).catch(() => {});
        });
      });

      describe("key condition ranges", () => {
        it("compiles a sort key range into the KeyConditionExpression", async () => {
          expect.assertions(1);

          mockQuery.mockResolvedValueOnce({ Items: [] });

          // A range here narrows what DynamoDB reads. The same range as a
          // filter would read the whole partition and discard rows after
          // @ts-expect-no-error: a sort key takes a single comparison
          await Customer.query("123", {
            skCondition: { $gte: "Order#100" }
          });

          expect(mockedQueryCommand.mock.calls).toEqual([
            [
              {
                TableName: "mock-table",
                KeyConditionExpression: "#PK = :PK1 AND #SK >= :SK2",
                ExpressionAttributeNames: {
                  "#PK": "PK",
                  "#SK": "SK"
                },
                ExpressionAttributeValues: {
                  ":PK1": "Customer#123",
                  ":SK2": "Order#100"
                },
                ConsistentRead: false
              }
            ]
          ]);
        });

        it("compiles a sort key $between into the KeyConditionExpression", async () => {
          expect.assertions(1);

          mockQuery.mockResolvedValueOnce({ Items: [] });

          // @ts-expect-no-error: both bounds are sort key values in the partition
          await Customer.query("123", {
            skCondition: { $between: ["Order#100", "Order#200"] }
          });

          expect(mockedQueryCommand.mock.calls).toEqual([
            [
              {
                TableName: "mock-table",
                KeyConditionExpression:
                  "#PK = :PK1 AND #SK BETWEEN :SK2 AND :SK3",
                ExpressionAttributeNames: {
                  "#PK": "PK",
                  "#SK": "SK"
                },
                ExpressionAttributeValues: {
                  ":PK1": "Customer#123",
                  ":SK2": "Order#100",
                  ":SK3": "Order#200"
                },
                ConsistentRead: false
              }
            ]
          ]);
        });

        it("numbers a filter's placeholders after the key condition's", async () => {
          expect.assertions(1);

          mockQuery.mockResolvedValueOnce({ Items: [] });

          // One builder compiles both under different vocabularies, so the
          // counter has to carry across them
          await Customer.query("123", {
            // @ts-expect-no-error: a sort key range alongside a filter range
            skCondition: { $gte: "Order#100" },
            filter: {
              orderDate: { $gte: new Date("2023-01-01T00:00:00.000Z") }
            }
          });

          expect(mockedQueryCommand.mock.calls).toEqual([
            [
              {
                TableName: "mock-table",
                FilterExpression: "#OrderDate >= :OrderDate1",
                KeyConditionExpression: "#PK = :PK2 AND #SK >= :SK3",
                ExpressionAttributeNames: {
                  "#PK": "PK",
                  "#SK": "SK",
                  "#OrderDate": "OrderDate"
                },
                ExpressionAttributeValues: {
                  ":OrderDate1": "2023-01-01T00:00:00.000Z",
                  ":PK2": "Customer#123",
                  ":SK3": "Order#100"
                },
                ConsistentRead: false
              }
            ]
          ]);
        });

        it("rejects composed comparisons on a sort key", async () => {
          expect.assertions(1);

          await expect(
            // @ts-expect-error: DynamoDB allows one condition on the sort key
            Customer.query("123", {
              skCondition: { $gte: "Order#100", $lt: "Order#200" }
            })
          ).rejects.toThrow(
            'Composed comparisons are not supported in key conditions. Attribute "sk" has 2 comparison operands, and DynamoDB allows one condition on the sort key — use $between for a two-sided range'
          );
        });

        it("constrains a sort key range operand to the partition's entities", async () => {
          // @ts-expect-error: Person is not in Customer's partition
          await Customer.query("123", {
            skCondition: { $gte: "Person#1" }
          }).catch(() => {});
        });

        it("rejects a non-equality condition on the partition key", async () => {
          expect.assertions(1);

          // The partition key's value selects the partition to read, so there
          // is nothing for another condition to narrow. The type already
          // rejects this; an untyped caller gets the FilterError
          await expect(
            // @ts-expect-error: the partition key takes a plain value
            Customer.query({ pk: { $gte: "Customer#100" }, sk: "Order" })
          ).rejects.toThrow(
            'Invalid key condition for attribute "pk": the partition key takes an equality. Its value selects the partition to read, so there is nothing for another condition to narrow'
          );
        });

        it("does not apply the partition key check to an index query", async () => {
          expect.assertions(1);

          mockQuery.mockResolvedValueOnce({ Items: [] });

          // indexName is a bare string, so dyna-record does not know the
          // index's key schema and cannot tell which attribute plays the
          // partition key role. The check is skipped rather than guessed at,
          // and DynamoDB rejects a bad index key condition itself
          await Customer.query(
            // @ts-expect-no-error: an index key condition takes a range
            { pk: { $gte: "Customer#100" } },
            { indexName: "MyIndex" }
          );

          expect(mockedQueryCommand.mock.calls).toEqual([
            [
              {
                TableName: "mock-table",
                IndexName: "MyIndex",
                KeyConditionExpression: "#PK >= :PK1",
                ExpressionAttributeNames: { "#PK": "PK" },
                ExpressionAttributeValues: { ":PK1": "Customer#100" },
                ConsistentRead: false
              }
            ]
          ]);
        });
      });

      describe("filters that compile to nothing", () => {
        it("omits FilterExpression when every condition was dropped", async () => {
          expect.assertions(1);

          mockQuery.mockResolvedValueOnce({ Items: [] });

          // The documented way to forward an optional input. The condition was
          // already dropped from the expression and its name already omitted,
          // but the empty expression was still attached — which DynamoDB
          // rejects with a ValidationException naming nothing useful
          const name: string | undefined = undefined;
          await Customer.query("123", { filter: { name } });

          expect(mockedQueryCommand.mock.calls).toEqual([
            [
              {
                TableName: "mock-table",
                KeyConditionExpression: "#PK = :PK1",
                ExpressionAttributeNames: { "#PK": "PK" },
                ExpressionAttributeValues: { ":PK1": "Customer#123" },
                ConsistentRead: false
              }
            ]
          ]);
        });

        it("omits FilterExpression for an $or whose blocks all dropped", async () => {
          expect.assertions(1);

          mockQuery.mockResolvedValueOnce({ Items: [] });

          await Customer.query("123", {
            filter: { $or: [{ name: undefined }] }
          });

          expect(mockedQueryCommand.mock.calls).toEqual([
            [
              {
                TableName: "mock-table",
                KeyConditionExpression: "#PK = :PK1",
                ExpressionAttributeNames: { "#PK": "PK" },
                ExpressionAttributeValues: { ":PK1": "Customer#123" },
                ConsistentRead: false
              }
            ]
          ]);
        });

        it("drops only the emptied block of an $or, with no stray OR", async () => {
          expect.assertions(1);

          mockQuery.mockResolvedValueOnce({ Items: [] });

          // Previously compiled to " OR #Name = :Name1" — a leading operator
          // with nothing on its left
          await Customer.query("123", {
            filter: { $or: [{ name: undefined }, { name: "Jane" }] }
          });

          expect(mockedQueryCommand.mock.calls).toEqual([
            [
              {
                TableName: "mock-table",
                FilterExpression: "#Name = :Name1",
                KeyConditionExpression: "#PK = :PK2",
                ExpressionAttributeNames: { "#PK": "PK", "#Name": "Name" },
                ExpressionAttributeValues: {
                  ":Name1": "Jane",
                  ":PK2": "Customer#123"
                },
                ConsistentRead: false
              }
            ]
          ]);
        });
      });

      describe("dot paths in a multi-entity partition", () => {
        it("resolves a nested field declared by one entity of the partition", async () => {
          // Warehouse's partition is Warehouse | Shipment, and location is
          // declared by Warehouse alone. EntityAttributesOnly is built on Omit,
          // which does not distribute, so a derivation over the whole union
          // sees only the keys every entity shares — the path resolved to
          // nothing and fell back to the stored form, while the builder
          // resolved the field exactly and validated in the declared form
          // @ts-expect-no-error: zip is declared as a number
          await Warehouse.query("123", {
            filter: { "location.zip": 1 }
          }).catch(() => {});
        });

        it("rejects a value the nested field cannot hold", async () => {
          // The divergence this closes: the type accepted any stored scalar
          // while the runtime validated against the field's own schema
          await expect(
            // @ts-expect-error: zip is a number, not a string
            Warehouse.query("123", { filter: { "location.zip": "1" } })
          ).rejects.toThrow(
            'Invalid filter value for attribute "location.zip": the value does not match the attribute\'s type'
          );
        });

        it("offers the operators the nested field's stored form carries", async () => {
          // Unreachable before the fix: the stored-form fallback offered no
          // per-field typing, so a comparison could not be written at all
          // @ts-expect-no-error: a number field carries the comparators
          await Warehouse.query("123", {
            filter: { "location.zip": { $gte: 1, $lt: 100 } }
          }).catch(() => {});

          // @ts-expect-error: and not $beginsWith, which a number has no form for
          await Warehouse.query("123", {
            filter: { "location.zip": { $beginsWith: "1" } }
          }).catch(() => {});
        });
      });

      describe("attributes declared by one entity of the partition", () => {
        it("takes the declared value without narrowing by type", async () => {
          expect.assertions(1);

          mockQuery.mockResolvedValueOnce({ Items: [] });

          // orderDate is on Order alone. EntityAttributesOnly uses Omit, which
          // does not distribute, so a keyof test over the partition union would
          // see only the keys every entity shares and send this down the
          // dot-path branch — leaving the attribute with no spelling that both
          // compiles and validates
          // @ts-expect-no-error: orderDate is declared as a Date
          await Customer.query("123", {
            filter: { orderDate: new Date("2023-01-15T12:12:18.123Z") }
          });

          expect(mockedQueryCommand.mock.calls).toEqual([
            [
              {
                TableName: "mock-table",
                FilterExpression: "#OrderDate = :OrderDate1",
                KeyConditionExpression: "#PK = :PK2",
                ExpressionAttributeNames: {
                  "#PK": "PK",
                  "#OrderDate": "OrderDate"
                },
                ExpressionAttributeValues: {
                  ":PK2": "Customer#123",
                  ":OrderDate1": "2023-01-15T12:12:18.123Z"
                },
                ConsistentRead: false
              }
            ]
          ]);
        });

        it("takes a date range and converts both bounds", async () => {
          expect.assertions(1);

          mockQuery.mockResolvedValueOnce({ Items: [] });

          // The query the feature exists for: a half-open month, written with
          // Dates and compiled against the ISO strings the table stores
          // @ts-expect-no-error: orderDate is declared as a Date
          await Customer.query("123", {
            filter: {
              orderDate: {
                $gte: new Date("2023-01-01T00:00:00.000Z"),
                $lt: new Date("2023-02-01T00:00:00.000Z")
              }
            }
          });

          expect(mockedQueryCommand.mock.calls).toEqual([
            [
              {
                TableName: "mock-table",
                FilterExpression:
                  "#OrderDate >= :OrderDate1 AND #OrderDate < :OrderDate2",
                KeyConditionExpression: "#PK = :PK3",
                ExpressionAttributeNames: {
                  "#PK": "PK",
                  "#OrderDate": "OrderDate"
                },
                ExpressionAttributeValues: {
                  ":PK3": "Customer#123",
                  ":OrderDate1": "2023-01-01T00:00:00.000Z",
                  ":OrderDate2": "2023-02-01T00:00:00.000Z"
                },
                ConsistentRead: false
              }
            ]
          ]);
        });

        it("takes a $between over an inclusive date range", async () => {
          expect.assertions(1);

          mockQuery.mockResolvedValueOnce({ Items: [] });

          // @ts-expect-no-error: both bounds are whole values of the attribute
          await Customer.query("123", {
            filter: {
              orderDate: {
                $between: [
                  new Date("2023-01-01T00:00:00.000Z"),
                  new Date("2023-12-31T23:59:59.999Z")
                ]
              }
            }
          });

          expect(mockedQueryCommand.mock.calls).toEqual([
            [
              {
                TableName: "mock-table",
                FilterExpression:
                  "#OrderDate BETWEEN :OrderDate1 AND :OrderDate2",
                KeyConditionExpression: "#PK = :PK3",
                ExpressionAttributeNames: {
                  "#PK": "PK",
                  "#OrderDate": "OrderDate"
                },
                ExpressionAttributeValues: {
                  ":PK3": "Customer#123",
                  ":OrderDate1": "2023-01-01T00:00:00.000Z",
                  ":OrderDate2": "2023-12-31T23:59:59.999Z"
                },
                ConsistentRead: false
              }
            ]
          ]);
        });

        it("rejects an inverted date range at runtime", async () => {
          expect.assertions(1);

          await expect(
            Customer.query("123", {
              filter: {
                orderDate: {
                  $between: [
                    new Date("2023-12-31T00:00:00.000Z"),
                    new Date("2023-01-01T00:00:00.000Z")
                  ]
                }
              }
            })
          ).rejects.toThrow(
            'Invalid filter value for attribute "orderDate": the $between bounds are inverted. The lower bound comes first'
          );
        });

        it("rejects the stored string as a comparison operand", async () => {
          expect.assertions(1);

          await expect(
            // @ts-expect-error: a comparison operand is a whole value, not the stored form
            Customer.query("123", {
              filter: { orderDate: { $gte: "2023-01-15" } }
            })
          ).rejects.toThrow(
            'Invalid filter value for attribute "orderDate": the value does not match the attribute\'s type'
          );
        });

        it("rejects the stored string, in the type and at runtime", async () => {
          expect.assertions(1);

          await expect(
            // @ts-expect-error: orderDate is declared as a Date
            Customer.query("123", { filter: { orderDate: "2023-01-15" } })
          ).rejects.toThrow(
            'Invalid filter value for attribute "orderDate": the value does not match the attribute\'s type'
          );
        });
      });

      describe("nested array fields", () => {
        it("points an IN of elements at $contains instead", async () => {
          expect.assertions(1);

          // This compiled to `#tags IN (:a,:b)` — which asks whether the whole
          // List equals "a" or equals "b", and a List never equals a scalar.
          // The membership reading the caller meant is $contains
          await expect(
            // @ts-expect-error IN owns the array syntax, so an element is a list here
            MyClassWithAllAttributeTypes.query("123", {
              filter: { "objectAttribute.tags": ["a", "b"] }
            })
          ).rejects.toThrow(
            'Invalid filter value for attribute "objectAttribute.tags": the operand is not a value this attribute can hold, which is stored as a list. A comparison asks whether the whole list equals the operand, so a single value never matches — $contains is the membership test'
          );
        });

        it("takes a Date at a dot path, like a top level date attribute", async () => {
          expect.assertions(1);

          mockQuery.mockResolvedValueOnce({ Items: [] });

          // @ts-expect-no-error: objectAttribute.createdDate is declared a date
          await MyClassWithAllAttributeTypes.query("123", {
            filter: {
              "objectAttribute.createdDate": new Date(
                "2023-01-15T12:12:18.123Z"
              )
            }
          });

          expect(mockedQueryCommand.mock.calls).toEqual([
            [
              {
                TableName: "mock-table",
                FilterExpression:
                  "#objectAttribute.#createdDate = :objectAttributecreatedDate1",
                KeyConditionExpression: "#PK = :PK2",
                ExpressionAttributeNames: {
                  "#PK": "PK",
                  "#objectAttribute": "objectAttribute",
                  "#createdDate": "createdDate"
                },
                ExpressionAttributeValues: {
                  ":PK2": "MyClassWithAllAttributeTypes#123",
                  ":objectAttributecreatedDate1": "2023-01-15T12:12:18.123Z"
                },
                ConsistentRead: false
              }
            ]
          ]);
        });

        it("rejects the stored string at a dot path", async () => {
          expect.assertions(1);

          await expect(
            // @ts-expect-error: the field is declared as a date
            MyClassWithAllAttributeTypes.query("123", {
              filter: { "objectAttribute.createdDate": "2023" }
            })
          ).rejects.toThrow(
            'Invalid filter value for attribute "objectAttribute.createdDate": the value does not match the attribute\'s type'
          );
        });

        it("accepts the stored string at a dot path with beginsWith", async () => {
          expect.assertions(1);

          mockQuery.mockResolvedValueOnce({ Items: [] });

          // An operand is a prefix of the stored ISO string rather than a value
          // of the field, so it is neither validated nor converted — the same
          // rule that applies to a top level date attribute
          // @ts-expect-no-error: the field is declared as a date but can filter on iso string with beginsWith
          await MyClassWithAllAttributeTypes.query("123", {
            filter: { "objectAttribute.createdDate": { $beginsWith: "2023" } }
          });

          expect(mockedQueryCommand.mock.calls).toEqual([
            [
              {
                TableName: "mock-table",
                FilterExpression:
                  "begins_with(#objectAttribute.#createdDate, :objectAttributecreatedDate1)",
                KeyConditionExpression: "#PK = :PK2",
                ExpressionAttributeNames: {
                  "#PK": "PK",
                  "#objectAttribute": "objectAttribute",
                  "#createdDate": "createdDate"
                },
                ExpressionAttributeValues: {
                  ":PK2": "MyClassWithAllAttributeTypes#123",
                  ":objectAttributecreatedDate1": "2023"
                },
                ConsistentRead: false
              }
            ]
          ]);
        });

        it("accepts the stored string at a dot path with contains", async () => {
          expect.assertions(1);

          mockQuery.mockResolvedValueOnce({ Items: [] });

          // @ts-expect-no-error: the field is declared as a date but can filter on iso string with contains
          await MyClassWithAllAttributeTypes.query("123", {
            filter: { "objectAttribute.createdDate": { $contains: "2023" } }
          });

          expect(mockedQueryCommand.mock.calls).toEqual([
            [
              {
                TableName: "mock-table",
                FilterExpression:
                  "contains(#objectAttribute.#createdDate, :objectAttributecreatedDate1)",
                KeyConditionExpression: "#PK = :PK2",
                ExpressionAttributeNames: {
                  "#PK": "PK",
                  "#objectAttribute": "objectAttribute",
                  "#createdDate": "createdDate"
                },
                ExpressionAttributeValues: {
                  ":PK2": "MyClassWithAllAttributeTypes#123",
                  ":objectAttributecreatedDate1": "2023"
                },
                ConsistentRead: false
              }
            ]
          ]);
        });

        it("still takes a string at a nested string field", async () => {
          expect.assertions(1);

          mockQuery.mockResolvedValueOnce({ Items: [] });

          // @ts-expect-no-error: a nested string field is unaffected
          await MyClassWithAllAttributeTypes.query("123", {
            filter: { "objectAttribute.email": "someone@example.com" }
          });

          expect(mockedQueryCommand.mock.calls).toEqual([
            [
              {
                TableName: "mock-table",
                FilterExpression:
                  "#objectAttribute.#email = :objectAttributeemail1",
                KeyConditionExpression: "#PK = :PK2",
                ExpressionAttributeNames: {
                  "#PK": "PK",
                  "#objectAttribute": "objectAttribute",
                  "#email": "email"
                },
                ExpressionAttributeValues: {
                  ":PK2": "MyClassWithAllAttributeTypes#123",
                  ":objectAttributeemail1": "someone@example.com"
                },
                ConsistentRead: false
              }
            ]
          ]);
        });
      });

      describe("index key condition values on a date attribute", () => {
        it("accepts a Date and sends the stored ISO string", async () => {
          expect.assertions(1);

          mockQuery.mockResolvedValueOnce({ Items: [] });

          // The resolver that supplies serializers serves key conditions as
          // well as filters, so both name the attribute as declared
          // @ts-expect-no-error: createdAt is declared as a Date
          await Customer.query(
            { createdAt: new Date("2023-01-15T12:12:18.123Z") },
            { indexName: "MyIndex" }
          );

          expect(mockedQueryCommand.mock.calls).toEqual([
            [
              {
                TableName: "mock-table",
                IndexName: "MyIndex",
                KeyConditionExpression: "#CreatedAt = :CreatedAt1",
                ExpressionAttributeNames: { "#CreatedAt": "CreatedAt" },
                ExpressionAttributeValues: {
                  ":CreatedAt1": "2023-01-15T12:12:18.123Z"
                },
                ConsistentRead: false
              }
            ]
          ]);
        });

        it("accepts a $beginsWith year alongside the partition key", async () => {
          expect.assertions(1);

          mockQuery.mockResolvedValueOnce({ Items: [] });

          // DynamoDB requires a partition key equality in every key condition
          // and allows begins_with only on the sort key, so this is the shape a
          // prefix match on an index actually takes
          // @ts-expect-no-error: prefix matching stays a string
          await Customer.query(
            { pk: "Customer#123", createdAt: { $beginsWith: "2023" } },
            { indexName: "MyIndex" }
          );

          expect(mockedQueryCommand.mock.calls).toEqual([
            [
              {
                TableName: "mock-table",
                IndexName: "MyIndex",
                KeyConditionExpression:
                  "#PK = :PK1 AND begins_with(#CreatedAt, :CreatedAt2)",
                ExpressionAttributeNames: {
                  "#PK": "PK",
                  "#CreatedAt": "CreatedAt"
                },
                ExpressionAttributeValues: {
                  ":PK1": "Customer#123",
                  ":CreatedAt2": "2023"
                },
                ConsistentRead: false
              }
            ]
          ]);
        });

        it("rejects the stored string, at compile time and at runtime", async () => {
          expect.assertions(1);

          await expect(
            // @ts-expect-error: createdAt is declared as a Date
            Customer.query({ createdAt: "2023" }, { indexName: "MyIndex" })
          ).rejects.toThrow(
            'Invalid filter value for attribute "createdAt": the value does not match the attribute\'s type. A filter names an attribute as the entity declares it, and this one is stored in a different form — pass its declared value ($beginsWith matches the stored form by prefix)'
          );
        });

        it("still takes a plain string for the partition key", async () => {
          expect.assertions(1);

          mockQuery.mockResolvedValueOnce({ Items: [] });

          // PartitionKey and SortKey brands mark the attribute's role, not a
          // value the caller has to construct
          // @ts-expect-no-error: a plain string is a partition key value
          await Customer.query(
            { pk: "Customer#123", sk: { $beginsWith: "Order" } },
            { indexName: "MyIndex" }
          );

          expect(mockedQueryCommand.mock.calls).toEqual([
            [
              {
                TableName: "mock-table",
                IndexName: "MyIndex",
                KeyConditionExpression: "#PK = :PK1 AND begins_with(#SK, :SK2)",
                ExpressionAttributeNames: { "#PK": "PK", "#SK": "SK" },
                ExpressionAttributeValues: {
                  ":PK1": "Customer#123",
                  ":SK2": "Order"
                },
                ConsistentRead: false
              }
            ]
          ]);
        });
      });

      describe("date attribute filter values", () => {
        it("accepts a Date for equality and sends the stored ISO string", async () => {
          expect.assertions(1);

          mockQuery.mockResolvedValueOnce({ Items: [] });

          // @ts-expect-no-error: createdAt is declared as a Date
          await Customer.query("123", {
            filter: { createdAt: new Date("2023-01-15T12:12:18.123Z") }
          });

          expect(mockedQueryCommand.mock.calls).toEqual([
            [
              {
                TableName: "mock-table",
                FilterExpression: "#CreatedAt = :CreatedAt1",
                KeyConditionExpression: "#PK = :PK2",
                ExpressionAttributeNames: {
                  "#PK": "PK",
                  "#CreatedAt": "CreatedAt"
                },
                ExpressionAttributeValues: {
                  ":PK2": "Customer#123",
                  ":CreatedAt1": "2023-01-15T12:12:18.123Z"
                },
                ConsistentRead: false
              }
            ]
          ]);
        });

        it("accepts an array of Dates for an IN condition", async () => {
          expect.assertions(1);

          mockQuery.mockResolvedValueOnce({ Items: [] });

          // @ts-expect-no-error: an IN condition takes values of the attribute
          await Customer.query("123", {
            filter: {
              createdAt: [
                new Date("2023-01-15T12:12:18.123Z"),
                new Date("2024-02-20T08:00:00.000Z")
              ]
            }
          });

          expect(mockedQueryCommand.mock.calls).toEqual([
            [
              {
                TableName: "mock-table",
                FilterExpression: "#CreatedAt IN (:CreatedAt1,:CreatedAt2)",
                KeyConditionExpression: "#PK = :PK3",
                ExpressionAttributeNames: {
                  "#PK": "PK",
                  "#CreatedAt": "CreatedAt"
                },
                ExpressionAttributeValues: {
                  ":PK3": "Customer#123",
                  ":CreatedAt1": "2023-01-15T12:12:18.123Z",
                  ":CreatedAt2": "2024-02-20T08:00:00.000Z"
                },
                ConsistentRead: false
              }
            ]
          ]);
        });

        it("accepts a $beginsWith year, which matches by stored prefix", async () => {
          expect.assertions(1);

          mockQuery.mockResolvedValueOnce({ Items: [] });

          // @ts-expect-no-error: $beginsWith operands stay strings whatever the
          // attribute's declared type — they are a prefix of the stored form
          await Customer.query("123", {
            filter: { createdAt: { $beginsWith: "2023" } }
          });

          expect(mockedQueryCommand.mock.calls).toEqual([
            [
              {
                TableName: "mock-table",
                FilterExpression: "begins_with(#CreatedAt, :CreatedAt1)",
                KeyConditionExpression: "#PK = :PK2",
                ExpressionAttributeNames: {
                  "#PK": "PK",
                  "#CreatedAt": "CreatedAt"
                },
                ExpressionAttributeValues: {
                  ":PK2": "Customer#123",
                  ":CreatedAt1": "2023"
                },
                ConsistentRead: false
              }
            ]
          ]);
        });

        it("rejects a Date on a $beginsWith operand", async () => {
          // @ts-expect-error: a prefix of the stored string, not a Date
          await Customer.query("123", {
            filter: { createdAt: { $beginsWith: new Date() } }
          }).catch(() => {});
        });
      });

      describe("filter values the type system now rejects", () => {
        it("rejects $beginsWith with a non-string", async () => {
          // @ts-expect-error: begins_with operates on strings, so a number cannot match
          await Customer.query("123", {
            filter: { name: { $beginsWith: 123 } }
          }).catch(() => {});
        });

        it("rejects a string where the attribute is declared as a Date", async () => {
          // Equality names the attribute as the entity declares it; matching a
          // date by prefix is what $beginsWith is for
          await expect(
            // @ts-expect-error: createdAt is declared as a Date
            Customer.query("123", { filter: { createdAt: "2023" } })
          ).rejects.toThrow(
            'Invalid filter value for attribute "createdAt": the value does not match the attribute\'s type. A filter names an attribute as the entity declares it, and this one is stored in a different form — pass its declared value ($beginsWith matches the stored form by prefix)'
          );
        });

        it("rejects a function", async () => {
          // @ts-expect-error: a function is not a value DynamoDB can store
          await Customer.query("123", {
            filter: { name: () => "Testing" }
          }).catch(() => {});
        });

        it("rejects an object that is not a supported operator", async () => {
          // @ts-expect-error: $ne is not a supported filter operator
          await Customer.query("123", {
            filter: { name: { $ne: "Testing" } }
          }).catch(() => {});
        });

        it("types a comparison operand as the attribute declares it", async () => {
          // @ts-expect-no-error: createdAt is declared as a Date, so its
          // comparison operands are Dates
          await Customer.query("123", {
            filter: { createdAt: { $gte: new Date(), $lt: new Date() } }
          }).catch(() => {});

          // @ts-expect-error: a comparison operand is a whole value of the
          // attribute, not a prefix of its stored string
          await Customer.query("123", {
            filter: { createdAt: { $gte: "2023" } }
          }).catch(() => {});
        });

        it("types both $between bounds as the attribute declares it", async () => {
          // @ts-expect-no-error: both bounds are whole values of the attribute
          await Customer.query("123", {
            filter: { createdAt: { $between: [new Date(), new Date()] } }
          }).catch(() => {});

          // @ts-expect-error: $between takes an ordered pair, not a single bound
          await Customer.query("123", {
            filter: { createdAt: { $between: [new Date()] } }
          }).catch(() => {});
        });

        it("rejects a comparison operator object with no operands", async () => {
          // @ts-expect-error: an empty operator object is no condition at all
          await Customer.query("123", {
            filter: { name: {} }
          }).catch(() => {});
        });
      });

      describe("comparison and range operand typing", () => {
        // Every assertion here is type-level. Each query is allowed to reject
        // at runtime -- the builder's own behavior is pinned in
        // tests/filter-utils -- so what is under test is whether the operand
        // type the attribute declares is the one the operator accepts
        const swallow = async (promise: Promise<unknown>): Promise<void> => {
          await promise.catch(() => {});
        };

        describe("a date attribute", () => {
          it("accepts a Date operand on every comparison operator", async () => {
            await swallow(
              // @ts-expect-no-error: dateAttribute is declared as a Date
              MyClassWithAllAttributeTypes.query("123", {
                filter: {
                  dateAttribute: { $gt: new Date() },
                  nullableDateAttribute: { $lte: new Date() }
                }
              })
            );
          });

          it("rejects the stored ISO string", async () => {
            await swallow(
              // @ts-expect-error: a comparison operand is a whole value, not the stored form
              MyClassWithAllAttributeTypes.query("123", {
                filter: { dateAttribute: { $gte: "2023-01-01" } }
              })
            );
          });

          it("rejects a number operand", async () => {
            await swallow(
              // @ts-expect-error: an epoch number is not a Date
              MyClassWithAllAttributeTypes.query("123", {
                filter: { dateAttribute: { $lt: 1672531200000 } }
              })
            );
          });

          it("accepts a Date pair for $between and rejects a mixed pair", async () => {
            await swallow(
              // @ts-expect-no-error: both bounds are whole values of the attribute
              MyClassWithAllAttributeTypes.query("123", {
                filter: {
                  dateAttribute: { $between: [new Date(), new Date()] }
                }
              })
            );
            await swallow(
              // @ts-expect-error: the upper bound is not a Date
              MyClassWithAllAttributeTypes.query("123", {
                filter: { dateAttribute: { $between: [new Date(), "2023"] } }
              })
            );
          });

          it("still takes a string prefix for $beginsWith", async () => {
            await swallow(
              // @ts-expect-no-error: a prefix is a fragment of the stored form
              MyClassWithAllAttributeTypes.query("123", {
                filter: { dateAttribute: { $beginsWith: "2023" } }
              })
            );
          });
        });

        describe("a number attribute", () => {
          it("accepts a number operand and a number pair", async () => {
            await swallow(
              // @ts-expect-no-error: numberAttribute is declared as a number
              MyClassWithAllAttributeTypes.query("123", {
                filter: {
                  numberAttribute: { $gte: 10, $lt: 100 },
                  nullableNumberAttribute: { $between: [1, 2] }
                }
              })
            );
          });

          it("rejects a string operand", async () => {
            await swallow(
              // @ts-expect-error: a numeric string is not a number
              MyClassWithAllAttributeTypes.query("123", {
                filter: { numberAttribute: { $lt: "100" } }
              })
            );
          });

          it("rejects a Date operand", async () => {
            await swallow(
              // @ts-expect-error: a Date is not a number
              MyClassWithAllAttributeTypes.query("123", {
                filter: { numberAttribute: { $gt: new Date() } }
              })
            );
          });
        });

        describe("a string attribute", () => {
          it("accepts a string operand", async () => {
            await swallow(
              // @ts-expect-no-error: stringAttribute is declared as a string
              MyClassWithAllAttributeTypes.query("123", {
                filter: { stringAttribute: { $gte: "A", $lte: "M" } }
              })
            );
          });

          it("accepts a string pair for $between", async () => {
            await swallow(
              // @ts-expect-no-error: both bounds are strings
              MyClassWithAllAttributeTypes.query("123", {
                filter: { nullableStringAttribute: { $between: ["A", "M"] } }
              })
            );
          });

          it("rejects a number operand", async () => {
            await swallow(
              // @ts-expect-error: a number is not a string
              MyClassWithAllAttributeTypes.query("123", {
                filter: { stringAttribute: { $gt: 10 } }
              })
            );
          });
        });

        describe("an enum attribute", () => {
          it("accepts a declared member and rejects a non-member", async () => {
            await swallow(
              // @ts-expect-no-error: "val-1" is a declared member
              MyClassWithAllAttributeTypes.query("123", {
                filter: { enumAttribute: { $gte: "val-1" } }
              })
            );
            await swallow(
              // @ts-expect-error: "val-3" is not a declared member
              MyClassWithAllAttributeTypes.query("123", {
                filter: { enumAttribute: { $gte: "val-3" } }
              })
            );
          });

          it("accepts a range whose bounds are two different members", async () => {
            // An enum is stored as a string, which DynamoDB orders
            // lexicographically, so any two members bound a range
            await swallow(
              // @ts-expect-no-error: both bounds are declared members
              MyClassWithAllAttributeTypes.query("123", {
                filter: { enumAttribute: { $between: ["val-1", "val-2"] } }
              })
            );
            await swallow(
              // @ts-expect-no-error: composed comparisons may name different members
              MyClassWithAllAttributeTypes.query("123", {
                filter: { enumAttribute: { $gte: "val-1", $lte: "val-2" } }
              })
            );
            await swallow(
              // @ts-expect-no-error: a nullable enum's range takes its members too
              MyClassWithAllAttributeTypes.query("123", {
                filter: {
                  nullableEnumAttribute: { $between: ["val-1", "val-2"] }
                }
              })
            );
            await swallow(
              // @ts-expect-no-error: and composes across them
              MyClassWithAllAttributeTypes.query("123", {
                filter: {
                  nullableEnumAttribute: { $gt: "val-1", $lt: "val-2" }
                }
              })
            );
            await swallow(
              // @ts-expect-no-error: a nested enum field ranges across its members
              MyClassWithAllAttributeTypes.query("123", {
                filter: {
                  "objectAttribute.status": { $between: ["active", "inactive"] }
                }
              })
            );
            await swallow(
              // @ts-expect-no-error: a nullable nested enum composes across its members
              MyClassWithAllAttributeTypes.query("123", {
                filter: {
                  "addressAttribute.category": { $gte: "home", $lte: "work" }
                }
              })
            );
          });

          it("still accepts a range on a single member", async () => {
            await swallow(
              // @ts-expect-no-error: both bounds may be the same member
              MyClassWithAllAttributeTypes.query("123", {
                filter: { enumAttribute: { $between: ["val-1", "val-1"] } }
              })
            );
          });

          it("rejects a range bound the enum does not declare", async () => {
            await swallow(
              // @ts-expect-error: "val-3" is not a declared member
              MyClassWithAllAttributeTypes.query("123", {
                filter: { enumAttribute: { $between: ["val-1", "val-3"] } }
              })
            );
            await swallow(
              // @ts-expect-error: "val-3" is not a declared member, composed or not
              MyClassWithAllAttributeTypes.query("123", {
                filter: { enumAttribute: { $gte: "val-1", $lte: "val-3" } }
              })
            );
            await swallow(
              // @ts-expect-error: "archived" is not a declared member of the nested enum
              MyClassWithAllAttributeTypes.query("123", {
                filter: {
                  "objectAttribute.status": { $between: ["active", "archived"] }
                }
              })
            );
          });

          it("rejects a numeric, null or boolean range bound", async () => {
            await swallow(
              // @ts-expect-error: an enum is ranged by its members, not a number
              MyClassWithAllAttributeTypes.query("123", {
                filter: { enumAttribute: { $between: ["val-1", 2] } }
              })
            );
            await swallow(
              // @ts-expect-error: a range bound is never null, nullable enum or not
              MyClassWithAllAttributeTypes.query("123", {
                filter: { nullableEnumAttribute: { $between: [null, "val-2"] } }
              })
            );
            await swallow(
              // @ts-expect-error: null is not a comparison operand, composed or not
              MyClassWithAllAttributeTypes.query("123", {
                filter: { nullableEnumAttribute: { $gte: "val-1", $lte: null } }
              })
            );
            await swallow(
              // @ts-expect-error: a boolean is not a member
              MyClassWithAllAttributeTypes.query("123", {
                filter: { enumAttribute: { $between: ["val-1", true] } }
              })
            );
          });
        });

        describe("a boolean attribute", () => {
          it("offers no ordered comparison at all", async () => {
            // DynamoDB orders String, Number and Binary. There is no ordering
            // between two booleans, so the operator is absent from the type
            // rather than present with a boolean operand
            await swallow(
              // @ts-expect-error: a boolean has no ordering for a comparison to use
              MyClassWithAllAttributeTypes.query("123", {
                filter: { boolAttribute: { $gte: true } }
              })
            );
            await swallow(
              // @ts-expect-error: and a string is not a boolean either
              MyClassWithAllAttributeTypes.query("123", {
                filter: { boolAttribute: { $gte: "true" } }
              })
            );
          });

          it("offers no range across its two values", async () => {
            await swallow(
              // @ts-expect-error: a boolean has no ordering for a range to use
              MyClassWithAllAttributeTypes.query("123", {
                filter: { boolAttribute: { $between: [false, true] } }
              })
            );
            await swallow(
              // @ts-expect-error: nor for composed comparisons
              MyClassWithAllAttributeTypes.query("123", {
                filter: { nullableBoolAttribute: { $gte: false, $lte: true } }
              })
            );
          });

          it("still takes an equality and an IN list", async () => {
            // Equality needs no ordering, so it is unaffected
            // @ts-expect-no-error: boolAttribute is declared as a boolean
            await swallow(
              MyClassWithAllAttributeTypes.query("123", {
                filter: { boolAttribute: true, nullableBoolAttribute: [true] }
              })
            );
          });
        });

        describe("a nullable attribute", () => {
          it("rejects null as a comparison operand", async () => {
            // The attribute is nullable, but an ordered comparison against
            // null can match nothing, so the operand type drops it
            await swallow(
              // @ts-expect-error: null is not a comparison operand
              MyClassWithAllAttributeTypes.query("123", {
                filter: { nullableNumberAttribute: { $gt: null } }
              })
            );
          });

          it("rejects null as a $between bound", async () => {
            await swallow(
              // @ts-expect-error: null is not a $between bound
              MyClassWithAllAttributeTypes.query("123", {
                filter: {
                  nullableDateAttribute: { $between: [null, new Date()] }
                }
              })
            );
          });
        });

        describe("a path whose field the type cannot resolve", () => {
          // A dot path into a discriminated union variant takes the stored
          // form, which spans several kinds. A range is formed within one
          // kind: DynamoDB requires both BETWEEN bounds to share a type
          it("accepts a range whose bounds share a kind", async () => {
            await swallow(
              // @ts-expect-no-error: both bounds are strings
              DiscriminatedUnionEntity.query("123", {
                filter: {
                  "payment.method.cardNumber": { $between: ["4000", "4999"] }
                }
              })
            );
          });

          it("rejects a range whose bounds are different kinds", async () => {
            await swallow(
              // @ts-expect-error: a string and a number bound no range
              DiscriminatedUnionEntity.query("123", {
                filter: {
                  "payment.method.cardNumber": { $between: ["4000", 4999] }
                }
              })
            );
            await swallow(
              // @ts-expect-error: nor do composed comparisons across kinds
              DiscriminatedUnionEntity.query("123", {
                filter: {
                  "payment.method.cardNumber": { $gte: "4000", $lte: 4999 }
                }
              })
            );
          });
        });

        describe("$between arity", () => {
          it("rejects a single bound", async () => {
            await swallow(
              // @ts-expect-error: $between takes an ordered pair
              MyClassWithAllAttributeTypes.query("123", {
                filter: { numberAttribute: { $between: [1] } }
              })
            );
          });

          it("rejects a third bound", async () => {
            await swallow(
              // @ts-expect-error: $between takes exactly two bounds
              MyClassWithAllAttributeTypes.query("123", {
                filter: { numberAttribute: { $between: [1, 2, 3] } }
              })
            );
          });

          it("rejects an empty pair", async () => {
            await swallow(
              // @ts-expect-error: $between takes exactly two bounds
              MyClassWithAllAttributeTypes.query("123", {
                filter: { numberAttribute: { $between: [] } }
              })
            );
          });
        });

        describe("operator object shape", () => {
          it("rejects an empty operator object", async () => {
            await swallow(
              // @ts-expect-error: an empty object names no operator
              MyClassWithAllAttributeTypes.query("123", {
                filter: { numberAttribute: {} }
              })
            );
          });

          it("rejects an operand explicitly set to undefined", async () => {
            await swallow(
              // @ts-expect-error: an operator given no value is not a condition
              MyClassWithAllAttributeTypes.query("123", {
                filter: { numberAttribute: { $gt: undefined } }
              })
            );
          });

          it("rejects an operator that does not exist", async () => {
            await swallow(
              // @ts-expect-error: $ne is not a supported operator
              MyClassWithAllAttributeTypes.query("123", {
                filter: { numberAttribute: { $ne: 10 } }
              })
            );
          });
        });

        describe("fragment operators and the stored form", () => {
          it("keeps $beginsWith where the attribute is stored as a string", async () => {
            // @ts-expect-no-error: a string, an enum and a foreign key all store as Strings
            await swallow(
              MyClassWithAllAttributeTypes.query("123", {
                filter: {
                  stringAttribute: { $beginsWith: "A" },
                  enumAttribute: { $beginsWith: "val" },
                  foreignKeyAttribute: { $beginsWith: "cust" }
                }
              })
            );
          });

          it("keeps $beginsWith on a date attribute", async () => {
            // Declared a Date, stored an ISO string. This is the year-prefix
            // query the README documents, and the reason the gate reads the
            // stored form rather than the declared one
            // @ts-expect-no-error: a date stores as a String
            await swallow(
              MyClassWithAllAttributeTypes.query("123", {
                filter: { dateAttribute: { $beginsWith: "2023" } }
              })
            );
          });

          it("rejects $beginsWith where the attribute is stored as a number", async () => {
            await swallow(
              // @ts-expect-error: a number has no prefix for begins_with to test
              MyClassWithAllAttributeTypes.query("123", {
                filter: { numberAttribute: { $beginsWith: "1" } }
              })
            );
          });

          it("rejects $beginsWith where the attribute is stored as a boolean", async () => {
            await swallow(
              // @ts-expect-error: a boolean has no prefix for begins_with to test
              MyClassWithAllAttributeTypes.query("123", {
                filter: { boolAttribute: { $beginsWith: "t" } }
              })
            );
          });

          it("rejects $contains where the attribute is stored as a number", async () => {
            await swallow(
              // @ts-expect-error: a number has no substring for contains to test
              MyClassWithAllAttributeTypes.query("123", {
                filter: { numberAttribute: { $contains: 1 } }
              })
            );
          });

          it("keeps $contains on a string attribute and a nested array field", async () => {
            // @ts-expect-no-error: a substring of a String, and membership of a List
            await swallow(
              MyClassWithAllAttributeTypes.query("123", {
                filter: {
                  stringAttribute: { $contains: "x" },
                  "objectAttribute.tags": { $contains: "home" }
                }
              })
            );
          });

          it("takes a Date as the $contains element of a nested list of dates", async () => {
            // @ts-expect-no-error: an element of a list of dates is a whole value, named as declared
            await swallow(
              MyClassWithAllAttributeTypes.query("123", {
                filter: {
                  "objectAttribute.contactedAt": {
                    $contains: new Date("2026-01-01")
                  }
                }
              })
            );
          });

          it("takes a member as the $contains element of a nested list of enums", async () => {
            // @ts-expect-no-error: an element of a list of enums is one of its members
            await swallow(
              MyClassWithAllAttributeTypes.query("123", {
                filter: { "objectAttribute.roles": { $contains: "owner" } }
              })
            );
          });

          it("rejects a $contains element outside the enum of a nested list of enums", async () => {
            await swallow(
              // @ts-expect-error: admin is not a member of the roles enum
              MyClassWithAllAttributeTypes.query("123", {
                filter: { "objectAttribute.roles": { $contains: "admin" } }
              })
            );
          });

          it("takes a whole element as the $contains element of a nested list of objects", async () => {
            // @ts-expect-no-error: an element of a list of objects is a whole value, named as declared
            await swallow(
              MyClassWithAllAttributeTypes.query("123", {
                filter: {
                  "objectAttribute.history": {
                    $contains: { at: new Date("2026-01-01"), actor: "ann" }
                  }
                }
              })
            );
          });

          it("rejects a $contains element of a nested list of objects with a field of the wrong type", async () => {
            await swallow(
              // @ts-expect-error: actor is declared as a string
              MyClassWithAllAttributeTypes.query("123", {
                filter: {
                  "objectAttribute.history": {
                    $contains: { at: new Date("2026-01-01"), actor: 1 }
                  }
                }
              })
            );
          });

          it("rejects $beginsWith on a nested number field", async () => {
            await swallow(
              // @ts-expect-error: lat is declared as a number, so it stores as one
              MyClassWithAllAttributeTypes.query("123", {
                filter: { "addressAttribute.geo.lat": { $beginsWith: "1" } }
              })
            );
          });

          it("keeps $beginsWith on a nested string and a nested date field", async () => {
            // @ts-expect-no-error: both store as Strings
            await swallow(
              MyClassWithAllAttributeTypes.query("123", {
                filter: {
                  "addressAttribute.city": { $beginsWith: "Spring" },
                  "objectAttribute.createdDate": { $beginsWith: "2023" }
                }
              })
            );
          });

          it("rejects $beginsWith on a nullable number attribute too", async () => {
            // Nullability does not change the stored form
            await swallow(
              // @ts-expect-error: a nullable number still stores as a number
              MyClassWithAllAttributeTypes.query("123", {
                filter: { nullableNumberAttribute: { $beginsWith: "1" } }
              })
            );
          });
        });

        describe("ordered operators and comparability", () => {
          it("offers them on every comparable stored form", async () => {
            // DynamoDB orders String, Number and Binary. A date, an enum and a
            // foreign key all store as Strings, so all three keep their ranges
            // @ts-expect-no-error: every operand here is comparable
            await swallow(
              MyClassWithAllAttributeTypes.query("123", {
                filter: {
                  numberAttribute: { $gt: 1 },
                  dateAttribute: { $gte: new Date() },
                  enumAttribute: { $lt: "val-1" },
                  stringAttribute: { $between: ["A", "Z"] }
                }
              })
            );
          });

          it("offers none on a Map attribute", async () => {
            await swallow(
              // @ts-expect-error: there is no ordering between two Maps
              MyClassWithAllAttributeTypes.query("123", {
                filter: { objectAttribute: { $gt: "x" } }
              })
            );
          });

          it("offers none on a List-typed nested field", async () => {
            await swallow(
              // @ts-expect-error: there is no ordering between two Lists
              MyClassWithAllAttributeTypes.query("123", {
                filter: { "objectAttribute.tags": { $between: ["a", "b"] } }
              })
            );
          });

          it("keeps them on a nested date field", async () => {
            // @ts-expect-no-error: stored as an ISO string, which orders
            await swallow(
              MyClassWithAllAttributeTypes.query("123", {
                filter: { "objectAttribute.createdDate": { $gt: new Date() } }
              })
            );
          });
        });

        describe("nested fields", () => {
          it("types a nested date field's operand as a Date", async () => {
            await swallow(
              // @ts-expect-no-error: objectAttribute.createdDate is declared as a Date
              MyClassWithAllAttributeTypes.query("123", {
                filter: { "objectAttribute.createdDate": { $gte: new Date() } }
              })
            );
          });

          it("rejects the stored form on a nested date field", async () => {
            await swallow(
              // @ts-expect-error: the field is declared as a Date
              MyClassWithAllAttributeTypes.query("123", {
                filter: { "objectAttribute.createdDate": { $gte: "2023" } }
              })
            );
          });

          it("types a deeply nested number field's operand as a number", async () => {
            await swallow(
              // @ts-expect-no-error: addressAttribute.geo.lat is declared as a number
              MyClassWithAllAttributeTypes.query("123", {
                filter: { "addressAttribute.geo.lat": { $between: [0, 90] } }
              })
            );
          });

          it("rejects a mistyped operand on a deeply nested field", async () => {
            await swallow(
              // @ts-expect-error: lat is declared as a number
              MyClassWithAllAttributeTypes.query("123", {
                filter: { "addressAttribute.geo.lat": { $gt: "0" } }
              })
            );
          });
        });

        describe("whole-value object operands", () => {
          const location = { city: "Denver", state: "CO" };
          const geo = { lat: 39.7, lng: -104.9, accuracy: "precise" as const };

          it("takes an object operand whose every field is declared", async () => {
            await swallow(
              // @ts-expect-no-error: location is an object of declared fields
              Warehouse.query("w1", { filter: { location } })
            );
            await swallow(
              // @ts-expect-no-error: a dot path names an object field, compared whole
              MyClassWithAllAttributeTypes.query("123", {
                filter: { "addressAttribute.geo": geo }
              })
            );
            await swallow(
              // @ts-expect-no-error: every IN element is an object of declared fields
              Warehouse.query("w1", {
                filter: { location: [location, { ...location, zip: 80202 }] }
              })
            );
            await swallow(
              // @ts-expect-no-error: the key-conditions overload takes the same operand
              Warehouse.query(
                { pk: "Warehouse#w1" },
                { filter: { location, $or: [{ location }] } }
              )
            );
          });

          it("still narrows the results by type beside an object operand", async () => {
            const results = await Warehouse.query("w1", {
              filter: { type: "Warehouse", location }
            });

            // @ts-expect-no-error: the type filter narrows the results to Warehouse
            const _exact: Array<EntityAttributesInstance<Warehouse>> = results;

            Logger.log(_exact);
          });

          it("rejects an undeclared field in an object attribute's operand", async () => {
            await swallow(
              // @ts-expect-error: region is not a field the location declares
              Warehouse.query("w1", {
                filter: { location: { ...location, region: "west" } }
              })
            );
          });

          it("rejects an undeclared field in a dot-path object field's operand", async () => {
            await swallow(
              // @ts-expect-error: alt is not a field the geo declares
              MyClassWithAllAttributeTypes.query("123", {
                filter: { "addressAttribute.geo": { ...geo, alt: 1600 } }
              })
            );
          });

          it("rejects an undeclared field inside a nested object of the operand", async () => {
            await swallow(
              // @ts-expect-error: extra is not a field nested1 declares
              DuplicateFieldEntity.query("123", {
                filter: {
                  duplicateFieldObj: {
                    name: "n",
                    nested1: { name: "n", value: 1, extra: 1 },
                    nested2: { name: "n", value: 2 }
                  }
                }
              })
            );
          });

          it("rejects an undeclared field in an IN element", async () => {
            await swallow(
              // @ts-expect-error: region is not a field the location declares
              Warehouse.query("w1", {
                filter: {
                  location: [location, { ...location, region: "west" }]
                }
              })
            );
          });

          it("rejects an undeclared field inside an $or block", async () => {
            await swallow(
              // @ts-expect-error: region is not a field the location declares
              Warehouse.query("w1", {
                filter: { $or: [{ location: { ...location, region: "west" } }] }
              })
            );
          });

          it("rejects an undeclared field through the key-conditions overload", async () => {
            await swallow(
              // @ts-expect-error: region is not a field the location declares
              Warehouse.query(
                { pk: "Warehouse#w1" },
                { filter: { location: { ...location, region: "west" } } }
              )
            );
          });

          it("still takes a filter typed as FilterParams rather than written as a literal", async () => {
            const filter: FilterParams = { name: "Central" };

            await swallow(
              // @ts-expect-no-error: an index signature names no key to look up, so the filter keeps its own type
              Warehouse.query("w1", { filter })
            );
          });

          it("rejects an undeclared key beside a declared one", async () => {
            await swallow(
              // @ts-expect-error: region is not an attribute of the partition
              Warehouse.query("w1", { filter: { location, region: "west" } })
            );
          });

          it("rejects an undeclared field in a whole $contains element of a nested list of objects", async () => {
            await swallow(
              // @ts-expect-error: mood is not a field a history element declares
              MyClassWithAllAttributeTypes.query("123", {
                filter: {
                  "objectAttribute.history": {
                    $contains: {
                      at: new Date("2026-01-01"),
                      actor: "ann",
                      mood: "calm"
                    }
                  }
                }
              })
            );
          });
        });
      });

      describe("a filter typed as the declared filter type rather than written as a literal", () => {
        // A filter held in a parameter, a property or a const a hoisted
        // function reads keeps its declared type rather than the value
        // assigned to it. TypedFilterParams is a union, one member per entity
        // of the partition and per form of `type`, so every member has to be
        // accepted, and the results are the whole partition, as they were
        // before object operands were checked for undeclared fields
        type CustomerPartitionResults = Array<
          | EntityAttributesInstance<Customer>
          | EntityAttributesInstance<Order>
          | EntityAttributesInstance<PaymentMethod>
          | EntityAttributesInstance<ContactInformation>
        >;

        const declared: TypedFilterParams<Customer> = { type: "Order" };

        async function queryByIdWithHoistedConst(): Promise<void> {
          // @ts-expect-no-error: a const read in a hoisted function keeps its declared type, which is accepted
          const result = await Customer.query("123", { filter: declared });

          // @ts-expect-no-error: the annotation widens the filter to the declared union, so `type` is not known at the call and the results are the whole partition; use `satisfies` to keep narrowing
          const _exact: CustomerPartitionResults = result;
          // @ts-expect-error: NOT assignable to just one entity — not narrowed
          const _notNarrowed: Array<EntityAttributesInstance<Order>> = result;

          Logger.log(_exact, _notNarrowed);
        }

        async function queryByKeysWithHoistedConst(): Promise<void> {
          // @ts-expect-no-error: the key-conditions overload takes the declared type too
          const result = await Customer.query(
            { pk: "Customer#123" },
            { filter: declared }
          );

          // @ts-expect-no-error: the annotation widens the filter to the declared union, so `type` is not known at the call and the results are the whole partition; use `satisfies` to keep narrowing
          const _exact: CustomerPartitionResults = result;
          // @ts-expect-error: NOT assignable to just one entity — not narrowed
          const _notNarrowed: Array<EntityAttributesInstance<Order>> = result;

          Logger.log(_exact, _notNarrowed);
        }

        async function queryBySkWithHoistedConst(): Promise<void> {
          // @ts-expect-no-error: a $beginsWith prefix past the entity name's boundary does not narrow (the delimiter is not known to the types), so the declared type is accepted
          const result = await Customer.query("123", {
            filter: declared,
            skCondition: { $beginsWith: "Order#" }
          });

          // @ts-expect-no-error: the annotation widens the filter to the declared union, so `type` is not known at the call, and a prefix past the entity name's boundary does not narrow either: the results are the whole partition; use `satisfies` to keep narrowing
          const _exact: CustomerPartitionResults = result;
          // @ts-expect-error: NOT assignable to just one entity — not narrowed
          const _notNarrowed: Array<EntityAttributesInstance<Order>> = result;

          Logger.log(_exact, _notNarrowed);
        }

        it("takes a function parameter of the declared type by id", async () => {
          const queryWith = async (
            filter: TypedFilterParams<Customer>
          ): Promise<void> => {
            // @ts-expect-no-error: every member of the declared union is a filter the query takes
            const result = await Customer.query("123", { filter });

            // @ts-expect-no-error: the annotation widens the filter to the declared union, so `type` is not known at the call and the results are the whole partition; use `satisfies` to keep narrowing
            const _exact: CustomerPartitionResults = result;
            // @ts-expect-error: NOT assignable to just one entity — not narrowed
            const _notNarrowed: Array<EntityAttributesInstance<Order>> = result;

            Logger.log(_exact, _notNarrowed);
          };

          await queryWith({ type: "Order" });
        });

        it("takes a function parameter of the declared type by key conditions", async () => {
          const queryWith = async (
            filter: TypedFilterParams<Customer>
          ): Promise<void> => {
            // @ts-expect-no-error: the key-conditions overload takes the declared type too
            const result = await Customer.query(
              { pk: "Customer#123" },
              { filter }
            );

            // @ts-expect-no-error: the annotation widens the filter to the declared union, so `type` is not known at the call and the results are the whole partition; use `satisfies` to keep narrowing
            const _exact: CustomerPartitionResults = result;
            // @ts-expect-error: NOT assignable to just one entity — not narrowed
            const _notNarrowed: Array<EntityAttributesInstance<Order>> = result;

            Logger.log(_exact, _notNarrowed);
          };

          await queryWith({ name: "Central" });
        });

        it("takes a function parameter of the declared type beside an skCondition", async () => {
          const queryWith = async (
            filter: TypedFilterParams<Customer>
          ): Promise<void> => {
            // @ts-expect-no-error: a $beginsWith prefix past the entity name's boundary does not narrow (the delimiter is not known to the types), so the declared type is accepted
            const result = await Customer.query("123", {
              filter,
              skCondition: { $beginsWith: "Order#" }
            });

            // @ts-expect-no-error: the annotation widens the filter to the declared union, so `type` is not known at the call, and a prefix past the entity name's boundary does not narrow either: the results are the whole partition; use `satisfies` to keep narrowing
            const _exact: CustomerPartitionResults = result;
            // @ts-expect-error: NOT assignable to just one entity — not narrowed
            const _notNarrowed: Array<EntityAttributesInstance<Order>> = result;

            Logger.log(_exact, _notNarrowed);
          };

          await queryWith({ $or: [{ type: "Order" }, { name: "Central" }] });
        });

        it("takes a property of the declared type by id", async () => {
          const options: { filter: TypedFilterParams<Customer> } = {
            filter: { type: "Order" }
          };

          // @ts-expect-no-error: a property keeps its declared type, which is accepted
          const result = await Customer.query("123", {
            filter: options.filter
          });

          // @ts-expect-no-error: the annotation widens the filter to the declared union, so `type` is not known at the call and the results are the whole partition; use `satisfies` to keep narrowing
          const _exact: CustomerPartitionResults = result;
          // @ts-expect-error: NOT assignable to just one entity — not narrowed
          const _notNarrowed: Array<EntityAttributesInstance<Order>> = result;

          Logger.log(_exact, _notNarrowed);
        });

        it("takes a property of the declared type by key conditions", async () => {
          const options: { filter: TypedFilterParams<Customer> } = {
            filter: { type: "Order" }
          };

          // @ts-expect-no-error: the key-conditions overload takes the declared type too
          const result = await Customer.query(
            { pk: "Customer#123" },
            { filter: options.filter }
          );

          // @ts-expect-no-error: the annotation widens the filter to the declared union, so `type` is not known at the call and the results are the whole partition; use `satisfies` to keep narrowing
          const _exact: CustomerPartitionResults = result;
          // @ts-expect-error: NOT assignable to just one entity — not narrowed
          const _notNarrowed: Array<EntityAttributesInstance<Order>> = result;

          Logger.log(_exact, _notNarrowed);
        });

        it("takes a property of the declared type beside an skCondition", async () => {
          const options: { filter: TypedFilterParams<Customer> } = {
            filter: { type: "Order" }
          };

          // @ts-expect-no-error: a $beginsWith prefix past the entity name's boundary does not narrow (the delimiter is not known to the types), so the declared type is accepted
          const result = await Customer.query("123", {
            filter: options.filter,
            skCondition: { $beginsWith: "Order#" }
          });

          // @ts-expect-no-error: the annotation widens the filter to the declared union, so `type` is not known at the call, and a prefix past the entity name's boundary does not narrow either: the results are the whole partition; use `satisfies` to keep narrowing
          const _exact: CustomerPartitionResults = result;
          // @ts-expect-error: NOT assignable to just one entity — not narrowed
          const _notNarrowed: Array<EntityAttributesInstance<Order>> = result;

          Logger.log(_exact, _notNarrowed);
        });

        it("takes a const of the declared type read in a hoisted function by id", async () => {
          await queryByIdWithHoistedConst();
        });

        it("takes a const of the declared type read in a hoisted function by key conditions", async () => {
          await queryByKeysWithHoistedConst();
        });

        it("takes a const of the declared type read in a hoisted function beside an skCondition", async () => {
          await queryBySkWithHoistedConst();
        });

        it("keeps narrowing for a filter checked with satisfies, by id", async () => {
          // satisfies checks the literal against the declared type and keeps
          // the literal's own type, so `type` is known at the call
          const filter = {
            type: "Order"
          } satisfies TypedFilterParams<Customer>;

          // @ts-expect-no-error: a filter checked with satisfies is accepted
          const result = await Customer.query("123", { filter });

          // @ts-expect-no-error: satisfies keeps the literal, so type narrows the results to Order
          const _narrowed: Array<EntityAttributesInstance<Order>> = result;
          // @ts-expect-error: Customer excluded by the type the literal keeps
          const _noCustomer: Array<EntityAttributesInstance<Customer>> = result;

          Logger.log(_narrowed, _noCustomer);
        });

        it("keeps narrowing for a filter checked with satisfies, by key conditions", async () => {
          const filter = {
            type: "Order"
          } satisfies TypedFilterParams<Customer>;

          // @ts-expect-no-error: the key-conditions overload takes it too
          const result = await Customer.query(
            { pk: "Customer#123" },
            { filter }
          );

          // @ts-expect-no-error: satisfies keeps the literal, so type narrows the results to Order
          const _narrowed: Array<EntityAttributesInstance<Order>> = result;
          // @ts-expect-error: Customer excluded by the type the literal keeps
          const _noCustomer: Array<EntityAttributesInstance<Customer>> = result;

          Logger.log(_narrowed, _noCustomer);
        });

        it("keeps narrowing for a filter checked with satisfies, beside a prefix past the entity name", async () => {
          const filter = {
            type: "Order"
          } satisfies TypedFilterParams<Customer>;

          // @ts-expect-no-error: a prefix past the entity name's boundary leaves the filter unscoped, and the literal is accepted
          const result = await Customer.query("123", {
            filter,
            skCondition: { $beginsWith: "Order#" }
          });

          // @ts-expect-no-error: the prefix does not narrow, but the type the literal keeps does
          const _narrowed: Array<EntityAttributesInstance<Order>> = result;
          // @ts-expect-error: Customer excluded by the type the literal keeps
          const _noCustomer: Array<EntityAttributesInstance<Customer>> = result;

          Logger.log(_narrowed, _noCustomer);
        });

        it("keeps narrowing for a filter checked with satisfies, beside an skCondition naming its entity", async () => {
          const filter = {
            type: "Order"
          } satisfies TypedFilterParams<Customer>;

          // @ts-expect-no-error: the literal names only Order, which skCondition "Order" scopes the filter to
          const result = await Customer.query("123", {
            filter,
            skCondition: "Order"
          });

          // @ts-expect-no-error: both the type and the skCondition narrow the results to Order
          const _narrowed: Array<EntityAttributesInstance<Order>> = result;
          // @ts-expect-error: Customer excluded
          const _noCustomer: Array<EntityAttributesInstance<Customer>> = result;

          Logger.log(_narrowed, _noCustomer);
        });

        it("still refuses with satisfies what a literal filter refuses", async () => {
          // satisfies is where the literal is checked, so the refusal lands
          // there, on the offending property
          const location = { city: "Denver", state: "CO" };
          const undeclaredKey = {
            // @ts-expect-error: region is not an attribute of the partition
            region: "west"
          } satisfies TypedFilterParams<Customer>;
          const mistyped = {
            // @ts-expect-error: name is a string
            name: 1
          } satisfies TypedFilterParams<Customer>;
          const undeclaredField = {
            // @ts-expect-error: region is not a field the location declares
            location: { ...location, region: "west" }
          } satisfies TypedFilterParams<Warehouse>;

          // @ts-expect-error: the call refuses the undeclared key too
          await Customer.query("123", { filter: undeclaredKey }).catch(
            () => {}
          );
          // @ts-expect-error: the call refuses the mistyped value too
          await Customer.query("123", { filter: mistyped }).catch(() => {});
          Logger.log(undeclaredField);
        });

        it("takes a parameter of the filter type an skCondition scopes, narrowed by it", async () => {
          const queryWith = async (
            filter: SKScopedFilterParams<Customer, "Order">
          ): Promise<void> => {
            // @ts-expect-no-error: the filter type the skCondition scopes to Order is accepted whole
            const result = await Customer.query("123", {
              filter,
              skCondition: "Order"
            });

            // @ts-expect-no-error: the skCondition narrows the results to Order
            const _exact: Array<EntityAttributesInstance<Order>> = result;
            // @ts-expect-error: Customer excluded by the skCondition
            const _noCustomer: Array<EntityAttributesInstance<Customer>> =
              result;

            Logger.log(_exact, _noCustomer);
          };

          await queryWith({ orderDate: { $gt: new Date("2026-01-01") } });
        });

        it("takes a parameter of the filter type an skCondition scopes, by key conditions naming its entity", async () => {
          const queryWith = async (
            filter: SKScopedFilterParams<Customer, "Order">
          ): Promise<void> => {
            // @ts-expect-no-error: every member of the scoped type names Order, which the key conditions' sort key selects
            const result = await Customer.query(
              { pk: "Customer#123", sk: "Order" },
              { filter }
            );

            // @ts-expect-no-error: every member's type is Order, so the results narrow to Order
            const _exact: Array<EntityAttributesInstance<Order>> = result;
            // @ts-expect-error: Customer excluded
            const _noCustomer: Array<EntityAttributesInstance<Customer>> =
              result;

            Logger.log(_exact, _noCustomer);
          };

          await queryWith({ orderDate: { $gt: new Date("2026-01-01") } });
        });

        it("rejects a parameter of the filter type one skCondition scopes beside another", async () => {
          const queryWith = async (
            filter: SKScopedFilterParams<Customer, "Order">
          ): Promise<void> => {
            // @ts-expect-error: skCondition "PaymentMethod" scopes the filter to PaymentMethod, and a filter scoped to Order cannot match a PaymentMethod row
            await Customer.query("123", {
              filter,
              skCondition: "PaymentMethod"
            });
          };

          await queryWith({ type: "Order" });
        });

        it("takes a variable typed as FilterParams by key conditions", async () => {
          const filter: FilterParams = { name: "Central" };

          // @ts-expect-no-error: an index signature names no key to look up, so the filter keeps its own type
          const result = await Customer.query(
            { pk: "Customer#123" },
            { filter }
          );

          // @ts-expect-no-error: an index signature names no key the results narrow by, so the results are the whole partition
          const _exact: CustomerPartitionResults = result;
          // @ts-expect-error: NOT assignable to just one entity — not narrowed
          const _notNarrowed: Array<EntityAttributesInstance<Order>> = result;

          Logger.log(_exact, _notNarrowed);
        });

        it("takes a variable typed as FilterParams by id", async () => {
          const filter: FilterParams = { name: "Central" };

          // @ts-expect-no-error: an index signature names no key to look up, so the filter keeps its own type
          const result = await Customer.query("123", { filter });

          // @ts-expect-no-error: an index signature names no key the results narrow by, so the results are the whole partition
          const _exact: CustomerPartitionResults = result;
          // @ts-expect-error: NOT assignable to just one entity — not narrowed
          const _notNarrowed: Array<EntityAttributesInstance<Order>> = result;

          Logger.log(_exact, _notNarrowed);
        });

        it("takes a filter chosen by a conditional expression of literals", async () => {
          const byType = true as boolean;

          // @ts-expect-no-error: each branch is a filter the query takes
          await Customer.query("123", {
            filter: byType ? { type: "Order" } : { name: "Central" }
          });
        });

        it("rejects a parameter typed as another partition's filter", async () => {
          const queryWith = async (
            filter: TypedFilterParams<Sponsor>
          ): Promise<void> => {
            // @ts-expect-error: Sponsor's partition is not Customer's
            await Customer.query("123", { filter });
          };

          await queryWith({ type: "Sponsor" });
        });

        it("rejects a parameter typed as another partition's filter by key conditions", async () => {
          const queryWith = async (
            filter: TypedFilterParams<Sponsor>
          ): Promise<void> => {
            // @ts-expect-error: Sponsor's partition is not Customer's
            await Customer.query({ pk: "Customer#123" }, { filter });
          };

          await queryWith({ type: "Sponsor" });
        });

        it("rejects the whole partition's declared type beside an skCondition that scopes it", async () => {
          const queryWith = async (
            filter: TypedFilterParams<Customer>
          ): Promise<void> => {
            // @ts-expect-error: skCondition "Order" scopes the filter to Order, and the declared partition-wide union also offers other entities' keys and `type` values that cannot match an Order row; type the filter with SKScopedFilterParams<Customer, "Order"> instead
            await Customer.query("123", { filter, skCondition: "Order" });
          };

          await queryWith({ type: "Order" });
        });

        it("still rejects a literal naming an undeclared key", async () => {
          // @ts-expect-error: region is not an attribute of the partition
          await Customer.query("123", { filter: { region: "west" } }).catch(
            () => {}
          );
          // @ts-expect-error: region is not an attribute of the partition
          await Customer.query(
            { pk: "Customer#123" },
            { filter: { region: "west" } }
          ).catch(() => {});
          // @ts-expect-error: region is not an attribute of the partition
          await Customer.query("123", {
            filter: { region: "west" },
            skCondition: { $beginsWith: "Order#" }
          }).catch(() => {});
        });

        it("still rejects a literal with a mistyped value", async () => {
          // @ts-expect-error: name is a string
          await Customer.query("123", { filter: { name: 1 } }).catch(() => {});
          // @ts-expect-error: name is a string
          await Customer.query(
            { pk: "Customer#123" },
            { filter: { name: 1 } }
          ).catch(() => {});
          // @ts-expect-error: name is a string
          await Customer.query("123", {
            filter: { name: 1 },
            skCondition: { $beginsWith: "Order#" }
          }).catch(() => {});
        });

        it("still rejects a literal with an undeclared field in an object operand", async () => {
          const location = { city: "Denver", state: "CO" };

          // @ts-expect-error: region is not a field the location declares
          await Warehouse.query("w1", {
            filter: { location: { ...location, region: "west" } }
          }).catch(() => {});
          // @ts-expect-error: region is not a field the location declares
          await Warehouse.query(
            { pk: "Warehouse#w1" },
            { filter: { location: { ...location, region: "west" } } }
          ).catch(() => {});
          // @ts-expect-error: region is not a field the location declares
          await Warehouse.query("w1", {
            filter: { location: { ...location, region: "west" } },
            skCondition: "Warehouse"
          }).catch(() => {});
        });

        it("rejects an undeclared field in an object operand of a conditional expression's branch", async () => {
          const location = { city: "Denver", state: "CO" };
          const byLocation = true as boolean;

          // @ts-expect-error: region is not a field the location declares
          await Warehouse.query("w1", {
            filter: byLocation
              ? { location: { ...location, region: "west" } }
              : { name: "Central" }
          }).catch(() => {});
        });
      });

      it("key condition can include non-key values if querying on an index", async () => {
        // @ts-expect-no-error: Key condition can include non key values if querying on an index
        await Customer.query({ name: "Testing" }, { indexName: "MyIndex" });
      });

      it("when querying on an index the attribute must exist on the entity", async () => {
        // @ts-expect-error: Key condition attributes must exist on the entity
        await Customer.query(
          { someVal: "Testing" },
          { indexName: "MyIndex" }
        ).catch(_e => {
          // Swallow error
        });
      });

      describe("consistentRead", () => {
        it("consistentRead can be true", async () => {
          // @ts-expect-no-error: Can set consistentRead to true
          await Customer.query({ pk: "123" }, { consistentRead: true });
        });

        it("consistentRead can be false", async () => {
          // @ts-expect-no-error: Can set consistentRead to false
          await Customer.query({ pk: "123" }, { consistentRead: false });
        });

        it("consistentRead can be undefined", async () => {
          // @ts-expect-no-error: Can set consistentRead to undefined
          await Customer.query({ pk: "123" }, { consistentRead: undefined });
        });

        it("consistentRead cannot be true when indexName is present", async () => {
          // @ts-expect-error: consistentRead cannot be true when indexName is present
          await Customer.query(
            { pk: "123" },
            { consistentRead: true, indexName: "MyIndex" }
          );
        });

        it("consistentRead cannot be false when indexName is present", async () => {
          // @ts-expect-error: consistentRead cannot be false when indexName is present
          await Customer.query(
            { pk: "123" },
            { consistentRead: false, indexName: "MyIndex" }
          );
        });

        it("consistentRead can be undefined when indexName is present", async () => {
          // @ts-expect-no-error: consistentRead can be undefined when indexName is present
          await Customer.query(
            { pk: "123" },
            { consistentRead: undefined, indexName: "MyIndex" }
          );
        });
      });
    });
  });

  describe("queryByEntity specific test", () => {
    beforeEach(() => {
      mockQuery.mockResolvedValueOnce({
        Items: []
      });
    });

    describe("types", () => {
      it("does not serialize relationships", async () => {
        const result = await PaymentMethod.query("123");

        const paymentMethod = result[0];

        if (paymentMethod !== undefined) {
          // @ts-expect-error: Query does not include HasOne or BelongsTo associations
          Logger.log(paymentMethod.customer);

          // @ts-expect-error: Query does not include HasMany relationship associations
          Logger.log(paymentMethod.orders);
        }
      });

      it("does not allow to query by index", async () => {
        // @ts-expect-error: Cannot query by index when using query by entity ID
        await PaymentMethod.query("123", {
          indexName: "123"
        });
      });

      it("allows query with sort", async () => {
        // @ts-expect-no-error: Can query with sort using a valid entity name
        await Customer.query("123", {
          skCondition: "Order"
        });
      });

      it("allows query on sort key with a condition", async () => {
        // @ts-expect-no-error: Can query on sort key with a beginsWith condition
        await Customer.query("123", {
          skCondition: { $beginsWith: "Order" }
        });
      });

      it("can query with no options", async () => {
        // @ts-expect-no-error: can query with no options
        await PaymentMethod.query("123");
      });

      it("id must be a string", async () => {
        // @ts-expect-error: id must be a string
        await PaymentMethod.query(123);
      });

      describe("consistentRead", () => {
        it("consistentRead can be true", async () => {
          // @ts-expect-no-error: Can set consistentRead to true
          await Customer.query("123", { consistentRead: true });
        });

        it("consistentRead can be false", async () => {
          // @ts-expect-no-error: Can set consistentRead to false
          await Customer.query("123", { consistentRead: false });
        });

        it("consistentRead can be undefined", async () => {
          // @ts-expect-no-error: Can set consistentRead to undefined
          await Customer.query("123", { consistentRead: undefined });
        });
      });
    });
  });

  describe("typed filter types", () => {
    beforeEach(() => {
      mockQuery.mockResolvedValueOnce({ Items: [] });
    });

    describe("filter attribute key validation", () => {
      it("accepts valid keys from root entity", async () => {
        // @ts-expect-no-error: name and address are Customer attributes
        await Customer.query("123", {
          filter: { name: "John", address: "123 Main" }
        });
      });

      it("accepts valid keys from relationship entities", async () => {
        // @ts-expect-no-error: lastFour is PaymentMethod, orderDate is Order, email is ContactInformation
        await Customer.query("123", {
          filter: { lastFour: "1234" }
        });
      });

      it("accepts default fields as filter keys", async () => {
        // @ts-expect-no-error: id, type, createdAt, updatedAt are valid on all entities
        await Customer.query("123", {
          filter: {
            id: "abc",
            createdAt: { $beginsWith: "2023" },
            updatedAt: { $beginsWith: "2024" }
          }
        });
      });

      it("rejects invalid keys", async () => {
        // @ts-expect-error: nonExistent is not a valid filter key
        await Customer.query("123", { filter: { nonExistent: "value" } }).catch(
          () => {}
        );
      });

      it("rejects HasMany relationship property name", async () => {
        // @ts-expect-error: 'orders' is a HasMany relationship on Customer, not a filterable attribute
        await Customer.query("123", { filter: { orders: "value" } }).catch(
          () => {}
        );
      });

      it("rejects another HasMany relationship property name", async () => {
        // @ts-expect-error: 'paymentMethods' is a HasMany relationship on Customer
        await Customer.query("123", {
          filter: { paymentMethods: "value" }
        }).catch(() => {});
      });

      it("rejects HasOne relationship property name", async () => {
        // @ts-expect-error: 'contactInformation' is a HasOne relationship on Customer
        await Customer.query("123", {
          filter: { contactInformation: "value" }
        }).catch(() => {});
      });

      it("rejects BelongsTo relationship property name", async () => {
        // @ts-expect-error: 'customer' is a BelongsTo relationship on Order
        await Order.query("123", { filter: { customer: "value" } }).catch(
          () => {}
        );
      });

      it("rejects HasAndBelongsToMany relationship property name", async () => {
        // @ts-expect-error: 'authors' is a HasAndBelongsToMany relationship on Book
        await Book.query("123", { filter: { authors: "value" } }).catch(
          () => {}
        );
      });

      it("accepts ForeignKey attributes", async () => {
        // @ts-expect-no-error: customerId is a ForeignKey on Order
        await Customer.query("123", {
          filter: { customerId: "cust-1" }
        });
      });

      it("accepts NullableForeignKey attributes", async () => {
        // @ts-expect-no-error: phone is a nullable attribute on ContactInformation
        await Customer.query("123", {
          filter: { phone: "555-1234" }
        });
      });

      it("excludes PK from filter keys", async () => {
        // @ts-expect-error: pk is a PartitionKey attribute, not a filter key
        await Customer.query("123", { filter: { pk: "value" } });
      });

      it("excludes SK from filter keys", async () => {
        // @ts-expect-error: sk is a SortKey attribute, not a filter key
        await Customer.query("123", { filter: { sk: "value" } });
      });

      it("accepts dot-path keys for ObjectAttribute fields", async () => {
        // @ts-expect-no-error: location.city is a valid dot-path on Warehouse
        await Warehouse.query("123", {
          filter: { "location.city": "Denver" }
        });
      });

      it("rejects invalid dot-paths", async () => {
        expect.assertions(2);

        // The type refuses it, and so does the runtime: the path names nothing
        // a row can hold, so the filter would silently return no rows
        await expect(
          // @ts-expect-error: location.nonExistent is not a valid dot-path
          Warehouse.query("123", {
            filter: { "location.nonExistent": "value" }
          })
        ).rejects.toEqual(
          new FilterError(
            'Invalid filter key "location.nonExistent": "nonExistent" is not a field its object declares, so the condition names nothing a row can hold and can match nothing. The declared fields are: city, state, zip'
          )
        );
        expect(mockedQueryCommand.mock.calls).toEqual([]);
      });

      it("works for entities with no relationships", async () => {
        // @ts-expect-no-error: stringAttribute is a valid key on MyClassWithAllAttributeTypes
        await MyClassWithAllAttributeTypes.query("123", {
          filter: { stringAttribute: "val" }
        });
      });

      it("works for OtherTable entities", async () => {
        // @ts-expect-no-error: name is on Teacher, lastLogin is on Profile
        await Teacher.query("123", {
          filter: { name: "Smith" }
        });
      });
    });

    describe("type narrowing", () => {
      it("accepts valid entity class name strings for type", async () => {
        // @ts-expect-no-error: "Order" is a valid partition entity name for Customer
        await Customer.query("123", {
          filter: { type: "Order" }
        });
      });

      it("rejects non-entity strings for type", async () => {
        // @ts-expect-error: "NonExistent" is not a valid entity name in Customer's partition
        await Customer.query("123", { filter: { type: "NonExistent" } });
      });

      it("accepts type as array of entity names", async () => {
        // @ts-expect-no-error: array of valid entity names
        await Customer.query("123", {
          filter: { type: ["Order", "PaymentMethod"] }
        });
      });

      it("narrows attributes when type is a single entity", async () => {
        // @ts-expect-no-error: orderDate is valid when type is "Order"
        await Customer.query("123", {
          filter: { type: "Order", orderDate: { $beginsWith: "2023" } }
        });
      });

      it("narrows attributes when type is a single entity, with a declared value", async () => {
        // @ts-expect-no-error: orderDate is valid when type is "Order"
        await Customer.query("123", {
          filter: { type: "Order", orderDate: new Date() }
        });
      });

      it("allows other entity attributes at top level due to union matching", async () => {
        // At the top level, TypeScript's union excess property checking allows
        // keys from other union members. Per-element narrowing works in $or.
        // @ts-expect-no-error: lastFour exists in another union variant (PaymentMethod)
        await Customer.query("123", {
          filter: { type: "Order", lastFour: "1234" }
        });
      });

      it("allows all partition attributes when type is an array", async () => {
        // @ts-expect-no-error: with array type, all partition attrs allowed
        await Customer.query("123", {
          filter: {
            type: ["Order", "PaymentMethod"],
            createdAt: { $beginsWith: "2023" }
          }
        });
      });

      it("each $or element independently narrowed", async () => {
        // @ts-expect-no-error: each $or block narrowed by its own type
        await Customer.query("123", {
          filter: {
            $or: [
              { type: "Order", orderDate: { $beginsWith: "2023" } },
              { type: "PaymentMethod", lastFour: "1234" }
            ]
          }
        });
      });

      it("narrows a comparison operand when type is a single entity", async () => {
        // @ts-expect-no-error: orderDate is a Date, and type narrows to Order
        await Customer.query("123", {
          filter: { type: "Order", orderDate: { $gte: new Date() } }
        });
      });

      it("narrows a $between pair when type is a single entity", async () => {
        // @ts-expect-no-error: both bounds are Dates
        await Customer.query("123", {
          filter: {
            type: "Order",
            orderDate: { $between: [new Date(), new Date()] }
          }
        });
      });

      it("rejects a mistyped comparison operand under a narrowed type", async () => {
        // @ts-expect-error: narrowing does not widen the operand to the stored form
        await Customer.query("123", {
          filter: { type: "Order", orderDate: { $gte: "2023" } }
        }).catch(() => {});
      });

      it("each $or element independently narrows a comparison", async () => {
        // @ts-expect-no-error: each block's operand is typed by its own entity
        await Customer.query("123", {
          filter: {
            $or: [
              { type: "Order", orderDate: { $gte: new Date() } },
              {
                type: "PaymentMethod",
                lastFour: { $between: ["0000", "4999"] }
              }
            ]
          }
        });
      });

      it("rejects a mistyped comparison operand inside an $or element", async () => {
        // @ts-expect-error: orderDate is a Date, so a number is not an operand
        await Customer.query("123", {
          filter: {
            $or: [{ type: "Order", orderDate: { $lt: 1672531200000 } }]
          }
        }).catch(() => {});
      });

      it("rejects invalid attrs in $or elements", async () => {
        // @ts-expect-error: nonExistent is not a valid attribute on any partition entity
        await Customer.query("123", {
          filter: { $or: [{ type: "Order", nonExistent: "value" }] }
        }).catch(() => {});
      });

      it("allows all partition attributes when no type is specified", async () => {
        // @ts-expect-no-error: without type, all partition attrs allowed
        await Customer.query("123", {
          filter: { name: "John", lastFour: "1234", email: "test@test.com" }
        });
      });
    });

    describe("only related entities accepted in type filter, skCondition, and sk", () => {
      // Each describe covers one relationship type pattern.
      // Within each, we test every operator variant: equality, $beginsWith, IN array, suffix.
      // For both happy paths (accepts related) and error paths (rejects unrelated).

      describe("HasMany + HasOne (Customer → Order, PaymentMethod, ContactInformation)", () => {
        describe("type filter", () => {
          it("equality: accepts related entity", async () => {
            // @ts-expect-no-error: Order is a HasMany target on Customer
            await Customer.query("123", { filter: { type: "Order" } });
          });

          it("equality: rejects unrelated entity from same table", async () => {
            // @ts-expect-error: Person is on MockTable but not related to Customer
            await Customer.query("123", { filter: { type: "Person" } });
          });

          it("IN array: accepts related entities", async () => {
            // @ts-expect-no-error: all are Customer's relationships
            await Customer.query("123", {
              filter: { type: ["Order", "PaymentMethod", "ContactInformation"] }
            });
          });

          it("IN array: rejects array containing unrelated entity", async () => {
            // @ts-expect-error: Person is not related to Customer
            await Customer.query("123", {
              filter: { type: ["Order", "Person"] }
            });
          });
        });

        describe("skCondition", () => {
          it("exact match: accepts related entity", async () => {
            // @ts-expect-no-error: "Order" is a related entity
            await Customer.query("123", { skCondition: "Order" });
          });

          it("exact match: rejects unrelated entity", async () => {
            // @ts-expect-error: "Person" is not related to Customer
            await Customer.query("123", { skCondition: "Person" });
          });

          it("$beginsWith: accepts related entity", async () => {
            // @ts-expect-no-error: "PaymentMethod" is a related entity
            await Customer.query("123", {
              skCondition: { $beginsWith: "PaymentMethod" }
            });
          });

          it("$beginsWith: rejects unrelated entity", async () => {
            // @ts-expect-error: "Person" is not related to Customer
            await Customer.query("123", {
              skCondition: { $beginsWith: "Person" }
            });
          });

          it("entity name with suffix: accepts related entity prefix", async () => {
            // @ts-expect-no-error: "Order#001" starts with related entity name
            await Customer.query("123", { skCondition: "Order#001" });
          });

          it("$beginsWith with suffix: accepts related entity prefix", async () => {
            // @ts-expect-no-error: "ContactInformation#abc" starts with related entity name
            await Customer.query("123", {
              skCondition: { $beginsWith: "ContactInformation#abc" }
            });
          });
        });

        describe("key conditions sk", () => {
          it("exact match: accepts related entity", async () => {
            // @ts-expect-no-error: "Order" is a related entity
            await Customer.query({ pk: "Customer#123", sk: "Order" });
          });

          it("exact match: rejects unrelated entity", async () => {
            // @ts-expect-error: "Person" is not related to Customer
            await Customer.query({ pk: "Customer#123", sk: "Person" });
          });

          it("$beginsWith: accepts related entity", async () => {
            // @ts-expect-no-error: "PaymentMethod" is a related entity
            await Customer.query({
              pk: "Customer#123",
              sk: { $beginsWith: "PaymentMethod" }
            });
          });

          it("$beginsWith: rejects unrelated entity", async () => {
            // @ts-expect-error: "Person" is not related to Customer
            await Customer.query({
              pk: "Customer#123",
              sk: { $beginsWith: "Person" }
            });
          });

          it("entity name with suffix: accepts related entity prefix", async () => {
            // @ts-expect-no-error: "Order#001" starts with related entity name
            await Customer.query({ pk: "Customer#123", sk: "Order#001" });
          });
        });
      });

      describe("BelongsTo (Order → Customer, PaymentMethod)", () => {
        describe("type filter", () => {
          it("equality: accepts BelongsTo target", async () => {
            // @ts-expect-no-error: Customer is a BelongsTo target of Order
            await Order.query("123", { filter: { type: "Customer" } });
          });

          it("equality: rejects non-BelongsTo entity", async () => {
            // @ts-expect-error: ContactInformation is not related to Order
            await Order.query("123", {
              filter: { type: "ContactInformation" }
            });
          });

          it("IN array: accepts BelongsTo targets", async () => {
            // @ts-expect-no-error: both are BelongsTo targets of Order
            await Order.query("123", {
              filter: { type: ["Customer", "PaymentMethod"] }
            });
          });

          it("IN array: rejects array with non-BelongsTo entity", async () => {
            // @ts-expect-error: ContactInformation is not related to Order
            await Order.query("123", {
              filter: { type: ["Customer", "ContactInformation"] }
            });
          });
        });

        describe("skCondition", () => {
          it("exact match: accepts BelongsTo target", async () => {
            // @ts-expect-no-error: Customer is a BelongsTo target
            await Order.query("123", { skCondition: "Customer" });
          });

          it("exact match: rejects non-BelongsTo entity", async () => {
            // @ts-expect-error: ContactInformation is not related to Order
            await Order.query("123", { skCondition: "ContactInformation" });
          });

          it("$beginsWith: accepts BelongsTo target", async () => {
            // @ts-expect-no-error: PaymentMethod is a BelongsTo target
            await Order.query("123", {
              skCondition: { $beginsWith: "PaymentMethod" }
            });
          });

          it("$beginsWith: rejects non-BelongsTo entity", async () => {
            // @ts-expect-error: ContactInformation is not related to Order
            await Order.query("123", {
              skCondition: { $beginsWith: "ContactInformation" }
            });
          });
        });
      });

      describe("HasAndBelongsToMany + BelongsTo (Book → Author [HABTM], Person [BelongsTo])", () => {
        describe("type filter", () => {
          it("equality: accepts HasAndBelongsToMany target", async () => {
            // @ts-expect-no-error: Author is a HasAndBelongsToMany target of Book
            await Book.query("123", { filter: { type: "Author" } });
          });

          it("equality: accepts BelongsTo target", async () => {
            // @ts-expect-no-error: Person is a BelongsTo target of Book
            await Book.query("123", { filter: { type: "Person" } });
          });

          it("equality: rejects unrelated entity", async () => {
            // @ts-expect-error: Customer is not related to Book
            await Book.query("123", { filter: { type: "Customer" } });
          });

          it("IN array: accepts mixed relationship types", async () => {
            // @ts-expect-no-error: Author (HABTM) + Person (BelongsTo)
            await Book.query("123", {
              filter: { type: ["Author", "Person"] }
            });
          });
        });

        describe("skCondition", () => {
          it("exact match: accepts HasAndBelongsToMany target", async () => {
            // @ts-expect-no-error: Author is a HABTM target
            await Book.query("123", { skCondition: "Author" });
          });

          it("$beginsWith: accepts HasAndBelongsToMany target", async () => {
            // @ts-expect-no-error: Author is a HABTM target
            await Book.query("123", {
              skCondition: { $beginsWith: "Author" }
            });
          });

          it("exact match: rejects unrelated entity", async () => {
            // @ts-expect-error: Customer is not related to Book
            await Book.query("123", { skCondition: "Customer" });
          });

          it("$beginsWith: rejects unrelated entity", async () => {
            // @ts-expect-error: Customer is not related to Book
            await Book.query("123", {
              skCondition: { $beginsWith: "Customer" }
            });
          });
        });
      });

      describe("Pure HasAndBelongsToMany (Sponsor → Festival [HABTM])", () => {
        describe("type filter", () => {
          it("equality: accepts HABTM target", async () => {
            // @ts-expect-no-error: Festival is Sponsor's HABTM partner
            await Sponsor.query("123", { filter: { type: "Festival" } });
          });

          it("equality: rejects non-HABTM entity", async () => {
            // @ts-expect-error: Customer is not related to Sponsor
            await Sponsor.query("123", { filter: { type: "Customer" } });
          });

          it("IN array: accepts self + HABTM target", async () => {
            // @ts-expect-no-error: Sponsor (self) + Festival (HABTM)
            await Sponsor.query("123", {
              filter: { type: ["Sponsor", "Festival"] }
            });
          });
        });

        describe("skCondition", () => {
          it("exact match: accepts HABTM target", async () => {
            // @ts-expect-no-error: Festival is Sponsor's HABTM partner
            await Sponsor.query("123", { skCondition: "Festival" });
          });

          it("$beginsWith: accepts HABTM target", async () => {
            // @ts-expect-no-error: Festival is Sponsor's HABTM partner
            await Sponsor.query("123", {
              skCondition: { $beginsWith: "Festival" }
            });
          });

          it("exact match: rejects non-HABTM entity", async () => {
            // @ts-expect-error: Order is not related to Sponsor
            await Sponsor.query("123", { skCondition: "Order" });
          });

          it("$beginsWith: rejects non-HABTM entity", async () => {
            // @ts-expect-error: Order is not related to Sponsor
            await Sponsor.query("123", {
              skCondition: { $beginsWith: "Order" }
            });
          });
        });
      });

      describe("OtherTable (Teacher → Course [HasMany], Profile [HasOne])", () => {
        describe("type filter", () => {
          it("equality: accepts related entities", async () => {
            // @ts-expect-no-error: Course (HasMany) + Profile (HasOne)
            await Teacher.query("123", { filter: { type: "Course" } });
            await Teacher.query("123", { filter: { type: "Profile" } });
          });

          it("equality: rejects entity from different table", async () => {
            // @ts-expect-error: Customer is on MockTable, not related to Teacher
            await Teacher.query("123", { filter: { type: "Customer" } });
          });

          it("IN array: accepts related entities", async () => {
            // @ts-expect-no-error: Teacher (self) + Course + Profile
            await Teacher.query("123", {
              filter: { type: ["Teacher", "Course", "Profile"] }
            });
          });
        });

        describe("skCondition", () => {
          it("exact match: accepts related entity", async () => {
            // @ts-expect-no-error: Course is a HasMany target
            await Teacher.query("123", { skCondition: "Course" });
          });

          it("$beginsWith: accepts related entity", async () => {
            // @ts-expect-no-error: Profile is a HasOne target
            await Teacher.query("123", {
              skCondition: { $beginsWith: "Profile" }
            });
          });

          it("exact match: rejects entity from different table", async () => {
            // @ts-expect-error: Customer is not related to Teacher
            await Teacher.query("123", { skCondition: "Customer" });
          });

          it("$beginsWith: rejects entity from different table", async () => {
            // @ts-expect-error: Order is not related to Teacher
            await Teacher.query("123", {
              skCondition: { $beginsWith: "Order" }
            });
          });
        });
      });

      describe("unknown and non-existent entity names", () => {
        it("type filter: rejects unknown name", async () => {
          // @ts-expect-error: "FakeEntity" does not exist
          await Customer.query("123", { filter: { type: "FakeEntity" } });
        });

        it("type IN array: rejects array with unknown name", async () => {
          // @ts-expect-error: "FakeEntity" does not exist
          await Customer.query("123", {
            filter: { type: ["Order", "FakeEntity"] }
          });
        });

        it("skCondition exact: rejects unknown name", async () => {
          // @ts-expect-error: "FakeEntity" does not exist
          await Customer.query("123", { skCondition: "FakeEntity" });
        });

        it("skCondition $beginsWith: rejects unknown name", async () => {
          // @ts-expect-error: "FakeEntity" does not exist
          await Customer.query("123", {
            skCondition: { $beginsWith: "FakeEntity" }
          });
        });

        it("key conditions sk: rejects unknown name", async () => {
          // @ts-expect-error: "FakeEntity" does not exist
          await Customer.query({ pk: "Customer#123", sk: "FakeEntity" });
        });

        it("key conditions sk $beginsWith: rejects unknown name", async () => {
          // @ts-expect-error: "FakeEntity" does not exist
          await Customer.query({
            pk: "Customer#123",
            sk: { $beginsWith: "FakeEntity" }
          });
        });
      });
    });

    describe("return type narrowing", () => {
      it("no filter or skCondition returns union of entity + all related entities", async () => {
        // When querying a partition with no filter or sort key condition,
        // the return type is the entity itself unioned with all its
        // relationship entities (HasMany, HasOne, BelongsTo, HABTM).
        // For Customer: Customer | Order | PaymentMethod | ContactInformation
        const result = await Customer.query("123");

        // @ts-expect-no-error: exact union of Customer + all related entities
        const _exact: Array<
          | EntityAttributesInstance<Customer>
          | EntityAttributesInstance<Order>
          | EntityAttributesInstance<PaymentMethod>
          | EntityAttributesInstance<ContactInformation>
        > = result;

        // @ts-expect-error: NOT assignable to just one entity — result is the full union
        const _notNarrowed: Array<EntityAttributesInstance<Order>> = result;

        Logger.log(_exact, _notNarrowed);
      });

      it("no filter or skCondition returns entity with all related entities", async () => {
        // Sponsor only has HABTM Festival, so the union is Sponsor | Festival
        const result = await Sponsor.query("123");

        // @ts-expect-no-error: exact union of Sponsor + Festival
        const _exact: Array<
          EntityAttributesInstance<Sponsor> | EntityAttributesInstance<Festival>
        > = result;

        // @ts-expect-error: Customer is not in Sponsor's partition
        const _notInPartition: Array<EntityAttributesInstance<Customer>> =
          result;

        Logger.log(_exact, _notInPartition);
      });

      it("type: 'Order' narrows to exactly Array<EAI<Order>>", async () => {
        const result = await Customer.query("123", {
          filter: { type: "Order" }
        });

        // Exhaustive: exactly Order, nothing else
        // @ts-expect-no-error
        const _exact: Array<EntityAttributesInstance<Order>> = result;

        // @ts-expect-error: Customer excluded
        const _noCustomer: Array<EntityAttributesInstance<Customer>> = result;
        // @ts-expect-error: PaymentMethod excluded
        const _noPM: Array<EntityAttributesInstance<PaymentMethod>> = result;
        // @ts-expect-error: ContactInformation excluded
        const _noCI: Array<EntityAttributesInstance<ContactInformation>> =
          result;

        Logger.log(_exact, _noCustomer, _noPM, _noCI);
      });

      it("type: 'Customer' narrows to exactly Array<EAI<Customer>>", async () => {
        const result = await Customer.query("123", {
          filter: { type: "Customer" }
        });

        // Exhaustive: exactly Customer, nothing else
        // @ts-expect-no-error
        const _exact: Array<EntityAttributesInstance<Customer>> = result;

        // @ts-expect-error: Order excluded
        const _noOrder: Array<EntityAttributesInstance<Order>> = result;
        // @ts-expect-error: PaymentMethod excluded
        const _noPM: Array<EntityAttributesInstance<PaymentMethod>> = result;

        Logger.log(_exact, _noOrder, _noPM);
      });

      it("type: ['Order', 'PaymentMethod'] narrows to exactly that union", async () => {
        const result = await Customer.query("123", {
          filter: { type: ["Order", "PaymentMethod"] }
        });

        // Exhaustive: exactly Order | PaymentMethod, nothing else
        // @ts-expect-no-error
        const _exact: Array<
          | EntityAttributesInstance<Order>
          | EntityAttributesInstance<PaymentMethod>
        > = result;

        // @ts-expect-error: Customer excluded — not in the type array
        const _noCustomer: Array<EntityAttributesInstance<Customer>> = result;
        // @ts-expect-error: ContactInformation excluded
        const _noCI: Array<EntityAttributesInstance<ContactInformation>> =
          result;

        Logger.log(_exact, _noCustomer, _noCI);
      });

      it("shared attribute filter does not narrow — returns full union", async () => {
        // createdAt exists on ALL entities, so no narrowing occurs
        const result = await Customer.query("123", {
          filter: { createdAt: { $beginsWith: "2023" } }
        });

        // Exhaustive: exact full union
        // @ts-expect-no-error
        const _exact: Array<
          | EntityAttributesInstance<Customer>
          | EntityAttributesInstance<Order>
          | EntityAttributesInstance<PaymentMethod>
          | EntityAttributesInstance<ContactInformation>
        > = result;

        // @ts-expect-error: NOT assignable to just one entity — not narrowed
        const _notNarrowed: Array<EntityAttributesInstance<Order>> = result;

        Logger.log(_exact, _notNarrowed);
      });

      it("entity-specific filter key narrows return type by key", async () => {
        // orderDate only exists on Order → narrows to Order
        const result = await Customer.query("123", {
          filter: { orderDate: { $beginsWith: "2023" } }
        });

        // @ts-expect-no-error: narrowed to Order
        const _narrowed: Array<EntityAttributesInstance<Order>> = result;

        // @ts-expect-error: Customer excluded — doesn't have orderDate
        const _noCustomer: Array<EntityAttributesInstance<Customer>> = result;

        Logger.log(_narrowed, _noCustomer);
      });

      it("multiple entity-specific keys narrow to entities with ALL keys", async () => {
        // customerId is on Order, PaymentMethod, ContactInformation
        // orderDate is only on Order
        // Intersection: only Order has both → narrows to Order
        const result = await Customer.query("123", {
          filter: { customerId: "c1", orderDate: { $beginsWith: "2023" } }
        });

        // @ts-expect-no-error: narrowed to Order (only entity with both keys)
        const _narrowed: Array<EntityAttributesInstance<Order>> = result;

        // @ts-expect-error: PaymentMethod has customerId but not orderDate
        const _noPM: Array<EntityAttributesInstance<PaymentMethod>> = result;

        Logger.log(_narrowed, _noPM);
      });

      it("filter key narrows with lastFour to PaymentMethod", async () => {
        // lastFour only exists on PaymentMethod
        const result = await Customer.query("123", {
          filter: { lastFour: "1234" }
        });

        // @ts-expect-no-error: narrowed to PaymentMethod
        const _narrowed: Array<EntityAttributesInstance<PaymentMethod>> =
          result;

        // @ts-expect-error: Order excluded
        const _noOrder: Array<EntityAttributesInstance<Order>> = result;

        Logger.log(_narrowed, _noOrder);
      });

      it("filter key narrows with email to ContactInformation", async () => {
        // email only exists on ContactInformation (in Customer's partition)
        const result = await Customer.query("123", {
          filter: { email: "test@example.com" }
        });

        // @ts-expect-no-error: narrowed to ContactInformation
        const _narrowed: Array<EntityAttributesInstance<ContactInformation>> =
          result;

        // @ts-expect-error: Customer excluded
        const _noCustomer: Array<EntityAttributesInstance<Customer>> = result;

        Logger.log(_narrowed, _noCustomer);
      });

      it("type field takes priority over key-based narrowing", async () => {
        // type: "Order" takes priority, even though orderDate also narrows to Order
        const result = await Customer.query("123", {
          filter: { type: "Order", orderDate: { $beginsWith: "2023" } }
        });

        // @ts-expect-no-error: narrowed to Order
        const _narrowed: Array<EntityAttributesInstance<Order>> = result;

        Logger.log(_narrowed);
      });
    });

    describe("index query stays untyped", () => {
      it("index queries accept any filter key", async () => {
        // @ts-expect-no-error: index queries use untyped FilterParams
        await Customer.query(
          { name: "Testing" },
          { indexName: "MyIndex", filter: { name: "value" } }
        );
      });
    });

    describe("backward compatibility", () => {
      it("query with empty options still works", async () => {
        // @ts-expect-no-error: empty options
        await Customer.query("123", {});
      });

      it("query with no filter still works", async () => {
        // @ts-expect-no-error: no filter
        await Customer.query("123", { consistentRead: true });
      });

      it("query with skCondition still works", async () => {
        // @ts-expect-no-error: skCondition
        await Customer.query("123", { skCondition: "Order" });
      });

      it("query with beginsWith skCondition still works", async () => {
        // @ts-expect-no-error: beginsWith skCondition
        await Customer.query("123", {
          skCondition: { $beginsWith: "Order" }
        });
      });

      it("existing filter patterns still compile", async () => {
        // @ts-expect-no-error: existing pattern from tests
        await Course.query("123", {
          filter: {
            type: ["Course", "Assignment"],
            createdAt: { $beginsWith: "202" },
            $or: [
              {
                name: "Defense Against The Dark Arts",
                updatedAt: { $beginsWith: "2023-02-15" }
              },
              {
                title: ["Assignment-1", "Assignment-2"],
                createdAt: { $beginsWith: "2023" },
                type: "Assignment"
              },
              {
                id: "123"
              }
            ]
          }
        });
      });

      it("query with empty filter object still works", async () => {
        // @ts-expect-no-error: empty filter
        await Customer.query("123", { filter: {} });
      });
    });

    describe("queryByKeys overload with typed filters", () => {
      it("accepts valid filter keys with object key conditions", async () => {
        // @ts-expect-no-error: typed filters work with object key form
        await Customer.query(
          { pk: "Customer#123" },
          { filter: { name: "John", lastFour: "1234" } }
        );
      });

      it("rejects invalid filter keys with object key conditions", async () => {
        // @ts-expect-error: nonExistent is not a valid filter key
        await Customer.query(
          { pk: "Customer#123" },
          { filter: { nonExistent: "value" } }
        ).catch(() => {});
      });

      it("accepts type narrowing with object key conditions", async () => {
        // @ts-expect-no-error: type narrowing works with object key form
        await Customer.query(
          { pk: "Customer#123" },
          { filter: { type: "Order", orderDate: { $beginsWith: "2023" } } }
        );
      });
    });

    describe("deeply nested dot-path keys", () => {
      it("accepts deeply nested dot-paths on DeepNestedEntity", async () => {
        // @ts-expect-no-error: 3-level deep path is valid
        await DeepNestedEntity.query("123", {
          filter: { "data.level1.level2.score": 5 }
        });
      });

      it("accepts 4-level deep dot-paths", async () => {
        // @ts-expect-no-error: 4-level deep path is valid
        await DeepNestedEntity.query("123", {
          filter: { "data.level1.level2.level3.flag": true }
        });
      });

      it("rejects invalid deep dot-paths", async () => {
        // @ts-expect-error: nonExistent is not a valid nested path
        await DeepNestedEntity.query("123", {
          filter: { "data.level1.level2.nonExistent": "value" }
        }).catch(() => {});
      });
    });

    describe("list index dot-path keys", () => {
      it("accepts an index into a List of scalars", async () => {
        // @ts-expect-no-error: tags is a List of strings, so tags[0] is a string
        await MyClassWithAllAttributeTypes.query("123", {
          filter: { "objectAttribute.tags[0]": "vip" }
        });
      });

      it("accepts an index into a List of objects, and paths below it", async () => {
        // @ts-expect-no-error: entries[0] is the element, entries[0].sku its field
        await ArrayOfObjectsEntity.query("123", {
          filter: { "data.entries[0].sku": "abc" }
        });
        // @ts-expect-no-error: the whole element is a Map, and equality takes one
        await ArrayOfObjectsEntity.query("123", {
          filter: { "data.entries[0]": { sku: "abc", price: 1 } }
        });
      });

      it("narrows the element's own field type", async () => {
        // @ts-expect-error: price is a number, not a string
        await ArrayOfObjectsEntity.query("123", {
          filter: { "data.entries[0].price": { $gt: "10" } }
        }).catch(() => {});
      });

      it("rejects a path through a List that names no element", async () => {
        expect.assertions(1);

        // The type does not generate it, and the builder is the backstop for the
        // ways it can still arrive: a JavaScript caller, or the untyped
        // `FilterParams` the index overload takes
        await expect(
          // @ts-expect-error: sku lives on an element, which needs an index
          ArrayOfObjectsEntity.query("123", {
            filter: { "data.entries.sku": "abc" }
          })
        ).rejects.toThrow(
          'Invalid filter key "data.entries.sku": "entries" is a list, and a condition below it has to name an element — write "entries[0]" for the first'
        );
      });

      it("keeps the record closed on an entity that has indexed keys", async () => {
        // The regression this pins: a `${number}` index key would make the
        // filter record a pattern index signature, and `query` infers its
        // filter as `const F extends TypedFilterParams<T>` — against a record
        // with an index signature that constraint accepts ANY key. Every
        // unknown-key, unknown-path and wrong-type error on this entity would
        // go quiet at once, with nothing failing to say so. Literal indexes are
        // what keep it closed, so these three are the alarm
        // @ts-expect-error: no such attribute
        await MyClassWithAllAttributeTypes.query("123", {
          filter: { nope: 1 }
        }).catch(() => {});
        // @ts-expect-error: no such field below objectAttribute
        await MyClassWithAllAttributeTypes.query("123", {
          filter: { "objectAttribute.nope": 1 }
        }).catch(() => {});
        // @ts-expect-error: stringType is a string
        await MyClassWithAllAttributeTypes.query("123", {
          filter: { stringType: 1 }
        }).catch(() => {});
      });

      it("rejects an index on a field that holds no List", async () => {
        expect.assertions(1);

        await expect(
          // @ts-expect-error: title is a string, so it has no element to index
          ArrayOfObjectsEntity.query("123", {
            filter: { "data.title[0]": "abc" }
          })
        ).rejects.toThrow(
          'Invalid filter key "data.title[0]": "title[0]" indexes "title", which does not hold a list'
        );
      });
    });

    describe("list index dot-path keys into a nullable list", () => {
      // A nullable list is declared `Element[] | undefined`. These pin that an
      // index into one types its element as the same index into a list that
      // is not nullable does, rather than falling back to the stored form
      it("accepts a whole object element, named as declared", async () => {
        // @ts-expect-no-error: history[0] is a history element, and equality takes a whole one, its date as a Date
        await MyClassWithAllAttributeTypes.query("123", {
          filter: {
            "objectAttribute.history[0]": {
              at: new Date("2026-01-01"),
              actor: "ann"
            }
          }
        });
        // @ts-expect-no-error: the element's nullable field may be set
        await MyClassWithAllAttributeTypes.query("123", {
          filter: {
            "objectAttribute.history[0]": {
              at: new Date("2026-01-01"),
              actor: "ann",
              note: "restocked"
            }
          }
        });
        // @ts-expect-no-error: an IN of whole elements
        await MyClassWithAllAttributeTypes.query("123", {
          filter: {
            "objectAttribute.history[0]": [
              { at: new Date("2026-01-01"), actor: "ann" },
              { at: new Date("2026-01-02"), actor: "bob" }
            ]
          }
        });
        // @ts-expect-no-error: the same on a nullable list of objects in another schema
        await ArrayOfObjectsEntity.query("123", {
          filter: { "data.backup[9]": { sku: "abc", price: 1 } }
        });
      });

      it("accepts a field below the index, in the field's own type and operators", async () => {
        // @ts-expect-no-error: actor is a string
        await MyClassWithAllAttributeTypes.query("123", {
          filter: { "objectAttribute.history[0].actor": "ann" }
        });
        // @ts-expect-no-error: a string takes a prefix
        await MyClassWithAllAttributeTypes.query("123", {
          filter: { "objectAttribute.history[0].actor": { $beginsWith: "a" } }
        });
        // @ts-expect-no-error: an IN of strings
        await MyClassWithAllAttributeTypes.query("123", {
          filter: { "objectAttribute.history[0].actor": ["ann", "bob"] }
        });
        // @ts-expect-no-error: at is a date, compared as a Date
        await MyClassWithAllAttributeTypes.query("123", {
          filter: {
            "objectAttribute.history[0].at": { $gte: new Date("2026-01-01") }
          }
        });
        // @ts-expect-no-error: and ranged as one
        await MyClassWithAllAttributeTypes.query("123", {
          filter: {
            "objectAttribute.history[0].at": {
              $between: [new Date("2026-01-01"), new Date("2026-02-01")]
            }
          }
        });
        // @ts-expect-no-error: a date is stored as an ISO string, so it takes a prefix
        await MyClassWithAllAttributeTypes.query("123", {
          filter: { "objectAttribute.history[0].at": { $beginsWith: "2026" } }
        });
        // @ts-expect-no-error: a nullable field below the index takes its type
        await MyClassWithAllAttributeTypes.query("123", {
          filter: { "objectAttribute.history[0].note": { $contains: "late" } }
        });
        // @ts-expect-no-error: price is a number
        await ArrayOfObjectsEntity.query("123", {
          filter: { "data.backup[0].price": { $lt: 10 } }
        });
      });

      it("accepts an element of a nullable list of scalars in its own type", async () => {
        // @ts-expect-no-error: a contactedAt element is a Date
        await MyClassWithAllAttributeTypes.query("123", {
          filter: { "objectAttribute.contactedAt[0]": new Date("2026-01-01") }
        });
        // @ts-expect-no-error: and is compared as one
        await MyClassWithAllAttributeTypes.query("123", {
          filter: {
            "objectAttribute.contactedAt[0]": { $lt: new Date("2026-01-01") }
          }
        });
        // @ts-expect-no-error: a roles element is one of the enum's members
        await MyClassWithAllAttributeTypes.query("123", {
          filter: { "objectAttribute.roles[0]": "owner" }
        });
      });

      it("accepts an element that is itself a list, or a union variant", async () => {
        // @ts-expect-no-error: a bays element is a list of numbers, so it takes $contains on a number
        await NullableListsEntity.query("123", {
          filter: { "shelf.bays[0]": { $contains: 3 } }
        });
        // @ts-expect-no-error: a promos element is a whole variant
        await NullableListsEntity.query("123", {
          filter: {
            "shelf.promos[0]": {
              kind: "discount",
              percent: 10,
              endsAt: new Date("2026-03-31")
            }
          }
        });
        // @ts-expect-no-error: either variant
        await NullableListsEntity.query("123", {
          filter: { "shelf.promos[0]": { kind: "bundle", sku: "KIT-1" } }
        });
      });

      it("refuses a whole element its schema cannot hold", async () => {
        // @ts-expect-error: actor is declared as a string
        await MyClassWithAllAttributeTypes.query("123", {
          filter: {
            "objectAttribute.history[0]": {
              at: new Date("2026-01-01"),
              actor: 1
            }
          }
        }).catch(() => {
          Logger.log("Testing types");
        });

        // @ts-expect-error: at is declared as a date, so it takes a Date
        await MyClassWithAllAttributeTypes.query("123", {
          filter: {
            "objectAttribute.history[0]": {
              at: "2026-01-01",
              actor: "ann"
            }
          }
        }).catch(() => {
          Logger.log("Testing types");
        });

        // @ts-expect-error: an element has no mood, so no element can equal this one
        await MyClassWithAllAttributeTypes.query("123", {
          filter: {
            "objectAttribute.history[0]": {
              at: new Date("2026-01-01"),
              actor: "ann",
              mood: "calm"
            }
          }
        }).catch(() => {
          Logger.log("Testing types");
        });

        // @ts-expect-error: actor is required, so an element without it is no element
        await MyClassWithAllAttributeTypes.query("123", {
          filter: {
            "objectAttribute.history[0]": { at: new Date("2026-01-01") }
          }
        }).catch(() => {
          Logger.log("Testing types");
        });

        // @ts-expect-error: price is a number
        await ArrayOfObjectsEntity.query("123", {
          filter: {
            "data.backup[0]": { sku: "abc", price: "1" }
          }
        }).catch(() => {
          Logger.log("Testing types");
        });
      });

      it("refuses an operator a whole element's stored form cannot carry", async () => {
        // @ts-expect-error: an element is stored as a Map, which has no prefix
        await MyClassWithAllAttributeTypes.query("123", {
          filter: { "objectAttribute.history[0]": { $beginsWith: "a" } }
        }).catch(() => {
          Logger.log("Testing types");
        });

        // @ts-expect-error: a Map has no ordering
        await MyClassWithAllAttributeTypes.query("123", {
          filter: { "objectAttribute.history[0]": { $gt: "a" } }
        }).catch(() => {
          Logger.log("Testing types");
        });

        // @ts-expect-error: a Map holds no elements to contain
        await MyClassWithAllAttributeTypes.query("123", {
          filter: { "objectAttribute.history[0]": { $contains: "a" } }
        }).catch(() => {
          Logger.log("Testing types");
        });
      });

      it("refuses a field below the index that the element does not declare, or a value it cannot hold", async () => {
        // @ts-expect-error: a history element declares at, actor and note, not mood
        await MyClassWithAllAttributeTypes.query("123", {
          filter: { "objectAttribute.history[0].mood": "calm" }
        }).catch(() => {
          Logger.log("Testing types");
        });

        // @ts-expect-error: actor is a string
        await MyClassWithAllAttributeTypes.query("123", {
          filter: { "objectAttribute.history[0].actor": 1 }
        }).catch(() => {
          Logger.log("Testing types");
        });

        // @ts-expect-error: at is a date, so it compares against a Date
        await MyClassWithAllAttributeTypes.query("123", {
          filter: { "objectAttribute.history[0].at": { $gte: "2026-01-01" } }
        }).catch(() => {
          Logger.log("Testing types");
        });

        // @ts-expect-error: a string has no $between of numbers
        await MyClassWithAllAttributeTypes.query("123", {
          filter: { "objectAttribute.history[0].actor": { $between: [1, 2] } }
        }).catch(() => {
          Logger.log("Testing types");
        });

        // @ts-expect-error: a query filter has no null, which a write condition reads as "not set"
        await MyClassWithAllAttributeTypes.query("123", {
          filter: { "objectAttribute.history[0].note": null }
        }).catch(() => {
          Logger.log("Testing types");
        });

        // @ts-expect-error: price is a number
        await ArrayOfObjectsEntity.query("123", {
          filter: { "data.backup[0].price": { $lt: "10" } }
        }).catch(() => {
          Logger.log("Testing types");
        });
      });

      it("refuses an element of a nullable list of scalars that is not of its type", async () => {
        // @ts-expect-error: a contactedAt element is a date, so it takes a Date
        await MyClassWithAllAttributeTypes.query("123", {
          filter: { "objectAttribute.contactedAt[0]": "2026-01-01" }
        }).catch(() => {
          Logger.log("Testing types");
        });

        // @ts-expect-error: admin is not a member of the roles enum
        await MyClassWithAllAttributeTypes.query("123", {
          filter: { "objectAttribute.roles[0]": "admin" }
        }).catch(() => {
          Logger.log("Testing types");
        });
      });

      it("refuses an element that is itself a list, or a union variant, in a shape it cannot hold", async () => {
        // @ts-expect-error: a bays element holds numbers
        await NullableListsEntity.query("123", {
          filter: { "shelf.bays[0]": { $contains: "3" } }
        }).catch(() => {
          Logger.log("Testing types");
        });

        // @ts-expect-error: percent is a number
        await NullableListsEntity.query("123", {
          filter: {
            "shelf.promos[0]": {
              kind: "discount",
              percent: "10",
              endsAt: new Date("2026-03-31")
            }
          }
        }).catch(() => {
          Logger.log("Testing types");
        });

        // @ts-expect-error: percent belongs to the discount variant, not bundle
        await NullableListsEntity.query("123", {
          filter: {
            "shelf.promos[0]": {
              kind: "bundle",
              sku: "KIT-1",
              percent: 10
            }
          }
        }).catch(() => {
          Logger.log("Testing types");
        });
      });

      it("does not offer an index past the tenth, as for any list", async () => {
        // @ts-expect-error: indexes 0 to 9 are offered
        await MyClassWithAllAttributeTypes.query("123", {
          filter: { "objectAttribute.history[10].actor": "ann" }
        }).catch(() => {
          Logger.log("Testing types");
        });
      });
    });

    describe("a whole $contains element with null on a nullable field", () => {
      // An element is stored without a nulled field, and contains compares an
      // element whole, so null on a nullable field of the operand means the
      // element looked for lacks it. These pin that the operand offers null
      // there at every depth, and nowhere else
      it("accepts null on a nullable field of the element, at every depth", async () => {
        // @ts-expect-no-error: note is nullable, so the element looked for has no note
        await MyClassWithAllAttributeTypes.query("123", {
          filter: {
            "objectAttribute.history": {
              $contains: {
                at: new Date("2026-01-01"),
                actor: "ann",
                note: null
              }
            }
          }
        });
        // @ts-expect-no-error: null on a nullable field of a nested object and of an element of a list within the element
        await NestedListsEntity.query("123", {
          filter: {
            "layout.section.entries": {
              $contains: {
                sku: "MUG-1",
                note: null,
                placement: { aisle: "A", bin: null },
                restocks: [{ at: new Date("2026-01-01"), note: null }]
              }
            }
          }
        });
        // @ts-expect-no-error: label is nullable in the bundle variant
        await NullableListsEntity.query("123", {
          filter: {
            "shelf.promos": {
              $contains: { kind: "bundle", sku: "KIT-1", label: null }
            }
          }
        });
      });

      it("refuses null on a field of the element that is not nullable", async () => {
        // @ts-expect-error: actor is not nullable, so every element has one
        await MyClassWithAllAttributeTypes.query("123", {
          filter: {
            "objectAttribute.history": {
              $contains: { at: new Date("2026-01-01"), actor: null }
            }
          }
        }).catch(() => {
          Logger.log("Testing types");
        });

        // @ts-expect-error: aisle is not nullable
        await NestedListsEntity.query("123", {
          filter: {
            "layout.section.entries": {
              $contains: {
                sku: "MUG-1",
                placement: { aisle: null },
                restocks: []
              }
            }
          }
        }).catch(() => {
          Logger.log("Testing types");
        });

        // @ts-expect-error: placement is an object field, which is never nullable
        await NestedListsEntity.query("123", {
          filter: {
            "layout.section.entries": {
              $contains: { sku: "MUG-1", placement: null, restocks: [] }
            }
          }
        }).catch(() => {
          Logger.log("Testing types");
        });

        // @ts-expect-error: restocks is not nullable
        await NestedListsEntity.query("123", {
          filter: {
            "layout.section.entries": {
              $contains: {
                sku: "MUG-1",
                placement: { aisle: "A" },
                restocks: null
              }
            }
          }
        }).catch(() => {
          Logger.log("Testing types");
        });

        // @ts-expect-error: a restocks element is never null
        await NestedListsEntity.query("123", {
          filter: {
            "layout.section.entries": {
              $contains: {
                sku: "MUG-1",
                placement: { aisle: "A" },
                restocks: [null]
              }
            }
          }
        }).catch(() => {
          Logger.log("Testing types");
        });

        // @ts-expect-error: a restocks element's at is not nullable
        await NestedListsEntity.query("123", {
          filter: {
            "layout.section.entries": {
              $contains: {
                sku: "MUG-1",
                placement: { aisle: "A" },
                restocks: [{ at: null }]
              }
            }
          }
        }).catch(() => {
          Logger.log("Testing types");
        });

        // @ts-expect-error: sku is not nullable in the bundle variant
        await NullableListsEntity.query("123", {
          filter: {
            "shelf.promos": { $contains: { kind: "bundle", sku: null } }
          }
        }).catch(() => {
          Logger.log("Testing types");
        });

        // @ts-expect-error: the discriminator names the variant, so it is never null
        await NullableListsEntity.query("123", {
          filter: {
            "shelf.promos": { $contains: { kind: null, sku: "KIT-1" } }
          }
        }).catch(() => {
          Logger.log("Testing types");
        });
      });

      it("refuses null as the whole element", async () => {
        // @ts-expect-error: $contains looks for an element, and no element is null
        await MyClassWithAllAttributeTypes.query("123", {
          filter: { "objectAttribute.history": { $contains: null } }
        }).catch(() => {
          Logger.log("Testing types");
        });

        // @ts-expect-error: nor on a list of union variants
        await NullableListsEntity.query("123", {
          filter: { "shelf.promos": { $contains: null } }
        }).catch(() => {
          Logger.log("Testing types");
        });

        // @ts-expect-error: nor on a list of strings
        await MyClassWithAllAttributeTypes.query("123", {
          filter: { "objectAttribute.tags": { $contains: null } }
        }).catch(() => {
          Logger.log("Testing types");
        });

        // @ts-expect-error: nor on a nullable list of dates
        await MyClassWithAllAttributeTypes.query("123", {
          filter: { "objectAttribute.contactedAt": { $contains: null } }
        }).catch(() => {
          Logger.log("Testing types");
        });

        // @ts-expect-error: a query filter has no null, on the list as anywhere else
        await MyClassWithAllAttributeTypes.query("123", {
          filter: { "objectAttribute.history": null }
        }).catch(() => {
          Logger.log("Testing types");
        });
      });

      it("keeps refusing an element its schema cannot hold beside a nulled field", async () => {
        // @ts-expect-error: actor is required, so an element without it is no element
        await MyClassWithAllAttributeTypes.query("123", {
          filter: {
            "objectAttribute.history": {
              $contains: { at: new Date("2026-01-01"), note: null }
            }
          }
        }).catch(() => {
          Logger.log("Testing types");
        });

        // @ts-expect-error: note is a string when it is set
        await MyClassWithAllAttributeTypes.query("123", {
          filter: {
            "objectAttribute.history": {
              $contains: { at: new Date("2026-01-01"), actor: "ann", note: 1 }
            }
          }
        }).catch(() => {
          Logger.log("Testing types");
        });

        // @ts-expect-error: mood is not a field a history element declares
        await MyClassWithAllAttributeTypes.query("123", {
          filter: {
            "objectAttribute.history": {
              $contains: {
                at: new Date("2026-01-01"),
                actor: "ann",
                note: null,
                mood: "calm"
              }
            }
          }
        }).catch(() => {
          Logger.log("Testing types");
        });

        // @ts-expect-error: label belongs to the bundle variant, not discount
        await NullableListsEntity.query("123", {
          filter: {
            "shelf.promos": {
              $contains: {
                kind: "discount",
                percent: 10,
                endsAt: new Date("2026-03-31"),
                label: null
              }
            }
          }
        }).catch(() => {
          Logger.log("Testing types");
        });
      });
    });

    describe("a whole value compared by equality or IN with null on a nullable field", () => {
      // An object, or a list element named by an index, is compared whole by
      // equality and IN, and a nulled field is stored by leaving it out. So
      // null on a nullable field of the operand means the value compared lacks
      // it: the expression builder drops the field, as it does in a $contains
      // element. These pin that equality and IN offer null there at every
      // depth, and nowhere else
      it("accepts null on a nullable field of a whole value, at every depth", async () => {
        const at = new Date("2026-01-01");

        // @ts-expect-no-error: note is nullable, so the indexed element compared has no note, as it is stored (previously refused, though the builder already dropped the field)
        await MyClassWithAllAttributeTypes.query("123", {
          filter: {
            "objectAttribute.history[0]": { at, actor: "ann", note: null }
          }
        });

        // @ts-expect-no-error: the same in an IN of indexed elements (previously refused, though the builder already dropped the field)
        await MyClassWithAllAttributeTypes.query("123", {
          filter: {
            "objectAttribute.history[0]": [
              { at, actor: "ann", note: null },
              { at, actor: "bo" }
            ]
          }
        });

        // @ts-expect-no-error: zip and category are nullable fields of an object attribute compared whole
        await MyClassWithAllAttributeTypes.query("123", {
          filter: {
            addressAttribute: {
              street: "1 Main St",
              city: "Denver",
              zip: null,
              geo: { lat: 1, lng: 2, accuracy: "precise" },
              scores: [],
              category: null
            }
          }
        });

        // @ts-expect-no-error: the same in an IN of whole objects
        await MyClassWithAllAttributeTypes.query("123", {
          filter: {
            addressAttribute: [
              {
                street: "1 Main St",
                city: "Denver",
                zip: null,
                geo: { lat: 1, lng: 2, accuracy: "precise" },
                scores: [],
                category: null
              }
            ]
          }
        });

        // @ts-expect-no-error: nullable fields, nullable lists and a nullable field of a list element, inside an object attribute
        await MyClassWithAllAttributeTypes.query("123", {
          filter: {
            objectAttribute: {
              name: "Ann",
              email: "ann@example.com",
              tags: [],
              status: "active",
              createdDate: at,
              deletedAt: null,
              contactedAt: null,
              roles: null,
              history: [{ at, actor: "ann", note: null }]
            }
          }
        });

        // @ts-expect-no-error: an object field reached by a dot path, with null at every depth below it
        await NestedListsEntity.query("123", {
          filter: {
            "layout.section": {
              entries: [
                {
                  sku: "MUG-1",
                  note: null,
                  placement: { aisle: "A", bin: null },
                  restocks: [{ at, note: null }]
                }
              ]
            }
          }
        });

        // @ts-expect-no-error: bin is nullable in an object field below an index
        await NestedListsEntity.query("123", {
          filter: {
            "layout.section.entries[0].placement": { aisle: "A", bin: null }
          }
        });

        // @ts-expect-no-error: an IN of indexed elements of a list inside an object field
        await NestedListsEntity.query("123", {
          filter: {
            "layout.section.entries[0]": [
              {
                sku: "MUG-1",
                note: null,
                placement: { aisle: "A", bin: null },
                restocks: [{ at, note: null }]
              }
            ]
          }
        });

        // @ts-expect-no-error: label is nullable in the bundle variant of an indexed union element
        await NullableListsEntity.query("123", {
          filter: {
            "shelf.promos[0]": { kind: "bundle", sku: "KIT-1", label: null }
          }
        });

        // @ts-expect-no-error: an IN of whole lists: each list is converted as written, so its elements omit the nulled field as stored ones do (previously refused, because the lists were bound as written and a nulled field was sent as NULL)
        await MyClassWithAllAttributeTypes.query("123", {
          filter: {
            "objectAttribute.history": [[{ at, actor: "ann", note: null }], []]
          }
        });

        // @ts-expect-no-error: an IN of whole lists, with null at every depth of their elements
        await NestedListsEntity.query("123", {
          filter: {
            "layout.section.entries": [
              [
                {
                  sku: "MUG-1",
                  note: null,
                  placement: { aisle: "A", bin: null },
                  restocks: [{ at, note: null }]
                }
              ]
            ]
          }
        });

        // @ts-expect-no-error: an IN of whole lists of union variants
        await NullableListsEntity.query("123", {
          filter: {
            "shelf.promos": [[{ kind: "bundle", sku: "KIT-1", label: null }]]
          }
        });
      });

      it("refuses null where the whole value cannot omit it, and every other value it cannot hold", async () => {
        const at = new Date("2026-01-01");

        // @ts-expect-error: actor is not nullable, so every element has one
        await MyClassWithAllAttributeTypes.query("123", {
          filter: { "objectAttribute.history[0]": { at, actor: null } }
        }).catch(() => {
          Logger.log("Testing types");
        });

        // @ts-expect-error: actor is required: offering null on a nullable field makes no field optional
        await MyClassWithAllAttributeTypes.query("123", {
          filter: { "objectAttribute.history[0]": { at, note: null } }
        }).catch(() => {
          Logger.log("Testing types");
        });

        // @ts-expect-error: mood is not a field a history element declares, beside a nulled field or not
        await MyClassWithAllAttributeTypes.query("123", {
          filter: {
            "objectAttribute.history[0]": {
              at,
              actor: "ann",
              note: null,
              mood: "calm"
            }
          }
        }).catch(() => {
          Logger.log("Testing types");
        });

        // @ts-expect-error: an IN element is a whole element, and no element is null
        await MyClassWithAllAttributeTypes.query("123", {
          filter: { "objectAttribute.history[0]": [null] }
        }).catch(() => {
          Logger.log("Testing types");
        });

        // @ts-expect-error: city is not nullable
        await MyClassWithAllAttributeTypes.query("123", {
          filter: {
            addressAttribute: {
              street: "1 Main St",
              city: null,
              geo: { lat: 1, lng: 2, accuracy: "precise" },
              scores: []
            }
          }
        }).catch(() => {
          Logger.log("Testing types");
        });

        // @ts-expect-error: geo is an object field, which is never nullable
        await MyClassWithAllAttributeTypes.query("123", {
          filter: {
            addressAttribute: {
              street: "1 Main St",
              city: "Denver",
              geo: null,
              scores: []
            }
          }
        }).catch(() => {
          Logger.log("Testing types");
        });

        // @ts-expect-error: an element of a list inside the value is never null
        await MyClassWithAllAttributeTypes.query("123", {
          filter: {
            objectAttribute: {
              name: "Ann",
              email: "ann@example.com",
              tags: [],
              status: "active",
              createdDate: at,
              history: [null]
            }
          }
        }).catch(() => {
          Logger.log("Testing types");
        });

        // @ts-expect-error: aisle is not nullable
        await NestedListsEntity.query("123", {
          filter: { "layout.section.entries[0].placement": { aisle: null } }
        }).catch(() => {
          Logger.log("Testing types");
        });

        // @ts-expect-error: the discriminator names the variant, so it is never null
        await NullableListsEntity.query("123", {
          filter: { "shelf.promos[0]": { kind: null, sku: "KIT-1" } }
        }).catch(() => {
          Logger.log("Testing types");
        });

        // @ts-expect-error: sku is not nullable in the bundle variant
        await NullableListsEntity.query("123", {
          filter: { "shelf.promos[0]": { kind: "bundle", sku: null } }
        }).catch(() => {
          Logger.log("Testing types");
        });

        // @ts-expect-error: actor is not nullable in an element of a list compared whole
        await MyClassWithAllAttributeTypes.query("123", {
          filter: { "objectAttribute.history": [[{ at, actor: null }]] }
        }).catch(() => {
          Logger.log("Testing types");
        });

        // @ts-expect-error: an element of a list compared whole is never null
        await MyClassWithAllAttributeTypes.query("123", {
          filter: { "objectAttribute.history": [[null]] }
        }).catch(() => {
          Logger.log("Testing types");
        });

        // @ts-expect-error: mood is not a field a history element declares
        await MyClassWithAllAttributeTypes.query("123", {
          filter: {
            "objectAttribute.history": [[{ at, actor: "ann", mood: "calm" }]]
          }
        }).catch(() => {
          Logger.log("Testing types");
        });
      });
    });

    describe("filter operators with typed keys", () => {
      it("accepts $beginsWith on typed dot-path keys", async () => {
        // @ts-expect-no-error: $beginsWith works with typed keys
        await Warehouse.query("123", {
          filter: { "location.city": { $beginsWith: "Den" } }
        });
      });

      it("accepts $contains on typed keys", async () => {
        // @ts-expect-no-error: $contains works with typed keys
        await Customer.query("123", {
          filter: { name: { $contains: "john" } }
        });
      });

      it("accepts IN operator (array) on typed keys", async () => {
        // @ts-expect-no-error: array values work with typed keys
        await Customer.query("123", {
          filter: { name: ["John", "Jane"] }
        });
      });
    });

    describe("sort key condition", () => {
      describe("skCondition value validation", () => {
        it("accepts exact entity name", async () => {
          // @ts-expect-no-error: "Order" is a valid partition entity name
          await Customer.query("123", { skCondition: "Order" });
        });

        it("accepts entity name with suffix", async () => {
          // @ts-expect-no-error: "Order#123" starts with valid entity name
          await Customer.query("123", { skCondition: "Order#123" });
        });

        it("accepts $beginsWith with entity name", async () => {
          // @ts-expect-no-error: $beginsWith with valid entity name
          await Customer.query("123", {
            skCondition: { $beginsWith: "Order" }
          });
        });

        it("accepts $beginsWith with entity name prefix", async () => {
          // @ts-expect-no-error: $beginsWith with "Order#abc" starts with valid name
          await Customer.query("123", {
            skCondition: { $beginsWith: "Order#abc" }
          });
        });

        it("accepts self entity name", async () => {
          // @ts-expect-no-error: "Customer" is the queried entity itself
          await Customer.query("123", { skCondition: "Customer" });
        });

        it("rejects invalid entity name", async () => {
          // @ts-expect-error: "NonExistent" is not a valid partition entity name
          await Customer.query("123", { skCondition: "NonExistent" });
        });

        it("rejects invalid $beginsWith entity name", async () => {
          // @ts-expect-error: "Fake" is not a valid partition entity name
          await Customer.query("123", {
            skCondition: { $beginsWith: "Fake" }
          });
        });
      });

      describe("return type narrowing by skCondition", () => {
        it("exact entity name narrows return type", async () => {
          const result = await Customer.query("123", {
            skCondition: "Order"
          });

          // @ts-expect-no-error: narrowed to Order
          const _match: Array<EntityAttributesInstance<Order>> = result;

          // @ts-expect-error: Customer excluded by SK narrowing
          const _excluded: Array<EntityAttributesInstance<Customer>> = result;

          Logger.log(_match, _excluded);
        });

        it("exact self entity name narrows to self", async () => {
          const result = await Customer.query("123", {
            skCondition: "Customer"
          });

          // @ts-expect-no-error: narrowed to Customer
          const _match: Array<EntityAttributesInstance<Customer>> = result;

          // @ts-expect-error: Order excluded
          const _excluded: Array<EntityAttributesInstance<Order>> = result;

          Logger.log(_match, _excluded);
        });

        it("$beginsWith entity name narrows return type", async () => {
          const result = await Customer.query("123", {
            skCondition: { $beginsWith: "Order" }
          });

          // @ts-expect-no-error: narrowed to Order
          const _match: Array<EntityAttributesInstance<Order>> = result;

          // @ts-expect-error: Customer excluded
          const _excluded: Array<EntityAttributesInstance<Customer>> = result;

          Logger.log(_match, _excluded);
        });

        it("entity name with suffix does NOT narrow (delimiter is ambiguous)", async () => {
          const result = await Customer.query("123", {
            skCondition: "Order#some-id"
          });

          // @ts-expect-no-error: not narrowed — full union
          const _full: Array<
            | EntityAttributesInstance<Customer>
            | EntityAttributesInstance<Order>
            | EntityAttributesInstance<PaymentMethod>
            | EntityAttributesInstance<ContactInformation>
          > = result;

          // @ts-expect-error: NOT narrowed to just Order
          const _notNarrowed: Array<EntityAttributesInstance<Order>> = result;

          Logger.log(_full, _notNarrowed);
        });

        it("$beginsWith with suffix does NOT narrow", async () => {
          const result = await Customer.query("123", {
            skCondition: { $beginsWith: "Order#abc" }
          });

          // @ts-expect-no-error: not narrowed — full union
          const _full: Array<
            | EntityAttributesInstance<Customer>
            | EntityAttributesInstance<Order>
            | EntityAttributesInstance<PaymentMethod>
            | EntityAttributesInstance<ContactInformation>
          > = result;

          // @ts-expect-error: NOT narrowed
          const _notNarrowed: Array<EntityAttributesInstance<Order>> = result;

          Logger.log(_full, _notNarrowed);
        });

        it("disjoint filter type and SK: filter rejects type outside SK scope", async () => {
          // @ts-expect-error: SK scopes filter to Order — "PaymentMethod" is not valid
          await Customer.query("123", {
            skCondition: { $beginsWith: "Order" },
            filter: { type: "PaymentMethod" }
          });
        });

        it("no skCondition returns full union", async () => {
          const result = await Customer.query("123");

          // @ts-expect-no-error: full union
          const _full: Array<
            | EntityAttributesInstance<Customer>
            | EntityAttributesInstance<Order>
            | EntityAttributesInstance<PaymentMethod>
            | EntityAttributesInstance<ContactInformation>
          > = result;

          // @ts-expect-error: NOT narrowed
          const _notNarrowed: Array<EntityAttributesInstance<Order>> = result;

          Logger.log(_full, _notNarrowed);
        });
      });

      describe("$beginsWith prefix matching (multi-entity)", () => {
        it("prefix matching multiple entities: 'C' matches Customer and ContactInformation", async () => {
          const result = await Customer.query("123", {
            skCondition: { $beginsWith: "C" }
          });

          // @ts-expect-no-error: "C" prefix matches Customer and ContactInformation
          const _match: Array<
            | EntityAttributesInstance<Customer>
            | EntityAttributesInstance<ContactInformation>
          > = result;

          // @ts-expect-error: Order excluded — name doesn't start with "C"
          const _excluded: Array<EntityAttributesInstance<Order>> = result;

          Logger.log(_match, _excluded);
        });

        it("prefix 'Co' matches Customer and ContactInformation", async () => {
          const result = await Customer.query("123", {
            skCondition: { $beginsWith: "Co" }
          });

          // @ts-expect-no-error: both start with "Co"
          const _match: Array<
            | EntityAttributesInstance<Customer>
            | EntityAttributesInstance<ContactInformation>
          > = result;

          // @ts-expect-error: Order excluded
          const _excluded: Array<EntityAttributesInstance<Order>> = result;

          Logger.log(_match, _excluded);
        });

        it("prefix 'Cu' matches only Customer", async () => {
          const result = await Customer.query("123", {
            skCondition: { $beginsWith: "Cu" }
          });

          // @ts-expect-no-error: only Customer starts with "Cu"
          const _match: Array<EntityAttributesInstance<Customer>> = result;

          // @ts-expect-error: ContactInformation excluded
          const _excluded: Array<EntityAttributesInstance<ContactInformation>> =
            result;

          Logger.log(_match, _excluded);
        });

        it("prefix 'Con' matches only ContactInformation", async () => {
          const result = await Customer.query("123", {
            skCondition: { $beginsWith: "Con" }
          });

          // @ts-expect-no-error: only ContactInformation starts with "Con"
          const _match: Array<EntityAttributesInstance<ContactInformation>> =
            result;

          // @ts-expect-error: Customer excluded
          const _excluded: Array<EntityAttributesInstance<Customer>> = result;

          Logger.log(_match, _excluded);
        });

        it("sk beginsWith - entity name that is prefix of another: 'PaymentMethod' matches PaymentMethod and PaymentMethodProvider", async () => {
          const result = await PaymentMethod.query("123", {
            skCondition: { $beginsWith: "PaymentMethod" }
          });

          // @ts-expect-no-error: PaymentMethod is a prefix of PaymentMethodProvider
          const _match: Array<
            | EntityAttributesInstance<PaymentMethod>
            | EntityAttributesInstance<PaymentMethodProvider>
          > = result;

          // @ts-expect-error: Order excluded
          const _excluded: Array<EntityAttributesInstance<Order>> = result;

          Logger.log(_match, _excluded);
        });

        it("sk equals - exact match does NOT prefix-expand: 'PaymentMethod' excludes PaymentMethodProvider", async () => {
          const result = await PaymentMethod.query("123", {
            skCondition: "PaymentMethod"
          });

          // @ts-expect-no-error: exact match narrows to PaymentMethod only
          const _match: Array<EntityAttributesInstance<PaymentMethod>> = result;

          // @ts-expect-error: PaymentMethodProvider excluded — exact match, not prefix
          const _excluded: Array<
            EntityAttributesInstance<PaymentMethodProvider>
          > = result;

          Logger.log(_match, _excluded);
        });

        it("longer prefix narrows further: 'PaymentMethodP' matches only PaymentMethodProvider", async () => {
          const result = await PaymentMethod.query("123", {
            skCondition: { $beginsWith: "PaymentMethodP" }
          });

          // @ts-expect-no-error: only PaymentMethodProvider starts with "PaymentMethodP"
          const _match: Array<EntityAttributesInstance<PaymentMethodProvider>> =
            result;

          // @ts-expect-error: PaymentMethod excluded (exact name doesn't start with "PaymentMethodP")
          const _excluded: Array<EntityAttributesInstance<PaymentMethod>> =
            result;

          Logger.log(_match, _excluded);
        });

        it("rejects prefix that doesn't match any entity", async () => {
          // @ts-expect-error: "X" doesn't match any entity name prefix
          await Customer.query("123", {
            skCondition: { $beginsWith: "X" }
          });
        });

        it("prefix scopes filter to matched entities", async () => {
          // "C" matches Customer and ContactInformation
          // filter should accept attributes from both
          const result = await Customer.query("123", {
            skCondition: { $beginsWith: "C" },
            filter: { name: "John", email: "test@test.com" }
          });

          // @ts-expect-no-error: name (Customer) and email (ContactInformation) both valid
          const _match: Array<
            | EntityAttributesInstance<Customer>
            | EntityAttributesInstance<ContactInformation>
          > = result;

          Logger.log(_match);
        });

        it("prefix scoped filter rejects attributes from non-matching entities", async () => {
          // "C" matches Customer and ContactInformation — orderDate is Order-only
          // @ts-expect-error: orderDate not valid for Customer or ContactInformation
          await Customer.query("123", {
            skCondition: { $beginsWith: "C" },
            filter: { orderDate: { $beginsWith: "2023" } }
          });
        });

        it("default fields accepted under SK scoping", async () => {
          // @ts-expect-no-error: id, createdAt, updatedAt are default fields on all entities
          await Customer.query("123", {
            skCondition: { $beginsWith: "Order" },
            filter: {
              id: "order-1",
              createdAt: { $beginsWith: "2023" },
              updatedAt: { $beginsWith: "2024" }
            }
          });
        });

        it("multi-block $or with mixed valid/invalid attrs under SK prefix", async () => {
          // "C" matches Customer (name) and ContactInformation (email)
          // orderDate is Order-only — invalid under "C" scope
          // @ts-expect-error: orderDate not valid for Customer or ContactInformation
          await Customer.query("123", {
            skCondition: { $beginsWith: "C" },
            filter: {
              $or: [
                { name: "Alice" },
                { email: "a@b.com" },
                { orderDate: { $beginsWith: "2023" } }
              ]
            }
          });
        });
      });
    });

    describe("key conditions sk validation and narrowing", () => {
      describe("sk value validation in EntityKeyConditions", () => {
        it("accepts exact entity name as sk value", async () => {
          // @ts-expect-no-error: "Order" is a valid entity name in Customer's partition
          await Customer.query({ pk: "Customer#123", sk: "Order" });
        });

        it("accepts entity name with suffix as sk value", async () => {
          // @ts-expect-no-error: "Order#001" starts with a valid entity name
          await Customer.query({ pk: "Customer#123", sk: "Order#001" });
        });

        it("accepts $beginsWith with entity name as sk value", async () => {
          // @ts-expect-no-error: $beginsWith with valid entity name
          await Customer.query({
            pk: "Customer#123",
            sk: { $beginsWith: "Order" }
          });
        });

        it("accepts self entity name as sk value", async () => {
          // @ts-expect-no-error: "Customer" is the queried entity itself
          await Customer.query({ pk: "Customer#123", sk: "Customer" });
        });

        it("rejects invalid entity name as sk value", async () => {
          // @ts-expect-error: "NonExistent" is not a valid entity name
          await Customer.query({ pk: "Customer#123", sk: "NonExistent" });
        });

        it("rejects invalid $beginsWith entity name", async () => {
          // @ts-expect-error: "Fake" is not a valid entity name
          await Customer.query({
            pk: "Customer#123",
            sk: { $beginsWith: "Fake" }
          });
        });
      });

      describe("return type with key conditions sk", () => {
        it("key conditions sk does not narrow return type", async () => {
          // TS can't infer generic literals from mapped type intersection properties.
          // SK values ARE validated (invalid names rejected), but return type narrowing
          // requires using the skCondition option or filter type instead.
          const result = await Customer.query({
            pk: "Customer#123",
            sk: "Order"
          });

          // @ts-expect-no-error: return type is the full partition union
          const _full: Array<
            | EntityAttributesInstance<Customer>
            | EntityAttributesInstance<Order>
            | EntityAttributesInstance<PaymentMethod>
            | EntityAttributesInstance<ContactInformation>
          > = result;

          // @ts-expect-error: NOT narrowed — use skCondition or filter type for narrowing
          const _notNarrowed: Array<EntityAttributesInstance<Order>> = result;

          Logger.log(_full, _notNarrowed);
        });

        it("filter type narrows even with key conditions sk", async () => {
          const result = await Customer.query(
            { pk: "Customer#123", sk: { $beginsWith: "Order" } },
            { filter: { type: "Order" } }
          );

          // @ts-expect-no-error: filter type "Order" narrows return type
          const _match: Array<EntityAttributesInstance<Order>> = result;

          // @ts-expect-error: Customer excluded by filter type
          const _excluded: Array<EntityAttributesInstance<Customer>> = result;

          Logger.log(_match, _excluded);
        });
      });
    });

    describe("complex $or with type narrowing", () => {
      it("$or with mixed types narrows filter keys per block (happy)", async () => {
        // Each $or block independently validates keys based on its type
        // @ts-expect-no-error: each block uses attributes from its own entity
        await Customer.query("123", {
          filter: {
            $or: [
              {
                type: "Order",
                orderDate: { $beginsWith: "2023-01-01" },
                customerId: "c1"
              },
              { type: "PaymentMethod", lastFour: "4242" },
              { type: "Customer", name: "Alice", address: "123 Main St" },
              { type: "ContactInformation", email: "alice@example.com" }
            ]
          }
        });
      });

      it("$or with mixed types rejects unrelated entity type (error)", async () => {
        // @ts-expect-error: "Person" is not related to Customer
        await Customer.query("123", {
          filter: {
            $or: [
              { type: "Order", orderDate: { $beginsWith: "2023" } },
              { type: "Person" }
            ]
          }
        });
      });

      it("$or without type allows all partition attributes (happy)", async () => {
        // When $or blocks don't specify type, all partition keys are valid
        // @ts-expect-no-error: mixing attributes from different entities in untyped $or
        await Customer.query("123", {
          filter: {
            $or: [
              { name: "Alice", orderDate: { $beginsWith: "2023" } },
              { lastFour: "4242", email: "test@test.com" }
            ]
          }
        });
      });

      it("$or without type rejects invalid attribute (error)", async () => {
        // @ts-expect-error: nonExistent is not an attribute on any partition entity
        await Customer.query("123", {
          filter: { $or: [{ name: "Alice", nonExistent: "x" }] }
        }).catch(() => {});
      });

      it("top-level type + $or with different types", async () => {
        // Top-level type narrows the return type, $or blocks narrow their own keys
        const result = await Customer.query("123", {
          filter: {
            type: "Order",
            $or: [
              { orderDate: { $beginsWith: "2023-01-01" } },
              { orderDate: { $beginsWith: "2024-01-01" } }
            ]
          }
        });

        // @ts-expect-no-error: top-level type: "Order" narrows return
        const _match: Array<EntityAttributesInstance<Order>> = result;

        // @ts-expect-error: Customer excluded by top-level type
        const _excluded: Array<EntityAttributesInstance<Customer>> = result;

        Logger.log(_match, _excluded);
      });

      it("$or-only filter narrows return type to union of $or types", async () => {
        const result = await Customer.query("123", {
          filter: {
            $or: [
              { type: "Order", orderDate: { $beginsWith: "2023" } },
              { type: "PaymentMethod", lastFour: "1234" }
            ]
          }
        });

        // Exhaustive: narrowed to exactly Order | PaymentMethod from $or types
        // @ts-expect-no-error
        const _exact: Array<
          | EntityAttributesInstance<Order>
          | EntityAttributesInstance<PaymentMethod>
        > = result;

        // @ts-expect-error: Customer excluded — not in any $or block's type
        const _noCustomer: Array<EntityAttributesInstance<Customer>> = result;

        Logger.log(_exact, _noCustomer);
      });

      it("top-level type array + $or with entity-specific filters", async () => {
        const result = await Customer.query("123", {
          filter: {
            type: ["Order", "ContactInformation"],
            $or: [
              { orderDate: { $beginsWith: "2023" } },
              { email: "test@example.com" }
            ]
          }
        });

        // @ts-expect-no-error: narrowed to Order | ContactInformation
        const _match: Array<
          | EntityAttributesInstance<Order>
          | EntityAttributesInstance<ContactInformation>
        > = result;

        // @ts-expect-error: Customer is excluded
        const _excluded: Array<EntityAttributesInstance<Customer>> = result;

        Logger.log(_match, _excluded);
      });

      it("$or rejects invalid keys even without type narrowing", async () => {
        // @ts-expect-error: nonExistent is not valid on any entity
        await Customer.query("123", {
          filter: { $or: [{ nonExistent: "x" }] }
        }).catch(() => {});
      });

      it("$or rejects invalid attribute for a typed block (nonExistent key)", async () => {
        // @ts-expect-error: nonExistent doesn't exist on Order or any partition entity
        await Customer.query("123", {
          filter: { $or: [{ type: "Order", nonExistent: "x" }] }
        }).catch(() => {});
      });

      it("multiple $or blocks each with distinct types and valid attributes (happy)", async () => {
        // @ts-expect-no-error: each block uses its own entity's attributes
        await Customer.query("123", {
          filter: {
            $or: [
              {
                type: "Order",
                orderDate: { $beginsWith: "2023" },
                customerId: "c1"
              },
              { type: "PaymentMethod", lastFour: "4242", customerId: "c1" },
              { type: "ContactInformation", email: "a@b.com", phone: "555" },
              { type: "Customer", name: "Alice" }
            ]
          }
        });
      });

      it("multiple $or blocks rejects nonExistent attribute in one block (error)", async () => {
        // @ts-expect-error: nonExistent not valid on Order or any entity
        await Customer.query("123", {
          filter: {
            $or: [
              {
                type: "Order",
                orderDate: { $beginsWith: "2023" },
                nonExistent: "x"
              },
              { type: "PaymentMethod", lastFour: "4242" }
            ]
          }
        }).catch(() => {});
      });

      it("$or with typed block and untyped block in same filter (happy)", async () => {
        // @ts-expect-no-error: one typed block, one untyped (all keys allowed)
        await Customer.query("123", {
          filter: {
            $or: [
              { type: "Order", orderDate: { $beginsWith: "2023" } },
              { name: "Alice", lastFour: "1234" }
            ]
          }
        });
      });

      it("$or with typed block and untyped block rejects invalid key (error)", async () => {
        // @ts-expect-error: nonExistent not valid on any entity
        await Customer.query("123", {
          filter: {
            $or: [
              { type: "Order", orderDate: { $beginsWith: "2023" } },
              { nonExistent: "x" }
            ]
          }
        }).catch(() => {});
      });

      it("$or with mixed typed/untyped blocks narrows by type AND by keys", async () => {
        // Block 1: type "Order" → Order
        // Block 2: no type, but lastFour only exists on PaymentMethod → PaymentMethod
        // Union: Order | PaymentMethod
        const result = await Customer.query("123", {
          filter: {
            $or: [
              { type: "Order", orderDate: { $beginsWith: "2023" } },
              { lastFour: "1234" }
            ]
          }
        });

        // @ts-expect-no-error: narrowed to Order | PaymentMethod
        const _narrowed: Array<
          | EntityAttributesInstance<Order>
          | EntityAttributesInstance<PaymentMethod>
        > = result;

        // @ts-expect-error: Customer excluded — not matched by any $or block
        const _noCustomer: Array<EntityAttributesInstance<Customer>> = result;

        Logger.log(_narrowed, _noCustomer);
      });

      it("$or with all typed blocks DOES narrow return type", async () => {
        const result = await Customer.query("123", {
          filter: {
            $or: [
              { type: "Order", orderDate: { $beginsWith: "2023" } },
              { type: "PaymentMethod", lastFour: "1234" }
            ]
          }
        });

        // @ts-expect-no-error: narrowed to union of typed blocks
        const _narrowed: Array<
          | EntityAttributesInstance<Order>
          | EntityAttributesInstance<PaymentMethod>
        > = result;

        // @ts-expect-error: Customer excluded — not in any $or block's type
        const _noCustomer: Array<EntityAttributesInstance<Customer>> = result;

        Logger.log(_narrowed, _noCustomer);
      });

      it("$or with untyped blocks narrows by filter keys", async () => {
        // Block 1: orderDate only on Order → Order
        // Block 2: lastFour only on PaymentMethod → PaymentMethod
        // Union: Order | PaymentMethod
        const result = await Customer.query("123", {
          filter: {
            $or: [{ orderDate: { $beginsWith: "2023" } }, { lastFour: "1234" }]
          }
        });

        // @ts-expect-no-error: narrowed to Order | PaymentMethod
        const _narrowed: Array<
          | EntityAttributesInstance<Order>
          | EntityAttributesInstance<PaymentMethod>
        > = result;

        // @ts-expect-error: Customer excluded
        const _noCustomer: Array<EntityAttributesInstance<Customer>> = result;

        Logger.log(_narrowed, _noCustomer);
      });

      it("$or with shared-attribute blocks does not narrow", async () => {
        // name exists on Customer (and all entities may have id/createdAt)
        // but within Customer's partition, only Customer has `name`
        // so this narrows to Customer
        const result = await Customer.query("123", {
          filter: {
            $or: [{ name: "Alice" }, { name: "Bob" }]
          }
        });

        // @ts-expect-no-error: narrowed to Customer (only entity with 'name' in partition)
        const _narrowed: Array<EntityAttributesInstance<Customer>> = result;

        // @ts-expect-error: Order excluded — doesn't have name
        const _noOrder: Array<EntityAttributesInstance<Order>> = result;

        Logger.log(_narrowed, _noOrder);
      });
    });

    describe("skCondition + filter combination", () => {
      it("skCondition with filter type: rejects type outside SK scope", async () => {
        // @ts-expect-error: SK scopes to Order — "PaymentMethod" and "lastFour" not valid
        await Customer.query("123", {
          skCondition: { $beginsWith: "Order" },
          filter: { type: "PaymentMethod", lastFour: "1234" }
        });
      });

      it("skCondition with invalid filter type: rejects unrelated entity (error)", async () => {
        // @ts-expect-error: "Person" is not a related entity of Customer
        await Customer.query("123", {
          skCondition: "Order",
          filter: { type: "Person" }
        });
      });

      it("skCondition with disjoint filter type: rejected at filter level", async () => {
        // @ts-expect-error: SK scopes to Order — "PaymentMethod" not valid in type filter
        await Customer.query("123", {
          skCondition: { $beginsWith: "Order" },
          filter: { type: "PaymentMethod" }
        });
      });

      it("skCondition with untyped filter: return type narrows by skCondition", async () => {
        const result = await Customer.query("123", {
          skCondition: "Order",
          filter: { createdAt: { $beginsWith: "2023" } }
        });

        // @ts-expect-no-error: skCondition "Order" narrows return type
        const _match: Array<EntityAttributesInstance<Order>> = result;

        // @ts-expect-error: Customer excluded by SK narrowing
        const _excluded: Array<EntityAttributesInstance<Customer>> = result;

        Logger.log(_match, _excluded);
      });

      it("skCondition with $or filter: $or blocks scoped to SK entities", async () => {
        // @ts-expect-no-error: SK scopes to Order — $or uses Order attributes only
        await Customer.query("123", {
          skCondition: { $beginsWith: "Order" },
          filter: {
            $or: [
              { type: "Order", orderDate: { $beginsWith: "2023" } },
              { customerId: "c1" }
            ]
          }
        });
      });

      it("skCondition with $or filter: rejects attributes outside SK scope", async () => {
        // @ts-expect-error: SK scopes to Order — lastFour (PaymentMethod) not valid
        await Customer.query("123", {
          skCondition: { $beginsWith: "Order" },
          filter: {
            $or: [
              { type: "Order", orderDate: { $beginsWith: "2023" } },
              { type: "PaymentMethod", lastFour: "1234" }
            ]
          }
        });
      });

      it("skCondition with $or filter: rejects unrelated type in $or (error)", async () => {
        // @ts-expect-error: "Person" is not a related entity of Customer
        await Customer.query("123", {
          skCondition: "Order",
          filter: {
            $or: [{ type: "Person" }]
          }
        });
      });

      it("skCondition with $or: invalid attribute in typed $or block rejected", async () => {
        // @ts-expect-error: nonExistent not valid on any entity
        await Customer.query("123", {
          skCondition: "Order",
          filter: { $or: [{ type: "Order", nonExistent: "x" }] }
        }).catch(() => {});
      });

      it("skCondition rejects unrelated entity even with valid filter", async () => {
        // @ts-expect-error: "Person" is not a related entity of Customer
        await Customer.query("123", {
          skCondition: "Person",
          filter: { type: "Order" }
        });
      });

      it("filter type rejects unrelated entity even with valid skCondition", async () => {
        // @ts-expect-error: "Person" is not a related entity of Customer
        await Customer.query("123", {
          skCondition: "Order",
          filter: { type: "Person" }
        });
      });

      it("skCondition narrows filter-key-based narrowing to a single entity", async () => {
        // Person has HasMany Pet (name), HasOne Home, HasMany Book (name)
        // "name" matches Person, Pet, and Book — but skCondition $beginsWith "Pet" constrains to Pet only
        const result = await Person.query("123", {
          skCondition: { $beginsWith: "Pet" },
          filter: { name: "Buddy" }
        });

        // @ts-expect-no-error: skCondition constrains filter-key narrowing to Pet only
        const _match: Array<EntityAttributesInstance<Pet>> = result;

        // @ts-expect-error: Person excluded — skCondition limits to Pet
        const _excludedPerson: Array<EntityAttributesInstance<Person>> = result;

        // @ts-expect-error: Book excluded — skCondition limits to Pet
        const _excludedBook: Array<EntityAttributesInstance<Book>> = result;

        Logger.log(_match, _excludedPerson, _excludedBook);
      });

      it("skCondition with exact match narrows filter-key-based narrowing", async () => {
        // "name" matches Person, Pet, and Book — skCondition "Book" constrains to Book only
        const result = await Person.query("123", {
          skCondition: "Book",
          filter: { name: "Great Expectations" }
        });

        // @ts-expect-no-error: skCondition constrains to Book only
        const _match: Array<EntityAttributesInstance<Book>> = result;

        // @ts-expect-error: Person excluded by SK
        const _excludedPerson: Array<EntityAttributesInstance<Person>> = result;

        Logger.log(_match, _excludedPerson);
      });

      it("skCondition + filter type: disjoint SK and type rejected at filter level", async () => {
        // @ts-expect-error: SK scopes to PaymentMethod — "Order" not valid in type filter
        await Customer.query("123", {
          skCondition: { $beginsWith: "PaymentMethod" },
          filter: { type: "Order" }
        });
      });

      it("skCondition + filter type: SK matches filter type", async () => {
        // Both filter type and skCondition agree on Order
        const result = await Customer.query("123", {
          skCondition: { $beginsWith: "Order" },
          filter: { type: "Order" }
        });

        // @ts-expect-no-error: both agree on Order
        const _match: Array<EntityAttributesInstance<Order>> = result;

        // @ts-expect-error: PaymentMethod excluded
        const _excluded: Array<EntityAttributesInstance<PaymentMethod>> =
          result;

        Logger.log(_match, _excluded);
      });

      describe("an IN list beside type", () => {
        // `const` inference reads an inline array literal as a readonly tuple,
        // so each form of the list has to be accepted and still narrow
        const mutable: string[] = ["1234"];
        const tuple = ["1234", "5678"] as const;

        // The undeclared-attribute case also rejects at runtime; what is under
        // test is the type
        const swallow = async (promise: Promise<unknown>): Promise<void> => {
          await promise.catch(() => {});
        };

        it("narrows by type beside an inline single-element list", async () => {
          const result = await Customer.query("123", {
            filter: { type: "PaymentMethod", lastFour: ["1234"] }
          });

          // @ts-expect-no-error: type narrows the results to PaymentMethod
          const _match: Array<EntityAttributesInstance<PaymentMethod>> = result;

          // @ts-expect-error: Order excluded by the type filter
          const _excluded: Array<EntityAttributesInstance<Order>> = result;

          // @ts-expect-error: Customer, the partition's own entity, is excluded too
          const _customer: Array<EntityAttributesInstance<Customer>> = result;

          Logger.log(_match, _excluded, _customer);
        });

        it("narrows by type beside an inline multi-element list", async () => {
          const result = await Customer.query("123", {
            filter: { type: "PaymentMethod", lastFour: ["1234", "5678"] }
          });

          // @ts-expect-no-error: type narrows the results to PaymentMethod
          const _match: Array<EntityAttributesInstance<PaymentMethod>> = result;

          // @ts-expect-error: Order excluded by the type filter
          const _excluded: Array<EntityAttributesInstance<Order>> = result;

          // @ts-expect-error: Customer, the partition's own entity, is excluded too
          const _customer: Array<EntityAttributesInstance<Customer>> = result;

          Logger.log(_match, _excluded, _customer);
        });

        it("narrows by type beside a readonly tuple", async () => {
          const result = await Customer.query("123", {
            filter: { type: "PaymentMethod", lastFour: tuple }
          });

          // @ts-expect-no-error: type narrows the results to PaymentMethod
          const _match: Array<EntityAttributesInstance<PaymentMethod>> = result;

          // @ts-expect-error: Order excluded by the type filter
          const _excluded: Array<EntityAttributesInstance<Order>> = result;

          // @ts-expect-error: Customer, the partition's own entity, is excluded too
          const _customer: Array<EntityAttributesInstance<Customer>> = result;

          Logger.log(_match, _excluded, _customer);
        });

        it("narrows by type beside a mutable array", async () => {
          const result = await Customer.query("123", {
            filter: { type: "PaymentMethod", lastFour: mutable }
          });

          // @ts-expect-no-error: type narrows the results to PaymentMethod
          const _match: Array<EntityAttributesInstance<PaymentMethod>> = result;

          // @ts-expect-error: Order excluded by the type filter
          const _excluded: Array<EntityAttributesInstance<Order>> = result;

          // @ts-expect-error: Customer, the partition's own entity, is excluded too
          const _customer: Array<EntityAttributesInstance<Customer>> = result;

          Logger.log(_match, _excluded, _customer);
        });

        it("narrows by type beside an inline list through the key-conditions overload", async () => {
          const result = await Customer.query(
            { pk: "Customer#123" },
            { filter: { type: "PaymentMethod", lastFour: ["1234"] } }
          );

          // @ts-expect-no-error: type narrows the results to PaymentMethod
          const _match: Array<EntityAttributesInstance<PaymentMethod>> = result;

          // @ts-expect-error: Order excluded by the type filter
          const _excluded: Array<EntityAttributesInstance<Order>> = result;

          // @ts-expect-error: Customer, the partition's own entity, is excluded too
          const _customer: Array<EntityAttributesInstance<Customer>> = result;

          Logger.log(_match, _excluded, _customer);
        });

        it("narrows by type beside an inline list when skCondition is given", async () => {
          const result = await Customer.query("123", {
            skCondition: { $beginsWith: "PaymentMethod" },
            filter: { type: "PaymentMethod", lastFour: ["1234", "5678"] }
          });

          // @ts-expect-no-error: skCondition and type agree on PaymentMethod
          const _match: Array<EntityAttributesInstance<PaymentMethod>> = result;

          // @ts-expect-error: Order excluded by both
          const _excluded: Array<EntityAttributesInstance<Order>> = result;

          // @ts-expect-error: Customer, the partition's own entity, is excluded too
          const _customer: Array<EntityAttributesInstance<Customer>> = result;

          Logger.log(_match, _excluded, _customer);
        });

        it("narrows by type beside a readonly tuple when skCondition is given", async () => {
          const result = await Customer.query("123", {
            skCondition: { $beginsWith: "PaymentMethod" },
            filter: { type: "PaymentMethod", lastFour: tuple }
          });

          // @ts-expect-no-error: skCondition and type agree on PaymentMethod
          const _match: Array<EntityAttributesInstance<PaymentMethod>> = result;

          // @ts-expect-error: Order excluded by both
          const _excluded: Array<EntityAttributesInstance<Order>> = result;

          // @ts-expect-error: Customer, the partition's own entity, is excluded too
          const _customer: Array<EntityAttributesInstance<Customer>> = result;

          Logger.log(_match, _excluded, _customer);
        });

        it("still rejects an undeclared attribute beside an inline list", async () => {
          await swallow(
            // @ts-expect-error: notAnAttribute is not declared by PaymentMethod
            Customer.query("123", {
              filter: {
                type: "PaymentMethod",
                lastFour: ["1234"],
                notAnAttribute: "x"
              }
            })
          );
        });
      });

      it("skCondition + $or blocks: rejects attributes outside SK scope", async () => {
        // @ts-expect-error: SK scopes to Order — lastFour (PaymentMethod) not valid
        await Customer.query("123", {
          skCondition: { $beginsWith: "Order" },
          filter: {
            $or: [{ orderDate: { $beginsWith: "2023" } }, { lastFour: "1234" }]
          }
        });
      });

      it("skCondition + $or blocks: valid when $or uses SK-scoped attributes", async () => {
        const result = await Customer.query("123", {
          skCondition: { $beginsWith: "Order" },
          filter: {
            $or: [{ orderDate: { $beginsWith: "2023" } }, { customerId: "c1" }]
          }
        });

        // @ts-expect-no-error: SK narrows to Order, $or uses Order-valid attributes
        const _match: Array<EntityAttributesInstance<Order>> = result;

        // @ts-expect-error: PaymentMethod excluded by SK
        const _excluded: Array<EntityAttributesInstance<PaymentMethod>> =
          result;

        Logger.log(_match, _excluded);
      });
    });

    describe("empty $or array", () => {
      it("empty $or compiles and returns full union (no narrowing)", async () => {
        const result = await Customer.query("123", {
          filter: { $or: [] }
        });

        // @ts-expect-no-error: empty $or means no narrowing — full union
        const _full: Array<
          | EntityAttributesInstance<Customer>
          | EntityAttributesInstance<Order>
          | EntityAttributesInstance<PaymentMethod>
          | EntityAttributesInstance<ContactInformation>
        > = result;

        // @ts-expect-error: NOT narrowed — still the full union
        const _notNarrowed: Array<EntityAttributesInstance<Order>> = result;

        Logger.log(_full, _notNarrowed);
      });
    });

    describe("entity with no relationships", () => {
      it("Employee (no relationships) accepts own attributes as filter keys", async () => {
        // @ts-expect-no-error: name is a valid attribute on Employee
        await Employee.query("123", { filter: { name: "John" } });
      });

      it("Employee (no relationships) accepts organizationId as filter key", async () => {
        // @ts-expect-no-error: organizationId is a NullableForeignKey on Employee
        await Employee.query("123", {
          filter: { organizationId: "org-1" }
        });
      });

      it("Employee type filter only accepts 'Employee'", async () => {
        // @ts-expect-no-error: Employee is the only entity in its own partition
        await Employee.query("123", { filter: { type: "Employee" } });
      });

      it("Employee type filter rejects other entity names", async () => {
        // @ts-expect-error: "Order" is not in Employee's partition
        await Employee.query("123", { filter: { type: "Order" } });
      });

      it("Employee return type narrows to Employee when type filter specified", async () => {
        const result = await Employee.query("123", {
          filter: { type: "Employee" }
        });

        // @ts-expect-no-error: narrowed to Employee
        const _narrowed: Array<EntityAttributesInstance<Employee>> = result;

        Logger.log(_narrowed);
      });

      it("Founder (no relationships) accepts own attributes", async () => {
        // @ts-expect-no-error: name is valid on Founder
        await Founder.query("123", { filter: { name: "Jane" } });
      });
    });

    describe("queryByKeys overload return type narrowing", () => {
      it("queryByKeys with filter type narrows return type", async () => {
        const result = await Customer.query(
          { pk: "Customer#123" },
          { filter: { type: "Order" } }
        );

        // @ts-expect-no-error: filter type "Order" narrows return type
        const _narrowed: Array<EntityAttributesInstance<Order>> = result;

        // @ts-expect-error: Customer excluded
        const _noCustomer: Array<EntityAttributesInstance<Customer>> = result;

        Logger.log(_narrowed, _noCustomer);
      });

      it("queryByKeys with filter key narrows return type", async () => {
        const result = await Customer.query(
          { pk: "Customer#123" },
          { filter: { orderDate: { $beginsWith: "2023" } } }
        );

        // @ts-expect-no-error: orderDate only on Order → narrows
        const _narrowed: Array<EntityAttributesInstance<Order>> = result;

        // @ts-expect-error: Customer excluded
        const _noCustomer: Array<EntityAttributesInstance<Customer>> = result;

        Logger.log(_narrowed, _noCustomer);
      });

      it("queryByKeys with $or narrows return type", async () => {
        const result = await Customer.query(
          { pk: "Customer#123" },
          {
            filter: {
              $or: [
                { type: "Order", orderDate: { $beginsWith: "2023" } },
                { type: "PaymentMethod", lastFour: "1234" }
              ]
            }
          }
        );

        // @ts-expect-no-error: narrowed to Order | PaymentMethod
        const _narrowed: Array<
          | EntityAttributesInstance<Order>
          | EntityAttributesInstance<PaymentMethod>
        > = result;

        // @ts-expect-error: Customer excluded
        const _noCustomer: Array<EntityAttributesInstance<Customer>> = result;

        Logger.log(_narrowed, _noCustomer);
      });
    });

    describe("AND intersection of filter keys and $or", () => {
      it("disjoint top-level keys and $or produce never[] (no entity can match)", async () => {
        // orderDate → only Order. $or lastFour → only PaymentMethod.
        // DynamoDB ANDs them: must satisfy both. No entity has both → never[].
        const result = await Customer.query("123", {
          filter: {
            orderDate: { $beginsWith: "2023" },
            $or: [{ lastFour: "1234" }]
          }
        });

        // @ts-expect-no-error: intersection is empty → never[]
        const _never: never[] = result;

        Logger.log(_never);
      });

      it("overlapping top-level keys and $or produce the intersection", async () => {
        // customerId → Order, PaymentMethod, ContactInformation
        // $or orderDate → Order
        // Intersection: Order (has both customerId and orderDate)
        const result = await Customer.query("123", {
          filter: {
            customerId: "c1",
            $or: [{ orderDate: { $beginsWith: "2023" } }]
          }
        });

        // @ts-expect-no-error: intersection is Order
        const _narrowed: Array<EntityAttributesInstance<Order>> = result;

        // @ts-expect-error: PaymentMethod excluded by intersection
        const _noPM: Array<EntityAttributesInstance<PaymentMethod>> = result;

        Logger.log(_narrowed, _noPM);
      });

      it("top-level type and $or with disjoint types produce never[]", async () => {
        // type: "Order" + $or type: "PaymentMethod"
        // DynamoDB ANDs: type = Order AND type = PaymentMethod → impossible
        const result = await Customer.query("123", {
          filter: {
            type: "Order",
            $or: [{ type: "PaymentMethod", lastFour: "1234" }]
          }
        });

        // @ts-expect-no-error: intersection is empty → never[]
        const _never: never[] = result;

        Logger.log(_never);
      });

      it("top-level type and $or with same type produce narrowed result", async () => {
        // type: "Order" + $or type: "Order" → intersection is Order
        const result = await Customer.query("123", {
          filter: {
            type: "Order",
            $or: [{ type: "Order", orderDate: { $beginsWith: "2023" } }]
          }
        });

        // @ts-expect-no-error: intersection is Order
        const _narrowed: Array<EntityAttributesInstance<Order>> = result;

        // @ts-expect-error: Customer excluded
        const _noCustomer: Array<EntityAttributesInstance<Customer>> = result;

        Logger.log(_narrowed, _noCustomer);
      });

      it("top-level keys without $or still narrow normally", async () => {
        const result = await Customer.query("123", {
          filter: { orderDate: { $beginsWith: "2023" } }
        });

        // @ts-expect-no-error: narrowed to Order (no $or to intersect with)
        const _narrowed: Array<EntityAttributesInstance<Order>> = result;

        Logger.log(_narrowed);
      });
    });

    describe("OtherTable return type narrowing", () => {
      it("Teacher.query with type 'Course' narrows return type", async () => {
        const result = await Teacher.query("123", {
          filter: { type: "Course" }
        });

        // @ts-expect-no-error: narrowed to Course
        const _narrowed: Array<EntityAttributesInstance<Course>> = result;

        // @ts-expect-error: Teacher excluded
        const _noTeacher: Array<EntityAttributesInstance<Teacher>> = result;

        Logger.log(_narrowed, _noTeacher);
      });
    });
  });

  describe("discriminated union attributes", () => {
    beforeEach(() => {
      mockQuery.mockReset();
    });

    it("deserializes discriminated union fields with date conversion", async () => {
      expect.assertions(3);

      mockQuery.mockResolvedValueOnce({
        Items: [
          {
            PK: "DiscriminatedUnionEntity#du-q-1",
            SK: "DiscriminatedUnionEntity",
            Id: "du-q-1",
            Type: "DiscriminatedUnionEntity",
            CreatedAt: "2023-10-16T03:31:35.918Z",
            UpdatedAt: "2023-10-16T03:31:35.918Z",
            Payment: {
              method: {
                type: "creditCard",
                cardNumber: "4111",
                expiry: "12/25",
                expiryDate: "2024-06-15T12:00:00.000Z"
              },
              amount: 99.99,
              note: "test"
            },
            NullableUnion: {
              preference: {
                channel: "email",
                address: "test@example.com"
              }
            }
          }
        ]
      });

      const results = await DiscriminatedUnionEntity.query("du-q-1");

      expect(results).toHaveLength(1);
      expect(results[0]).toBeInstanceOf(DiscriminatedUnionEntity);
      expect(results[0].payment).toEqual({
        method: {
          type: "creditCard",
          cardNumber: "4111",
          expiry: "12/25",
          expiryDate: new Date("2024-06-15T12:00:00.000Z")
        },
        amount: 99.99,
        note: "test"
      });
    });

    it("deserializes crypto variant correctly (no date fields)", async () => {
      expect.assertions(2);

      mockQuery.mockResolvedValueOnce({
        Items: [
          {
            PK: "DiscriminatedUnionEntity#du-q-2",
            SK: "DiscriminatedUnionEntity",
            Id: "du-q-2",
            Type: "DiscriminatedUnionEntity",
            CreatedAt: "2023-10-16T03:31:35.918Z",
            UpdatedAt: "2023-10-16T03:31:35.918Z",
            Payment: {
              method: {
                type: "crypto",
                walletAddress: "0xabc",
                network: "ethereum"
              },
              amount: 50
            },
            NullableUnion: {}
          }
        ]
      });

      const results = await DiscriminatedUnionEntity.query("du-q-2");

      expect(results).toHaveLength(1);
      expect(results[0].payment.method).toEqual({
        type: "crypto",
        walletAddress: "0xabc",
        network: "ethereum"
      });
    });

    it("supports type narrowing on query results", async () => {
      mockQuery.mockResolvedValueOnce({
        Items: [
          {
            PK: "DiscriminatedUnionEntity#du-q-3",
            SK: "DiscriminatedUnionEntity",
            Id: "du-q-3",
            Type: "DiscriminatedUnionEntity",
            CreatedAt: "2023-10-16T03:31:35.918Z",
            UpdatedAt: "2023-10-16T03:31:35.918Z",
            Payment: {
              method: {
                type: "creditCard",
                cardNumber: "4111",
                expiry: "12/25",
                expiryDate: "2024-06-15T12:00:00.000Z"
              },
              amount: 100
            },
            NullableUnion: {}
          }
        ]
      });

      const results = await DiscriminatedUnionEntity.query("du-q-3");
      const entity = results[0];

      if (entity.payment.method.type === "creditCard") {
        // @ts-expect-no-error: after narrowing, cardNumber is accessible
        const card: string = entity.payment.method.cardNumber;
        Logger.log(card);

        // @ts-expect-error: after narrowing, bankName is not accessible
        const bankName: string = entity.payment.method.bankName;
        Logger.log(bankName);
      }

      if (entity.payment.method.type === "crypto") {
        // @ts-expect-no-error: after narrowing, network is accessible
        const net: "ethereum" | "bitcoin" | "solana" =
          entity.payment.method.network;
        Logger.log(net);
      }
    });

    describe("typed filter keys for discriminated union dot-paths", () => {
      it("accepts discriminator dot-path as a filter key", async () => {
        // @ts-expect-no-error: payment.method.type is a valid dot-path (discriminator)
        await DiscriminatedUnionEntity.query("123", {
          filter: { "payment.method.type": "creditCard" }
        }).catch(() => {});
      });

      it("accepts variant-specific dot-paths as filter keys", async () => {
        // @ts-expect-no-error: payment.method.cardNumber is from creditCard variant
        await DiscriminatedUnionEntity.query("123", {
          filter: { "payment.method.cardNumber": "4111" }
        }).catch(() => {});

        // @ts-expect-no-error: payment.method.walletAddress is from crypto variant
        await DiscriminatedUnionEntity.query("123", {
          filter: { "payment.method.walletAddress": "0xabc" }
        }).catch(() => {});

        // @ts-expect-no-error: payment.method.bankName is from bankTransfer variant
        await DiscriminatedUnionEntity.query("123", {
          filter: { "payment.method.bankName": "Chase" }
        }).catch(() => {});
      });

      it("accepts non-union fields alongside union dot-paths", async () => {
        // @ts-expect-no-error: payment.amount is a non-union field in the same schema
        await DiscriminatedUnionEntity.query("123", {
          filter: { "payment.amount": 100 }
        }).catch(() => {});
      });

      it("accepts nullable union dot-paths", async () => {
        // @ts-expect-no-error: nullableUnion.preference.channel is a valid dot-path
        await DiscriminatedUnionEntity.query("123", {
          filter: { "nullableUnion.preference.channel": "email" }
        }).catch(() => {});
      });

      it("rejects invalid dot-paths within discriminated union", async () => {
        // @ts-expect-error: payment.method.nonExistent is not a valid path in any variant
        await DiscriminatedUnionEntity.query("123", {
          filter: { "payment.method.nonExistent": "value" }
        }).catch(() => {});
      });

      it("accepts discriminator dot-path in $or blocks", async () => {
        // @ts-expect-no-error: $or with discriminator path
        await DiscriminatedUnionEntity.query("123", {
          filter: {
            $or: [
              { "payment.method.type": "creditCard" },
              { "payment.method.type": "crypto" }
            ]
          }
        }).catch(() => {});
      });

      it("accepts variant-specific dot-paths in $or blocks", async () => {
        // @ts-expect-no-error: each $or block uses variant-specific paths
        await DiscriminatedUnionEntity.query("123", {
          filter: {
            $or: [
              { "payment.method.cardNumber": "4111" },
              { "payment.method.walletAddress": "0xabc" }
            ]
          }
        }).catch(() => {});
      });

      it("accepts mixed top-level and $or filters with union dot-paths", async () => {
        // @ts-expect-no-error: top-level AND with $or
        await DiscriminatedUnionEntity.query("123", {
          filter: {
            "payment.amount": 50,
            $or: [
              { "payment.method.type": "creditCard" },
              { "payment.method.type": "bankTransfer" }
            ]
          }
        }).catch(() => {});
      });

      it("accepts filter operators on discriminated union dot-paths", async () => {
        // @ts-expect-no-error: $beginsWith on a string dot-path from a variant
        await DiscriminatedUnionEntity.query("123", {
          filter: { "payment.method.cardNumber": { $beginsWith: "41" } }
        }).catch(() => {});

        // @ts-expect-no-error: IN operator on a union dot-path
        await DiscriminatedUnionEntity.query("123", {
          filter: { "payment.method.network": ["ethereum", "bitcoin"] }
        }).catch(() => {});
      });
    });
  });

  describe("array of discriminated unions", () => {
    it("deserializes array of discriminated union items with date conversion", async () => {
      expect.assertions(3);

      mockQuery.mockResolvedValueOnce({
        Items: [
          {
            PK: "ArrayOfUnionsEntity#aou-q-1",
            SK: "ArrayOfUnionsEntity",
            Id: "aou-q-1",
            Type: "ArrayOfUnionsEntity",
            CreatedAt: "2023-10-16T03:31:35.918Z",
            UpdatedAt: "2023-10-16T03:31:35.918Z",
            Dashboard: {
              title: "Daily Report",
              widgets: [
                {
                  type: "metric-card",
                  label: "Revenue",
                  value: 420,
                  format: "currency",
                  trend: "flat"
                },
                {
                  type: "date-marker",
                  date: "2024-06-15T12:00:00.000Z",
                  label: "Start"
                }
              ]
            }
          }
        ]
      });

      const results = await ArrayOfUnionsEntity.query("aou-q-1");

      expect(results).toHaveLength(1);
      expect(results[0]).toBeInstanceOf(ArrayOfUnionsEntity);
      expect(results[0].dashboard).toEqual({
        title: "Daily Report",
        widgets: [
          {
            type: "metric-card",
            label: "Revenue",
            value: 420,
            format: "currency",
            trend: "flat"
          },
          {
            type: "date-marker",
            date: new Date("2024-06-15T12:00:00.000Z"),
            label: "Start"
          }
        ]
      });
    });

    it("deserializes array of union items without date fields", async () => {
      expect.assertions(2);

      mockQuery.mockResolvedValueOnce({
        Items: [
          {
            PK: "ArrayOfUnionsEntity#aou-q-2",
            SK: "ArrayOfUnionsEntity",
            Id: "aou-q-2",
            Type: "ArrayOfUnionsEntity",
            CreatedAt: "2023-10-16T03:31:35.918Z",
            UpdatedAt: "2023-10-16T03:31:35.918Z",
            Dashboard: {
              title: "Simple",
              widgets: [
                {
                  type: "narrative-block",
                  body: "All good.",
                  tone: "positive"
                }
              ]
            }
          }
        ]
      });

      const results = await ArrayOfUnionsEntity.query("aou-q-2");

      expect(results).toHaveLength(1);
      expect(results[0].dashboard.widgets[0]).toEqual({
        type: "narrative-block",
        body: "All good.",
        tone: "positive"
      });
    });

    it("deserializes empty array of union items", async () => {
      expect.assertions(1);

      mockQuery.mockResolvedValueOnce({
        Items: [
          {
            PK: "ArrayOfUnionsEntity#aou-q-3",
            SK: "ArrayOfUnionsEntity",
            Id: "aou-q-3",
            Type: "ArrayOfUnionsEntity",
            CreatedAt: "2023-10-16T03:31:35.918Z",
            UpdatedAt: "2023-10-16T03:31:35.918Z",
            Dashboard: {
              title: "Empty",
              widgets: []
            }
          }
        ]
      });

      const results = await ArrayOfUnionsEntity.query("aou-q-3");

      expect(results[0].dashboard.widgets).toEqual([]);
    });

    it("supports type narrowing on query results for array union items", async () => {
      mockQuery.mockResolvedValueOnce({
        Items: [
          {
            PK: "ArrayOfUnionsEntity#aou-q-4",
            SK: "ArrayOfUnionsEntity",
            Id: "aou-q-4",
            Type: "ArrayOfUnionsEntity",
            CreatedAt: "2023-10-16T03:31:35.918Z",
            UpdatedAt: "2023-10-16T03:31:35.918Z",
            Dashboard: {
              title: "Report",
              widgets: [
                {
                  type: "metric-card",
                  label: "Rev",
                  value: 100,
                  format: "currency"
                }
              ]
            }
          }
        ]
      });

      const results = await ArrayOfUnionsEntity.query("aou-q-4");
      const widget = results[0].dashboard.widgets[0];

      if (widget.type === "metric-card") {
        // @ts-expect-no-error: after narrowing, label is accessible
        const label: string = widget.label;
        Logger.log(label);

        // @ts-expect-error: after narrowing, body is not accessible
        const body: string = widget.body;
        Logger.log(body);
      }

      if (widget.type === "date-marker") {
        // @ts-expect-no-error: after narrowing, date is accessible
        const d: Date = widget.date;
        Logger.log(d);

        // @ts-expect-error: after narrowing, value is not accessible
        const v: number = widget.value;
        Logger.log(v);
      }
    });
  });
});
