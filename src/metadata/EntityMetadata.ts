import { z, ZodError, type ZodType } from "zod";
import type {
  BelongsToRelationship,
  HasRelationships,
  AttributeMetadata,
  AttributeMetadataStorage,
  RelationshipMetadataStorage,
  RelationshipMetadata,
  OwnedByRelationship,
  PolymorphicBelongsToRelationship,
  PolymorphicOwnedByRelationship,
  BelongsToOrOwnedByRelationship,
  ForeignKeyAttributeMetadata,
  PolymorphicForeignKeyAttributeMetadata,
  PolymorphicParentReference,
  SingleTargetBelongsToOrOwnedBy
} from "./index.js";
import type DynaRecord from "../DynaRecord.js";
import { ValidationError } from "../errors.js";
import { isString } from "../utils.js";
import type { EntityAttributeValues } from "../types.js";
import Metadata from "./index.js";
import {
  isBelongsToRelationship,
  isHasAndBelongsToManyRelationship,
  isHasManyRelationship,
  isHasOneRelationship,
  isOwnedByRelationship,
  isRelationshipMetadataWithForeignKey,
  isForeignKeyAttributeMetadata,
  isPolymorphicForeignKeyAttributeMetadata,
  resolveRelationshipTarget
} from "./utils.js";

type EntityClass = new (...args: unknown[]) => DynaRecord;

/**
 * Represents metadata for an entity within the ORM system, encapsulating information about the entity's attributes, relationships, and its associated database table.
 *
 * @property {string} tableClassName - The name of the table class instance to which this entity is mapped, providing a link between the entity and its database table.
 * @property {AttributeMetadataStorage} attributes - A storage mapping for attribute metadata, keyed by entity field names, enabling lookup of attribute configurations.
 * @property {AttributeMetadataStorage} tableAttributes - A storage mapping for attribute metadata, keyed by table column names (aliases), used for database interactions.
 * @property {RelationshipMetadataStorage} relationships - A storage for relationship metadata, facilitating the management of entity relationships.
 * @property {EntityClass} EntityClass - The constructor function of the entity class, allowing instantiation and further metadata enrichment.
 *
 * @param {EntityClass} entityClass - The constructor function of the entity class this metadata belongs to.
 * @param {string} tableClassName - The name of the table class instance that maps to the database table of the entity.
 */
class EntityMetadata {
  /**
   * The name of the table class instance to which this entity belongs
   */
  public readonly tableClassName: string; //
  /**
   * Attribute metadata, for looking up attribute metadata by entity key
   */
  public readonly attributes: AttributeMetadataStorage;
  /**
   * Attribute metadata, for looking up attribute metadata by table key
   */
  public readonly tableAttributes: AttributeMetadataStorage;

  /**
   * Relationship metadata. For looking up a relationship by entity key
   */
  public readonly relationships: RelationshipMetadataStorage;

  public readonly EntityClass: EntityClass;

  /**
   * Optional attribute of an entity, used with the `IdAttribute` decorator when an entity has a custom id field
   */
  public idField?: string;

  /**
   * Attribute metadata for the entity's `Searchable` attribute, when one is declared.
   * Reconciled from the searchable mark at metadata initialization
   */
  public searchableAttribute?: AttributeMetadata;

  /**
   * Attribute metadata for the entity's `SearchFilterable` attributes.
   * Reconciled from the filterable marks at metadata initialization
   */
  public readonly searchFilterableAttributes: AttributeMetadata[];

  /**
   * Zod schema for runtime validation on entity attributes. Validates all attributes (used on Create)
   */
  #schema?: ZodType<EntityAttributeValues>;

  /**
   * Zod schema for runtime validation on entity attributes. Validates partial attributes (used on Update)
   */
  #schemaPartial?: ZodType<EntityAttributeValues>;

  /**
   * Object containing zod attributes. Built programmatically via decorators and used to create schemas
   */
  #zodAttributes: Record<string, ZodType> = {};

