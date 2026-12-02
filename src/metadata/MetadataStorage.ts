import type DynaRecord from "../DynaRecord.js";
import Logger from "../Logger.js";
import type {
  EntityClass,
  ForeignKeyProperty,
  MakeOptional,
  Optional
} from "../types.js";
import TableMetadata from "./TableMetadata.js";
import EntityMetadata from "./EntityMetadata.js";
import AttributeMetadata from "./AttributeMetadata.js";
import { FILTERABLE_ATTRIBUTE_KINDS } from "./filterScalarTypes.js";
import JoinTableMetadata from "./JoinTableMetadata.js";
import type VectorIndexMetadata from "./VectorIndexMetadata.js";
import type {
  VectorIndexConstructs,
  VectorIndexOptions
} from "./VectorIndexMetadata.js";
import VectorIndexRegistry from "./VectorIndexRegistry.js";
import { createRelationshipInstance } from "./relationship-metadata/utils.js";
import {
  PolymorphicOwnedByRelationship,
  type RelationshipMetadata
} from "./relationship-metadata/index.js";
import type {
  AttributeKind,
  AttributeMetadataStorage,
  DefaultFields,
  EntityMetadataStorage,
  JoinTableMetadataStorage,
  TableMetadataOptions,
  TableMetadataStorage,
  AttributeMetadataOptions
} from "./types.js";

/**
 * Whether each attribute kind's values are embeddable text for @Searchable.
 * Exhaustive over {@link AttributeKind} — adding a new kind fails compilation
 * here until the new kind declares a stance. Must stay in agreement with the
 * `Searchable` brand's type-level constraint in src/types.ts
 */
const SEARCHABLE_BY_KIND = {
  string: true,
  enum: true,
  number: false,
  boolean: false,
  date: false,
  object: false,
  foreignKey: false
} as const satisfies Record<AttributeKind, boolean>;

const attributeKindsWhere = (
  kindMap: Record<AttributeKind, boolean>
): AttributeKind[] =>
  (Object.keys(kindMap) as AttributeKind[]).filter(kind => kindMap[kind]);

const SEARCHABLE_ATTRIBUTE_KINDS = attributeKindsWhere(SEARCHABLE_BY_KIND);

/**
 * Central storage for managing and accessing all metadata related to entities, attributes, relationships, and tables within the ORM.
 * It provides methods for retrieving and adding metadata for entities and their corresponding tables, handling relationships
 * and attributes, and ensuring the proper initialization of metadata upon first access.
 */
class MetadataStorage {
  readonly #tables: TableMetadataStorage = {};
  readonly #entities: EntityMetadataStorage = {};
  readonly #joinTables: JoinTableMetadataStorage = {};
  /**
   * Owns every vector index concern — declarations, membership, ownership,
   * and their validation. Composed rather than inlined: the registry needs
   * the entity and table graphs only while resolving, so it receives them
   * at initialization instead of holding a reference back to this store
   */
  readonly #vectorIndexes = new VectorIndexRegistry();

  /**
   * The parents registering a uni-directional HasMany over each foreign key,
   * keyed by child entity name then foreign key. Reconciled in init(): over a
   * polymorphic foreign key they become one OwnedBy entry listing every
   * parent, where registration alone keeps only the first
   */
  readonly #ownedByParents: Record<
    string,
    Record<string, Array<EntityClass<DynaRecord>>>
  > = {};

