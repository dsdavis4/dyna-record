import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  Customer,
  PaymentMethod,
  Order,
  PaymentMethodProvider,
  Book,
  Author,
  Course,
  Teacher,
  Assignment,
  Student,
  ContactInformation,
  Pet,
  Address,
  PhoneBook,
  Desk,
  User,
  MyClassWithAllAttributeTypes,
  Warehouse,
  Shipment,
  DiscriminatedUnionEntity,
  ArrayOfUnionsEntity,
  Vendor,
  Rebate,
  Discovery,
  Vehicle,
  Car,
  Photo,
  Poster,
  Product,
  Showroom
} from "./mockModels.js";
import {
  DynamoDBDocumentClient,
  GetCommand,
  QueryCommand
} from "@aws-sdk/lib-dynamodb";
import Logger from "../../src/Logger.js";
import {
  type OtherTableEntityTableItem,
  type MockTableEntityTableItem
} from "./utils.js";

const mockGet = vi.fn();
const mockSend = vi.fn();
const mockQuery = vi.fn();
const mockedDynamoDBClient = vi.mocked(DynamoDBClient);
const mockedDynamoDBDocumentClient = vi.mocked(DynamoDBDocumentClient);
const mockedGetCommand = vi.mocked(GetCommand);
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
            if (command.name === "GetCommand") {
              return await Promise.resolve(mockGet());
            }
            if (command.name === "QueryCommand") {
              return await Promise.resolve(mockQuery());
            }
          })
        };
      })
    },
    GetCommand: vi.fn().mockImplementation(function () {
      return { name: "GetCommand" };
    }),
    QueryCommand: vi.fn().mockImplementation(function () {
      return { name: "QueryCommand" };
    })
  };
});