  /**
   * Object containing zod attributes for partial (update) validation.
   * ObjectAttributes use their partialType; others use the standard type.
   */
  #zodPartialAttributes: Record<string, ZodType> = {};

  constructor(entityClass: EntityClass, tableClassName: string) {
    this.EntityClass = entityClass;

    this.tableClassName = tableClassName;
    this.attributes = {};
    this.tableAttributes = {};
    this.relationships = {};
    this.searchFilterableAttributes = [];
  }

  /**
   * Add attribute metadata to an entity
   * @param attrMeta
   */
  public addAttribute(attrMeta: AttributeMetadata): void {
    this.attributes[attrMeta.name] = attrMeta;
    this.tableAttributes[attrMeta.alias] = attrMeta;

    this.#zodAttributes[attrMeta.name] = attrMeta.type;
    this.#zodPartialAttributes[attrMeta.name] =
      attrMeta.partialType ?? attrMeta.type;
  }

  /**
   * Parse raw entity defined attributes (not reserved/relationship attributes) from input and ensure they are entity defined attributes.
   * Any reserved attributes such as primary key, sort key, id, type ,createdAt, updatedAt etc will be omitted.
   * If any attributes do not match their schema, a ValidationError is thrown
   * @param attributes
   */
  public parseRawEntityDefinedAttributes(
    attributes: EntityAttributeValues
  ): EntityAttributeValues {
    if (this.#schema === undefined) {
      const tableMeta = Metadata.getTable(this.tableClassName);
      const createAttributes = this.createZodAttributes();
      const omitKeys = this.filterReservedKeys(
        tableMeta.reservedKeys,
        createAttributes
      );
      this.#schema = z.object(createAttributes).omit(omitKeys);
    }

    try {
      return this.#schema.parse(attributes);
    } catch (error) {
      throw this.buildValidationError(error);
    }
  }

  /**
   * Partial parse raw entity defined attributes (not reserved/relationship attributes) from input and ensure they are entity defined attributes.
   * This is similar to `parseRawEntityDefinedAttributes` but will do a partial validation, only validating the entity defined attributes that are present and not rejected if fields are missing.
   * Any reserved attributes such as primary key, sort key, id, type ,createdAt, updatedAt etc will be omitted.
   * If any attributes do not match their schema, a ValidationError is thrown
   * @param attributes
   */
  public parseRawEntityDefinedAttributesPartial(
    attributes: EntityAttributeValues
  ): EntityAttributeValues {
    if (this.#schemaPartial === undefined) {
      const tableMeta = Metadata.getTable(this.tableClassName);
      const omitKeys = this.filterReservedKeys(
        tableMeta.reservedKeys,
        this.#zodPartialAttributes
      );
      this.#schemaPartial = z
        .object(this.#zodPartialAttributes)
        .omit(omitKeys)
        .partial()
        .transform((data: Record<string, unknown>) => {
          // Remove undefined values but keep null values
          const result: Record<string, unknown> = {};
          for (const key in data) {
            if (data[key] !== undefined) {
              result[key] = data[key];
            }
          }
          return result;
        });
    }

    try {
      return this.#schemaPartial.parse(attributes);
    } catch (error) {
      throw this.buildValidationError(error);
    }
  }

  /**
   * Constructs the entity before a write's attributes are validated.
   * Decorators register an entity's attributes, id field and table keys on
   * the entity's first construction, and an entity whose module loads after
   * metadata initialization may not have been constructed yet; validating
   * before that would strip every attribute of its own and skip the id field
   * check
   */
  private registerEntity(): void {
    new this.EntityClass();
  }

  /**
   * The zod attributes `create` validates against: each attribute's create
   * type, which leaves no room for `null` on a nullable attribute. A
   * polymorphic foreign key and its type field keep accepting `null` here,
   * because {@link assertPolymorphicPairs} rejects a `null` pair after the
   * schema, with its own message. Resolved when the schema is first built,
   * after metadata initialization has paired each type field with its
   * foreign key
   * @returns The zod attributes, keyed by attribute name
   */
  private createZodAttributes(): Record<string, ZodType> {
    return Object.fromEntries(
      Object.keys(this.#zodAttributes).map(name => {
        const attrMeta = this.attributes[name];
        const isPolymorphicPair =
          attrMeta.foreignKeyTargets !== undefined ||
          attrMeta.typeFieldFor !== undefined;
        return [
          name,
          isPolymorphicPair ? this.#zodAttributes[name] : attrMeta.createType
        ];
      })
    );
  }

