import { z } from "zod";
import type DynaRecord from "../../DynaRecord.js";
import Metadata from "../../metadata/index.js";
import registerOnce from "../registerOnce.js";
import type { AttributeDecoratorContext, AttributeOptions } from "../types.js";

/**
 * A decorator for marking class fields as number attributes within the context of a single-table design entity
 *
 * Can be set to nullable via decorator props
 *
 * @template T The class type that the decorator is applied to, ensuring type safety and integration within specific class instances.
 * @template K A type constraint extending `number`, ensuring that the decorator is only applied to class fields specifically intended to represent numbers.
 * @param props An {@link AttributeOptions} object providing configuration options for the attribute, such as its `alias` which allows the attribute to be referred to by an alternative name in the database context. The `nullable` property is also set to `false` by default.
 * @returns A class field decorator function that operates within the class field's context. It configures the field as a number attribute and defines how it should be serialized and deserialized to/from DynamoDB.
 *
 * Usage example:
 * ```typescript
 * class MyEntity extends MyTable {
 *   @NumberAttribute({ alias: 'MyField' })
 *   public myField: number;
 *
 *   @NumberAttribute({ alias: 'MyNullableField', nullable: true })
 *   public myNullableField?: number; // Set to Optional
 * }
 * ```
 *
 * Here, `@NumberAttribute` decorates `myField` of `MyEntity`, marking it as an entity attribute with an alias 'MyField' for ORM purposes.
 */
function NumberAttribute<
  T extends DynaRecord,
  K extends number,
  P extends AttributeOptions
>(props?: P) {
  return function (
    _value: undefined,
    context: AttributeDecoratorContext<T, K, P>
  ) {
    registerOnce(context, function (this: T) {
      Metadata.addEntityAttribute(this.constructor.name, {
        attributeName: context.name.toString(),
        kind: "number",
        nullable: props?.nullable,
        type: z.number(),
        ...props
      });
    });
  };
}

export default NumberAttribute;
