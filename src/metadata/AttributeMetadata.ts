import { type ZodType } from "zod";
import type DynaRecord from "../DynaRecord.js";
import type {
  AttributeKind,
  AttributeMetadataOptions,
  Serializers
} from "./types.js";
import type { EntityClass } from "../types.js";
import type { ObjectSchema } from "../decorators/attributes/types.js";

/**
 * Represents the metadata for an attribute of an entity, including its name, alias (if any), nullability, and serialization strategies.
 *
 * Serialization strategies are essential for attributes whose types do not natively exist in DynamoDB, such as `Date` objects, enabling custom conversion between the entity representation and the database representation. These strategies ensure that the ORM can seamlessly handle a wide range of attribute types beyond those natively supported by DynamoDB.
 *
 * @property {string} name - The name of the attribute as defined on the entity. This serves as the primary identifier for the attribute within the ORM.
 * @property {string} alias - The name of the attribute as defined in the database table. If not provided, it defaults to the name of the attribute. This alias is used for database operations to map the attribute to its corresponding database column.
 * @property {boolean} nullable - Indicates whether the attribute can be `null`, defining the attribute's nullability constraint within the database.
 * @property {Serializers | undefined} serializers - Optional serialization strategies for converting the attribute between its database representation and its entity representation. This is particularly useful for custom data types not natively supported by DynamoDB.
 * @property {ZodType} type - Zod validator to run on the attribute
 * @property {ZodType} createType - Zod validator for the attribute on `create`: like `type`, except that a nullable attribute may be left out but not set to `null`
 * @property {EntityClass | undefined} foreignKeyTarget - When present, identifies the entity referenced by a foreign key attribute, enabling referential integrity enforcement.
 * @property {EntityClass[] | undefined} foreignKeyTargets - When present, the entities a polymorphic foreign key can reference.
 * @property {string | undefined} typeField - When present, the attribute recording which target a polymorphic foreign key references.
 * @property {string | undefined} typeFieldFor - When present, the polymorphic foreign key this attribute is the type field of.
 *
 * @param {AttributeMetadataOptions} options - Configuration options for the attribute metadata, including the attribute's name, optional alias, nullability, and serialization strategies.
 */
class AttributeMetadata {
  public readonly name: string;
  public readonly alias: string;
  public readonly kind: AttributeKind;
  public readonly nullable: boolean;
  public readonly serializers?: Serializers;
  public readonly type: ZodType;
  public readonly createType: ZodType;
  public readonly foreignKeyTarget?: EntityClass<DynaRecord>;
  public readonly foreignKeyTargets?: ReadonlyArray<EntityClass<DynaRecord>>;
  public readonly typeField?: string;
  public readonly typeFieldFor?: string;
  public readonly objectSchema?: ObjectSchema;
  public readonly partialType?: ZodType;
  public readonly enumValues?: readonly [string, ...string[]];

  constructor(options: AttributeMetadataOptions) {
    this.name = options.attributeName;
    this.alias = options.alias ?? options.attributeName;
    this.kind = options.kind;
    this.nullable = options.nullable ?? false;
    this.serializers = options.serializers;
    this.foreignKeyTarget = options.foreignKeyTarget;
    this.foreignKeyTargets = options.foreignKeyTargets;
    this.typeField = options.typeField;
    this.typeFieldFor = options.typeFieldFor;
    this.objectSchema = options.objectSchema;
    this.enumValues = options.enumValues;
    if (options.nullable === true) {
      this.type = options.type.optional().nullable();
      this.createType = options.type.optional();
      this.partialType = options.partialType?.optional().nullable();
    } else {
      this.type = options.type;
      this.createType = options.type;
      this.partialType = options.partialType;
    }
  }
}

export default AttributeMetadata;
