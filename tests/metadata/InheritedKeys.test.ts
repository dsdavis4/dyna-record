import { Customer } from "../integration/mockModels.js";
import { entityToTableItem, tableItemToEntity } from "../../src/utils.js";

const storedCustomer = {
  PK: "Customer#123",
  SK: "Customer",
  Id: "123",
  Type: "Customer",
  Name: "Some Customer",
  Address: "11 Some St",
  CreatedAt: "2023-09-15T04:26:31.148Z",
  UpdatedAt: "2023-09-15T04:26:31.148Z"
};

describe("keys named like inherited object properties", () => {
  it("ignores stored columns named like inherited object properties when hydrating", () => {
    expect.assertions(4);

    const customer = tableItemToEntity(Customer, {
      ...storedCustomer,
      toString: "stored",
      constructor: "stored"
    });

    expect(Object.hasOwn(customer, "toString")).toBe(false);
    expect(Object.hasOwn(customer, "constructor")).toBe(false);
    expect(customer.constructor).toBe(Customer);
    expect(customer.name).toBe("Some Customer");
  });

  it("writes no column for entity data keys named like inherited object properties", () => {
    expect.assertions(1);

    expect(
      entityToTableItem(Customer, {
        id: "123",
        // @ts-expect-error: not an attribute of the entity
        toString: "stored",
        // @ts-expect-error: not an attribute of the entity
        constructor: "stored"
      })
    ).toEqual({ Id: "123" });
  });
});
