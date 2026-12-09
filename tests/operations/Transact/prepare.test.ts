import type { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { ValidationError } from "../../../src/index.js";
import type {
  EntityAttributesInstance,
  EntityAttributesOnly,
  PreparedWrite
} from "../../../src/operations/index.js";
import {
  AuthorBook,
  CompatibleAccessory,
  Customer,
  MockTable,
  Order,
  Photo,
  Poster,
  Student,
  StudentCourse
} from "../../integration/mockModels.js";
import Logger from "../../../src/Logger.js";

const mockSend = vi.fn();

vi.mock("@aws-sdk/lib-dynamodb", () => {
  return {
    DynamoDBDocumentClient: {
      from: vi
        .fn()
        .mockImplementation((): Pick<DynamoDBDocumentClient, "send"> => ({
          send: vi.fn().mockImplementation(async command => {
            mockSend(command);
            return await Promise.resolve({});
          })
        }))
    },
    TransactWriteCommand: vi.fn().mockImplementation(function () {
      return { name: "TransactWriteCommand" };
    }),
    TransactGetCommand: vi.fn().mockImplementation(function () {
      return { name: "TransactGetCommand" };
    }),
    QueryCommand: vi.fn().mockImplementation(function () {
      return { name: "QueryCommand" };
    })
  };
});

const orderAttributes = {
  customerId: "customer-1",
  paymentMethodId: "payment-method-1",
  orderDate: new Date("2026-10-06")
};

const customer = Customer.tableItemToEntity({
  PK: "Customer#customer-1",
  SK: "Customer",
  Id: "customer-1",
  Type: "Customer",
  Name: "Jane Doe",
  Address: "11 Some St",
  CreatedAt: "2026-01-01T00:00:00.000Z",
  UpdatedAt: "2026-01-02T00:00:00.000Z"
});

/**
 * Runs a call made for its types. An ill-typed call also fails validation at
 * run time, which a type test does not exercise
 */
const typesOnly = (call: () => unknown): void => {
  try {
    call();
  } catch {
    Logger.log("Testing types");
  }
};

/**
 * The error a call throws, synchronously or by rejecting
 */
const errorOf = async (call: () => unknown): Promise<unknown> => {
  try {
    await call();
  } catch (error) {
    return error;
  }
  return undefined;
};

describe("prepare", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  describe("preparing a write reads and sends nothing", () => {
    it.each([
      [
        "a static create",
        () =>
          Order.prepare().create(orderAttributes, {
            condition: { customer: { name: "Jane Doe" } }
          })
      ],
      [
        "a static update",
        () =>
          Order.prepare().update(
            "order-1",
            { orderDate: new Date("2026-10-07") },
            { condition: { customer: { name: "Jane Doe" } } }
          )
      ],
      [
        "a delete",
        () =>
          Order.prepare().delete("order-1", {
            condition: { customer: { name: "Jane Doe" } }
          })
      ],
      [
        "an instance update",
        () =>
          customer
            .prepare()
            .update({ name: "Jane Smith" }, { condition: { name: "Jane Doe" } })
      ],
      [
        "a JoinTable create",
        () =>
          CompatibleAccessory.prepare().create(
            { accessoryId: "a1", compatibleAccessoryId: "a2" },
            { condition: { accessoryId: { target: { name: "Mount" } } } }
          )
      ],
      [
        "a JoinTable delete",
        () =>
          CompatibleAccessory.prepare().delete(
            { accessoryId: "a1", compatibleAccessoryId: "a2" },
            { condition: { accessoryId: { target: { name: "Mount" } } } }
          )
      ]
    ])("%s", (_label, prepareWrite) => {
      expect.assertions(2);

      const write = prepareWrite();

      expect(Object.isFrozen(write)).toBe(true);
      expect(mockSend.mock.calls).toEqual([]);
    });
  });

  it.each([
    ["an entity class", () => Order.prepare()],
    ["an entity instance", () => customer.prepare()],
    ["a JoinTable class", () => AuthorBook.prepare()]
  ])("returns frozen prepared writes for %s", (_label, prepareWrites) => {
    expect.assertions(1);

    expect(Object.isFrozen(prepareWrites())).toBe(true);
  });

  describe("validating attributes when the write is prepared", () => {
    it.each([
      [
        "a static create",
        () =>
          // @ts-expect-error: orderDate is a Date; this exercises the runtime backstop
          Order.prepare().create({ ...orderAttributes, orderDate: "today" }),
        async () =>
          // @ts-expect-error: orderDate is a Date; this exercises the runtime backstop
          await Order.create({ ...orderAttributes, orderDate: "today" })
      ],
      [
        "a static update",
        () =>
          // @ts-expect-error: name is a string; this exercises the runtime backstop
          Customer.prepare().update("customer-1", { name: 1 }),
        async () =>
          // @ts-expect-error: name is a string; this exercises the runtime backstop
          await Customer.update("customer-1", { name: 1 })
      ],
      [
        "an instance update",
        () =>
          // @ts-expect-error: name is a string; this exercises the runtime backstop
          customer.prepare().update({ name: 1 }),
        async () =>
          // @ts-expect-error: name is a string; this exercises the runtime backstop
          await customer.update({ name: 1 })
      ]
    ])(
      "throws the write's ValidationError from %s, before anything is sent",
      async (_label, prepareWrite, callWrite) => {
        expect.assertions(4);

        const prepared = await errorOf(prepareWrite);
        const standalone = await errorOf(callWrite);

        expect(prepared).toBeInstanceOf(ValidationError);
        expect(prepared).toEqual(new ValidationError("Validation errors"));
        expect(prepared).toEqual(standalone);
        expect(mockSend.mock.calls).toEqual([]);
      }
    );

    it.each([
      [
        "a create",
        () =>
          // @ts-expect-error: the type field is missing; this exercises the runtime backstop
          Poster.prepare().create({ caption: "Sale", placementId: "s1" })
      ],
      [
        "an update",
        () =>
          // @ts-expect-error: the type field is missing; this exercises the runtime backstop
          Poster.prepare().update("po1", { placementId: "s1" })
      ]
    ])(
      "throws from %s whose polymorphic foreign key is not written with its type field",
      (_label, prepareWrite) => {
        expect.assertions(2);

        expect(prepareWrite).toThrow(
          new ValidationError(
            "Poster.placementId and Poster.placementType identify the parent together: set both, clear both, or leave both out"
          )
        );
        expect(mockSend.mock.calls).toEqual([]);
      }
    );

    it("throws from a create whose polymorphic pair is null, as the create does", () => {
      expect.assertions(2);

      const nullPair = {
        caption: "Sale",
        placementId: null,
        placementType: null
      };

      expect(() =>
        // @ts-expect-error: a create takes no null pair; this exercises the runtime backstop
        Poster.prepare().create(nullPair)
      ).toThrow(
        new ValidationError(
          "Poster.placementId and Poster.placementType cannot be null on create: leave both out to create the entity with no parent"
        )
      );
      expect(mockSend.mock.calls).toEqual([]);
    });

    it("leaves an invalid write condition to be reported when the write is committed", () => {
      expect.assertions(2);

      // An undefined operand is invalid, but a condition is compiled only by
      // the transaction that commits the write
      const write = Order.prepare().update(
        "order-1",
        { orderDate: new Date("2026-10-07") },
        { condition: { customerId: undefined } }
      );

      expect(Object.isFrozen(write)).toBe(true);
      expect(mockSend.mock.calls).toEqual([]);
    });
  });

  describe("types", () => {
    it("prepares a create with exactly the create's arguments", () => {
      // @ts-expect-no-error: the create's attributes and options
      Order.prepare().create(orderAttributes, {
        referentialIntegrityCheck: false,
        condition: { customer: { name: "Jane Doe" } }
      });

      typesOnly(() =>
        // @ts-expect-error: orderDate is required
        Order.prepare().create({
          customerId: "customer-1",
          paymentMethodId: "payment-method-1"
        })
      );

      typesOnly(() =>
        Order.prepare().create({
          ...orderAttributes,
          // @ts-expect-error: name is not an Order attribute
          name: "Jane Doe"
        })
      );

      typesOnly(() =>
        Order.prepare().create(orderAttributes, {
          condition: {
            // @ts-expect-error: a create takes no condition on its own row
            orderDate: new Date("2026-10-06")
          }
        })
      );

      typesOnly(() =>
        Order.prepare().create(orderAttributes, {
          // @ts-expect-error: forceEmbed is an update option
          forceEmbed: true
        })
      );
    });

    it("prepares a polymorphic create with the foreign key and its type field together", () => {
      // @ts-expect-no-error: the foreign key and its type field together
      Photo.prepare().create({
        ownerId: "s1",
        ownerType: "Showroom",
        url: "cover.png"
      });

      typesOnly(() =>
        // @ts-expect-error: the type field is missing
        Photo.prepare().create({ ownerId: "s1", url: "cover.png" })
      );
    });

    it("prepares a static update with exactly the update's arguments", () => {
      // @ts-expect-no-error: the update's id, attributes and options
      Order.prepare().update(
        "order-1",
        { orderDate: new Date("2026-10-07") },
        {
          referentialIntegrityCheck: false,
          forceEmbed: false,
          condition: { orderDate: new Date("2026-10-06") }
        }
      );

      typesOnly(() =>
        // @ts-expect-error: the id is required
        Order.prepare().update({ orderDate: new Date("2026-10-07") })
      );

      typesOnly(() =>
        Order.prepare().update("order-1", {
          // @ts-expect-error: name is not an Order attribute
          name: "Jane Doe"
        })
      );

      typesOnly(() =>
        Order.prepare().update(
          "order-1",
          { orderDate: new Date("2026-10-07") },
          {
            condition: {
              // @ts-expect-error: name is not an Order attribute
              name: "Jane Doe"
            }
          }
        )
      );
    });

    it("prepares a delete with exactly the delete's arguments", () => {
      // @ts-expect-no-error: the delete's id and condition
      Order.prepare().delete("order-1", {
        condition: { customer: { name: "Jane Doe" } }
      });

      typesOnly(() =>
        // @ts-expect-error: the id is required
        Order.prepare().delete()
      );

      typesOnly(() =>
        Order.prepare().delete("order-1", {
          // @ts-expect-error: referentialIntegrityCheck is not a delete option
          referentialIntegrityCheck: false
        })
      );
    });

    it("prepares an instance update with exactly the instance update's arguments", () => {
      // @ts-expect-no-error: the update's attributes and options
      customer
        .prepare()
        .update({ name: "Jane Smith" }, { condition: { name: "Jane Doe" } });

      typesOnly(() =>
        customer.prepare().update({
          // @ts-expect-error: orderDate is not a Customer attribute
          orderDate: new Date("2026-10-06")
        })
      );

      typesOnly(() =>
        // @ts-expect-error: an instance update takes no id
        customer.prepare().update("customer-1", { name: "Jane Smith" })
      );
    });

    it("offers only update on an instance", () => {
      // @ts-expect-error: an instance prepares no create
      Logger.log(customer.prepare().create);

      // @ts-expect-error: an instance prepares no delete
      Logger.log(customer.prepare().delete);
    });

    it("prepares JoinTable writes with exactly the JoinTable writes' arguments", () => {
      // @ts-expect-no-error: the create's keys and options
      CompatibleAccessory.prepare().create(
        { accessoryId: "a1", compatibleAccessoryId: "a2" },
        {
          referentialIntegrityCheck: false,
          condition: { accessoryId: { target: { name: "Mount" } } }
        }
      );

      typesOnly(() =>
        // @ts-expect-error: both keys are required
        CompatibleAccessory.prepare().create({ accessoryId: "a1" })
      );

      typesOnly(() =>
        CompatibleAccessory.prepare().create(
          { accessoryId: "a1", compatibleAccessoryId: "a2" },
          {
            condition: {
              accessoryId: {
                // @ts-expect-error: title is not an Accessory attribute
                target: { title: "Mount" }
              }
            }
          }
        )
      );

      // @ts-expect-no-error: the delete's keys and condition
      CompatibleAccessory.prepare().delete(
        { accessoryId: "a1", compatibleAccessoryId: "a2" },
        { condition: { compatibleAccessoryId: { target: { name: "Mount" } } } }
      );

      typesOnly(() =>
        CompatibleAccessory.prepare().delete(
          { accessoryId: "a1", compatibleAccessoryId: "a2" },
          {
            // @ts-expect-error: referentialIntegrityCheck is not a JoinTable delete option
            referentialIntegrityCheck: false
          }
        )
      );
    });

    it("types each prepared write by its entity and the result the write resolves to", () => {
      // @ts-expect-no-error: a create resolves to the created entity
      const create: PreparedWrite<
        Order,
        EntityAttributesOnly<Order>
      > = Order.prepare().create(orderAttributes);

      // @ts-expect-no-error: a static update resolves to nothing
      const update: PreparedWrite<Order, undefined> = Order.prepare().update(
        "order-1",
        { orderDate: new Date("2026-10-07") }
      );

      // @ts-expect-no-error: a delete resolves to nothing
      const remove: PreparedWrite<Order, undefined> =
        Order.prepare().delete("order-1");

      // @ts-expect-no-error: an instance update resolves to the updated instance
      const instanceUpdate: PreparedWrite<
        Customer,
        EntityAttributesInstance<Customer>
      > = customer.prepare().update({ name: "Jane Smith" });

      // @ts-expect-no-error: a JoinTable write is placed by the first entity it links
      const link: PreparedWrite<Student, undefined> =
        StudentCourse.prepare().create({ studentId: "s1", courseId: "c1" });

      // @ts-expect-error: a create does not resolve to nothing
      const createAsUpdate: PreparedWrite<Order, undefined> =
        Order.prepare().create(orderAttributes);

      // @ts-expect-error: a static update does not resolve to the entity
      const updateAsCreate: PreparedWrite<
        Order,
        EntityAttributesOnly<Order>
      > = Order.prepare().update("order-1", {
        orderDate: new Date("2026-10-07")
      });

      // @ts-expect-error: an Order write is not a Customer write
      const orderAsCustomer: PreparedWrite<Customer, undefined> =
        Order.prepare().delete("order-1");

      // @ts-expect-error: a write on one table is not a write on another
      const otherTable: PreparedWrite<MockTable, undefined> =
        StudentCourse.prepare().delete({ studentId: "s1", courseId: "c1" });

      Logger.log([
        create,
        update,
        remove,
        instanceUpdate,
        link,
        createAsUpdate,
        updateAsCreate,
        orderAsCustomer,
        otherTable
      ]);
    });

    it("places a write on its entity's table", () => {
      // @ts-expect-no-error: an Order is on MockTable
      const write: PreparedWrite<MockTable, unknown> =
        Order.prepare().delete("order-1");

      // @ts-expect-no-error: a JoinTable write is on its entities' table
      const link: PreparedWrite<MockTable, unknown> =
        AuthorBook.prepare().create({ authorId: "a1", bookId: "b1" });

      Logger.log([write, link]);
    });

    it("is made only by prepare", () => {
      // @ts-expect-error: a look-alike object is not a prepared write
      const lookAlike: PreparedWrite<Order, undefined> = {
        __brand: {
          kind: "PreparedWrite",
          entity: new Order(),
          result: undefined
        }
      };

      // Not called: the write would be sent
      const promise = (): PreparedWrite<Order, undefined> =>
        // @ts-expect-error: a write's promise is not a prepared write
        Order.delete("order-1");

      Logger.log([lookAlike, promise]);
    });

    it("is not available on a table class", () => {
      // @ts-expect-error: a table class is abstract, so it has no writes to prepare
      Logger.log(MockTable.prepare());
    });

    it("cannot be redeclared by an entity", () => {
      // Not decorated, so nothing is registered: this checks only the class
      // declarations' types

      // @ts-expect-error: a static prepare of another shape conflicts with the prepared writes
      class StaticPrepare extends MockTable {
        declare readonly type: "StaticPrepare";

        public static override prepare(): string {
          return "prepare";
        }
      }

      class InstancePrepare extends MockTable {
        declare readonly type: "InstancePrepare";

        // @ts-expect-error: an attribute named prepare conflicts with the prepared writes
        public override readonly prepare: string;
      }

      Logger.log([StaticPrepare, InstancePrepare]);
    });

    it("keeps prepare out of the entity's attributes", () => {
      const attributes: EntityAttributesOnly<Customer> = {
        pk: customer.pk,
        sk: customer.sk,
        id: customer.id,
        type: customer.type,
        name: customer.name,
        address: customer.address,
        createdAt: customer.createdAt,
        updatedAt: customer.updatedAt
      };

      // @ts-expect-error: prepare is a method, not an attribute
      Logger.log(attributes.prepare);
    });
  });
});