  /**
   * Attributes registered under a name that a polymorphic foreign key also
   * claims for its type field, or the reverse. Recorded at registration,
   * because whichever registers last overwrites the other; reported in init()
   */
  readonly #typeFieldCollisions: Array<{
    entityName: string;
    attributeName: string;
  }> = [];

  /**
   * Side registry of @Searchable marks (attribute names keyed by entity name).
   * Layered decorators write here rather than into attribute metadata — no
   * TC39 decorator composition order guarantees the base attribute's metadata
   * exists when the layer runs. Reconciled against attribute metadata in init()
   */
  readonly #searchableAttributes: Record<string, string[]> = {};

  /**
   * Side registry of @SearchFilterable marks (attribute names keyed by entity
   * name). Reconciled against attribute metadata in init()
   */
  readonly #filterableAttributes: Record<string, string[]> = {};

  #initialized: boolean = false;

  /**
   * A metadata validation failure is cached and re-thrown on every subsequent
   * metadata access — otherwise the first operation would throw and later
   * operations would silently proceed on invalid metadata
   */
  #initializationError?: Error;

  /**
   * Returns entity metadata given an entity name
   * @param {string} entityName - Name of the entity
   * @returns Entity metadata
   */
  public getEntity(entityName: string): EntityMetadata {
    this.init();
    return this.#entities[entityName];
  }

  /**
   * Returns table metadata given a table name
   * @param {string} tableName - Name of the table
   * @returns Table metadata
   */
  public getTable(tableName: string): TableMetadata {
    this.init();
    return this.#tables[tableName];
  }

  /**
   * Returns table metadata for an entity given an entity name
   * @param {string} entityName - Name of the entity
   * @returns Table metadata
   */
  public getEntityTable(entityName: string): TableMetadata {
    this.init();
    const entityMetadata = this.getEntity(entityName);
    return this.getTable(entityMetadata.tableClassName);
  }

  /**
   * Returns JoinTable metadata by name
   * @param {string} joinTableName - Name of the JoinTable class
   * @returns joinTableName metadata
   */
  public getJoinTable(joinTableName: string): JoinTableMetadata[] {
    this.init();
    return this.#joinTables[joinTableName];
  }

  /**
   * Returns all entities that belong to a specific table
   * @param {string} tableClassName - Name of the table class
   * @returns Record of entity metadata keyed by entity class name
   */
  public getEntitiesForTable(tableClassName: string): EntityMetadataStorage {
    this.init();
    const entities: EntityMetadataStorage = {};
    for (const [entityName, entityMetadata] of Object.entries(this.#entities)) {
      if (entityMetadata.tableClassName === tableClassName) {
        entities[entityName] = entityMetadata;
      }
    }
    return entities;
  }

  /**
   * Returns attribute metadata for attributes defined keyed by entity key
   * @returns - {@link AttributeMetadataStorage}
   */
  public getEntityAttributes(entityName: string): AttributeMetadataStorage {
    const entityMetadata = this.getEntity(entityName);
    const tableMeta = this.getTable(entityMetadata.tableClassName);

    return {
      ...entityMetadata.attributes,
      ...tableMeta.defaultAttributes,
      [tableMeta.partitionKeyAttribute.name]: tableMeta.partitionKeyAttribute,
      [tableMeta.sortKeyAttribute.name]: tableMeta.sortKeyAttribute
    };
  }

  /**
   * Returns attribute metadata for attributes defined keyed by table alias
   * @param entityName - Name of the Entity class
   * @returns - {@link AttributeMetadataStorage}
   */
  public getEntityTableAttributes(
    entityName: string
  ): AttributeMetadataStorage {
    const entityMetadata = this.getEntity(entityName);
    const tableMeta = this.getTable(entityMetadata.tableClassName);

    return {
      ...entityMetadata.tableAttributes,
      ...tableMeta.defaultTableAttributes,
      [tableMeta.partitionKeyAttribute.alias]: tableMeta.partitionKeyAttribute,
      [tableMeta.sortKeyAttribute.alias]: tableMeta.sortKeyAttribute
    };
  }

  /**
   * Add a table to metadata storage
   * @param tableClassName
   * @param options
   */
  public addTable(tableClassName: string, options: TableMetadataOptions): void {
    this.#tables[tableClassName] = new TableMetadata(options, tableClassName);
  }

  /**
   * Add an entity to metadata storage. The table the entity belongs to is
   * resolved by walking the entity's class hierarchy until a class decorated
   * with the Table decorator is found, supporting entities that extend other
   * entities or intermediate abstract classes.
   * @param entityClass
   */
  public addEntity(entityClass: EntityMetadata["EntityClass"]): void {
    const tableClassName = this.resolveTableClassName(entityClass);
    this.#entities[entityClass.name] = new EntityMetadata(
      entityClass,
      tableClassName
    );
  }

  /**
   * Adds a relationship to an Entity's metadata storage
   * @param entityName
   * @param options
   */
  public addEntityRelationship(
    entityName: string,
    options: RelationshipMetadata
  ): void {
    const entityMetadata = this.#entities[entityName];

    if (options.type === "OwnedBy" && !("polymorphic" in options)) {
      const parents = ((this.#ownedByParents[entityName] ??= {})[
        options.foreignKey
      ] ??= []);
      if (!parents.includes(options.target)) parents.push(options.target);
    }

    if (!(options.propertyName in entityMetadata.relationships)) {
      entityMetadata.relationships[options.propertyName] =
        createRelationshipInstance(options);
    }
  }

  /**
   * Adds JoinTable metadata to storage
   * @param joinTableName
   * @param options
   */
  public addJoinTable(joinTableName: string, options: JoinTableMetadata): void {
    if (!(joinTableName in this.#joinTables)) {
      const meta = new JoinTableMetadata(options.entity, options.foreignKey);
      this.#joinTables[joinTableName] = [meta];
    } else if (this.#joinTables[joinTableName].length === 1) {
      // There can only be two tables in a join table
      const meta = new JoinTableMetadata(options.entity, options.foreignKey);
      this.#joinTables[joinTableName].push(meta);
    }
  }

  /**
   * Adds an attribute to an Entity's metadata storage
   * @param entityName
   * @param options
   */
  public addEntityAttribute(
    entityName: string,
    options: MakeOptional<AttributeMetadataOptions, "alias">
  ): void {
    const entityMetadata = this.#entities[entityName];
    const { defaultAttributes } = this.#tables[entityMetadata.tableClassName];

    const isDefaultField = options.attributeName in defaultAttributes;

    // A type field must be an attribute of its own. Registering it over a
    // default field or another attribute, or another attribute over it, would
    // silently replace one with the other. Registering the same attribute
    // again (every instance runs its initializers) is not a collision
    const isRegistered = options.attributeName in entityMetadata.attributes;
    if (
      (options.typeFieldFor !== undefined && isDefaultField) ||
      (isRegistered &&
        entityMetadata.attributes[options.attributeName].typeFieldFor !==
          options.typeFieldFor)
    ) {
      this.#typeFieldCollisions.push({
        entityName,
        attributeName: options.attributeName
      });
    }

    // The property is a default field assign it, otherwise instantiate new AttributeMetadata
    const meta = isDefaultField
      ? defaultAttributes[options.attributeName as DefaultFields]
      : new AttributeMetadata(options);
    entityMetadata.addAttribute(meta);
  }

  /**
   * Store the entities optional id field attribute. Used with @IdAttribute
   * @param entityName
   * @param fieldName
   */
  public addEntityIdField(entityName: string, fieldName: string): void {
    const entityMetadata = this.#entities[entityName];
    entityMetadata.idField = fieldName;
  }

  /**
   * Marks an entity attribute as the entity's searchable text. Used with
   * @Searchable. The mark is reconciled against attribute metadata at
   * metadata initialization
   * @param entityName
   * @param attributeName
   */
  public addSearchableAttribute(
    entityName: string,
    attributeName: string
  ): void {
    this.addAttributeMark(
      this.#searchableAttributes,
      entityName,
      attributeName
    );
  }

  /**
   * Marks an entity attribute as an inline filter on the vector indexes
   * containing the entity. Used with @SearchFilterable. The mark is
   * reconciled against attribute metadata at metadata initialization
   * @param entityName
   * @param attributeName
   */
  public addFilterableAttribute(
    entityName: string,
    attributeName: string
  ): void {
    this.addAttributeMark(
      this.#filterableAttributes,
      entityName,
      attributeName
    );
  }

  /**
   * Records a decorator mark in a side registry, deduplicating repeat
   * applications
   * @param registry - The side registry to record into
   * @param entityName - Name of the entity the mark applies to
   * @param attributeName - Name of the marked attribute
   */
  private addAttributeMark(
    registry: Record<string, string[]>,
    entityName: string,
    attributeName: string
  ): void {
    const marks = (registry[entityName] ??= []);
    if (!marks.includes(attributeName)) {
      marks.push(attributeName);
    }
  }

  /**
   * Adds the partition key attribute to Table metadata storage
   * @param entityClass
   * @param options
   */
  public addPartitionKeyAttribute(
    entityClass: DynaRecord,
    options: Parameters<TableMetadata["addPartitionKeyAttribute"]>[number]
  ): void {
    const tableMetadata = this.getEntityTableMetadata(entityClass);

    if (tableMetadata !== undefined) {
      tableMetadata.addPartitionKeyAttribute(options);
    }
  }

  /**
   * Adds the sort key attribute to Table metadata storage
   * @param entityClass
   * @param options
   */
  public addSortKeyAttribute(
    entityClass: DynaRecord,
    options: Parameters<TableMetadata["addPartitionKeyAttribute"]>[number]
  ): void {
    const tableMetadata = this.getEntityTableMetadata(entityClass);

    if (tableMetadata !== undefined) {
      tableMetadata.addSortKeyAttribute(options);
    }
  }

  /**
   * Registers a table's complete vector index declarations. Intentionally
   * never triggers initialization — index constants are declared at module
   * evaluation, while the entity graph is still filling in
   * @param tableClassName - Name of the table class the indexes are defined on
   * @param defs - Declarations keyed by export name; see {@link VectorIndexOptions}
   * @returns The registered vector index constructs, keyed as declared
   */
  public addVectorIndexes<const T extends Record<string, VectorIndexOptions>>(
    tableClassName: string,
    defs: T
  ): VectorIndexConstructs<T> {
    if (!(tableClassName in this.#tables)) {
      throw new Error(
        `vectorIndexes can only be defined on a table class decorated with @Table. ${tableClassName} is not a registered table`
      );
    }

    return this.#vectorIndexes.register(tableClassName, defs);
  }

  /**
   * Returns the vector indexes defined on a table
   * @param tableClassName - Name of the table class
   * @returns Array of vector index metadata
   */
  public getVectorIndexes(tableClassName: string): VectorIndexMetadata[] {
    this.init();
    return this.#vectorIndexes.indexesFor(tableClassName);
  }

  /**
   * Returns the vector index that owns a searchable entity — the index whose
   * membership contains it, whose model embeds it, and whose vector
   * attribute its vectors are written under
   * @param entityName - Name of the searchable entity
   * @returns The owning vector index, or undefined for non-searchable entities
   */
  public getOwningVectorIndex(
    entityName: string
  ): Optional<VectorIndexMetadata> {
    this.init();
    return this.#vectorIndexes.owningIndexFor(entityName);
  }

  /**
   * Returns the vector attributes a searchable entity's row must not carry —
   * every index on its table except its owner. Vector writes REMOVE these so
   * an entity moved between indexes leaves no stale vector behind
   * @param entityName - Name of the searchable entity
   * @returns The sibling indexes' vector attributes, empty when the table has one index
   */
  public getSiblingVectorAttributes(entityName: string): string[] {
    this.init();
    return this.#vectorIndexes.siblingAttributesFor(entityName);
  }

  /**
   * Initialize metadata object.
   *
   * Vector search reconciliation and validation run after the initialized
   * flag is set (accessor calls during init would re-enter it — infinite
   * recursion). A validation failure is cached and re-thrown on every
   * subsequent metadata access. Validation completeness is scoped to the
   * entity modules already evaluated at first metadata access — an entity
   * module loaded after initialization is registered but never reconciled
   * or validated.
   */
  private init(): void {
    if (!this.#initialized) {
      // Initialize all entities once to trigger Attribute decorators and fill metadata object
      Object.values(this.#entities).forEach(
        entityMeta => new entityMeta.EntityClass()
      );
      this.#initialized = true;
      try {
        this.initVectorSearch();
        this.reconcilePolymorphicOwnedBy();
        this.validatePolymorphicForeignKeys();
        this.validateRelationshipForeignKeys();
      } catch (error) {
        this.#initializationError =
          error instanceof Error ? error : new Error(String(error));
      }
    }

    if (this.#initializationError !== undefined) {
      throw this.#initializationError;
    }
  }

  /**
   * Turns the uni-directional HasMany parents of each polymorphic foreign key
   * into one OwnedBy entry listing every parent, so each row resolves its link
   * from its type field. This applies even with a single parent: a
   * single-target entry would put every row's link in that parent's
   * partition, whatever the row's type. Foreign keys with a single target
   * keep the entry registration created, unchanged.
   */
  private reconcilePolymorphicOwnedBy(): void {
    for (const [entityName, byForeignKey] of Object.entries(
      this.#ownedByParents
    )) {
      const entityMeta = this.#entities[entityName];

      for (const [foreignKey, parents] of Object.entries(byForeignKey)) {
        if (!(foreignKey in entityMeta.attributes)) continue;
        if (entityMeta.attributes[foreignKey].foreignKeyTargets === undefined) {
          continue;
        }

        entityMeta.relationships[foreignKey] =
          new PolymorphicOwnedByRelationship({
            propertyName: foreignKey as keyof DynaRecord,
            foreignKey: foreignKey as ForeignKeyProperty,
            targets: parents
          });
      }
    }
  }

  /**
   * Checks every polymorphic foreign key and the relationships through it,
   * once every entity is registered.
   *
   * @throws When a polymorphic foreign key names no type field, or a type field that is also another attribute or a relationship.
   * @throws When a polymorphic foreign key lists its own entity among its targets.
   * @throws When a BelongsTo's targets differ from its foreign key's.
   * @throws When a parent declares a uni-directional HasMany over a foreign key the child also has a BelongsTo through.
   * @throws When a parent declares a HasOne or two-way HasMany over a polymorphic foreign key the child has no BelongsTo through, since nothing would write that parent's links.
   */
  private validatePolymorphicForeignKeys(): void {
    for (const [entityName, entityMeta] of Object.entries(this.#entities)) {
      const entity = entityMeta.EntityClass;
      const relationships = Object.values(entityMeta.relationships);

      for (const rel of relationships) {
        if (rel.type !== "BelongsTo") continue;
        const declaredAt = `${entityName}.${rel.propertyName}`;
        const targets =
          rel.foreignKey in entityMeta.attributes
            ? entityMeta.attributes[rel.foreignKey].foreignKeyTargets
            : undefined;

        if ("polymorphic" in rel) {
          if (targets === undefined) {
            throw new Error(
              `${declaredAt} lists several targets, but ${entityName}.${rel.foreignKey} is not a polymorphic foreign key`
            );
          }
          if (!sameEntities(rel.targets, targets)) {
            throw new Error(
              `${declaredAt} lists ${namesOf(rel.targets)}, but ${entityName}.${rel.foreignKey} references ${namesOf(targets)}: a BelongsTo must list exactly its foreign key's targets`
            );
          }
        } else if (targets !== undefined) {
          throw new Error(
            `${declaredAt} names one target, but ${entityName}.${rel.foreignKey} references ${namesOf(targets)}: list every one`
          );
        }
      }

      for (const attr of Object.values(entityMeta.attributes)) {
        const targets = attr.foreignKeyTargets;
        if (targets === undefined) continue;
        const keyName = `${entityName}.${attr.name}`;

        const { typeField } = attr;
        if (typeField === undefined) {
          throw new Error(
            `${keyName} references several entities but names no type field: set 'discriminator' to the property that records which one it references`
          );
        }

        if (
          this.#typeFieldCollisions.some(
            collision =>
              collision.entityName === entityName &&
              collision.attributeName === typeField
          ) ||
          entityMeta.attributes[typeField].typeFieldFor !== attr.name
        ) {
          throw new Error(
            `${keyName} names '${typeField}' as its type field, but ${entityName} also uses '${typeField}' for another attribute: the type field must be a property of its own`
          );
        }

        if (typeField in entityMeta.relationships) {
          throw new Error(
            `${keyName} names '${typeField}' as its type field, but ${entityName}.${typeField} is a relationship: the type field must be a property of its own`
          );
        }

        if (targets.some(target => target === entity)) {
          throw new Error(
            `${keyName} lists ${entityName} among its targets: a polymorphic foreign key cannot reference its own entity`
          );
        }

        const belongsTo = relationships.find(
          rel => rel.type === "BelongsTo" && rel.foreignKey === attr.name
        );

        for (const [parentName, parentMeta] of Object.entries(this.#entities)) {
          for (const rel of Object.values(parentMeta.relationships)) {
            if (rel.type !== "HasOne" && rel.type !== "HasMany") continue;
            if (rel.target !== entity || rel.foreignKey !== attr.name) continue;

            const declaredAt = `${parentName}.${rel.propertyName}`;

            if (rel.type === "HasMany" && rel.uniDirectional === true) {
              if (belongsTo !== undefined) {
                throw new Error(
                  `${declaredAt} is a uniDirectional HasMany through ${keyName}, but ${entityName}.${belongsTo.propertyName} is a BelongsTo through the same foreign key, which keeps a copy of every target in ${entityName}'s partition: remove uniDirectional or the BelongsTo`
                );
              }
            } else if (belongsTo === undefined) {
              throw new Error(
                `${declaredAt} is a ${rel.type} through ${keyName}, but ${entityName} declares no BelongsTo through it, so nothing would write ${parentName}'s links: add the BelongsTo, or make the relationship a uniDirectional HasMany`
              );
            }
          }
        }
      }
    }
  }

  /**
   * Checks that every HasOne and HasMany names a foreign key on its target
   * that references the entity declaring the relationship. dyna-record writes
   * a foreign key's links only into the partitions of the entities it
   * references, so a relationship through a foreign key to some other entity
   * is always empty.
   *
   * A polymorphic foreign key that does not list the declaring entity is an
   * error. A single-target foreign key to another entity is logged as a
   * warning, because rejecting it would break applications that already
   * declare one; the types reject both. A foreign key with no attribute
   * metadata (a bare, undecorated `ForeignKey`) names no target and is not
   * checked.
   *
   * @throws When a HasOne or HasMany names a polymorphic foreign key that does not reference its entity.
   */
  private validateRelationshipForeignKeys(): void {
    for (const entityMeta of Object.values(this.#entities)) {
      const parent = entityMeta.EntityClass;

      for (const rel of Object.values(entityMeta.relationships)) {
        if (rel.type !== "HasOne" && rel.type !== "HasMany") continue;

        const { attributes } = this.#entities[rel.target.name];
        if (!(rel.foreignKey in attributes)) continue;

        const foreignKey = attributes[rel.foreignKey];

        const declaredAt = `${parent.name}.${rel.propertyName}`;
        const keyName = `${rel.target.name}.${foreignKey.name}`;

        if (foreignKey.foreignKeyTargets !== undefined) {
          if (!foreignKey.foreignKeyTargets.some(target => target === parent)) {
            const targets = foreignKey.foreignKeyTargets
              .map(target => target.name)
              .join(", ");
            throw new Error(
              `${declaredAt} is a ${rel.type} through ${keyName}, a polymorphic foreign key that references ${targets}, not ${parent.name}`
            );
          }
          continue;
        }

        const target = foreignKey.foreignKeyTarget;
        if (target !== undefined && target !== parent) {
          Logger.warn(
            `${declaredAt} is a ${rel.type} through ${keyName}, which references ${target.name}, not ${parent.name}. dyna-record writes its links only for ${target.name}, so this relationship is always empty`
          );
        }
      }
    }
  }

  /**
   * Reconciles the @Searchable/@SearchFilterable side registries and vector
   * index definitions against attribute metadata, and runs every vector
   * search validation. Operates on the stores directly
   */
  private initVectorSearch(): void {
    this.reconcileSearchableMarks();
    this.reconcileFilterableMarks();
    this.#vectorIndexes.resolve({
      entities: this.#entities,
      tables: this.#tables
    });
  }

  /**
   * Reconciles the searchable marks written by the layered `@Searchable`
   * decorator against the attribute metadata registered by the base attribute
   * decorators. Rejects multiple @Searchable attributes on an entity and
   * @Searchable marks that do not resolve to a string attribute
   */
  private reconcileSearchableMarks(): void {
    for (const [entityName, marks] of Object.entries(
      this.#searchableAttributes
    )) {
      if (!(entityName in this.#entities)) continue;
      const entityMetadata = this.#entities[entityName];

      if (marks.length > 1) {
        throw new Error(
          `Entity ${entityName} declares @Searchable on multiple attributes (${marks.join(
            ", "
          )}). Only one searchable attribute is allowed per entity`
        );
      }

      const [attributeName] = marks;
      if (
        !this.isMarkedAttributeValid(
          entityMetadata,
          attributeName,
          SEARCHABLE_ATTRIBUTE_KINDS
        )
      ) {
        throw new Error(
          `@Searchable on ${entityName}.${attributeName} must be layered over a string or enum attribute decorator (EX: @StringAttribute, @EnumAttribute)`
        );
      }
      entityMetadata.searchableAttribute =
        entityMetadata.attributes[attributeName];
    }
  }

  /**
   * Reconciles the filterable marks written by the layered `@SearchFilterable`
   * decorator against the attribute metadata registered by the base attribute
   * decorators. Rejects marks that do not resolve to a registered attribute
   */
  private reconcileFilterableMarks(): void {
    for (const [entityName, marks] of Object.entries(
      this.#filterableAttributes
    )) {
      if (!(entityName in this.#entities)) continue;
      const entityMetadata = this.#entities[entityName];

      for (const attributeName of marks) {
        if (
          !this.isMarkedAttributeValid(
            entityMetadata,
            attributeName,
            FILTERABLE_ATTRIBUTE_KINDS
          )
        ) {
          throw new Error(
            `@SearchFilterable on ${entityName}.${attributeName} must be layered over a string, number, enum, or foreign key attribute decorator (EX: @StringAttribute)`
          );
        }
        entityMetadata.searchFilterableAttributes.push(
          entityMetadata.attributes[attributeName]
        );
      }
    }
  }

  /**
   * Whether a decorator mark resolves to a registered attribute of an
   * allowed kind
   * @param entityMetadata - Metadata of the marked entity
   * @param attributeName - Name of the marked attribute
   * @param allowedKinds - The attribute kinds the mark's decorator allows
   * @returns Whether the mark is valid
   */
  private isMarkedAttributeValid(
    entityMetadata: EntityMetadata,
    attributeName: string,
    allowedKinds: AttributeKind[]
  ): boolean {
    return (
      attributeName in entityMetadata.attributes &&
      allowedKinds.includes(entityMetadata.attributes[attributeName].kind)
    );
  }

  /**
   * Walks an entity class's hierarchy and returns the name of the first
   * ancestor registered as a table via the Table decorator. Throws if the
   * entity does not extend a table class anywhere in its hierarchy.
   * @param entityClass
   * @returns Name of the table class the entity belongs to
   */
  private resolveTableClassName(
    entityClass: EntityMetadata["EntityClass"]
  ): string {
    let current: unknown = Object.getPrototypeOf(entityClass);

    // The constructor chain ends at Function.prototype, whose name is ""
    while (typeof current === "function" && current.name !== "") {
      if (current.name in this.#tables) return current.name;
      current = Object.getPrototypeOf(current);
    }

    throw new Error(
      `Entity ${entityClass.name} must extend a class decorated with @Table, either directly or through its class hierarchy`
    );
  }

  /**
   * Recursively search prototype chain and return TableMetadata for an entity class if it exists
   * @param classPrototype
   * @returns
   */
  private getEntityTableMetadata(
    classPrototype: DynaRecord
  ): TableMetadata | undefined {
    const protoType = Object.getPrototypeOf(
      classPrototype
    ) as DynaRecord | null;

    if (protoType === null) return;

    if (protoType.constructor.name in this.#tables) {
      return this.#tables[protoType.constructor.name];
    } else {
      return this.getEntityTableMetadata(protoType);
    }
  }
}

export default MetadataStorage;

/**
 * Whether two lists hold the same entity classes, in any order.
 */
const sameEntities = (
  a: ReadonlyArray<EntityClass<DynaRecord>>,
  b: ReadonlyArray<EntityClass<DynaRecord>>
): boolean => a.length === b.length && a.every(cls => b.includes(cls));

/**
 * The names of entity classes, for error messages.
 */
const namesOf = (classes: ReadonlyArray<EntityClass<DynaRecord>>): string =>
  classes.map(cls => cls.name).join(", ");