  /**
   * Filters reserved keys to only include keys present in the given attributes.
   * Zod v4 throws on .omit() with keys not in the schema.
   */
  private filterReservedKeys(
    reservedKeys: Record<string, true>,
    attributes: Record<string, ZodType>
  ): Record<string, true> {
    const filtered: Record<string, true> = {};
    for (const key of Object.keys(reservedKeys)) {
      if (key in attributes) {
        filtered[key] = true;
      }
    }
    return filtered;
  }

  /**
   * Build validation errors with the cause
   * @param error
   */
  private buildValidationError(error: unknown): ValidationError {
    const errorOptions =
      error instanceof ZodError ? { cause: error.issues } : undefined;
    return new ValidationError("Validation errors", errorOptions);
  }

  /**
   * Returns all relationship metadata for the entity
   */
  public get allRelationships(): RelationshipMetadata[] {
    return Object.values(this.relationships);
  }

  /**
   * Returns the BelongsToRelationship  (bidirectional to parent) metadata for the entity
   */
  public get belongsToRelationships(): Array<
    BelongsToRelationship | PolymorphicBelongsToRelationship
  > {
    return Object.values(this.relationships).filter(rel =>
      isBelongsToRelationship(rel)
    );
  }

  /**
   * Returns the OwnedByRelationship (unidirectional to parent) relationship metadata for an entity
   */
  public get ownedByRelationships(): Array<
    OwnedByRelationship | PolymorphicOwnedByRelationship
  > {
    return Object.values(this.relationships).filter(relMeta =>
      isOwnedByRelationship(relMeta)
    );
  }

  /**
   * Returns the BelongsToRelationship and OwnedByRelationship metadata objects for an entity
   */
  public get belongsToOrOwnedByRelationships(): BelongsToOrOwnedByRelationship[] {
    return [...this.belongsToRelationships, ...this.ownedByRelationships];
  }

  /**
   * Returns the "Has" relationship metadata for the entity (EX: "HasMany")
   */
  public get hasRelationships(): HasRelationships {
    return Object.values(this.relationships).filter(
      relMeta =>
        isHasOneRelationship(relMeta) ||
        isHasManyRelationship(relMeta) ||
        isHasAndBelongsToManyRelationship(relMeta)
    );
  }

  /**
   * Returns attribute metadata for attributes that reference a foreign entity via {@link ForeignKeyAttribute}.
   * The returned metadata guarantees a non-null {@link ForeignKeyAttributeMetadata.foreignKeyTarget}.
   */
  public get foreignKeyAttributes(): ForeignKeyAttributeMetadata[] {
    return Object.values(this.attributes).filter(isForeignKeyAttributeMetadata);
  }

  /**
   * Returns foreign key attributes that are not linked through a relationship decorator.
   * These attributes rely on standalone referential integrity checks during create and update operations.
   */
  public get standaloneForeignKeyAttributes(): ForeignKeyAttributeMetadata[] {
    const associatedForeignKeys = new Set<string>(
      Object.values(this.relationships)
        .filter(isRelationshipMetadataWithForeignKey)
        .map(rel => rel.foreignKey.toString())
    );

    return this.foreignKeyAttributes.filter(
      attr => !associatedForeignKeys.has(attr.name)
    );
  }

