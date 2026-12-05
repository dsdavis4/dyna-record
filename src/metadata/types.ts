import type {
  AttributeMetadata,
  BelongsToRelationship,
  EntityMetadata,
  JoinTableMetadata,
  OwnedByRelationship,
  PolymorphicBelongsToRelationship,
  PolymorphicOwnedByRelationship,
  RelationshipMetadata,
  TableMetadata
} from "./index.js";
import type DynaRecord from "../DynaRecord.js";
import type { DynamoNativeValue, EntityClass, MakeOptional } from "../types.js";
import type { ZodType } from "zod";
import type { ObjectSchema } from "../decorators/attributes/types.js";
import type { TableClientOptions } from "../dynamo-utils/clientResolution.js";

/**
 * Represents relationship metadata that includes a foreign key reference to another entity.
 */
export type RelationshipMetadataWithForeignKey = Extract<
  RelationshipMetadata,
  { foreignKey: keyof DynaRecord }
>;

/**
 * A record mapping string keys to `AttributeMetadata`, used for storing metadata about entity attributes and looking up by entity attribute name.
 */
export type AttributeMetadataStorage = Record<string, AttributeMetadata>;

/**
 * A record mapping string keys to `RelationshipMetadata`, used for storing metadata about entity relationships and looking up by entity attribute name.
 */
export type RelationshipMetadataStorage = Record<string, RelationshipMetadata>;

/**
 * A record mapping string keys to `TableMetadata`, used for storing metadata about tables associated with entities and looking up table class name.
 */
export type TableMetadataStorage = Record<string, TableMetadata>;

/**
 * A record mapping string keys to `EntityMetadata`, used for storing metadata about entities and looking up by entity class name.
 */
export type EntityMetadataStorage = Record<string, EntityMetadata>;

/**
 * A record mapping string keys to an array of `JoinTableMetadata`, used for storing metadata about join tables in relationships and looking up by join table class name.
 */
export type JoinTableMetadataStorage = Record<string, JoinTableMetadata[]>;

/**
 * Specifies the default date fields commonly used in entities: `createdAt` and `updatedAt`.
 */
export type DefaultDateFields = "createdAt" | "updatedAt";

/**
 * Specifies the default fields used in entities, including fields from `DynaRecord`. Instance methods are excluded
 */
export type DefaultFields = {
  [K in keyof DynaRecord]: DynaRecord[K] extends (...args: never[]) => unknown
    ? never
    : K;
}[keyof DynaRecord];

/**
 * Defines the structure for default fields within a table, mapping field names to their `AttributeMetadata` aliases.
 */
export type TableDefaultFields = Record<
  DefaultFields,
  Pick<AttributeMetadata, "alias">
>;

/**
 * Options for configuring table metadata, including the table name, delimiter, default fields, and how the table reaches DynamoDB.
 *
 * @remarks
 * - **name**: The table name (required).
 * - **delimiter**: An optional character used to separate fields in the table. If not provided, it defaults to `'#'`.
 * - **defaultFields**: An optional mapping of default fields to their attribute metadata table aliases. Each default field needs its own alias, distinct from the other default fields and from the partition and sort keys; metadata initialization throws when two share one.
 * - **client** / **clientConfig**: Optional, mutually exclusive. See {@link TableClientOptions}. With neither, dyna-record builds a client using the AWS SDK's default resolution.
 */
export type TableMetadataOptions = Pick<TableMetadata, "name"> &
  Partial<Pick<TableMetadata, "delimiter">> & {
    defaultFields?: Partial<TableDefaultFields>;
  } & TableClientOptions;

/**
 * Options for configuring keys in attribute metadata, making all properties except `nullable` optional, including `alias`.
 */
export type KeysAttributeMetadataOptions = MakeOptional<
  Omit<AttributeMetadataOptions, "nullable">,
  "alias"
>;

/**
 * Function that takes a attribute from a Dynamo table item, and serialize it to a non-Dynamo native type (EX: Date)
 */
export type EntitySerializer = (param: DynamoNativeValue) => unknown;

/**
 * Function that takes a attribute from an Entity which is not a native Dynamo type and serializes it a type that is supported by Dynamo
 */
export type TableSerializer = (param: unknown) => DynamoNativeValue;

/**
 * Functions for serializing attribute types that are not native to Dynamo from table item -> entity and entity -> table item
 * EX: See DateAttribute decorator
 */
export interface Serializers {
  /**
   * Function to serialize a Dynamo table item attribute to Entity attribute. Used when the type defined on the entity is not a native type to Dynamo (EX: Date)
   */
  toEntityAttribute: EntitySerializer;
  /**
   * Function to serialize an Entity attribute to an attribute type that Dynamo supports. (EX: Date->string)
   */
  toTableAttribute: TableSerializer;
}

/**
 * Discriminator identifying which `@…Attribute` decorator produced an
 * {@link AttributeMetadata} record. Exposed in the serialized metadata
 * returned by `DynaRecord.metadata()` so consumers can switch on the
 * attribute's logical type.
 */
