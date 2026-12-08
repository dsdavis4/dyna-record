/* eslint-disable @typescript-eslint/no-unused-vars */
import { Entity, DateAttribute } from "../../../src/decorators/index.js";
// Internal: the serializers are not part of the public surface, so they are
// reached by path rather than through the barrel the entry point re-exports
import { dateSerializer } from "../../../src/decorators/attributes/serializers.js";
import {
  MockTable,
  Order,
  Profile,
  Pet
} from "../../integration/mockModels.js";
import Metadata from "../../../src/metadata/index.js";
import { ZodDate, ZodNullable, ZodOptional } from "zod";

describe("DateAttribute", () => {
  it("uses the provided table alias as attribute metadata if one is provided", () => {
    expect.assertions(1);

    expect(Metadata.getEntityAttributes(Order.name).orderDate).toEqual({
      name: "orderDate",
      alias: "OrderDate",
      nullable: false,
      kind: "date",
      serializers: dateSerializer,
      type: expect.any(ZodDate),
      createType: expect.any(ZodDate)
    });
  });

  it("defaults attribute metadata alias to the table key if alias is not provided", () => {
    expect.assertions(1);

    expect(Metadata.getEntityAttributes(Profile.name).lastLogin).toEqual({
      name: "lastLogin",
      alias: "lastLogin",
      nullable: false,
      kind: "date",
      serializers: dateSerializer,
      type: expect.any(ZodDate),
      createType: expect.any(ZodDate)
    });
  });

  it("zod type is optional if nullable is true", () => {
    expect.assertions(4);

    const attr = Metadata.getEntityAttributes(Pet.name).adoptedDate;
    expect(attr).toEqual({
      name: "adoptedDate",
      alias: "AdoptedDate",
      nullable: true,
      kind: "date",
      serializers: dateSerializer,
      type: expect.any(ZodNullable),
      createType: expect.any(ZodOptional)
    });
    expect(attr.type).toBeInstanceOf(ZodNullable);
    expect((attr.type as ZodNullable).unwrap()).toBeInstanceOf(ZodOptional);
    expect(
      ((attr.type as ZodNullable).unwrap() as ZodOptional).unwrap()
    ).toBeInstanceOf(ZodDate);
  });

  describe("types", () => {
    it("can be applied to Date attributes", () => {
      @Entity
      class ModelOne extends MockTable {
        declare readonly type: "ModelOne";

        // @ts-expect-no-error: Date is a valid type
        @DateAttribute({ alias: "Key1" })
        public key1: Date;
      }
    });

    it("does not allow the property its applied to to be optional if its not nullable", () => {
      @Entity
      class ModelOne extends MockTable {
        declare readonly type: "ModelOne";

        // @ts-expect-error: DateAttributes cant be optional unless nullable
        @DateAttribute({ alias: "Key1" })
        public key1?: Date;
      }
    });

    it("does allow the property its applied to to be optional if its nullable", () => {
      @Entity
      class ModelOne extends MockTable {
        declare readonly type: "ModelOne";

        // @ts-expect-no-error: DateAttributes can be optional if nullable
        @DateAttribute({ alias: "Key1", nullable: true })
        public key1?: Date;
      }
    });

    it("does not support non-Date fields", () => {
      @Entity
      class ModelOne extends MockTable {
        declare readonly type: "ModelOne";

        // @ts-expect-error: string is not a valid type. Only Date is allowed
        @DateAttribute({ alias: "Key1" })
        public key1: string;
      }
    });

    it("'alias' is optional", () => {
      @Entity
      class ModelOne extends MockTable {
        declare readonly type: "ModelOne";

        // @ts-expect-no-error: Alias prop is optional
        @DateAttribute()
        public key1: Date;
      }
    });

    it("if nullable is false the attribute is required", () => {
      @Entity
      class SomeModel extends MockTable {
        declare readonly type: "SomeModel";

        // @ts-expect-no-error: Nullable properties are required
        @DateAttribute({ alias: "Key1", nullable: false })
        public key1: Date;

        // @ts-expect-error: Nullable properties are required
        @DateAttribute({ alias: "Key2", nullable: false })
        public key2?: Date;
      }
    });

    it("nullable defaults to false and makes the property required", () => {
      @Entity
      class SomeModel extends MockTable {
        declare readonly type: "SomeModel";

        // @ts-expect-no-error: Nullable properties are required
        @DateAttribute({ alias: "Key1" })
        public key1: Date;

        // @ts-expect-error: Nullable properties are required
        @DateAttribute({ alias: "Key2" })
        public key2?: Date;
      }
    });

    it("when nullable is true, it will allow the property to be optional", () => {
      @Entity
      class SomeModel extends MockTable {
        declare readonly type: "SomeModel";

        // @ts-expect-no-error: Nullable properties are optional
        @DateAttribute({ alias: "Key1", nullable: true })
        public key1?: Date;
      }
    });
  });
});