  /**
   * Returns the entity's polymorphic foreign keys, each with its targets and
   * type field.
   */
  public get polymorphicForeignKeyAttributes(): PolymorphicForeignKeyAttributeMetadata[] {
    return Object.values(this.attributes).filter(
      isPolymorphicForeignKeyAttributeMetadata
    );
  }

  /**
   * Returns the BelongsTo and OwnedBy relationships a row maintains, each
   * resolved to the single target the row references. A polymorphic
   * relationship resolves from the row's type field; one the row's type does
   * not cover, or a row with no type, contributes nothing.
   *
   * @param row - The row's attributes, keyed by attribute name.
   * @returns The row's relationships, each with one target.
   */
  public resolveBelongsToOrOwnedByRelationships(
    row: object
  ): SingleTargetBelongsToOrOwnedBy[] {
    return this.belongsToOrOwnedByRelationships.reduce<
      SingleTargetBelongsToOrOwnedBy[]
    >((acc, rel) => {
      const resolved = resolveRelationshipTarget(
        rel,
        this.typeFieldValue(rel.foreignKey, row)
      );
      if (resolved !== undefined) acc.push(resolved);
      return acc;
    }, []);
  }

  /**
   * Returns the parents a row references through polymorphic foreign keys
   * whose target, for this row, no BelongsTo or OwnedBy relationship covers.
   *
   * A covered parent's existence is checked along with its link. An uncovered
   * one gets no link, so a write checks its existence on its own, as it does
   * for a standalone foreign key. A foreign key that is unset, or whose type
   * field names no target, references no parent here.
   *
   * @param row - The attributes being written, keyed by attribute name.
   * @returns Each uncovered parent's entity and id.
   */
  public unlinkedPolymorphicParents(row: object): PolymorphicParentReference[] {
    const linkedForeignKeys = new Set<string>(
      this.resolveBelongsToOrOwnedByRelationships(row).map(
        relMeta => relMeta.foreignKey
      )
    );

    return this.polymorphicForeignKeyAttributes.reduce<
      PolymorphicParentReference[]
    >((acc, attrMeta) => {
      if (linkedForeignKeys.has(attrMeta.name)) return acc;

      const id = this.attributeValue(row, attrMeta.name);
      const typeValue = this.typeFieldValue(attrMeta.name, row);
      const target = attrMeta.foreignKeyTargets.find(
        cls => cls.name === typeValue
      );
      if (isString(id) && target !== undefined) acc.push({ target, id });
      return acc;
    }, []);
  }

  /**
   * Returns the value a row stores in the type field of a foreign key, or
   * `undefined` when the foreign key is not polymorphic.
   *
   * @param foreignKey - The foreign key's attribute name.
   * @param row - The row's attributes, keyed by attribute name.
   */
  public typeFieldValue(foreignKey: string, row: object): unknown {
    if (!(foreignKey in this.attributes)) return undefined;
    const { typeField } = this.attributes[foreignKey];
    if (typeField === undefined) return undefined;
    return this.attributeValue(row, typeField);
  }

  /**
   * Returns the value a row holds for an attribute, by attribute name.
   *
   * @param row - The row's attributes, keyed by attribute name.
   * @param attribute - The attribute's name.
   */
  public attributeValue(row: object, attribute: string): unknown {
    return Reflect.get(row, attribute);
  }

