import {
  ConditionalCheckFailedError,
  WriteConditionFailedError,
  TransactionWriteFailedError,
  UniqueConstraintError,
  HasOneConstraintError,
  EntityNotFoundError,
  ForeignKeyConstraintError,
  OptimisticLockError,
  RelationshipConstraintError,
  type CheckFailure,
  type WriteConditionGuard
} from "../../src/dynamo-utils/index.js";
import Logger from "../../src/Logger.js";

describe("errors", () => {
  describe("ConditionalCheckFailedError", () => {
    it("has a 'ConditionalCheckFailedError' code", () => {
      expect.assertions(1);

      expect(new ConditionalCheckFailedError("some error").code).toEqual(
        "ConditionalCheckFailedError"
      );
    });
  });

  describe("WriteConditionFailedError", () => {
    const error = new WriteConditionFailedError("some error", {
      entity: "Order",
      id: "o1",
      guards: [
        { kind: "self" },
        { kind: "relationship", name: "orders", id: "o2" }
      ]
    });

    it("is a ConditionalCheckFailedError", () => {
      expect.assertions(1);

      expect(error).toBeInstanceOf(ConditionalCheckFailedError);
    });

    it("has a 'WriteConditionFailedError' code", () => {
      expect.assertions(1);

      expect(error.code).toEqual("WriteConditionFailedError");
    });

    it("names the write and every consumer guard on the failed row", () => {
      expect.assertions(4);

      expect(error.message).toEqual("some error");
      expect(error.entity).toEqual("Order");
      expect(error.id).toEqual("o1");
      expect(error.guards).toEqual([
        { kind: "self" },
        { kind: "relationship", name: "orders", id: "o2" }
      ]);
    });

    describe("types", () => {
      const failure = (guard: WriteConditionGuard): WriteConditionFailedError =>
        new WriteConditionFailedError("some error", {
          entity: "Order",
          id: "o1",
          guards: [guard]
        });

      it("names the written entity's own row with no name or id", () => {
        // @ts-expect-no-error: the own-row guard is named by its kind alone
        Logger.log(failure({ kind: "self" }));
        // @ts-expect-error: the own-row guard carries no name
        Logger.log(failure({ kind: "self", name: "order" }));
      });

      it("names a relationship, with the related id optional", () => {
        // @ts-expect-no-error: a BelongsTo or HasOne guard is named by the relationship alone
        Logger.log(failure({ kind: "relationship", name: "customer" }));
        // @ts-expect-no-error: a HasMany or HasAndBelongsToMany entry also names the related id
        Logger.log(failure({ kind: "relationship", name: "orders", id: "o2" }));
      });

      it("names a foreign key without an id", () => {
        // @ts-expect-no-error: a target guard is named by its foreign key
        Logger.log(failure({ kind: "foreignKey", name: "storeId" }));
        // @ts-expect-error: a target guard carries no id, since the referenced id is the foreign key's value
        Logger.log(failure({ kind: "foreignKey", name: "storeId", id: "s1" }));
      });

      it("reads the id only after narrowing to a relationship", () => {
        const [guard] = failure({ kind: "foreignKey", name: "storeId" }).guards;

        // @ts-expect-error: id is not a property of every guard
        Logger.log(guard.id);

        if (guard.kind === "relationship") {
          // @ts-expect-no-error: a relationship guard may carry the related id
          Logger.log(guard.id);
        }
      });
    });
  });

  describe("WriteConditionFailedError in a combined transaction", () => {
    it("names the write whose guards failed", () => {
      expect.assertions(1);

      const error = new WriteConditionFailedError("some error", {
        entity: "Order",
        id: "o1",
        guards: [{ kind: "self" }],
        transactWrites: [{ index: 2, label: "Order.update" }]
      });

      expect(error.transactWrites).toEqual([
        { index: 2, label: "Order.update" }
      ]);
    });

    it("has no transactWrites outside a combined transaction", () => {
      expect.assertions(1);

      const error = new WriteConditionFailedError("some error", {
        entity: "Order",
        id: "o1",
        guards: [{ kind: "self" }]
      });

      expect(Object.hasOwn(error, "transactWrites")).toBe(false);
    });
  });

  describe("the failed-check errors", () => {
    const failure: CheckFailure = {
      entity: "Customer",
      id: "c9",
      write: { entity: "Order", id: "o1" },
      transactWrites: [
        { index: 0, label: "Order.update" },
        { index: 2, label: "Customer.update" }
      ]
    };

    it.each([
      ["UniqueConstraintError", new UniqueConstraintError("m", failure)],
      ["HasOneConstraintError", new HasOneConstraintError("m", failure)],
      ["EntityNotFoundError", new EntityNotFoundError("m", failure)],
      [
        "ForeignKeyConstraintError",
        new ForeignKeyConstraintError("m", failure)
      ],
      [
        "OptimisticLockError",
        new OptimisticLockError("m", { ...failure, reason: "rowChanged" })
      ],
      [
        "RelationshipConstraintError",
        new RelationshipConstraintError("m", failure)
      ]
    ])("%s carries its code, row and writes", (name, error) => {
      expect.assertions(8);

      expect(error).toBeInstanceOf(ConditionalCheckFailedError);
      expect(error).not.toBeInstanceOf(WriteConditionFailedError);
      expect(error.code).toEqual(name);
      expect(error.message).toEqual("m");
      expect(error.entity).toEqual("Customer");
      expect(error.id).toEqual("c9");
      expect(error.write).toEqual({ entity: "Order", id: "o1" });
      expect(error.transactWrites).toEqual([
        { index: 0, label: "Order.update" },
        { index: 2, label: "Customer.update" }
      ]);
    });

    it("leaves write and transactWrites off when the check is on the write's own row, outside a transaction", () => {
      expect.assertions(2);

      const error = new EntityNotFoundError("m", { entity: "Order", id: "o1" });

      expect(Object.hasOwn(error, "write")).toBe(false);
      expect(Object.hasOwn(error, "transactWrites")).toBe(false);
    });

    it.each(["rowChanged", "searchableValueChanged"] as const)(
      "OptimisticLockError carries the reason %s",
      reason => {
        expect.assertions(1);

        const error = new OptimisticLockError("m", {
          entity: "Order",
          id: "o1",
          reason
        });

        expect(error.reason).toEqual(reason);
      }
    );

    it("is told apart by instanceof", () => {
      expect.assertions(2);

      const error: Error = new HasOneConstraintError("m", failure);

      expect(error).toBeInstanceOf(HasOneConstraintError);
      expect(error).not.toBeInstanceOf(UniqueConstraintError);
    });
  });

  describe("name", () => {
    const failure: CheckFailure = { entity: "Order", id: "o1" };

    it.each([
      ["ConditionalCheckFailedError", new ConditionalCheckFailedError("m")],
      [
        "WriteConditionFailedError",
        new WriteConditionFailedError("m", { ...failure, guards: [] })
      ],
      ["UniqueConstraintError", new UniqueConstraintError("m", failure)],
      ["HasOneConstraintError", new HasOneConstraintError("m", failure)],
      ["EntityNotFoundError", new EntityNotFoundError("m", failure)],
      [
        "ForeignKeyConstraintError",
        new ForeignKeyConstraintError("m", failure)
      ],
      [
        "OptimisticLockError",
        new OptimisticLockError("m", { ...failure, reason: "rowChanged" })
      ],
      [
        "RelationshipConstraintError",
        new RelationshipConstraintError("m", failure)
      ],
      ["TransactionWriteFailedError", new TransactionWriteFailedError([], "m")]
    ])(
      "reports %s as its name, from the start of its stack trace",
      (name, error) => {
        expect.assertions(3);

        expect(error.name).toEqual(name);
        expect(error.stack?.startsWith(`${name}: m`)).toBe(true);
        expect(Object.hasOwn(error, "name")).toBe(false);
      }
    );
  });

  describe("failed-check types", () => {
    it("narrows code by class", () => {
      const error = new UniqueConstraintError("m", { entity: "O", id: "o1" });

      // @ts-expect-no-error: the subclass narrows code to its own literal
      const code: "UniqueConstraintError" = error.code;
      Logger.log(code);
    });

    it("widens the base code to every subclass", () => {
      const error: ConditionalCheckFailedError = new OptimisticLockError("m", {
        entity: "O",
        id: "o1",
        reason: "rowChanged"
      });

      // @ts-expect-error: the base code now includes the outcome classes, so a variable typed with only the two earlier codes is too narrow
      const code: "ConditionalCheckFailedError" | "WriteConditionFailedError" =
        error.code;
      Logger.log(code);
    });

    it("makes write and transactWrites optional", () => {
      // @ts-expect-no-error: a check on the write's own row, outside a transaction, names only the row
      Logger.log(new EntityNotFoundError("m", { entity: "O", id: "o1" }));
      // @ts-expect-error: the checked row's entity and id are required
      Logger.log(new EntityNotFoundError("m", { entity: "O" }));
    });

    it("accepts only the known optimistic-lock reasons", () => {
      // @ts-expect-error: an optimistic lock failure needs its reason
      Logger.log(new OptimisticLockError("m", { entity: "O", id: "o1" }));
      Logger.log(
        new OptimisticLockError("m", {
          entity: "O",
          id: "o1",
          // @ts-expect-error: only rowChanged and searchableValueChanged are reasons
          reason: "deleted"
        })
      );
    });
  });
});
