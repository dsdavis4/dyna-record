import type DynaRecord from "../DynaRecord.js";
import type {
  EntityClass,
  ForeignKeyProperty,
  MakeOptional,
  Optional
} from "../types.js";
import TableMetadata from "./TableMetadata.js";
import EntityMetadata from "./EntityMetadata.js";
import { z } from "zod";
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
  declaresRelationshipTo,
  isRelationshipMetadataWithForeignKey,
  relationshipTargets
} from "./utils.js";
import {
  PolymorphicOwnedByRelationship,
  type RelationshipMetadata,
  type RelationshipMetadataOptions
} from "./relationship-metadata/index.js";
import type {
  AttributeKind,
  AttributeMetadataStorage,
  DefaultFields,
  EntityMetadataStorage,
  JoinTableMetadataStorage,
  TableMetadataOptions,
  TableMetadataStorage,
  AttributeMetadataOptions,
  RelationshipMetadataWithForeignKey,
  TypeFieldDeclaration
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
 * A property stored under a table attribute name: an entity attribute, a
 * default field or a key
 *
 * @property {string} property - The property's name. Two claims with the same property are the same property, registered more than once
 * @property {string} label - How the property is named in errors
 * @property {string} alias - The table attribute it is stored under
 */
interface StoredNameClaim {
  property: string;
  label: string;
  alias: string;
}

/**
 * The claims a table makes on its own: its default fields, then its partition
 * and sort keys. A key is registered only when an entity on the table is first
 * constructed; until then the table holds a placeholder with no property name,
 * whose alias is not the key's, so a placeholder makes no claim
 * @param tableMeta - The table's metadata
 * @returns The claims, in that order
 */
const tableStoredNameClaims = (tableMeta: TableMetadata): StoredNameClaim[] => [
  ...Object.values(tableMeta.defaultAttributes).map(attr => ({
    property: attr.name,
    label: `default field ${attr.name}`,
    alias: attr.alias
  })),
  ...[
    { kind: "partition key", attr: tableMeta.partitionKeyAttribute },
    { kind: "sort key", attr: tableMeta.sortKeyAttribute }
  ]
    .filter(({ attr }) => attr.name !== "")
    .map(({ kind, attr }) => ({
      property: attr.name,
      label: `${kind} ${attr.name}`,
      alias: attr.alias
    }))
];

/**
 * Throws on the first table attribute name two different properties are
 * stored under. dyna-record maps a property to an item by that name, so the
 * second property's value overwrites the first's on every write, and a read
 * gives the stored value to only one of them
 * @param owner - The entity or table the claims belong to, as named in the error
 * @param claims - The claims, in the order they are reported
 * @throws When two different properties are stored under the same name
 */
const assertDistinctStoredNames = (
  owner: string,
  claims: StoredNameClaim[]
): void => {
  const claimed = new Map<string, StoredNameClaim>();
  for (const claim of claims) {
    const first = claimed.get(claim.alias);
    if (first === undefined) {
      claimed.set(claim.alias, claim);
    } else if (first.property !== claim.property) {
      throw new Error(
        `${owner} stores ${first.label} and ${claim.label} under the same table attribute '${claim.alias}': give each its own alias`
      );
    }
  }
};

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
   * Side registry of @TypeFieldAttribute declarations, keyed by entity name.
   * A type field records its foreign key's targets, which the key's decorator
   * holds and may register after it, so each is paired with its foreign key
   * and registered as an attribute in init()
   */
  readonly #typeFields: Record<string, TypeFieldDeclaration[]> = {};

  /**
   * Each polymorphic foreign key's type field, keyed by entity name and then
   * foreign key name, once init() has paired them. A registration of the
   * foreign key after the pairing keeps it, so none can drop the type field
   */
  readonly #pairedTypeFields = new Map<string, Map<string, string>>();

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

  /**
   * The decorator registrations already applied to each entity class. Every
   * instance runs its class's decorator initializers, so a registration is
   * recorded once it has succeeded and skipped on later constructions. Keyed
   * by the class, not its name, and by each decorator use, so a subclass that
   * redeclares a base class field still applies its own registration after
   * the base class's
   */
  readonly #registrations = new WeakMap<object, WeakSet<object>>();

  /**
   * Counts registration writes that change an entity's merged attribute
   * maps: tables, entities, attributes and table keys. A cached map built at
   * an older count is rebuilt on its next read
   */
  #registrationVersion = 0;

  /**
   * Each entity's merged attribute maps, as last built. See
   * {@link getEntityAttributes}
   */
  readonly #attributeMaps = new Map<string, MergedAttributeMaps>();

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
   * Whether a class of this name was registered with `@Table`
   * @param {string} tableClassName - Name of the class
   * @returns true for a table class
   */
  public hasTable(tableClassName: string): boolean {
    this.init();
    return Object.hasOwn(this.#tables, tableClassName);
  }

  /**
   * Whether a class of this name was registered with `@Entity`
   * @param {string} entityName - Name of the class
   * @returns true for an entity class
   */
  public hasEntity(entityName: string): boolean {
    this.init();
    return Object.hasOwn(this.#entities, entityName);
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
   * Returns the name of the table class a class belongs to: the class itself
   * when it is decorated with `@Table`, else its nearest ancestor that is
   * @param tableOrEntityClass - A table class, or an entity or abstract base class that extends one
   * @returns Name of the table class, or undefined when no class in the hierarchy is a table
   */
  public getOwningTableClassName(
    tableOrEntityClass: abstract new (...args: never[]) => DynaRecord
  ): string | undefined {
    this.init();
    return this.findTableClassName(tableOrEntityClass);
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
    return this.getMergedAttributeMaps(entityName).attributes;
  }

  /**
   * Returns attribute metadata for attributes defined keyed by table alias
   * @param entityName - Name of the Entity class
   * @returns - {@link AttributeMetadataStorage}
   */
  public getEntityTableAttributes(
    entityName: string
  ): AttributeMetadataStorage {
    return this.getMergedAttributeMaps(entityName).tableAttributes;
  }

  /**
   * Returns an entity's attributes merged with its table's default fields and
   * keys, keyed by property name and by table alias. Every row read needs
   * them, so they are built once and reused until a registration write makes
   * them stale. They are frozen because every caller shares them
   * @param entityName - Name of the Entity class
   * @returns The merged maps
   */
  private getMergedAttributeMaps(entityName: string): MergedAttributeMaps {
    const entityMetadata = this.getEntity(entityName);

    const cached = this.#attributeMaps.get(entityName);
    if (cached?.version === this.#registrationVersion) return cached;

    const tableMeta = this.getTable(entityMetadata.tableClassName);
    const maps: MergedAttributeMaps = {
      version: this.#registrationVersion,
      attributes: Object.freeze({
        ...entityMetadata.attributes,
        ...tableMeta.defaultAttributes,
        [tableMeta.partitionKeyAttribute.name]: tableMeta.partitionKeyAttribute,
        [tableMeta.sortKeyAttribute.name]: tableMeta.sortKeyAttribute
      }),
      tableAttributes: Object.freeze({
        ...entityMetadata.tableAttributes,
        ...tableMeta.defaultTableAttributes,
        [tableMeta.partitionKeyAttribute.alias]:
          tableMeta.partitionKeyAttribute,
        [tableMeta.sortKeyAttribute.alias]: tableMeta.sortKeyAttribute
      })
    };
    this.#attributeMaps.set(entityName, maps);
    return maps;
  }

  /**
   * Applies a decorator registration the first time an instance of a class
   * runs it, and skips it on every later construction of that class. The
   * registration is recorded only after it returns, so one that throws runs,
   * and throws, again on the next construction
   * @param instance - The instance being constructed
   * @param registration - The token identifying one use of a decorator
   * @param register - The registration, called with the instance
   */
  public registerOnce<T extends object>(
    instance: T,
    registration: object,
    register: (this: T) => void
  ): void {
    const entityClass = instance.constructor;
    if (this.#registrations.get(entityClass)?.has(registration) === true) {
      return;
    }

    register.call(instance);

    let registered = this.#registrations.get(entityClass);
    if (registered === undefined) {
      registered = new WeakSet();
      this.#registrations.set(entityClass, registered);
    }
    registered.add(registration);
  }

  /**
   * Add a table to metadata storage
   * @param tableClassName
   * @param options
   */
  public addTable(tableClassName: string, options: TableMetadataOptions): void {
    this.#tables[tableClassName] = new TableMetadata(options, tableClassName);
    this.#registrationVersion++;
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
    this.#registrationVersion++;
  }

  /**
   * Adds a relationship to an Entity's metadata storage
   * @param entityName
   * @param options
   */
  public addEntityRelationship(
    entityName: string,
    options: RelationshipMetadataOptions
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
  public addJoinTable(
    joinTableName: string,
    options: Pick<JoinTableMetadata, "entity" | "foreignKey">
  ): void {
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

    const pairedTypeField = this.#pairedTypeFields
      .get(entityName)
      ?.get(options.attributeName);

    // The property is a default field assign it, otherwise instantiate new AttributeMetadata
    const meta = isDefaultField
      ? defaultAttributes[options.attributeName as DefaultFields]
      : new AttributeMetadata(
          pairedTypeField === undefined
            ? options
            : { ...options, typeField: pairedTypeField }
        );
    entityMetadata.addAttribute(meta);
    this.#registrationVersion++;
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
   * Records a type field declared with @TypeFieldAttribute. It is paired with
   * its polymorphic foreign key and registered as an attribute at metadata
   * initialization. A subclass that redeclares a base class's type field
   * records it under the same entity again, so a declaration already recorded
   * is not recorded again
   * @param entityName - The entity declaring the type field.
   * @param declaration - The type field's property, foreign key and alias.
   */
  public addTypeField(
    entityName: string,
    declaration: TypeFieldDeclaration
  ): void {
    const declarations = (this.#typeFields[entityName] ??= []);
    if (
      !declarations.some(
        declared => declared.attributeName === declaration.attributeName
      )
    ) {
      declarations.push(declaration);
    }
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
      this.#registrationVersion++;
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
      this.#registrationVersion++;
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
        this.reconcileTypeFields();
        this.validateTableStoredNames();
        this.validateEntityStoredNames();
        this.initVectorSearch();
        this.reconcilePolymorphicOwnedBy();
        this.validatePolymorphicForeignKeys();
        this.validateRelationshipForeignKeys();
        this.validateBelongsToLinks();
        this.validateDistinctPartitionTypes();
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
   * @throws When a polymorphic foreign key has no type field.
   * @throws When a polymorphic foreign key lists its own entity among its targets.
   * @throws When a BelongsTo's targets differ from its foreign key's.
   * @throws When a parent declares a uni-directional HasMany over a foreign key the child also has a BelongsTo through.
   * @throws When a parent declares a HasOne or two-way HasMany over a polymorphic foreign key the child has no BelongsTo through, since nothing would write that parent's links.
   * @throws When a polymorphic BelongsTo names a target that declares no HasOne or HasMany back through its foreign key, since that target's link has no shape to be written in.
   */
  private validatePolymorphicForeignKeys(): void {
    for (const [entityName, entityMeta] of Object.entries(this.#entities)) {
      this.validateBelongsToTargets(entityName, entityMeta);

      for (const attr of Object.values(entityMeta.attributes)) {
        const targets = attr.foreignKeyTargets;
        if (targets === undefined) continue;
        const keyName = `${entityName}.${attr.name}`;

        this.validateTypeField(attr, keyName);

        if (targets.some(target => target === entityMeta.EntityClass)) {
          throw new Error(
            `${keyName} lists ${entityName} among its targets: a polymorphic foreign key cannot reference its own entity`
          );
        }

        const belongsTo = Object.values(entityMeta.relationships).find(
          rel => rel.type === "BelongsTo" && rel.foreignKey === attr.name
        );

        this.validateParentsThroughPolymorphicKey(
          entityMeta,
          attr.name,
          keyName,
          belongsTo
        );

        if (belongsTo !== undefined) {
          this.validatePolymorphicLinkShapes(
            entityMeta,
            attr.name,
            keyName,
            belongsTo,
            targets
          );
        }
      }
    }
  }

  /**
   * Checks that each BelongsTo of an entity lists the targets of its foreign
   * key: every one of them for a polymorphic foreign key, and one for a
   * single-target foreign key.
   *
   * @param entityName - The entity's name.
   * @param entityMeta - The entity's metadata.
   * @throws When a BelongsTo lists several targets through a foreign key that is not polymorphic, lists different targets from its polymorphic foreign key, or names one target for a polymorphic foreign key.
   */
  private validateBelongsToTargets(
    entityName: string,
    entityMeta: EntityMetadata
  ): void {
    for (const rel of Object.values(entityMeta.relationships)) {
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
  }

  /**
   * Pairs each type field declared with @TypeFieldAttribute with its
   * polymorphic foreign key, and registers it as an enum attribute of the
   * foreign key's target names, nullable when the foreign key is. The foreign
   * key's metadata is registered again, naming its type field, and keeps
   * naming it through any later registration of the key.
   *
   * Runs first in init(), as the type fields were registered as attributes by
   * their decorators before: every later step sees them. A polymorphic
   * foreign key left with no type field is reported by
   * {@link validatePolymorphicForeignKeys}.
   *
   * @throws When a type field's foreign key is not a polymorphic foreign key of the same entity.
   * @throws When a type field's property is also another attribute, a default field or a relationship.
   * @throws When two type fields name the same foreign key.
   */
  private reconcileTypeFields(): void {
    for (const [entityName, declarations] of Object.entries(this.#typeFields)) {
      if (!(entityName in this.#entities)) continue;
      const entityMeta = this.#entities[entityName];
      const { defaultAttributes } = this.#tables[entityMeta.tableClassName];
      const pairs = new Map<string, string>();
      this.#pairedTypeFields.set(entityName, pairs);

      for (const { attributeName, foreignKey, alias } of declarations) {
        const declaredAt = `${entityName}.${attributeName}`;
        const keyName = `${entityName}.${foreignKey}`;
        const keyMeta =
          foreignKey in entityMeta.attributes
            ? entityMeta.attributes[foreignKey]
            : undefined;

        if (keyMeta?.foreignKeyTargets === undefined) {
          throw new Error(
            `${declaredAt} is the type field of ${keyName}, but ${keyName} is not a polymorphic foreign key: name a foreign key declared with several targets`
          );
        }

        if (
          attributeName in entityMeta.attributes ||
          attributeName in defaultAttributes
        ) {
          throw new Error(
            `${declaredAt} is the type field of ${keyName}, but ${entityName} also uses '${attributeName}' for another attribute: the type field must be a property of its own`
          );
        }

        if (attributeName in entityMeta.relationships) {
          throw new Error(
            `${declaredAt} is the type field of ${keyName}, but ${declaredAt} is a relationship: the type field must be a property of its own`
          );
        }

        const otherTypeField = pairs.get(foreignKey);
        if (otherTypeField !== undefined) {
          throw new Error(
            `${keyName} has two type fields, ${entityName}.${otherTypeField} and ${declaredAt}: declare one`
          );
        }
        pairs.set(foreignKey, attributeName);

        const [first, ...rest] = keyMeta.foreignKeyTargets.map(
          target => target.name
        );
        this.addEntityAttribute(entityName, {
          attributeName,
          kind: "enum",
          nullable: keyMeta.nullable,
          type: z.enum([first, ...rest]),
          enumValues: [first, ...rest],
          typeFieldFor: foreignKey,
          alias
        });
        // Registered again so its metadata names the type field
        this.addEntityAttribute(entityName, {
          attributeName: foreignKey,
          kind: keyMeta.kind,
          nullable: keyMeta.nullable,
          type: z.string(),
          foreignKeyTargets: keyMeta.foreignKeyTargets,
          alias: keyMeta.alias
        });
      }
    }
  }

  /**
   * Checks that each table stores its default fields and keys under distinct
   * table attribute names. Runs right after the type fields are paired and
   * before every other check, so a clash is reported as itself rather than
   * as a failure it causes further on.
   *
   * @throws When two of a table's default fields, or a default field and a key, or its two keys share an alias.
   */
  private validateTableStoredNames(): void {
    for (const [tableClassName, tableMeta] of Object.entries(this.#tables)) {
      assertDistinctStoredNames(
        `Table ${tableClassName}`,
        tableStoredNameClaims(tableMeta)
      );
    }
  }

  /**
   * Checks that each entity stores every property it writes under its own
   * table attribute name: its own and inherited attributes, foreign keys and
   * type fields, then its table's default fields and keys. A default field an
   * entity declares is the table's own, so it is the same property, not a
   * clash. Names are checked per entity, as different entities on one table
   * are different items.
   *
   * @throws When two different properties of an entity share a table attribute name.
   */
  private validateEntityStoredNames(): void {
    for (const [entityName, entityMeta] of Object.entries(this.#entities)) {
      const tableMeta = this.#tables[entityMeta.tableClassName];
      const { defaultAttributes } = tableMeta;
      const attributeClaims = Object.values(entityMeta.attributes).map(
        attr => ({
          property: attr.name,
          label:
            attr.name in defaultAttributes
              ? `default field ${attr.name}`
              : `${entityName}.${attr.name}`,
          alias: attr.alias
        })
      );
      assertDistinctStoredNames(entityName, [
        ...attributeClaims,
        ...tableStoredNameClaims(tableMeta)
      ]);
    }
  }

  /**
   * Checks that a polymorphic foreign key has a type field. The type system
   * requires one, so this reports code that bypasses it. Its other checks run
   * when it is paired with its foreign key, in {@link reconcileTypeFields}.
   *
   * @param attr - The polymorphic foreign key.
   * @param keyName - The foreign key, as named in errors.
   * @throws When the foreign key has no type field.
   */
  private validateTypeField(attr: AttributeMetadata, keyName: string): void {
    if (attr.typeField === undefined) {
      throw new Error(
        `${keyName} references several entities but has no type field: declare the property that records which one it references with @TypeFieldAttribute({ foreignKey: "${attr.name}" })`
      );
    }
  }

  /**
   * Checks every parent's HasOne and HasMany through a polymorphic foreign
   * key against the child's BelongsTo through it. A BelongsTo writes the
   * parents' links, so a HasOne or two-way HasMany needs one; a
   * `uniDirectional` HasMany writes its own links and must not have one,
   * since the BelongsTo would also keep a copy of every target in the child's
   * partition.
   *
   * @param entityMeta - The child's metadata.
   * @param foreignKey - The polymorphic foreign key's name.
   * @param keyName - The foreign key, as named in errors.
   * @param belongsTo - The child's BelongsTo through the foreign key, if it declares one.
   * @throws When a parent declares a `uniDirectional` HasMany through the foreign key while the child declares a BelongsTo through it.
   * @throws When a parent declares a HasOne or two-way HasMany through the foreign key while the child declares no BelongsTo through it.
   */
  private validateParentsThroughPolymorphicKey(
    entityMeta: EntityMetadata,
    foreignKey: string,
    keyName: string,
    belongsTo: RelationshipMetadata | undefined
  ): void {
    const entity = entityMeta.EntityClass;
    const entityName = entity.name;

    for (const [parentName, parentMeta] of Object.entries(this.#entities)) {
      for (const rel of Object.values(parentMeta.relationships)) {
        if (rel.type !== "HasOne" && rel.type !== "HasMany") continue;
        if (rel.target !== entity || rel.foreignKey !== foreignKey) continue;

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

  /**
   * Checks that every target of a polymorphic BelongsTo declares a HasOne or
   * HasMany back through its foreign key. A BelongsTo writes a link into its
   * parent's partition, shaped by that relationship, so a target with neither
   * has no link shape and every write to it would fail.
   *
   * @param entityMeta - The child's metadata.
   * @param foreignKey - The polymorphic foreign key's name.
   * @param keyName - The foreign key, as named in errors.
   * @param belongsTo - The child's BelongsTo through the foreign key.
   * @param targets - The foreign key's targets.
   * @throws When a target declares no HasOne or HasMany back through the foreign key.
   */
  private validatePolymorphicLinkShapes(
    entityMeta: EntityMetadata,
    foreignKey: string,
    keyName: string,
    belongsTo: RelationshipMetadata,
    targets: ReadonlyArray<EntityClass<DynaRecord>>
  ): void {
    const entity = entityMeta.EntityClass;

    for (const target of targets) {
      this.assertEntity(target, `${keyName} lists it as a target`);

      if (
        !declaresRelationshipTo(
          this.#entities[target.name].relationships,
          entity,
          foreignKey,
          ["HasOne", "HasMany"]
        )
      ) {
        throw new Error(
          `${entity.name}.${belongsTo.propertyName} is a BelongsTo through ${keyName}, which references ${target.name}, but ${target.name} declares no HasOne or HasMany through it, so its link could not be written: add one to ${target.name}, or remove ${target.name} from the targets`
        );
      }
    }
  }

  /**
   * Checks that no entity keeps records of one related type in its partition
   * through two relationships. The partition identifies a related record only
   * by the related entity's type (and id), so two such relationships cannot
   * be told apart: reads and deletes route the records of one to the other,
   * and a BelongsTo and a HasOne to the same type write the same key.
   *
   * A BelongsTo keeps a copy of each of its targets, a HasOne, HasMany or
   * HasAndBelongsToMany keeps links to its target. The child side of a
   * `uniDirectional` HasMany keeps nothing in the child's partition, so it is
   * not counted. The two sides of a self-referential HasAndBelongsToMany
   * share one join table and so the same links: they count once.
   *
   * @throws When an entity keeps records of one type through two relationships.
   */
  private validateDistinctPartitionTypes(): void {
    for (const [entityName, entityMeta] of Object.entries(this.#entities)) {
      const relationshipByType = new Map<
        string,
        { propertyName: string; joinTableName?: string }
      >();

      for (const rel of Object.values(entityMeta.relationships)) {
        if (rel.type === "OwnedBy") continue;

        const joinTableName =
          rel.type === "HasAndBelongsToMany" ? rel.joinTableName : undefined;
        const types = relationshipTargets(rel).map(target => target.name);

        for (const type of types) {
          const first = relationshipByType.get(type);
          if (first === undefined) {
            relationshipByType.set(type, {
              propertyName: rel.propertyName,
              joinTableName
            });
            continue;
          }

          const sidesOfOneJoinTable =
            joinTableName !== undefined &&
            first.joinTableName === joinTableName;
          if (!sidesOfOneJoinTable) {
            throw new Error(
              `${entityName} relates to ${type} through both ${entityName}.${first.propertyName} and ${entityName}.${rel.propertyName}, but ${entityName}'s partition identifies ${type} records only by their type, so it cannot tell the two relationships apart: keep one relationship to ${type}`
            );
          }
        }
      }
    }
  }

  /**
   * Checks that a class a relationship or foreign key names is a registered
   * entity, so the setup checks that read its relationships report a clear
   * error rather than failing on its missing metadata.
   *
   * @param entityClass - The class named as a target.
   * @param namedBy - What names it, completing "<class> is not an entity, but ...".
   * @throws When the class is not decorated with `@Entity`.
   */
  private assertEntity(
    entityClass: EntityClass<DynaRecord>,
    namedBy: string
  ): void {
    if (!(entityClass.name in this.#entities)) {
      throw new Error(
        `${entityClass.name} is not an entity, but ${namedBy}: decorate ${entityClass.name} with @Entity`
      );
    }
  }

  /**
   * Checks that every single-target BelongsTo's parent declares a HasOne or
   * HasMany back to the child through the BelongsTo's own foreign key. A
   * BelongsTo writes a link into its parent's partition, shaped by that
   * relationship; without one, every create, update or delete that sets the
   * foreign key fails. A relationship back through another foreign key is a
   * different relationship, whose link shape is not this one's. The write path
   * makes the same match. A polymorphic BelongsTo is checked the same way by
   * {@link validatePolymorphicForeignKeys}.
   *
   * @throws When a single-target BelongsTo's parent declares no HasOne or HasMany to the child through its foreign key.
   */
  private validateBelongsToLinks(): void {
    for (const [entityName, entityMeta] of Object.entries(this.#entities)) {
      const entity = entityMeta.EntityClass;

      for (const rel of Object.values(entityMeta.relationships)) {
        if (rel.type !== "BelongsTo" || "polymorphic" in rel) continue;

        const { target } = rel;
        const declaredAt = `${entityName}.${rel.propertyName}`;
        this.assertEntity(target, `${declaredAt} is a BelongsTo to it`);

        if (
          !declaresRelationshipTo(
            this.#entities[target.name].relationships,
            entity,
            rel.foreignKey,
            ["HasOne", "HasMany"]
          )
        ) {
          throw new Error(
            `${declaredAt} is a BelongsTo through ${entityName}.${rel.foreignKey}, which references ${target.name}, but ${target.name} declares no HasOne or HasMany through it, so its link could not be written: add one to ${target.name}, or remove the BelongsTo and keep ${entityName}.${rel.foreignKey} as a standalone foreign key`
          );
        }

        // A uniDirectional HasMany writes its own link into the parent's
        // partition, and the BelongsTo writes the same one again
        const uniDirectional = Object.values(
          this.#entities[target.name].relationships
        ).find(
          parentRel =>
            parentRel.type === "HasMany" &&
            parentRel.uniDirectional === true &&
            parentRel.target === entity &&
            parentRel.foreignKey === rel.foreignKey
        );
        if (uniDirectional !== undefined) {
          throw new Error(
            `${target.name}.${uniDirectional.propertyName} is a uniDirectional HasMany through ${entityName}.${rel.foreignKey}, but ${declaredAt} is a BelongsTo through the same foreign key, which keeps a copy of ${target.name} in ${entityName}'s partition: remove uniDirectional or the BelongsTo`
          );
        }
      }
    }
  }

  /**
   * Whether an entity's HasOne or HasMany is one it inherits from a concrete
   * entity it extends, one its foreign key references (for a polymorphic
   * foreign key, one of its targets): that entity declares the same
   * relationship through the same foreign key.
   * Relationship decorators register on every subclass, so the subclass holds
   * a copy it never declared and cannot remove. The copy is always empty,
   * since the foreign key only ever references the base entity, but it
   * misroutes nothing, so setup accepts it.
   *
   * @param entity - The entity holding the relationship.
   * @param target - The entity the relationship's foreign key references.
   * @param rel - The relationship.
   * @returns Whether the relationship is inherited from `target`.
   */
  private inheritsRelationship(
    entity: EntityMetadata["EntityClass"],
    target: EntityClass<DynaRecord>,
    rel: Pick<
      RelationshipMetadataWithForeignKey,
      "type" | "propertyName" | "foreignKey"
    >
  ): boolean {
    if (!(entity.prototype instanceof target)) return false;

    const { relationships } = this.#entities[target.name];
    if (!(rel.propertyName in relationships)) return false;

    const declared = relationships[rel.propertyName];
    return (
      declared.type === rel.type &&
      isRelationshipMetadataWithForeignKey(declared) &&
      declared.foreignKey === rel.foreignKey
    );
  }

  /**
   * Checks that every HasOne and HasMany names a foreign key on its target
   * that references the entity declaring the relationship. dyna-record writes
   * a foreign key's links only into the partitions of the entities it
   * references, so a relationship through a foreign key to some other entity
   * is always empty.
   *
   * The types reject both a single-target foreign key to another entity and a
   * polymorphic foreign key that does not list the declaring entity, so this
   * reports code that bypasses them. A relationship a subclass inherits from
   * the concrete entity its foreign key references is accepted (see
   * {@link inheritsRelationship}). A foreign key with no attribute metadata
   * (a bare, undecorated `ForeignKey`) names no target and is not checked.
   *
   * @throws When a HasOne or HasMany names a single-target foreign key to another entity.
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
          if (
            !foreignKey.foreignKeyTargets.some(
              target =>
                target === parent ||
                this.inheritsRelationship(parent, target, rel)
            )
          ) {
            throw new Error(
              `${declaredAt} is a ${rel.type} through ${keyName}, a polymorphic foreign key that references ${namesOf(foreignKey.foreignKeyTargets)}, not ${parent.name}`
            );
          }
          continue;
        }

        const target = foreignKey.foreignKeyTarget;
        if (
          target !== undefined &&
          target !== parent &&
          !this.inheritsRelationship(parent, target, rel)
        ) {
          throw new Error(
            `${declaredAt} is a ${rel.type} through ${keyName}, which references ${target.name}, not ${parent.name}, so dyna-record would write its links only for ${target.name} and this relationship would always be empty: name a foreign key on ${rel.target.name} that references ${parent.name}`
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
    const tableClassName = this.findTableClassName(
      Object.getPrototypeOf(entityClass)
    );
    if (tableClassName !== undefined) return tableClassName;

    throw new Error(
      `Entity ${entityClass.name} must extend a class decorated with @Table, either directly or through its class hierarchy`
    );
  }

  /**
   * Walks a class hierarchy from `start` upward and returns the name of the
   * first class registered as a table via the Table decorator
   * @param start - The class to check first
   * @returns Name of the table class, or undefined when no class in the hierarchy is one
   */
  private findTableClassName(start: unknown): string | undefined {
    let current = start;

    // The constructor chain ends at Function.prototype, whose name is ""
    while (typeof current === "function" && current.name !== "") {
      if (current.name in this.#tables) return current.name;
      current = Object.getPrototypeOf(current);
    }

    return undefined;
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
 * An entity's merged attribute maps, and the registration count they were
 * built at
 */
interface MergedAttributeMaps {
  version: number;
  attributes: AttributeMetadataStorage;
  tableAttributes: AttributeMetadataStorage;
}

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