  /**
   * Throws when a write sets one of a polymorphic foreign key and its type
   * field without the other. The pair identifies the parent, so both are set,
   * both are cleared, or neither is written.
   *
   * A create has no pair to clear: an entity created with no parent leaves
   * both out. A `null` pair there would be stored as `NULL` rather than
   * absent, which the pin on every later update and delete reads as a parent
   * being set, so it is rejected as the create's input type already rejects it.
   *
   * @param attributes - The attributes being written, keyed by attribute name.
   * @param operation - The write, which decides whether the pair may be cleared.
   * @throws {ValidationError} When a polymorphic foreign key and its type field are not written together, or a create passes `null` for them.
   */
  public assertPolymorphicPairs(
    attributes: object,
    operation: "create" | "update"
  ): void {
    for (const { name, typeField } of this.polymorphicForeignKeyAttributes) {
      const key = this.attributeValue(attributes, name);
      const type = this.attributeValue(attributes, typeField);
      const hasKey = key !== undefined;
      const hasType = type !== undefined;
      const keySet = hasKey && key !== null;
      const typeSet = hasType && type !== null;
      const entityName = this.EntityClass.name;

      if (hasKey !== hasType || keySet !== typeSet) {
        throw new ValidationError(
          `${entityName}.${name} and ${entityName}.${typeField} identify the parent together: set both, clear both, or leave both out`
        );
      }

      if (operation === "create" && hasKey && !keySet) {
        throw new ValidationError(
          `${entityName}.${name} and ${entityName}.${typeField} cannot be null on create: leave both out to create the entity with no parent`
        );
      }
    }
  }

  /**
   * Throws when an update sets the entity's id field, the property its
   * `@IdAttribute` marks, or the type field paired with an id field that is a
   * polymorphic foreign key. An id cannot change once the entity is created:
   * the id field and the entity's `id` always hold the same value, which also
   * builds its keys. Setting it to its current value is rejected too, so the
   * rule does not depend on a read.
   *
   * The update's input type already refuses these properties; this catches a
   * payload that bypasses the types, such as plain JavaScript or an `any`.
   *
   * @param attributes - The attributes passed to the update, keyed by attribute name.
   * @throws {ValidationError} When the update sets the id field or its paired type field.
   */
  public assertIdFieldNotUpdated(attributes: object): void {
    const { idField } = this;
    if (idField === undefined) return;
    const entityName = this.EntityClass.name;

    if (this.attributeValue(attributes, idField) !== undefined) {
      throw new ValidationError(
        `${entityName}.${idField} is ${entityName}'s id and cannot change: leave it out of the update`
      );
    }

    const typeField = this.polymorphicForeignKeyAttributes.find(
      attr => attr.name === idField
    )?.typeField;
    if (
      typeField !== undefined &&
      this.attributeValue(attributes, typeField) !== undefined
    ) {
      throw new ValidationError(
        `${entityName}.${typeField} names the parent of ${entityName}.${idField}, ${entityName}'s id, and cannot change: leave it out of the update`
      );
    }
  }

  /**
   * Validates a create's attributes: each against its schema, and each
   * polymorphic foreign key with its type field. A create and its prepared
   * form both run it, so a prepared create rejects exactly what the create
   * rejects, when it is prepared
   * @param attributes - The attributes passed to the create
   * @returns The entity defined attributes, parsed
   * @throws {ValidationError} When an attribute does not match its schema, or a polymorphic pair is incomplete or `null`
   */
  public parseCreateAttributes(
    attributes: EntityAttributeValues
  ): EntityAttributeValues {
    this.registerEntity();
    const entityAttrs = this.parseRawEntityDefinedAttributes(attributes);
    this.assertPolymorphicPairs(entityAttrs, "create");
    return entityAttrs;
  }

  /**
   * Validates an update's attributes: that the id field is left out, each one
   * given against its schema, and each polymorphic foreign key with its type
   * field. An update and its prepared forms all run it, so a prepared update
   * rejects exactly what the update rejects, when it is prepared
   * @param attributes - The attributes passed to the update
   * @returns The entity defined attributes given, parsed
   * @throws {ValidationError} When the update sets the id field, an attribute does not match its schema, or a polymorphic pair is not written together
   */
  public parseUpdateAttributes(
    attributes: EntityAttributeValues
  ): EntityAttributeValues {
    this.registerEntity();
    this.assertIdFieldNotUpdated(attributes);
    const entityAttrs = this.parseRawEntityDefinedAttributesPartial(attributes);
    this.assertPolymorphicPairs(entityAttrs, "update");
    return entityAttrs;
  }
}

export default EntityMetadata;
