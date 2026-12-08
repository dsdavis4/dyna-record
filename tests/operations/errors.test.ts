import {
  NullConstraintViolationError,
  FilterError,
  ValidationError,
  EmbeddingError
} from "../../src/errors.js";

describe("errors", () => {
  describe("NullConstraintViolationError", () => {
    it("has a 'NullConstraintViolationError' code", () => {
      expect.assertions(1);

      expect(new NullConstraintViolationError("some error").code).toEqual(
        "NullConstraintViolationError"
      );
    });
  });

  describe("name", () => {
    it.each([
      ["NullConstraintViolationError", new NullConstraintViolationError("m")],
      ["FilterError", new FilterError("m")],
      ["ValidationError", new ValidationError("m")],
      ["EmbeddingError", new EmbeddingError("m")]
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
});
