/* eslint-disable @typescript-eslint/no-unused-vars */
import {
  Entity,
  PartitionKeyAttribute
} from "../../../src/decorators/index.js";
import { type PartitionKey } from "../../../src/types.js";
import { Customer, MockTable, Student } from "../../integration/mockModels.js";
import Metadata from "../../../src/metadata/index.js";
import { ZodString } from "zod";

describe("PartitionKeyAttribute", () => {
  it("uses the provided table alias as attribute metadata if one is provided", () => {
    expect.assertions(1);

    expect(Metadata.getEntityAttributes(Customer.name).pk).toEqual({
      name: "pk",
      alias: "PK",
      nullable: false,
      kind: "string",
      type: expect.any(ZodString),
      createType: expect.any(ZodString)
    });
  });

  it("defaults attribute metadata alias to the table key if alias is not provided", () => {
    expect.assertions(1);

    expect(Metadata.getEntityAttributes(Student.name).myPk).toEqual({
      name: "myPk",
      alias: "myPk",
      nullable: false,
      kind: "string",
      type: expect.any(ZodString),
      createType: expect.any(ZodString)
    });
  });

  describe("types", () => {
    it("requires the attribute to be of type PartitionKey", () => {
      @Entity
      class MockClass extends MockTable {
        declare readonly type: "MockClass";
        // @ts-expect-no-error: attribute must be of type PartitionKey
        @PartitionKeyAttribute({ alias: "PartitionKeyAlias" })
        public partitionKey: PartitionKey;
      }

      @Entity
      class MockClass2 extends MockTable {
        declare readonly type: "MockClass2";
        // @ts-expect-error: attribute must be of type PartitionKey
        @PartitionKeyAttribute({ alias: "PartitionKeyAlias" })
        public partitionKey: string;
      }
    });

    it("'alias' is optional", () => {
      @Entity
      class MockClass extends MockTable {
        declare readonly type: "MockClass";
        // @ts-expect-no-error: Alias prop is optional
        @PartitionKeyAttribute()
        public partitionKey: PartitionKey;
      }
    });

    it("nullable is not a valid property because its always non nullable", () => {
      @Entity
      class SomeModel extends MockTable {
        declare readonly type: "SomeModel";
        // @ts-expect-error: nullable property is not valid
        @PartitionKeyAttribute({ alias: "Key1", nullable: true })
        public key1: PartitionKey;
      }

      @Entity
      class OtherModel extends MockTable {
        declare readonly type: "OtherModel";
        // @ts-expect-error: nullable property is not valid
        @PartitionKeyAttribute({ alias: "Key1", nullable: false })
        public key1: PartitionKey;
      }
    });
  });
});