describe("FindById", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("will initialize a Dynamo client with an empty config, leaving region, credentials and endpoint to the SDK", async () => {
    expect.assertions(2);

    mockGet.mockResolvedValueOnce({});

    await Customer.findById("123");

    // An empty config is the contract: passing a region here would override
    // AWS_REGION, the profile's region, and AWS_ENDPOINT_URL_DYNAMODB, which
    // is what pinned every consumer to us-west-2 before 3.2.0
    expect(mockedDynamoDBClient.mock.calls).toEqual([[{}]]);
    expect(mockedDynamoDBDocumentClient.from.mock.calls).toEqual([
      [{ key: "MockDynamoDBClient" }]
    ]);
  });

  describe("findById only", () => {
    it("will find an Entity by id and serialize it to the model", async () => {
      expect.assertions(5);

      mockGet.mockResolvedValueOnce({
        Item: {
          PK: "Customer#123",
          SK: "Customer",
          Id: "123",
          Name: "Some Customer",
          Address: "11 Some St",
          Type: "Customer",
          UpdatedAt: "2023-09-15T04:26:31.148Z"
        }
      });

      const result = await Customer.findById("123");

      expect(result).toBeInstanceOf(Customer);
      expect(result).toEqual({
        type: "Customer",
        pk: "Customer#123",
        sk: "Customer",
        id: "123",
        name: "Some Customer",
        address: "11 Some St",
        updatedAt: new Date("2023-09-15T04:26:31.148Z")
      });
      expect(result?.mockCustomInstanceMethod()).toEqual("Some Customer-123");
      expect(mockedGetCommand.mock.calls).toEqual([
        [
          {
            TableName: "mock-table",
            Key: { PK: "Customer#123", SK: "Customer" },
            ConsistentRead: false
          }
        ]
      ]);
      expect(mockSend.mock.calls).toEqual([[{ name: "GetCommand" }]]);
    });

    it("ignores stored columns named like inherited object properties", async () => {
      expect.assertions(4);

      mockGet.mockResolvedValueOnce({
        Item: {
          PK: "Customer#123",
          SK: "Customer",
          Id: "123",
          Name: "Some Customer",
          Address: "11 Some St",
          Type: "Customer",
          UpdatedAt: "2023-09-15T04:26:31.148Z",
          toString: "stored",
          constructor: "stored"
        }
      });

      const result = await Customer.findById("123");

      expect(result).toEqual({
        type: "Customer",
        pk: "Customer#123",
        sk: "Customer",
        id: "123",
        name: "Some Customer",
        address: "11 Some St",
        updatedAt: new Date("2023-09-15T04:26:31.148Z")
      });
      expect(result?.toString()).toBe("[object Object]");
      expect(mockedGetCommand.mock.calls).toEqual([
        [
          {
            TableName: "mock-table",
            Key: { PK: "Customer#123", SK: "Customer" },
            ConsistentRead: false
          }
        ]
      ]);
      expect(mockSend.mock.calls).toEqual([[{ name: "GetCommand" }]]);
    });

    it("consistentRead - will find an Entity by id and serialize it to the model", async () => {
      expect.assertions(5);

      mockGet.mockResolvedValueOnce({
        Item: {
          PK: "Customer#123",
          SK: "Customer",
          Id: "123",
          Name: "Some Customer",
          Address: "11 Some St",
          Type: "Customer",
          UpdatedAt: "2023-09-15T04:26:31.148Z"
        }
      });

      const result = await Customer.findById("123", { consistentRead: true });

      expect(result).toBeInstanceOf(Customer);
      expect(result).toEqual({
        type: "Customer",
        pk: "Customer#123",
        sk: "Customer",
        id: "123",
        name: "Some Customer",
        address: "11 Some St",
        updatedAt: new Date("2023-09-15T04:26:31.148Z")
      });
      expect(result?.mockCustomInstanceMethod()).toEqual("Some Customer-123");
      expect(mockedGetCommand.mock.calls).toEqual([
        [
          {
            TableName: "mock-table",
            Key: { PK: "Customer#123", SK: "Customer" },
            ConsistentRead: true
          }
        ]
      ]);
      expect(mockSend.mock.calls).toEqual([[{ name: "GetCommand" }]]);
    });

    it("the returned model will have a instance method for update", async () => {
      expect.assertions(1);

      mockGet.mockResolvedValueOnce({
        Item: {
          PK: "Customer#123",
          SK: "Customer",
          Id: "123",
          Name: "Some Customer",
          Address: "11 Some St",
          Type: "Customer",
          UpdatedAt: "2023-09-15T04:26:31.148Z"
        }
      });

      const result = await Customer.findById("123");

      expect(result?.update).toBeInstanceOf(Function);
    });

    it("will serialize an entity with a nullable date attribute", async () => {
      expect.assertions(4);

      mockGet.mockResolvedValueOnce({
        Item: {
          PK: "Pet#123",
          SK: "Pet",
          Id: "123",
          Name: "Fido",
          Type: "Pet",
          CreatedAt: "2023-03-15T04:26:31.148Z",
          UpdatedAt: "2023-09-15T04:26:31.148Z",
          AdoptedDate: "2023-09-15T04:26:31.148Z"
        }
      });

      const result = await Pet.findById("123");

      expect(result).toBeInstanceOf(Pet);
      expect(result).toEqual({
        type: "Pet",
        pk: "Pet#123",
        sk: "Pet",
        id: "123",
        name: "Fido",
        createdAt: new Date("2023-03-15T04:26:31.148Z"),
        updatedAt: new Date("2023-09-15T04:26:31.148Z"),
        adoptedDate: new Date("2023-09-15T04:26:31.148Z")
      });
      expect(mockedGetCommand.mock.calls).toEqual([
        [
          {
            TableName: "mock-table",
            Key: { PK: "Pet#123", SK: "Pet" },
            ConsistentRead: false
          }
        ]
      ]);
      expect(mockSend.mock.calls).toEqual([[{ name: "GetCommand" }]]);
    });

    it("will deserialize an entity with object attributes from JSON strings", async () => {
      expect.assertions(3);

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

      mockGet.mockResolvedValueOnce({
        Item: {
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
      });

      const result = await MyClassWithAllAttributeTypes.findById("123");

      expect(result).toBeInstanceOf(MyClassWithAllAttributeTypes);
      expect(result?.objectAttribute).toEqual({
        name: "John",
        email: "john@example.com",
        tags: ["work", "vip"],
        status: "active",
        createdDate: new Date("2023-10-16T03:31:35.918Z")
      });
      expect(result?.addressAttribute).toEqual(addressVal);
    });

    it("will return undefined if it doesn't find the record", async () => {
      expect.assertions(4);

      mockGet.mockResolvedValueOnce({});

      const result = await Customer.findById("123");

      expect(result).toEqual(undefined);
      expect(mockedGetCommand.mock.calls).toEqual([
        [
          {
            TableName: "mock-table",
            Key: { PK: "Customer#123", SK: "Customer" },
            ConsistentRead: false
          }
        ]
      ]);
      expect(mockGet.mock.calls).toEqual([[]]);
      expect(mockSend.mock.calls).toEqual([[{ name: "GetCommand" }]]);
    });
  });

  describe("findBbyId with includes", () => {
    it("will return undefined if it doesn't find the record", async () => {
      expect.assertions(4);

      mockQuery.mockResolvedValueOnce({ Items: [] });

      const result = await Customer.findById("123", {
        include: [{ association: "orders" }]
      });

      expect(result).toEqual(undefined);
      expect(mockedQueryCommand.mock.calls).toEqual([
        [
          {
            ExpressionAttributeNames: { "#PK": "PK", "#Type": "Type" },
            ExpressionAttributeValues: {
              ":PK3": "Customer#123",
              ":Type1": "Customer",
              ":Type2": "Order"
            },
            FilterExpression: "(#Type IN (:Type1,:Type2))",
            KeyConditionExpression: "#PK = :PK3",
            TableName: "mock-table",
            ConsistentRead: false
          }
        ]
      ]);
      expect(mockQuery.mock.calls).toEqual([[]]);
      expect(mockSend.mock.calls).toEqual([[{ name: "QueryCommand" }]]);
    });

    it("will find an entity with included HasMany associations", async () => {
      expect.assertions(6);

      const customer: MockTableEntityTableItem<Customer> = {
        PK: "Customer#123",
        SK: "Customer",
        Id: "123",
        Type: "Customer",
        Name: "Some Customer",
        Address: "11 Some St",
        CreatedAt: "2022-09-14T04:26:31.148Z",
        UpdatedAt: "2022-09-15T04:26:31.148Z"
      };

      // Denormalized Order records denormalized in the Customer partition
      const orders: Array<MockTableEntityTableItem<Order>> = [
        {
          PK: customer.PK,
          SK: "Order#001",
          Id: "001",
          Type: "Order",
          CustomerId: customer.Id,
          PaymentMethodId: "008",
          OrderDate: "2022-10-14T09:31:15.148Z",
          CreatedAt: "2022-10-15T09:31:15.148Z",
          UpdatedAt: "2022-10-16T09:31:15.148Z"
        },
        {
          PK: customer.PK,
          SK: "Order#003",
          Id: "003",
          Type: "Order",
          CustomerId: customer.Id,
          PaymentMethodId: "008",
          OrderDate: "2022-11-01T23:31:21.148Z",
          CreatedAt: "2022-11-02T23:31:21.148Z",
          UpdatedAt: "2022-11-03T23:31:21.148Z"
        },
        {
          PK: customer.PK,
          SK: "Order#004",
          Id: "004",
          Type: "Order",
          CustomerId: customer.Id,
          PaymentMethodId: "008",
          OrderDate: "2022-09-01T23:31:21.148Z",
          CreatedAt: "2022-09-02T23:31:21.148Z",
          UpdatedAt: "2022-09-03T23:31:21.148Z"
        }
      ];

      // Denormalized PaymentMethod records denormalized in the Customer partition
      const paymentMethods: Array<MockTableEntityTableItem<PaymentMethod>> = [
        {
          PK: customer.PK,
          SK: "PaymentMethod#007",
          Id: "007",
          Type: "PaymentMethod",
          CustomerId: customer.Id,
          LastFour: "1234",
          CreatedAt: "2022-10-01T12:31:21.148Z",
          UpdatedAt: "2022-10-02T12:31:21.148Z"
        },
        {
          PK: customer.PK,
          SK: "PaymentMethod#008",
          Id: "008",
          Type: "PaymentMethod",
          CustomerId: customer.Id,
          LastFour: "5678",
          CreatedAt: "2022-11-20T12:31:21.148Z",
          UpdatedAt: "2022-11-21T12:31:21.148Z"
        }
      ];

      mockQuery.mockResolvedValueOnce({
        Items: [customer, ...orders, ...paymentMethods]
      });

      const result = await Customer.findById("123", {
        include: [{ association: "orders" }, { association: "paymentMethods" }]
      });

      expect(result).toEqual({
        pk: "Customer#123",
        sk: "Customer",
        id: "123",
        type: "Customer",
        address: "11 Some St",
        name: "Some Customer",
        createdAt: new Date("2022-09-14T04:26:31.148Z"),
        updatedAt: new Date("2022-09-15T04:26:31.148Z"),
        orders: [
          {
            pk: "Customer#123",
            sk: "Order#001",
            id: "001",
            type: "Order",
            customerId: "123",
            orderDate: new Date("2022-10-14T09:31:15.148Z"),
            paymentMethodId: "008",
            createdAt: new Date("2022-10-15T09:31:15.148Z"),
            updatedAt: new Date("2022-10-16T09:31:15.148Z")
          },
          {
            pk: "Customer#123",
            sk: "Order#003",
            id: "003",
            type: "Order",
            customerId: "123",
            orderDate: new Date("2022-11-01T23:31:21.148Z"),
            paymentMethodId: "008",
            createdAt: new Date("2022-11-02T23:31:21.148Z"),
            updatedAt: new Date("2022-11-03T23:31:21.148Z")
          },
          {
            pk: "Customer#123",
            sk: "Order#004",
            id: "004",
            type: "Order",
            customerId: "123",
            orderDate: new Date("2022-09-01T23:31:21.148Z"),
            paymentMethodId: "008",
            createdAt: new Date("2022-09-02T23:31:21.148Z"),
            updatedAt: new Date("2022-09-03T23:31:21.148Z")
          }
        ],
        paymentMethods: [
          {
            pk: "Customer#123",
            sk: "PaymentMethod#007",
            id: "007",
            type: "PaymentMethod",
            customerId: "123",
            lastFour: "1234",
            createdAt: new Date("2022-10-01T12:31:21.148Z"),
            updatedAt: new Date("2022-10-02T12:31:21.148Z")
          },
          {
            pk: "Customer#123",
            sk: "PaymentMethod#008",
            id: "008",
            type: "PaymentMethod",
            customerId: "123",
            lastFour: "5678",
            createdAt: new Date("2022-11-20T12:31:21.148Z"),
            updatedAt: new Date("2022-11-21T12:31:21.148Z")
          }
        ]
      });
      expect(result).toBeInstanceOf(Customer);
      expect(result?.orders.every(order => order instanceof Order)).toEqual(
        true
      );
      expect(
        result?.paymentMethods.every(
          paymentMethod => paymentMethod instanceof PaymentMethod
        )
      ).toEqual(true);
      expect(mockedQueryCommand.mock.calls).toEqual([
        [
          {
            TableName: "mock-table",
            KeyConditionExpression: "#PK = :PK4",
            ExpressionAttributeNames: {
              "#PK": "PK",
              "#Type": "Type"
            },
            ExpressionAttributeValues: {
              ":PK4": "Customer#123",
              ":Type1": "Customer",
              ":Type2": "Order",
              ":Type3": "PaymentMethod"
            },
            FilterExpression: "(#Type IN (:Type1,:Type2,:Type3))",
            ConsistentRead: false
          }
        ]
      ]);
      expect(mockSend.mock.calls).toEqual([[{ name: "QueryCommand" }]]);
    });

    it("will find an entity with included HasOne associations", async () => {
      expect.assertions(5);

      const customer: MockTableEntityTableItem<Customer> = {
        PK: "Customer#123",
        SK: "Customer",
        Id: "123",
        Type: "Customer",
        Name: "Some Customer",
        Address: "11 Some St",
        CreatedAt: "2022-09-14T04:26:31.148Z",
        UpdatedAt: "2022-09-15T04:26:31.148Z"
      };

      const contactInformation: MockTableEntityTableItem<ContactInformation> = {
        PK: customer.PK,
        SK: "ContactInformation",
        Id: "456",
        Type: "ContactInformation",
        CustomerId: customer.Id,
        Email: "test@test.com",
        Phone: "555-555-5555",
        CreatedAt: "2022-09-16T04:26:31.148Z",
        UpdatedAt: "2022-09-17T04:26:31.148Z"
      };

      mockQuery.mockResolvedValueOnce({
        Items: [customer, contactInformation]
      });

      const result = await Customer.findById("123", {
        include: [{ association: "contactInformation" }]
      });

      expect(result).toEqual({
        pk: "Customer#123",
        sk: "Customer",
        id: "123",
        type: "Customer",
        address: "11 Some St",
        name: "Some Customer",
        createdAt: new Date("2022-09-14T04:26:31.148Z"),
        updatedAt: new Date("2022-09-15T04:26:31.148Z"),
        contactInformation: {
          pk: "Customer#123",
          sk: "ContactInformation",
          id: "456",
          type: "ContactInformation",
          customerId: "123",
          email: "test@test.com",
          phone: "555-555-5555",
          createdAt: new Date("2022-09-16T04:26:31.148Z"),
          updatedAt: new Date("2022-09-17T04:26:31.148Z")
        }
      });
      expect(result).toBeInstanceOf(Customer);
      expect(result?.contactInformation).toBeInstanceOf(ContactInformation);
      expect(mockedQueryCommand.mock.calls).toEqual([
        [
          {
            TableName: "mock-table",
            KeyConditionExpression: "#PK = :PK3",
            ExpressionAttributeNames: {
              "#PK": "PK",
              "#Type": "Type"
            },
            ExpressionAttributeValues: {
              ":PK3": "Customer#123",
              ":Type1": "Customer",
              ":Type2": "ContactInformation"
            },
            FilterExpression: "(#Type IN (:Type1,:Type2))",
            ConsistentRead: false
          }
        ]
      ]);
      expect(mockSend.mock.calls).toEqual([[{ name: "QueryCommand" }]]);
    });

    it("will find an entity with included BelongsTo associations", async () => {
      expect.assertions(5);

      // Denormalized Customer record denormalized in the ContactInformation partition
      const customer: MockTableEntityTableItem<Customer> = {
        PK: "ContactInformation#123",
        SK: "Customer",
        Id: "456",
        Type: "Customer",
        Name: "Some Customer",
        Address: "11 Some St",
        CreatedAt: "2022-09-14T04:26:31.148Z",
        UpdatedAt: "2022-09-15T04:26:31.148Z"
      };

      // Entity being queried
      const contactInformation: MockTableEntityTableItem<ContactInformation> = {
        PK: "ContactInformation#123",
        SK: "ContactInformation",
        Id: "123",
        Type: "ContactInformation",
        Email: "test@test.com",
        Phone: "555-555-5555",
        CustomerId: customer.Id,
        CreatedAt: "2022-09-16T04:26:31.148Z",
        UpdatedAt: "2022-09-17T04:26:31.148Z"
      };

      mockQuery.mockResolvedValueOnce({
        Items: [customer, contactInformation]
      });

      const result = await ContactInformation.findById("123", {
        include: [{ association: "customer" }]
      });

      expect(result).toEqual({
        pk: "ContactInformation#123",
        sk: "ContactInformation",
        id: "123",
        type: "ContactInformation",
        email: "test@test.com",
        phone: "555-555-5555",
        customerId: "456",
        createdAt: new Date("2022-09-16T04:26:31.148Z"),
        updatedAt: new Date("2022-09-17T04:26:31.148Z"),
        customer: {
          pk: "ContactInformation#123",
          sk: "Customer",
          id: "456",
          type: "Customer",
          name: "Some Customer",
          address: "11 Some St",
          createdAt: new Date("2022-09-14T04:26:31.148Z"),
          updatedAt: new Date("2022-09-15T04:26:31.148Z")
        }
      });
      expect(result).toBeInstanceOf(ContactInformation);
      expect(result?.customer).toBeInstanceOf(Customer);
      expect(mockedQueryCommand.mock.calls).toEqual([
        [
          {
            TableName: "mock-table",
            KeyConditionExpression: "#PK = :PK3",
            ExpressionAttributeNames: {
              "#PK": "PK",
              "#Type": "Type"
            },
            ExpressionAttributeValues: {
              ":PK3": "ContactInformation#123",
              ":Type1": "ContactInformation",
              ":Type2": "Customer"
            },
            FilterExpression: "(#Type IN (:Type1,:Type2))",
            ConsistentRead: false
          }
        ]
      ]);
      expect(mockSend.mock.calls).toEqual([[{ name: "QueryCommand" }]]);
    });

    it("will find an entity included HasAndBelongsToMany associations", async () => {
      expect.assertions(5);

      const book: MockTableEntityTableItem<Book> = {
        PK: "Book#789",
        SK: "Book",
        Id: "789",
        Type: "Book",
        Name: "BookAbc",
        NumPages: 589,
        CreatedAt: "2023-01-15T12:12:18.123Z",
        UpdatedAt: "2023-02-15T08:31:15.148Z"
      };

      // Author entities denormalized to Book partition via associations
      const authors: Array<MockTableEntityTableItem<Author>> = [
        {
          PK: "Book#789",
          SK: "Author#001",
          Id: "001",
          Type: "Author",
          Name: "Author-1",
          CreatedAt: "2022-10-14T09:31:15.148Z",
          UpdatedAt: "2022-10-15T09:31:15.148Z"
        },
        {
          PK: "Book#789",
          SK: "Author#002",
          Id: "002",
          Type: "Author",
          Name: "Author-2",
          CreatedAt: "2022-10-16T09:31:15.148Z",
          UpdatedAt: "2022-10-17T09:31:15.148Z"
        },
        {
          PK: "Book#789",
          SK: "Author#003",
          Id: "003",
          Type: "Author",
          Name: "Author-3",
          CreatedAt: "2022-10-18T09:31:15.148Z",
          UpdatedAt: "2022-10-19T09:31:15.148Z"
        }
      ];

      mockQuery.mockResolvedValueOnce({
        Items: [book, ...authors]
      });

      const result = await Book.findById("789", {
        include: [{ association: "authors" }]
      });

      expect(result).toEqual({
        pk: "Book#789",
        sk: "Book",
        id: "789",
        type: "Book",
        name: "BookAbc",
        numPages: 589,
        createdAt: new Date("2023-01-15T12:12:18.123Z"),
        updatedAt: new Date("2023-02-15T08:31:15.148Z"),
        authors: [
          {
            pk: "Book#789",
            sk: "Author#001",
            id: "001",
            type: "Author",
            name: "Author-1",
            createdAt: new Date("2022-10-14T09:31:15.148Z"),
            updatedAt: new Date("2022-10-15T09:31:15.148Z")
          },
          {
            pk: "Book#789",
            sk: "Author#002",
            id: "002",
            type: "Author",
            name: "Author-2",
            createdAt: new Date("2022-10-16T09:31:15.148Z"),
            updatedAt: new Date("2022-10-17T09:31:15.148Z")
          },
          {
            pk: "Book#789",
            sk: "Author#003",
            id: "003",
            type: "Author",
            name: "Author-3",
            createdAt: new Date("2022-10-18T09:31:15.148Z"),
            updatedAt: new Date("2022-10-19T09:31:15.148Z")
          }
        ]
      });
      expect(result).toBeInstanceOf(Book);
      expect(result?.authors.every(order => order instanceof Author)).toEqual(
        true
      );
      expect(mockedQueryCommand.mock.calls).toEqual([
        [
          {
            TableName: "mock-table",
            KeyConditionExpression: "#PK = :PK3",
            ExpressionAttributeNames: {
              "#PK": "PK",
              "#Type": "Type"
            },
            ExpressionAttributeValues: {
              ":PK3": "Book#789",
              ":Type1": "Book",
              ":Type2": "Author"
            },
            FilterExpression: "(#Type IN (:Type1,:Type2))",
            ConsistentRead: false
          }
        ]
      ]);
      expect(mockSend.mock.calls).toEqual([[{ name: "QueryCommand" }]]);
    });

    it("will find a model with multiple (HasMany, HasAndBelongsMany and BelongsTo) relationships", async () => {
      expect.assertions(7);

      // BelongsTo -  Teacher entities denormalized to Course partition via associations
      const teacher: OtherTableEntityTableItem<Teacher> = {
        myPk: "Course|123",
        mySk: "Teacher",
        id: "004",
        type: "Teacher",
        name: "Teacher-1",
        createdAt: "2023-02-20T08:31:15.148Z",
        updatedAt: "2023-02-21T08:31:15.148Z"
      };

      // Entity being queried for
      const course: OtherTableEntityTableItem<Course> = {
        myPk: "Course|123",
        mySk: "Course",
        id: "123",
        type: "Course",
        name: "Math",
        teacherId: teacher.id,
        createdAt: "2023-01-15T12:12:18.123Z",
        updatedAt: "2023-02-15T08:31:15.148Z"
      };

      // HasAndBelongsToMany -  Student entities denormalized to Course partition via associations
      const students: Array<OtherTableEntityTableItem<Student>> = [
        {
          myPk: "Course|123",
          mySk: "Student|001",
          id: "001",
          type: "Student",
          name: "Student-1",
          createdAt: "2023-01-15T12:12:18.123Z",
          updatedAt: "2023-02-15T08:31:15.148Z"
        },
        {
          myPk: "Course|123",
          mySk: "Student|002",
          id: "002",
          type: "Student",
          name: "Student-2",
          createdAt: "2023-01-16T12:12:18.123Z",
          updatedAt: "2023-02-17T08:31:15.148Z"
        }
      ];

      // HasMany -  Assignment entities denormalized to Course partition via associations
      const assignments: Array<OtherTableEntityTableItem<Assignment>> = [
        {
          myPk: "Course|123",
          mySk: "Assignment|003",
          id: "003",
          type: "Assignment",
          title: "Assignment-1",
          courseId: course.id,
          createdAt: "2023-01-18T12:12:18.123Z",
          updatedAt: "2023-02-19T08:31:15.148Z"
        }
      ];

      mockQuery.mockResolvedValueOnce({
        Items: [course, ...students, ...assignments, teacher]
      });

      const result = await Course.findById("123", {
        include: [
          { association: "teacher" },
          { association: "assignments" },
          { association: "students" }
        ]
      });

      expect(result).toEqual({
        myPk: "Course|123",
        mySk: "Course",
        id: "123",
        type: "Course",
        name: "Math",
        teacherId: "004",
        createdAt: new Date("2023-01-15T12:12:18.123Z"),
        updatedAt: new Date("2023-02-15T08:31:15.148Z"),
        assignments: [
          {
            myPk: "Course|123",
            mySk: "Assignment|003",
            id: "003",
            type: "Assignment",
            courseId: "123",
            title: "Assignment-1",
            createdAt: new Date("2023-01-18T12:12:18.123Z"),
            updatedAt: new Date("2023-02-19T08:31:15.148Z")
          }
        ],
        students: [
          {
            myPk: "Course|123",
            mySk: "Student|001",
            id: "001",
            type: "Student",
            name: "Student-1",
            createdAt: new Date("2023-01-15T12:12:18.123Z"),
            updatedAt: new Date("2023-02-15T08:31:15.148Z")
          },
          {
            myPk: "Course|123",
            mySk: "Student|002",
            id: "002",
            type: "Student",
            name: "Student-2",
            createdAt: new Date("2023-01-16T12:12:18.123Z"),
            updatedAt: new Date("2023-02-17T08:31:15.148Z")
          }
        ],
        teacher: {
          myPk: "Course|123",
          mySk: "Teacher",
          id: "004",
          type: "Teacher",
          name: "Teacher-1",
          createdAt: new Date("2023-02-20T08:31:15.148Z"),
          updatedAt: new Date("2023-02-21T08:31:15.148Z")
        }
      });
      expect(result).toBeInstanceOf(Course);
      expect(result?.teacher).toBeInstanceOf(Teacher);
      expect(
        result?.assignments.every(
          assignment => assignment instanceof Assignment
        )
      ).toEqual(true);
      expect(
        result?.students.every(student => student instanceof Student)
      ).toEqual(true);
      expect(mockedQueryCommand.mock.calls).toEqual([
        [
          {
            TableName: "other-table",
            KeyConditionExpression: "#myPk = :myPk5",
            ExpressionAttributeNames: {
              "#myPk": "myPk",
              "#type": "type"
            },
            ExpressionAttributeValues: {
              ":myPk5": "Course|123",
              ":type1": "Course",
              ":type2": "Teacher",
              ":type3": "Assignment",
              ":type4": "Student"
            },
            FilterExpression: "(#type IN (:type1,:type2,:type3,:type4))",
            ConsistentRead: false
          }
        ]
      ]);
      expect(mockSend.mock.calls).toEqual([[{ name: "QueryCommand" }]]);
    });

    it("will set included HasMany associations to an empty array if it doesn't find any", async () => {
      expect.assertions(3);

      const customer: MockTableEntityTableItem<Customer> = {
        PK: "Customer#123",
        SK: "Customer",
        Id: "123",
        Name: "Some Customer",
        Address: "11 Some St",
        Type: "Customer",
        CreatedAt: "2022-09-14T04:26:31.148Z",
        UpdatedAt: "2022-09-15T04:26:31.148Z"
      };

      mockQuery.mockResolvedValueOnce({
        Items: [customer]
      });

      const result = await Customer.findById("123", {
        include: [{ association: "orders" }, { association: "paymentMethods" }]
      });

      expect(result).toEqual({
        pk: "Customer#123",
        sk: "Customer",
        id: "123",
        type: "Customer",
        address: "11 Some St",
        name: "Some Customer",
        createdAt: new Date("2022-09-14T04:26:31.148Z"),
        updatedAt: new Date("2022-09-15T04:26:31.148Z"),
        orders: [],
        paymentMethods: []
      });
      expect(mockedQueryCommand.mock.calls).toEqual([
        [
          {
            TableName: "mock-table",
            KeyConditionExpression: "#PK = :PK4",
            ExpressionAttributeNames: {
              "#PK": "PK",
              "#Type": "Type"
            },
            ExpressionAttributeValues: {
              ":PK4": "Customer#123",
              ":Type1": "Customer",
              ":Type2": "Order",
              ":Type3": "PaymentMethod"
            },
            FilterExpression: "(#Type IN (:Type1,:Type2,:Type3))",
            ConsistentRead: false
          }
        ]
      ]);
      expect(mockSend.mock.calls).toEqual([[{ name: "QueryCommand" }]]);
    });

    it("will set included HasAndBelongsToMany associations to an empty array if it doesn't find any", async () => {
      expect.assertions(3);

      const book: MockTableEntityTableItem<Book> = {
        PK: "Book#789",
        SK: "Book",
        Id: "789",
        Type: "Book",
        Name: "BookAbc",
        NumPages: 589,
        CreatedAt: "2023-01-15T12:12:18.123Z",
        UpdatedAt: "2023-02-15T08:31:15.148Z"
      };

      mockQuery.mockResolvedValueOnce({
        Items: [book]
      });

      const result = await Book.findById("789", {
        include: [{ association: "authors" }]
      });

      expect(result).toEqual({
        pk: "Book#789",
        sk: "Book",
        id: "789",
        type: "Book",
        name: "BookAbc",
        numPages: 589,
        createdAt: new Date("2023-01-15T12:12:18.123Z"),
        updatedAt: new Date("2023-02-15T08:31:15.148Z"),
        authors: []
      });
      expect(mockedQueryCommand.mock.calls).toEqual([
        [
          {
            TableName: "mock-table",
            KeyConditionExpression: "#PK = :PK3",
            ExpressionAttributeNames: {
              "#PK": "PK",
              "#Type": "Type"
            },
            ExpressionAttributeValues: {
              ":PK3": "Book#789",
              ":Type1": "Book",
              ":Type2": "Author"
            },
            FilterExpression: "(#Type IN (:Type1,:Type2))",
            ConsistentRead: false
          }
        ]
      ]);
      expect(mockSend.mock.calls).toEqual([[{ name: "QueryCommand" }]]);
    });

    it("will set included HasOne associations to undefined if it doesn't find any", async () => {
      expect.assertions(3);

      const paymentMethod: MockTableEntityTableItem<PaymentMethod> = {
        PK: "PaymentMethod#789",
        SK: "PaymentMethod",
        Id: "789",
        Type: "PaymentMethod",
        LastFour: "0000",
        CustomerId: "123",
        CreatedAt: "2023-02-14T08:31:15.148Z",
        UpdatedAt: "2023-02-15T08:31:15.148Z"
      };

      mockQuery.mockResolvedValueOnce({
        Items: [paymentMethod]
      });

      const result = await PaymentMethod.findById("789", {
        include: [{ association: "paymentMethodProvider" }]
      });

      expect(result).toEqual({
        pk: "PaymentMethod#789",
        sk: "PaymentMethod",
        id: "789",
        type: "PaymentMethod",
        lastFour: "0000",
        customerId: "123",
        createdAt: new Date("2023-02-14T08:31:15.148Z"),
        updatedAt: new Date("2023-02-15T08:31:15.148Z"),
        paymentMethodProvider: undefined
      });
      expect(mockedQueryCommand.mock.calls).toEqual([
        [
          {
            TableName: "mock-table",
            KeyConditionExpression: "#PK = :PK3",
            ExpressionAttributeNames: {
              "#PK": "PK",
              "#Type": "Type"
            },
            ExpressionAttributeValues: {
              ":PK3": "PaymentMethod#789",
              ":Type1": "PaymentMethod",
              ":Type2": "PaymentMethodProvider"
            },
            FilterExpression: "(#Type IN (:Type1,:Type2))",
            ConsistentRead: false
          }
        ]
      ]);
      expect(mockSend.mock.calls).toEqual([[{ name: "QueryCommand" }]]);
    });

    it("will set included BelongsTo associations to undefined if it doesn't find any", async () => {
      expect.assertions(3);

      const contactInformation: MockTableEntityTableItem<ContactInformation> = {
        PK: "ContactInformation#123",
        SK: "ContactInformation",
        Id: "123",
        Type: "ContactInformation",
        CustomerId: undefined,
        Email: "test@example.com",
        Phone: "555-555-5555",
        CreatedAt: "2023-09-15T04:26:31.148Z",
        UpdatedAt: "2023-09-15T04:26:31.148Z"
      };

      mockQuery.mockResolvedValueOnce({
        Items: [contactInformation]
      });

      const result = await ContactInformation.findById("123", {
        include: [{ association: "customer" }]
      });

      expect(result).toEqual({
        pk: "ContactInformation#123",
        sk: "ContactInformation",
        id: "123",
        type: "ContactInformation",
        customerId: undefined,
        email: "test@example.com",
        phone: "555-555-5555",
        createdAt: new Date("2023-09-15T04:26:31.148Z"),
        updatedAt: new Date("2023-09-15T04:26:31.148Z"),
        customer: undefined
      });
      expect(mockedQueryCommand.mock.calls).toEqual([
        [
          {
            TableName: "mock-table",
            KeyConditionExpression: "#PK = :PK3",
            ExpressionAttributeNames: {
              "#PK": "PK",
              "#Type": "Type"
            },
            ExpressionAttributeValues: {
              ":PK3": "ContactInformation#123",
              ":Type1": "ContactInformation",
              ":Type2": "Customer"
            },
            FilterExpression: "(#Type IN (:Type1,:Type2))",
            ConsistentRead: false
          }
        ]
      ]);
      expect(mockSend.mock.calls).toEqual([[{ name: "QueryCommand" }]]);
    });

    it("will findById with includes using consistent reads", async () => {
      expect.assertions(7);

      // BelongsTo -  Teacher entities denormalized to Course partition via associations
      const teacher: OtherTableEntityTableItem<Teacher> = {
        myPk: "Course|123",
        mySk: "Teacher",
        id: "004",
        type: "Teacher",
        name: "Teacher-1",
        createdAt: "2023-02-20T08:31:15.148Z",
        updatedAt: "2023-02-21T08:31:15.148Z"
      };

      // Entity being queried for
      const course: OtherTableEntityTableItem<Course> = {
        myPk: "Course|123",
        mySk: "Course",
        id: "123",
        type: "Course",
        name: "Math",
        teacherId: teacher.id,
        createdAt: "2023-01-15T12:12:18.123Z",
        updatedAt: "2023-02-15T08:31:15.148Z"
      };

      // HasAndBelongsToMany -  Student entities denormalized to Course partition via associations
      const students: Array<OtherTableEntityTableItem<Student>> = [
        {
          myPk: "Course|123",
          mySk: "Student|001",
          id: "001",
          type: "Student",
          name: "Student-1",
          createdAt: "2023-01-15T12:12:18.123Z",
          updatedAt: "2023-02-15T08:31:15.148Z"
        },
        {
          myPk: "Course|123",
          mySk: "Student|002",
          id: "002",
          type: "Student",
          name: "Student-2",
          createdAt: "2023-01-16T12:12:18.123Z",
          updatedAt: "2023-02-17T08:31:15.148Z"
        }
      ];

      // HasMany -  Assignment entities denormalized to Course partition via associations
      const assignments: Array<OtherTableEntityTableItem<Assignment>> = [
        {
          myPk: "Course|123",
          mySk: "Assignment|003",
          id: "003",
          type: "Assignment",
          title: "Assignment-1",
          courseId: course.id,
          createdAt: "2023-01-18T12:12:18.123Z",
          updatedAt: "2023-02-19T08:31:15.148Z"
        }
      ];

      mockQuery.mockResolvedValueOnce({
        Items: [course, ...students, ...assignments, teacher]
      });

      const result = await Course.findById("123", {
        consistentRead: true,
        include: [
          { association: "teacher" },
          { association: "assignments" },
          { association: "students" }
        ]
      });

      expect(result).toEqual({
        myPk: "Course|123",
        mySk: "Course",
        id: "123",
        type: "Course",
        name: "Math",
        teacherId: "004",
        createdAt: new Date("2023-01-15T12:12:18.123Z"),
        updatedAt: new Date("2023-02-15T08:31:15.148Z"),
        assignments: [
          {
            myPk: "Course|123",
            mySk: "Assignment|003",
            id: "003",
            type: "Assignment",
            courseId: "123",
            title: "Assignment-1",
            createdAt: new Date("2023-01-18T12:12:18.123Z"),
            updatedAt: new Date("2023-02-19T08:31:15.148Z")
          }
        ],
        students: [
          {
            myPk: "Course|123",
            mySk: "Student|001",
            id: "001",
            type: "Student",
            name: "Student-1",
            createdAt: new Date("2023-01-15T12:12:18.123Z"),
            updatedAt: new Date("2023-02-15T08:31:15.148Z")
          },
          {
            myPk: "Course|123",
            mySk: "Student|002",
            id: "002",
            type: "Student",
            name: "Student-2",
            createdAt: new Date("2023-01-16T12:12:18.123Z"),
            updatedAt: new Date("2023-02-17T08:31:15.148Z")
          }
        ],
        teacher: {
          myPk: "Course|123",
          mySk: "Teacher",
          id: "004",
          type: "Teacher",
          name: "Teacher-1",
          createdAt: new Date("2023-02-20T08:31:15.148Z"),
          updatedAt: new Date("2023-02-21T08:31:15.148Z")
        }
      });
      expect(result).toBeInstanceOf(Course);
      expect(result?.teacher).toBeInstanceOf(Teacher);
      expect(
        result?.assignments.every(
          assignment => assignment instanceof Assignment
        )
      ).toEqual(true);
      expect(
        result?.students.every(student => student instanceof Student)
      ).toEqual(true);
      expect(mockedQueryCommand.mock.calls).toEqual([
        [
          {
            TableName: "other-table",
            KeyConditionExpression: "#myPk = :myPk5",
            ExpressionAttributeNames: {
              "#myPk": "myPk",
              "#type": "type"
            },
            ExpressionAttributeValues: {
              ":myPk5": "Course|123",
              ":type1": "Course",
              ":type2": "Teacher",
              ":type3": "Assignment",
              ":type4": "Student"
            },
            FilterExpression: "(#type IN (:type1,:type2,:type3,:type4))",
            ConsistentRead: true
          }
        ]
      ]);
      expect(mockSend.mock.calls).toEqual([[{ name: "QueryCommand" }]]);
    });

    it("will resolve a child entity with @IdAttribute (shared ID) when included", async () => {
      expect.assertions(5);

      const vendorId = "58217330-f0c1-70d3-3395-0d8bd15ff95e";

      const vendor: MockTableEntityTableItem<Vendor> = {
        PK: `Vendor#${vendorId}`,
        SK: "Vendor",
        Id: vendorId,
        Type: "Vendor",
        Name: "Test Vendor",
        CreatedAt: "2023-09-15T04:26:31.148Z",
        UpdatedAt: "2023-09-15T04:26:31.148Z"
      };

      const discovery: MockTableEntityTableItem<Discovery> = {
        PK: `Vendor#${vendorId}`,
        SK: "Discovery",
        Id: vendorId,
        Type: "Discovery",
        VendorId: vendorId,
        Details: "Some discovery details",
        CreatedAt: "2023-09-16T04:26:31.148Z",
        UpdatedAt: "2023-09-16T04:26:31.148Z"
      };

      mockQuery.mockResolvedValueOnce({
        Items: [vendor, discovery]
      });

      const result = await Vendor.findById(vendorId, {
        include: [{ association: "discovery" }]
      });

      expect(result).toBeInstanceOf(Vendor);
      expect(result?.type).toEqual("Vendor");
      expect(result?.name).toEqual("Test Vendor");
      expect(result?.discovery).toBeInstanceOf(Discovery);
      expect(result?.discovery).toEqual({
        pk: `Vendor#${vendorId}`,
        sk: "Discovery",
        id: vendorId,
        type: "Discovery",
        vendorId,
        details: "Some discovery details",
        createdAt: new Date("2023-09-16T04:26:31.148Z"),
        updatedAt: new Date("2023-09-16T04:26:31.148Z")
      });
    });

    it("will resolve multiple includes where one child shares parent ID via @IdAttribute", async () => {
      expect.assertions(7);

      const vendorId = "58217330-f0c1-70d3-3395-0d8bd15ff95e";

      const vendor: MockTableEntityTableItem<Vendor> = {
        PK: `Vendor#${vendorId}`,
        SK: "Vendor",
        Id: vendorId,
        Type: "Vendor",
        Name: "Test Vendor",
        CreatedAt: "2023-09-15T04:26:31.148Z",
        UpdatedAt: "2023-09-15T04:26:31.148Z"
      };

      const discovery: MockTableEntityTableItem<Discovery> = {
        PK: `Vendor#${vendorId}`,
        SK: "Discovery",
        Id: vendorId,
        Type: "Discovery",
        VendorId: vendorId,
        Details: "Discovery details",
        CreatedAt: "2023-09-16T04:26:31.148Z",
        UpdatedAt: "2023-09-16T04:26:31.148Z"
      };

      const rebates: Array<MockTableEntityTableItem<Rebate>> = [
        {
          PK: `Vendor#${vendorId}`,
          SK: "Rebate#rebate-1",
          Id: "rebate-1",
          Type: "Rebate",
          VendorId: vendorId,
          Amount: 25,
          CreatedAt: "2023-10-01T00:00:00.000Z",
          UpdatedAt: "2023-10-01T00:00:00.000Z"
        }
      ];

      mockQuery.mockResolvedValueOnce({
        Items: [vendor, discovery, ...rebates]
      });

      const result = await Vendor.findById(vendorId, {
        include: [{ association: "discovery" }, { association: "rebates" }]
      });

      expect(result).toBeInstanceOf(Vendor);
      expect(result?.type).toEqual("Vendor");
      expect(result?.discovery).toBeDefined();
      expect(result?.discovery).toBeInstanceOf(Discovery);
      expect(result?.discovery?.details).toEqual("Discovery details");
      expect(result?.rebates).toHaveLength(1);
      expect(result?.rebates[0]).toBeInstanceOf(Rebate);
    });

    it("will serialize object attributes on included related entities", async () => {
      expect.assertions(4);

      const warehouse: MockTableEntityTableItem<Warehouse> = {
        PK: "Warehouse#100",
        SK: "Warehouse",
        Id: "100",
        Type: "Warehouse",
        Name: "Main Warehouse",
        Location: { city: "Portland", state: "OR" },
        CreatedAt: "2023-01-10T10:00:00.000Z",
        UpdatedAt: "2023-01-11T10:00:00.000Z"
      };

      const shipments: Array<MockTableEntityTableItem<Shipment>> = [
        {
          PK: warehouse.PK,
          SK: "Shipment#201",
          Id: "201",
          Type: "Shipment",
          Destination: "Seattle",
          Dimensions: { weight: 50, unit: "kg" },
          WarehouseId: warehouse.Id,
          CreatedAt: "2023-02-01T12:00:00.000Z",
          UpdatedAt: "2023-02-02T12:00:00.000Z"
        },
        {
          PK: warehouse.PK,
          SK: "Shipment#202",
          Id: "202",
          Type: "Shipment",
          Destination: "San Francisco",
          Dimensions: { weight: 25, unit: "lbs" },
          WarehouseId: warehouse.Id,
          CreatedAt: "2023-02-03T12:00:00.000Z",
          UpdatedAt: "2023-02-04T12:00:00.000Z"
        }
      ];

      mockQuery.mockResolvedValueOnce({
        Items: [warehouse, ...shipments]
      });

      const result = await Warehouse.findById("100", {
        include: [{ association: "shipments" }]
      });

      expect(result).toBeInstanceOf(Warehouse);
      expect(result?.location).toEqual({ city: "Portland", state: "OR" });
      expect(
        result?.shipments.every(shipment => shipment instanceof Shipment)
      ).toEqual(true);
      expect(result?.shipments).toEqual([
        {
          pk: "Warehouse#100",
          sk: "Shipment#201",
          id: "201",
          type: "Shipment",
          destination: "Seattle",
          dimensions: { weight: 50, unit: "kg" },
          warehouseId: "100",
          createdAt: new Date("2023-02-01T12:00:00.000Z"),
          updatedAt: new Date("2023-02-02T12:00:00.000Z")
        },
        {
          pk: "Warehouse#100",
          sk: "Shipment#202",
          id: "202",
          type: "Shipment",
          destination: "San Francisco",
          dimensions: { weight: 25, unit: "lbs" },
          warehouseId: "100",
          createdAt: new Date("2023-02-03T12:00:00.000Z"),
          updatedAt: new Date("2023-02-04T12:00:00.000Z")
        }
      ]);
    });
  });

  describe("polymorphic foreign keys", () => {
    const at = "2024-01-01T00:00:00.000Z";
    const photoItem = (
      keys: { PK: string; SK: string },
      ownerId: string,
      ownerType: string
    ) => ({
      ...keys,
      id: "1",
      type: "Photo",
      OwnerId: ownerId,
      OwnerType: ownerType,
      Url: "a.png",
      createdAt: at,
      updatedAt: at
    });
    const photoEntity = (
      keys: { pk: string; sk: string },
      ownerId: string,
      ownerType: string
    ) => ({
      ...keys,
      id: "1",
      type: "Photo",
      ownerId,
      ownerType,
      url: "a.png",
      createdAt: new Date(at),
      updatedAt: new Date(at)
    });
    const includeQuery = (pk: string, types: string[]) => [
      {
        TableName: "gallery-table",
        KeyConditionExpression: `#PK = :PK${types.length + 1}`,
        FilterExpression: `(#type IN (${types.map((_, i) => `:type${i + 1}`).join(",")}))`,
        ExpressionAttributeNames: { "#PK": "PK", "#type": "type" },
        ExpressionAttributeValues: {
          [`:PK${types.length + 1}`]: pk,
          ...Object.fromEntries(types.map((t, i) => [`:type${i + 1}`, t]))
        },
        ConsistentRead: false
      }
    ];

    it("returns the foreign key and its type field", async () => {
      expect.assertions(3);

      mockGet.mockResolvedValueOnce({
        Item: photoItem({ PK: "Photo#1", SK: "Photo" }, "s1", "Showroom")
      });

      const photo = await Photo.findById("1");

      expect(photo).toBeInstanceOf(Photo);
      expect(photo).toEqual(
        photoEntity({ pk: "Photo#1", sk: "Photo" }, "s1", "Showroom")
      );
      expect(mockedGetCommand.mock.calls).toEqual([
        [
          {
            TableName: "gallery-table",
            Key: { PK: "Photo#1", SK: "Photo" },
            ConsistentRead: false
          }
        ]
      ]);
    });

    it.each([
      ["Showroom", "s1", { Name: "N" }, { name: "N" }, () => Showroom],
      ["Product", "p1", { Title: "T" }, { title: "T" }, () => Product]
    ] as const)(
      "includes the parent its type names (%s) as that parent's class",
      async (type, id, stored, attributes, ParentClass) => {
        expect.assertions(3);

        mockQuery.mockResolvedValueOnce({
          Items: [
            photoItem({ PK: "Photo#1", SK: "Photo" }, id, type),
            {
              PK: "Photo#1",
              SK: type,
              id,
              type,
              ...stored,
              createdAt: at,
              updatedAt: at
            }
          ]
        });

        const photo = await Photo.findById("1", {
          include: [{ association: "owner" }]
        });

        expect(photo?.owner).toBeInstanceOf(ParentClass());
        expect(photo).toEqual({
          ...photoEntity({ pk: "Photo#1", sk: "Photo" }, id, type),
          owner: {
            pk: "Photo#1",
            sk: type,
            id,
            type,
            ...attributes,
            createdAt: new Date(at),
            updatedAt: new Date(at)
          }
        });
        // Either target's copy may be in the partition, so both are asked for
        expect(mockedQueryCommand.mock.calls).toEqual([
          includeQuery("Photo#1", ["Photo", "Product", "Showroom"])
        ]);
      }
    );

    it("includes a HasOne parent's polymorphic child as for any child", async () => {
      expect.assertions(2);

      mockQuery.mockResolvedValueOnce({
        Items: [
          {
            PK: "Showroom#s1",
            SK: "Showroom",
            id: "s1",
            type: "Showroom",
            Name: "N",
            createdAt: at,
            updatedAt: at
          },
          photoItem({ PK: "Showroom#s1", SK: "Photo" }, "s1", "Showroom")
        ]
      });

      const showroom = await Showroom.findById("s1", {
        include: [{ association: "coverPhoto" }]
      });

      expect(showroom).toEqual({
        pk: "Showroom#s1",
        sk: "Showroom",
        id: "s1",
        type: "Showroom",
        name: "N",
        createdAt: new Date(at),
        updatedAt: new Date(at),
        coverPhoto: photoEntity(
          { pk: "Showroom#s1", sk: "Photo" },
          "s1",
          "Showroom"
        )
      });
      expect(mockedQueryCommand.mock.calls).toEqual([
        includeQuery("Showroom#s1", ["Showroom", "Photo"])
      ]);
    });

    it("includes a HasMany parent's and a uniDirectional parent's polymorphic children as for any children", async () => {
      expect.assertions(2);

      mockQuery.mockResolvedValueOnce({
        Items: [
          {
            PK: "Product#p1",
            SK: "Product",
            id: "p1",
            type: "Product",
            Title: "T",
            createdAt: at,
            updatedAt: at
          },
          photoItem({ PK: "Product#p1", SK: "Photo#1" }, "p1", "Product"),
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

      const product = await Product.findById("p1", {
        include: [{ association: "photos" }, { association: "swatches" }]
      });

      expect(product).toEqual({
        pk: "Product#p1",
        sk: "Product",
        id: "p1",
        type: "Product",
        title: "T",
        createdAt: new Date(at),
        updatedAt: new Date(at),
        photos: [
          photoEntity({ pk: "Product#p1", sk: "Photo#1" }, "p1", "Product")
        ],
        swatches: [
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
        ]
      });
      expect(mockedQueryCommand.mock.calls).toEqual([
        includeQuery("Product#p1", ["Product", "Photo", "Swatch"])
      ]);
    });
  });

  describe("types", () => {
    describe("polymorphic foreign keys", () => {
      it("types the type field as the targets' type names", async () => {
        mockGet.mockResolvedValueOnce({});
        const photo = await Photo.findById("1");

        if (photo !== undefined) {
          // @ts-expect-no-error: the type field reads as the target type names
          const name: "Product" | "Showroom" = photo.ownerType;
          // @ts-expect-error: the type field is never a non-target name
          const other: "Order" = photo.ownerType;
          Logger.log(name, other);
        }
      });

      it("types an included polymorphic parent as the union of its targets, narrowed on its type", async () => {
        mockQuery.mockResolvedValueOnce({ Items: [] });
        const photo = await Photo.findById("1", {
          include: [{ association: "owner" }]
        });

        if (photo !== undefined) {
          const { owner } = photo;

          if (photo.owner.type === "Showroom") {
            // @ts-expect-no-error: narrowed to Showroom
            Logger.log(photo.owner.name);
            // @ts-expect-error: title is a Product attribute
            Logger.log(photo.owner.title);
          } else {
            // @ts-expect-no-error: narrowed to Product
            Logger.log(photo.owner.title);
          }

          // @ts-expect-error: relationships of the included parent are not included
          Logger.log(owner.photos);
          // @ts-expect-error: nor are a Showroom's
          Logger.log(owner.coverPhoto);
        }
      });

      it("types a nullable polymorphic parent as optional", async () => {
        mockQuery.mockResolvedValueOnce({ Items: [] });
        const poster = await Poster.findById("1", {
          include: [{ association: "placement" }]
        });

        if (poster !== undefined) {
          // @ts-expect-error: the parent may be absent
          Logger.log(poster.placement.type);
          // @ts-expect-no-error: the parent narrows once checked
          Logger.log(poster.placement?.type);
          // @ts-expect-no-error: the type field may be absent too
          const name: "Product" | "Showroom" | undefined = poster.placementType;
          Logger.log(name);
        }
      });

      it("does not include the parent unless asked", async () => {
        mockGet.mockResolvedValueOnce({});
        const photo = await Photo.findById("1");

        if (photo !== undefined) {
          // @ts-expect-error: 'owner' was not included
          Logger.log(photo.owner);
        }
      });
    });

    describe("findById without includes", () => {
      beforeEach(() => {
        mockGet.mockResolvedValueOnce({});
      });

      it("will allow id id with no options", async () => {
        // @ts-expect-no-error: Second parameter 'options' is optional
        await PaymentMethod.findById("789");
      });

      it("will only infer attribute types and not included relationships", async () => {
        const result = await PaymentMethod.findById("789");

        if (result !== undefined) {
          // @ts-expect-no-error: Attributes are allowed
          Logger.log(result.id);

          // @ts-expect-no-error: Attributes are allowed
          Logger.log(result.lastFour);

          // @ts-expect-error: Relationship properties are not allowed
          Logger.log(result.customer);

          // @ts-expect-error: Relationship properties are not allowed
          Logger.log(result.orders);

          // @ts-expect-error: Relationship properties are not allowed
          Logger.log(result.paymentMethodProvider);
        }
      });

      it("results have entity functions", async () => {
        const result = await PaymentMethod.findById("789");

        if (result !== undefined) {
          // @ts-expect-no-error: Functions are allowed
          Logger.log(result.update);
        }
      });

      it("will accept consistentRead as a boolean true", async () => {
        // @ts-expect-no-error: consistentRead can be true
        await PaymentMethod.findById("789", { consistentRead: true });
      });

      it("will accept consistentRead as a boolean false", async () => {
        // @ts-expect-no-error: consistentRead can be false
        await PaymentMethod.findById("789", { consistentRead: false });
      });

      it("will not consistentRead as a non-boolean", async () => {
        // @ts-expect-error: consistentRead must be a boolean
        await PaymentMethod.findById("789", { consistentRead: "not-boolean" });
      });

      it("return value includes objectAttribute with correct nested types", async () => {
        const result = await MyClassWithAllAttributeTypes.findById("123");

        if (result !== undefined) {
          // @ts-expect-no-error: objectAttribute is accessible on return value
          Logger.log(result.objectAttribute);

          // @ts-expect-no-error: nested string field is accessible
          Logger.log(result.objectAttribute.name);

          // @ts-expect-no-error: nested string field is accessible
          Logger.log(result.objectAttribute.email);

          // @ts-expect-no-error: nested array field is accessible
          Logger.log(result.objectAttribute.tags);

          // @ts-expect-no-error: array item is a string
          Logger.log(result.objectAttribute.tags[0]);
        }
      });

      it("return value objectAttribute fields have correct types (rejects wrong type assignments)", async () => {
        const result = await MyClassWithAllAttributeTypes.findById("123");

        if (result !== undefined) {
          // @ts-expect-error: name is string, not number
          const nameAsNum: number = result.objectAttribute.name;
          Logger.log(nameAsNum);

          // @ts-expect-error: tags is string[], not number[]
          const tagsAsNums: number[] = result.objectAttribute.tags;
          Logger.log(tagsAsNums);

          // @ts-expect-error: nonExistent is not in the schema
          Logger.log(result.objectAttribute.nonExistent);
        }
      });

      it("return value addressAttribute is directly accessible (non-nullable)", async () => {
        const result = await MyClassWithAllAttributeTypes.findById("123");

        if (result !== undefined) {
          // @ts-expect-no-error: addressAttribute is non-nullable, direct access is valid
          Logger.log(result.addressAttribute.city);
        }
      });

      it("return value addressAttribute is accessible and has correct nested types", async () => {
        const result = await MyClassWithAllAttributeTypes.findById("123");

        if (result !== undefined) {
          // @ts-expect-no-error: direct access on non-nullable attribute
          Logger.log(result.addressAttribute.street);

          // @ts-expect-no-error: nested string field
          Logger.log(result.addressAttribute.city);

          // @ts-expect-no-error: nested nullable field can be number or undefined
          Logger.log(result.addressAttribute.zip);

          // @ts-expect-no-error: nested object field
          Logger.log(result.addressAttribute.geo.lat);

          // @ts-expect-no-error: nested object field
          Logger.log(result.addressAttribute.geo.lng);

          // @ts-expect-no-error: nested array field
          Logger.log(result.addressAttribute.scores);

          // @ts-expect-no-error: array item is a number
          Logger.log(result.addressAttribute.scores[0]);
        }
      });

      it("return value addressAttribute nested fields have correct types (rejects wrong assignments)", async () => {
        const result = await MyClassWithAllAttributeTypes.findById("123");

        if (result !== undefined) {
          // @ts-expect-error: city is string, not number
          const cityAsNum: number = result.addressAttribute.city;
          Logger.log(cityAsNum);

          // @ts-expect-error: geo.lat is number, not string
          const latAsStr: string = result.addressAttribute.geo.lat;
          Logger.log(latAsStr);

          // @ts-expect-error: scores is number[], not string[]
          const scoresAsStrs: string[] = result.addressAttribute.scores;
          Logger.log(scoresAsStrs);

          // @ts-expect-error: nonExistent is not in the schema
          Logger.log(result.addressAttribute.nonExistent);
        }
      });

      it("return value objectAttribute enum field is typed as union of values", async () => {
        const result = await MyClassWithAllAttributeTypes.findById("123");

        if (result !== undefined) {
          // @ts-expect-no-error: status is "active" | "inactive"
          const status: "active" | "inactive" = result.objectAttribute.status;
          Logger.log(status);

          // @ts-expect-error: status is "active" | "inactive", not number
          const statusAsNum: number = result.objectAttribute.status;
          Logger.log(statusAsNum);
        }
      });

      it("return value nested objectAttribute enum field is typed correctly", async () => {
        const result = await MyClassWithAllAttributeTypes.findById("123");

        if (result !== undefined) {
          // @ts-expect-no-error: accuracy is "precise" | "approximate"
          const acc: "precise" | "approximate" =
            result.addressAttribute.geo.accuracy;
          Logger.log(acc);

          // @ts-expect-error: accuracy is "precise" | "approximate", not number
          const accAsNum: number = result.addressAttribute.geo.accuracy;
          Logger.log(accAsNum);
        }
      });

      it("return value nullable enum field supports null and undefined", async () => {
        const result = await MyClassWithAllAttributeTypes.findById("123");

        // @ts-expect-no-error: nullable enum field can be accessed with optional chaining
        Logger.log(result?.addressAttribute.category);

        if (result !== undefined) {
          // @ts-expect-no-error: category is "home" | "work" | "other" | undefined
          const cat: "home" | "work" | "other" | undefined =
            result.addressAttribute.category;
          Logger.log(cat);
        }
      });

      it("return value date field on objectAttribute is typed as Date", async () => {
        const result = await MyClassWithAllAttributeTypes.findById("123");

        if (result !== undefined) {
          // @ts-expect-no-error: createdDate is Date
          const d: Date = result.objectAttribute.createdDate;
          Logger.log(d);

          // @ts-expect-error: createdDate is Date, not string
          const dStr: string = result.objectAttribute.createdDate;
          Logger.log(dStr);
        }
      });

      it("return value nullable date field supports null and undefined", async () => {
        const result = await MyClassWithAllAttributeTypes.findById("123");

        if (result !== undefined) {
          // @ts-expect-no-error: deletedAt is Date | undefined
          const d: Date | undefined = result.objectAttribute.deletedAt;
          Logger.log(d);
        }
      });
    });

    describe("findById with includes", () => {
      beforeEach(() => {
        mockQuery.mockResolvedValueOnce({ Items: [] });
      });

      it("results have entity functions", async () => {
        const result = await Customer.findById("123", {
          include: [{ association: "contactInformation" }]
        });

        if (result !== undefined) {
          // @ts-expect-no-error: Functions are allowed
          Logger.log(result.update);
        }
      });

      it("will accept consistentRead as a boolean true", async () => {
        // @ts-expect-no-error: consistentRead can be true
        await Customer.findById("123", {
          consistentRead: true,
          include: [{ association: "contactInformation" }]
        });
      });

      it("will accept consistentRead as a boolean false", async () => {
        // @ts-expect-no-error: consistentRead can be false
        await Customer.findById("123", {
          consistentRead: false,
          include: [{ association: "contactInformation" }]
        });
      });

      it("will not consistentRead as a non-boolean", async () => {
        // @ts-expect-error: consistentRead must be a boolean
        await Customer.findById("123", {
          consistentRead: "non-boolean",
          include: [{ association: "contactInformation" }]
        });
      });
    });

    describe("operation results", () => {
      it("HasOne - when including an optional property, the returned type is optional", async () => {
        expect.assertions(1);

        mockQuery.mockResolvedValueOnce({ Items: [] });

        const result = await Customer.findById("123", {
          include: [{ association: "contactInformation" }]
        });

        try {
          // @ts-expect-error ContactInformation could be undefined
          // eslint-disable-next-line @typescript-eslint/no-unused-expressions
          result.contactInformation.id;
        } catch (_e) {
          expect(true).toEqual(true);
        }
      });
    });

    it("will allow options with include options that are associations/relationships defined on the model", async () => {
      mockQuery.mockResolvedValueOnce({ Items: [] });

      await PaymentMethod.findById("789", {
        include: [
          // @ts-expect-no-error: Can include BelongsTo relationships which are defined on the model
          { association: "customer" },
          // @ts-expect-no-error: Can include HasOne relationships which are defined on the model
          { association: "paymentMethodProvider" },
          // @ts-expect-no-error: Can include HasMAny relationships which are defined on the model
          { association: "orders" }
        ]
      });
    });

    it("will not allow include options with attributes that do not exist on the entity", async () => {
      mockQuery.mockResolvedValueOnce({ Items: [] });

      // @ts-expect-error: Cannot include association using a key not defined on the model
      await PaymentMethod.findById("789", {
        include: [{ association: "nonExistent" }]
      });
    });

    it("(BelongsTo HasMany) - results of a findById with include will not allow any types which were not included in the query", async () => {
      mockQuery.mockResolvedValueOnce({ Items: [] });

      const paymentMethod = await PaymentMethod.findById("789", {
        include: [{ association: "customer" }]
      });

      if (paymentMethod !== undefined) {
        // @ts-expect-no-error: Entity Attributes are allowed
        Logger.log(paymentMethod.pk);
        // @ts-expect-no-error: Entity Attributes are allowed
        Logger.log(paymentMethod.sk);
        // @ts-expect-no-error: Entity Attributes are allowed
        Logger.log(paymentMethod.id);
        // @ts-expect-no-error: Entity Attributes are allowed
        Logger.log(paymentMethod.lastFour);
        // @ts-expect-no-error: Entity Attributes are allowed
        Logger.log(paymentMethod.customerId);
        // @ts-expect-no-error: Entity Attributes are allowed
        Logger.log(paymentMethod.updatedAt);
        // @ts-expect-no-error: Included associations are allowed
        Logger.log(paymentMethod.customer);
        // @ts-expect-error: Not included associations are not allowed
        Logger.log(paymentMethod.orders);
        // @ts-expect-error: Not included associations are not allowed
        Logger.log(paymentMethod.paymentMethodProvider);
      }
    });

    it("(BelongsTo) - when relationship is required included single association is typed as related entity attributes, not parent", async () => {
      mockQuery.mockResolvedValueOnce({ Items: [] });

      const paymentMethod = await PaymentMethod.findById("789", {
        include: [{ association: "customer" }]
      });

      if (paymentMethod !== undefined) {
        // @ts-expect-no-error: Included BelongsTo has related entity (Customer) attributes
        Logger.log(paymentMethod.customer.name);
        // @ts-expect-no-error: Included BelongsTo has instance methods
        Logger.log(paymentMethod.customer.update);
        // @ts-expect-error: Included BelongsTo does not have parent (PaymentMethod) attributes
        Logger.log(paymentMethod.customer.lastFour);
        // @ts-expect-error: Included BelongsTo does not include relationship attributes
        Logger.log(paymentMethod.customer.orders);
      }
    });

    it("(BelongsTo) - when relationship is optional included single association is typed as related entity attributes, not parent", async () => {
      mockQuery.mockResolvedValueOnce({ Items: [] });

      const user = await User.findById("789", {
        include: [{ association: "org" }]
      });

      if (user !== undefined) {
        // @ts-expect-no-error: Included BelongsTo has related entity attributes
        Logger.log(user.org?.name);
        // @ts-expect-no-error: Included BelongsTo has instance methods
        Logger.log(user.org?.update);
        // @ts-expect-error: Included BelongsTo does not have parent attributes
        Logger.log(user.org?.email);
        // @ts-expect-error: Included BelongsTo does not include relationship attributes
        Logger.log(user.org?.employees);
      }
    });

    it("(BelongsTo HasOne) - results of a findById with include will not allow any types which were not included in the query", async () => {
      mockQuery.mockResolvedValueOnce({ Items: [] });

      const paymentMethod = await PaymentMethodProvider.findById("789", {
        include: [{ association: "paymentMethod" }]
      });

      if (paymentMethod !== undefined) {
        // @ts-expect-no-error: Entity Attributes are allowed
        Logger.log(paymentMethod.pk);
        // @ts-expect-no-error: Entity Attributes are allowed
        Logger.log(paymentMethod.sk);
        // @ts-expect-no-error: Entity Attributes are allowed
        Logger.log(paymentMethod.id);
        // @ts-expect-no-error: Entity Attributes are allowed
        Logger.log(paymentMethod.name);
        // @ts-expect-no-error: Entity Attributes are allowed
        Logger.log(paymentMethod.paymentMethodId);
        // @ts-expect-no-error: Entity Attributes are allowed
        Logger.log(paymentMethod.updatedAt);
        // @ts-expect-no-error: Included associations are allowed
        Logger.log(paymentMethod.paymentMethod);
      }
    });

    it("(HasOne) - results of a findById with include will not allow any types which were not included in the query", async () => {
      mockQuery.mockResolvedValueOnce({ Items: [] });

      const paymentMethod = await PaymentMethod.findById("789", {
        include: [{ association: "paymentMethodProvider" }]
      });

      if (paymentMethod !== undefined) {
        // @ts-expect-no-error: Entity Attributes are allowed
        Logger.log(paymentMethod.pk);
        // @ts-expect-no-error: Entity Attributes are allowed
        Logger.log(paymentMethod.sk);
        // @ts-expect-no-error: Entity Attributes are allowed
        Logger.log(paymentMethod.id);
        // @ts-expect-no-error: Entity Attributes are allowed
        Logger.log(paymentMethod.lastFour);
        // @ts-expect-no-error: Entity Attributes are allowed
        Logger.log(paymentMethod.customerId);
        // @ts-expect-no-error: Entity Attributes are allowed
        Logger.log(paymentMethod.updatedAt);
        // @ts-expect-error: Not included associations are not allowed
        Logger.log(paymentMethod.customer);
        // @ts-expect-error: Not included associations are not allowed
        Logger.log(paymentMethod.orders);
        // @ts-expect-no-error: Included associations are allowed
        Logger.log(paymentMethod.paymentMethodProvider);
      }
    });

    it("(HasOne) - when relationship is required included single association is typed as related entity attributes, not parent", async () => {
      mockQuery.mockResolvedValueOnce({ Items: [] });

      const paymentMethod = await PaymentMethod.findById("789", {
        include: [{ association: "paymentMethodProvider" }]
      });

      if (paymentMethod !== undefined) {
        // @ts-expect-no-error: Included HasOne has related entity (PaymentMethodProvider) attributes
        Logger.log(paymentMethod.paymentMethodProvider.name);
        // @ts-expect-no-error: Included HasOne has instance methods
        Logger.log(paymentMethod.paymentMethodProvider.update);
        // @ts-expect-error: Included HasOne does not have parent (PaymentMethod) attributes
        Logger.log(paymentMethod.paymentMethodProvider.lastFour);
        // @ts-expect-error: Included HasOne does not have relationship attributes
        Logger.log(paymentMethod.paymentMethodProvider.paymentMethod);
      }
    });

    it("(HasOne) - when relationship is optional included single association is typed as related entity attributes, not parent", async () => {
      mockQuery.mockResolvedValueOnce({ Items: [] });

      const desk = await Desk.findById("789", {
        include: [{ association: "user" }]
      });

      if (desk !== undefined) {
        // @ts-expect-no-error: Included HasOne has related entity attributes
        Logger.log(desk.user?.email);
        // @ts-expect-no-error: Included HasOne has instance methods
        Logger.log(desk.user?.update);
        // @ts-expect-error: Included HasOne does not have parent attributes
        Logger.log(desk.user?.num);
        // @ts-expect-error: Included HasOne does not have relationship attributes
        Logger.log(desk.user?.org);
      }
    });

    it("(HasMany) - results of a findById with include will not allow any types which were not included in the query", async () => {
      mockQuery.mockResolvedValueOnce({ Items: [] });

      const paymentMethod = await PaymentMethod.findById("789", {
        include: [{ association: "orders" }]
      });

      if (paymentMethod !== undefined) {
        // @ts-expect-no-error: Entity Attributes are allowed
        Logger.log(paymentMethod.pk);
        // @ts-expect-no-error: Entity Attributes are allowed
        Logger.log(paymentMethod.sk);
        // @ts-expect-no-error: Entity Attributes are allowed
        Logger.log(paymentMethod.id);
        // @ts-expect-no-error: Entity Attributes are allowed
        Logger.log(paymentMethod.lastFour);
        // @ts-expect-no-error: Entity Attributes are allowed
        Logger.log(paymentMethod.customerId);
        // @ts-expect-no-error: Entity Attributes are allowed
        Logger.log(paymentMethod.updatedAt);
        // @ts-expect-error: Not included associations are not allowed
        Logger.log(paymentMethod.customer);
        // @ts-expect-no-error: Included associations are allowed
        Logger.log(paymentMethod.orders);
        // @ts-expect-error: Not included associations are not allowed
        Logger.log(paymentMethod.paymentMethodProvider);
      }
    });

    it("(HasAndBelongsToMany) - results of a findById with include will not allow any types which were not included in the query", async () => {
      mockQuery.mockResolvedValueOnce({ Items: [] });

      const book = await Book.findById("789", {
        include: [{ association: "authors" }]
      });

      if (book !== undefined) {
        // @ts-expect-no-error: Entity Attributes are allowed
        Logger.log(book.pk);
        // @ts-expect-no-error: Entity Attributes are allowed
        Logger.log(book.sk);
        // @ts-expect-no-error: Entity Attributes are allowed
        Logger.log(book.id);
        // @ts-expect-no-error: Entity Attributes are allowed
        Logger.log(book.type);
        // @ts-expect-no-error: Entity Attributes are allowed
        Logger.log(book.name);
        // @ts-expect-no-error: Entity Attributes are allowed
        Logger.log(book.numPages);
        // @ts-expect-no-error: Entity Attributes are allowed
        Logger.log(book.ownerId);
        // @ts-expect-no-error: Entity Attributes are allowed
        Logger.log(book.createdAt);
        // @ts-expect-no-error: Entity Attributes are allowed
        Logger.log(book.updatedAt);
        // @ts-expect-error: Not included associations are not allowed
        Logger.log(book.customer);
        // @ts-expect-no-error: Included associations are allowed
        Logger.log(book.authors);
        // @ts-expect-error: Not included associations are not allowed
        Logger.log(book.owner);
      }
    });

    it("(BelongsTo) - included relationships should not include any of their associations", async () => {
      mockQuery.mockResolvedValueOnce({ Items: [] });

      const paymentMethod = await PaymentMethod.findById("789", {
        include: [{ association: "customer" }]
      });

      if (paymentMethod !== undefined) {
        // @ts-expect-error: Included relationships should not include associations
        Logger.log(paymentMethod.customer?.orders);
        // @ts-expect-no-error: Entity attributes should include entity attributes
        Logger.log(paymentMethod.customer?.id);
      }
    });

    it("(HasMany) - included relationships should not include any of their associations", async () => {
      mockQuery.mockResolvedValueOnce({ Items: [] });

      const paymentMethod = await PaymentMethod.findById("789", {
        include: [{ association: "orders" }]
      });

      if (paymentMethod !== undefined && paymentMethod.orders?.length > 0) {
        // @ts-expect-error: Included relationships should not include associations
        Logger.log(paymentMethod.orders[0].customer);
        // @ts-expect-no-error: Entity attributes should include entity attributes
        Logger.log(paymentMethod.orders[0].id);
      }
    });

    it("(HasAndBelongsToMany) - included relationships should not include any of their associations", async () => {
      mockQuery.mockResolvedValueOnce({ Items: [] });

      const book = await Book.findById("789", {
        include: [{ association: "authors" }]
      });

      if (book !== undefined && book.authors?.length > 0) {
        // @ts-expect-error: Included relationships should not include associations
        Logger.log(book.authors[0].books);
        // @ts-expect-no-error: Entity attributes should include entity attributes
        Logger.log(book.authors[0].id);
      }
    });

    it("BelongsTo includes from NullableForeignKeys might be undefined", async () => {
      mockQuery.mockResolvedValueOnce({ Items: [] });

      const pet = await Pet.findById("789", {
        include: [{ association: "owner" }]
      });

      if (pet !== undefined) {
        // @ts-expect-error: BelongsTo includes from NullableForeignKeys might be undefined
        Logger.log(pet.owner.id);
      }
    });

    it("BelongsTo includes from (non-nullable) ForeignKeys will not be undefined", async () => {
      mockQuery.mockResolvedValueOnce({ Items: [] });

      const address = await Address.findById("123", {
        include: [{ association: "home" }]
      });

      if (address !== undefined) {
        // @ts-expect-no-error: BelongsTo includes from (non-nullable) ForeignKeys will not be undefined
        Logger.log(address.home.id);
      }
    });

    it("included HasMany relationships will be an array", async () => {
      mockQuery.mockResolvedValueOnce({ Items: [] });

      const phoneBook = await PhoneBook.findById("123", {
        include: [{ association: "addresses" }]
      });

      if (phoneBook !== undefined) {
        // @ts-expect-no-error: included HasMany relationships will be an array
        Logger.log(phoneBook.addresses.length);

        // @ts-expect-error: included HasMany relationships do not have attributes of the parent class instance
        Logger.log(phoneBook.addresses.some(address => address.edition));

        // @ts-expect-no-error: included HasMany relationships only have attributes of the included relationship entity class instance
        Logger.log(phoneBook.addresses.some(address => address.homeId));
      }
    });
  });

  describe("discriminated union attributes", () => {
    it("deserializes discriminated union fields with date conversion on findById", async () => {
      expect.assertions(3);

      mockGet.mockResolvedValueOnce({
        Item: {
          PK: "DiscriminatedUnionEntity#du-find-1",
          SK: "DiscriminatedUnionEntity",
          Id: "du-find-1",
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
            note: "test payment"
          },
          NullableUnion: {
            preference: {
              channel: "sms",
              phoneNumber: "+1234567890"
            }
          }
        }
      });

      const result = await DiscriminatedUnionEntity.findById("du-find-1");

      expect(result).toBeInstanceOf(DiscriminatedUnionEntity);
      expect(result?.payment).toEqual({
        method: {
          type: "creditCard",
          cardNumber: "4111",
          expiry: "12/25",
          expiryDate: new Date("2024-06-15T12:00:00.000Z")
        },
        amount: 99.99,
        note: "test payment"
      });
      expect(result?.nullableUnion).toEqual({
        preference: {
          channel: "sms",
          phoneNumber: "+1234567890"
        }
      });
    });

    it("supports type narrowing on findById result", async () => {
      mockGet.mockResolvedValueOnce({
        Item: {
          PK: "DiscriminatedUnionEntity#du-find-2",
          SK: "DiscriminatedUnionEntity",
          Id: "du-find-2",
          Type: "DiscriminatedUnionEntity",
          CreatedAt: "2023-10-16T03:31:35.918Z",
          UpdatedAt: "2023-10-16T03:31:35.918Z",
          Payment: {
            method: {
              type: "bankTransfer",
              bankName: "Chase",
              accountNumber: "123456",
              routingNumber: "789012"
            },
            amount: 500
          },
          NullableUnion: {}
        }
      });

      const result = await DiscriminatedUnionEntity.findById("du-find-2");

      if (result !== undefined) {
        if (result.payment.method.type === "bankTransfer") {
          // @ts-expect-no-error: after narrowing, bankName is accessible
          const bank: string = result.payment.method.bankName;
          Logger.log(bank);

          // @ts-expect-error: after narrowing, cardNumber is not accessible
          const cardNumber: string = result.payment.method.cardNumber;
          Logger.log(cardNumber);
        }

        if (result.payment.method.type === "creditCard") {
          // @ts-expect-no-error: after narrowing, cardNumber is accessible
          const card: string = result.payment.method.cardNumber;
          Logger.log(card);

          // @ts-expect-error: after narrowing, bankName is not accessible
          const bank: string = result.payment.method.bankName;
          Logger.log(bank);
        }
      }
    });

    it("deserializes nullable discriminated union with absent preference key", async () => {
      expect.assertions(2);

      mockGet.mockResolvedValueOnce({
        Item: {
          PK: "DiscriminatedUnionEntity#du-find-3",
          SK: "DiscriminatedUnionEntity",
          Id: "du-find-3",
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
      });

      const result = await DiscriminatedUnionEntity.findById("du-find-3");

      expect(result).toBeInstanceOf(DiscriminatedUnionEntity);
      expect(result?.nullableUnion).toEqual({});
    });
  });

  describe("array of discriminated unions", () => {
    it("deserializes array of discriminated union items with date conversion on findById", async () => {
      expect.assertions(3);

      mockGet.mockResolvedValueOnce({
        Item: {
          PK: "ArrayOfUnionsEntity#aou-find-1",
          SK: "ArrayOfUnionsEntity",
          Id: "aou-find-1",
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
                type: "narrative-block",
                body: "Steady day.",
                tone: "neutral"
              },
              {
                type: "date-marker",
                date: "2024-06-15T12:00:00.000Z",
                label: "Start"
              }
            ]
          }
        }
      });

      const result = await ArrayOfUnionsEntity.findById("aou-find-1");

      expect(result).toBeInstanceOf(ArrayOfUnionsEntity);
      expect(result?.dashboard.widgets).toHaveLength(3);
      expect(result?.dashboard).toEqual({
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
            type: "narrative-block",
            body: "Steady day.",
            tone: "neutral"
          },
          {
            type: "date-marker",
            date: new Date("2024-06-15T12:00:00.000Z"),
            label: "Start"
          }
        ]
      });
    });

    it("supports type narrowing on findById result for array union items", async () => {
      mockGet.mockResolvedValueOnce({
        Item: {
          PK: "ArrayOfUnionsEntity#aou-find-2",
          SK: "ArrayOfUnionsEntity",
          Id: "aou-find-2",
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
      });

      const result = await ArrayOfUnionsEntity.findById("aou-find-2");

      if (result !== undefined) {
        const widget = result.dashboard.widgets[0];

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
      }
    });
  });

  describe("entity inheritance", () => {
    it("will find an entity registered through an abstract base class and serialize inherited attributes", async () => {
      expect.assertions(5);

      mockGet.mockResolvedValueOnce({
        Item: {
          PK: "Car#123",
          SK: "Car",
          Id: "123",
          Type: "Car",
          Make: "Toyota",
          Year: 2020,
          Doors: 4,
          UpdatedAt: "2023-09-15T04:26:31.148Z"
        }
      });

      const result = await Car.findById("123");

      expect(result).toBeInstanceOf(Car);
      expect(result).toBeInstanceOf(Vehicle);
      expect(result).toEqual({
        pk: "Car#123",
        sk: "Car",
        id: "123",
        type: "Car",
        make: "Toyota",
        year: 2020,
        doors: 4,
        updatedAt: new Date("2023-09-15T04:26:31.148Z")
      });
      expect(mockedGetCommand.mock.calls).toEqual([
        [
          {
            TableName: "mock-table",
            Key: { PK: "Car#123", SK: "Car" },
            ConsistentRead: false
          }
        ]
      ]);
      expect(mockSend.mock.calls).toEqual([[{ name: "GetCommand" }]]);
    });
  });
});