export type AttributeKind =
  | "string"
  | "number"
  | "boolean"
  | "date"
  | "enum"
  | "object"
  | "foreignKey";

/**
 * Defines the options for configuring attribute metadata within the ORM system. This interface specifies the settings used to describe and manage an attribute's representation and behavior in both the entity model and the underlying database schema, particularly focusing on attributes' names, aliases, nullability, and serialization strategies.
 *
 * @property {string} attributeName - The name of the attribute as defined in the entity. This is the primary identifier for the attribute within the ORM and is used in entity operations.
 * @property {string} [alias] - An optional alias for the attribute that represents its name within the database. This is used for mapping the attribute to its corresponding column in the database table. If not specified, the `attributeName` is used as the column name.
 * @property {boolean} nullable - Indicates whether the attribute is allowed to have null values. This property is crucial for enforcing data integrity and validation rules at the database level.
 * @property {Serializers} [serializers] - Optional custom serialization strategies for the attribute. These strategies define how to convert the attribute's value between its representation in the entity and its representation in the database. This is particularly useful for handling complex data types or custom transformations.
 */
export interface AttributeMetadataOptions {
  attributeName: string;
  kind: AttributeKind;
  type: ZodType;
  alias?: string;
  nullable?: boolean;
  serializers?: Serializers;
  /**
   * For `kind: "enum"` attributes, the allowed string values. Forwarded to
   * the serialized metadata so consumers can introspect the enum domain.
   */
  enumValues?: readonly [string, ...string[]];
  /**
   * When the attribute represents a foreign key, this references the target entity class.
   * Used to enforce referential integrity even when a relationship decorator is not present.
   */
  foreignKeyTarget?: EntityClass<DynaRecord>;
  /**
   * When the attribute is a polymorphic foreign key, the entity classes it can
   * reference. Exactly one of `foreignKeyTarget` and `foreignKeyTargets` is set
   * on a foreign key.
   */
  foreignKeyTargets?: ReadonlyArray<EntityClass<DynaRecord>>;
  /**
   * When the attribute is a polymorphic foreign key, the name of the attribute
   * that records which target it references.
   */
  typeField?: string;
  /**
   * When the attribute is the type field of a polymorphic foreign key, that
   * foreign key's name.
   */
  typeFieldFor?: string;
  /**
   * When the attribute is an ObjectAttribute, stores the original ObjectSchema
   * for use in partial update operations (document path expressions).
   */
  objectSchema?: ObjectSchema;
  /**
   * When present, an alternative Zod type used for partial (update) validation.
   * ObjectAttributes use this to allow partial field updates.
   */
  partialType?: ZodType;
}

/**
 * A type field as {@link TypeFieldAttribute} declares it, before metadata
 * initialization pairs it with its polymorphic foreign key.
 */
export interface TypeFieldDeclaration {
  /**
   * The type field's property name
   */
  attributeName: string;
  /**
   * The polymorphic foreign key it records the target of
   */
  foreignKey: string;
  /**
   * The type field's table attribute name, when it differs from the property
   */
  alias?: string;
}

/**
 * A relationship that is either BelongsTo (bi-directional to parent) or OwnedBy (uni directional to parent)
 */
export type BelongsToOrOwnedByRelationship =
  | BelongsToRelationship
  | OwnedByRelationship
  | PolymorphicBelongsToRelationship
  | PolymorphicOwnedByRelationship;

/**
 * A BelongsTo or OwnedBy relationship with a single target: one declared
 * against one entity, or a polymorphic one resolved for a row (see
 * `resolveRelationshipTarget`).
 */
export type SingleTargetBelongsToOrOwnedBy =
  | BelongsToRelationship
  | OwnedByRelationship;

/**
 * Attribute metadata for foreign key attributes where {@link AttributeMetadata.foreignKeyTarget} is guaranteed.
 * Provides the target entity class so operations can enforce referential integrity even when no relationship metadata exists.
 */
export interface ForeignKeyAttributeMetadata extends AttributeMetadata {
  foreignKeyTarget: NonNullable<AttributeMetadata["foreignKeyTarget"]>;
}

/**
 * A parent a row references through a polymorphic foreign key: the entity
 * its type field names and the id its foreign key holds.
 */
export interface PolymorphicParentReference {
  /**
   * The parent's entity, named by the type field
   */
  target: EntityClass<DynaRecord>;
  /**
   * The parent's id, the foreign key's value
   */
  id: string;
}

/**
 * Attribute metadata for a polymorphic foreign key, where
 * {@link AttributeMetadata.foreignKeyTargets} and
 * {@link AttributeMetadata.typeField} are guaranteed.
 */
export interface PolymorphicForeignKeyAttributeMetadata
  extends AttributeMetadata {
  foreignKeyTargets: NonNullable<AttributeMetadata["foreignKeyTargets"]>;
  typeField: NonNullable<AttributeMetadata["typeField"]>;
}
