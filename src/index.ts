export * from "./decorators/index.js";
export * from "./errors.js";
export * from "./relationships/index.js";
export * from "./dynamo-utils/errors.js";
export type {
  DynaRecordDocumentClient,
  TableClientOptions
} from "./dynamo-utils/clientResolution.js";

export type {
  EntityAttributesOnly,
  EntityAttributesInstance as EntityInstance,
  FindByIdIncludesRes,
  TypedFilterParams,
  TypedSortKeyCondition,
  SKScopedFilterParams,
  InferQueryResults,
  PartitionEntityNames,
  ShouldNarrow,
  NarrowByNames,
  FallbackToFilterKeys,
  IntersectTypeWithOr
} from "./operations/index.js";
export type {
  WriteCondition,
  CreateCondition,
  TargetCondition,
  PolymorphicTargetCondition,
  TargetConditionFor,
  RelatedEntityCondition,
  ForeignKeyTargetGuard,
  UntypedForeignKeyTargetError,
  BelongsToForeignKeyTargetError,
  CreateRelationshipConditionError,
  CreateOperationOptions,
  UpdateOperationOptions,
  DeleteOperationOptions
} from "./operations/index.js";
export type {
  PreparedWrite,
  PreparedEntityWrites,
  PreparedInstanceWrites,
  TransactResults,
  TransactTableClass,
  TransactOnEntityError
} from "./operations/index.js";
export type {
  JoinTableCondition,
  JoinTableCreateOptions,
  JoinTableDeleteOptions,
  PreparedJoinTableWrites
} from "./relationships/JoinTable.js";
export type {
  Brand,
  DynamoNativeValue,
  DynamoScalarValue,
  PartitionKey,
  SortKey,
  ForeignKey,
  NullableForeignKey,
  TypeField,
  Optional
} from "./types.js";
export type { AttributeKind } from "./metadata/types.js";
export type {
  FilterTypes,
  SearchFilter,
  SearchFilterParams,
  SearchFilterValue,
  StoredFilterTypes
} from "./filter-utils/index.js";
export type {
  SerializedTableMetadata,
  SerializedVectorIndexMetadata
} from "./metadata/schemas.js";
export {
  reservedVectorAttributePrefix,
  isValidVectorAttributeName
} from "./metadata/index.js";
// Type-only: an index construct is produced by `Table.vectorIndexes({...})`,
// which registers and resolves it. Exporting the class as a value would let a
// consumer construct an unregistered, unresolved index that fails confusingly
// on first use, and nothing needs it as a value
export type { VectorIndexMetadata } from "./metadata/index.js";
export type {
  VectorIndexOptions,
  VectorIndexConstructs,
  VectorIndexMembers,
  VectorIndexScoped,
  VectorAttributeName,
  ValidateVectorIndexes,
  DuplicateVectorAttributeError,
  DuplicateIndexNameError,
  NonSearchableMemberError,
  MemberOfMultipleIndexesError,
  UnknownVectorIndexOptionError
} from "./metadata/index.js";
export {
  TitanTextEmbedV2,
  TitanTextEmbedV2Dim512,
  TitanTextEmbedV2Dim256
} from "./embedding/types.js";
export type {
  EmbeddingModelDescriptor,
  EmbeddingProvider,
  VectorDistanceFunction
} from "./embedding/types.js";
export type {
  SearchOptions,
  SearchQuery,
  SearchResult,
  SearchResults,
  HasMultipleSearchableAttributes,
  IncludedEntities,
  IndexSearchOptions,
  InferSearchResults,
  NarrowMembersByName,
  SearchableAttributeKeys
} from "./operations/index.js";
