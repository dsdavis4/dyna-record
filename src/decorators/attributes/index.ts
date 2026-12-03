export { default as PartitionKeyAttribute } from "./PartitionKeyAttribute.js";
export { default as SortKeyAttribute } from "./SortKeyAttribute.js";
export { default as ForeignKeyAttribute } from "./ForeignKeyAttribute.js";
export type {
  PolymorphicTypeFieldKey,
  PolymorphicForeignKeyTargetsError,
  PolymorphicForeignKeyTypeFieldError
} from "./ForeignKeyAttribute.js";
export { default as TypeFieldAttribute } from "./TypeFieldAttribute.js";
export type {
  TypeFieldAttributeOptions,
  TypeFieldDeclarationError,
  TypeFieldForeignKeyError,
  TypeFieldNullabilityError
} from "./TypeFieldAttribute.js";
export { default as DateAttribute } from "./DateAttribute.js";
export { default as StringAttribute } from "./StringAttribute.js";
export { default as BooleanAttribute } from "./BooleanAttribute.js";
export { default as NumberAttribute } from "./NumberAttribute.js";
export { default as EnumAttribute } from "./EnumAttribute.js";
export { default as IdAttribute } from "./IdAttribute.js";
// Single specifier carries both meanings: the decorator (value) and the brand (type)
export { Searchable } from "./Searchable.js";
export { SearchFilterable } from "./SearchFilterable.js";
export { default as ObjectAttribute } from "./ObjectAttribute.js";
export type { ObjectAttributeOptions } from "./ObjectAttribute.js";
// `./serializers.js` is deliberately NOT re-exported. It backs
// @ObjectAttribute and @DateAttribute internally, and this barrel is
// re-exported wholesale by the package entry point — so anything added here
// becomes public API. Import it by path from inside the library
export type {
  ObjectSchema,
  NonUnionObjectSchema,
  InferObjectSchema,
  InferDiscriminatedUnion,
  FieldDef,
  NonUnionFieldDef,
  PrimitiveFieldDef,
  ObjectFieldDef,
  ArrayFieldDef,
  EnumFieldDef,
  DateFieldDef,
  DiscriminatedUnionFieldDef
} from "./types.js";
