import DynaRecord from "../../index.js";
import {
  Table,
  Entity,
  PartitionKeyAttribute,
  SortKeyAttribute,
  ForeignKeyAttribute,
  TypeFieldAttribute,
  HasMany,
  BelongsTo,
  HasOne,
  DateAttribute,
  StringAttribute,
  HasAndBelongsToMany,
  BooleanAttribute,
  NumberAttribute,
  EnumAttribute,
  IdAttribute,
  ObjectAttribute,
  Searchable,
  SearchFilterable
} from "../../src/decorators/index.js";
import type {
  ObjectSchema,
  InferObjectSchema
} from "../../src/decorators/index.js";
import { TitanTextEmbedV2 } from "../../src/embedding/types.js";
import { JoinTable } from "../../src/relationships/index.js";
import type {
  PartitionKey,
  SortKey,
  ForeignKey,
  NullableForeignKey,
  TypeField,
  Optional
} from "../../src/types.js";

export const addressSchema = {
  street: { type: "string" },
  city: { type: "string" },
  zip: { type: "number", nullable: true },
  geo: {
    type: "object",
    fields: {
      lat: { type: "number" },
      lng: { type: "number" },
      accuracy: { type: "enum", values: ["precise", "approximate"] }
    }
  },
  scores: { type: "array", items: { type: "number" } },
  category: { type: "enum", values: ["home", "work", "other"], nullable: true }
} as const satisfies ObjectSchema;

export const contactSchema = {
  name: { type: "string" },
  email: { type: "string" },
  tags: { type: "array", items: { type: "string" } },
  status: { type: "enum", values: ["active", "inactive"] },
  createdDate: { type: "date" },
  deletedAt: { type: "date", nullable: true },
  contactedAt: { type: "array", items: { type: "date" }, nullable: true },
  roles: {
    type: "array",
    items: { type: "enum", values: ["owner", "viewer"] },
    nullable: true
  },
  history: {
    type: "array",
    items: {
      type: "object",
      fields: {
        at: { type: "date" },
        actor: { type: "string" },
        note: { type: "string", nullable: true }
      }
    },
    nullable: true
  }
} as const satisfies ObjectSchema;

@Table({
  name: "mock-table",
  defaultFields: {
    id: { alias: "Id" },
    type: { alias: "Type" },
    createdAt: { alias: "CreatedAt" },
    updatedAt: { alias: "UpdatedAt" }
  }
})
abstract class MockTable extends DynaRecord {
  @PartitionKeyAttribute({ alias: "PK" })
  public readonly pk: PartitionKey;

  @SortKeyAttribute({ alias: "SK" })
  public readonly sk: SortKey;
}

@Entity
class Order extends MockTable {
  declare readonly type: "Order";

  @ForeignKeyAttribute(() => Customer, { alias: "CustomerId" })
  public readonly customerId: ForeignKey<Customer>;

  @ForeignKeyAttribute(() => PaymentMethod, { alias: "PaymentMethodId" })
  public readonly paymentMethodId: ForeignKey<PaymentMethod>;

  @DateAttribute({ alias: "OrderDate" })
  public readonly orderDate: Date;

  @BelongsTo(() => Customer, { foreignKey: "customerId" })
  public readonly customer: Customer;

  @BelongsTo(() => PaymentMethod, { foreignKey: "paymentMethodId" })
  public readonly paymentMethod: PaymentMethod;
}

@Entity
class PaymentMethodProvider extends MockTable {
  declare readonly type: "PaymentMethodProvider";

  @StringAttribute({ alias: "Name" })
  public readonly name: string;

  @ForeignKeyAttribute(() => PaymentMethod, { alias: "PaymentMethodId" })
  public readonly paymentMethodId: ForeignKey<PaymentMethod>;

  @BelongsTo(() => PaymentMethod, { foreignKey: "paymentMethodId" })
  public readonly paymentMethod: PaymentMethod;
}

@Entity
class PaymentMethod extends MockTable {
  declare readonly type: "PaymentMethod";

  @StringAttribute({ alias: "LastFour" })
  public readonly lastFour: string;

  @ForeignKeyAttribute(() => Customer, { alias: "CustomerId" })
  public readonly customerId: ForeignKey<Customer>;

  @BelongsTo(() => Customer, { foreignKey: "customerId" })
  public readonly customer: Customer;

  @HasMany(() => Order, { foreignKey: "paymentMethodId" })
  public readonly orders: Order[];

  @HasOne(() => PaymentMethodProvider, {
    foreignKey: "paymentMethodId"
  })
  public readonly paymentMethodProvider: PaymentMethodProvider;
}

@Entity
class Customer extends MockTable {
  declare readonly type: "Customer";

  @StringAttribute({ alias: "Name" })
  public readonly name: string;

  @StringAttribute({ alias: "Address" })
  public readonly address: string;

  @HasMany(() => Order, { foreignKey: "customerId" })
  public readonly orders: Order[];

  @HasMany(() => PaymentMethod, { foreignKey: "customerId" })
  public readonly paymentMethods: PaymentMethod[];

  @HasOne(() => ContactInformation, { foreignKey: "customerId" })
  public readonly contactInformation?: ContactInformation;

  public mockCustomInstanceMethod(): string {
    return `${this.name}-${this.id}`;
  }
}

@Entity
class ContactInformation extends MockTable {
  declare readonly type: "ContactInformation";

  @StringAttribute({ alias: "Email" })
  public readonly email: string;

  @StringAttribute({ alias: "Phone", nullable: true })
  public readonly phone?: string;

  @ForeignKeyAttribute(() => Customer, { alias: "CustomerId", nullable: true })
  public readonly customerId?: NullableForeignKey<Customer>;

  @BelongsTo(() => Customer, { foreignKey: "customerId" })
  public readonly customer?: Customer;
}

@Entity
class Person extends MockTable {
  declare readonly type: "Person";

  @StringAttribute({ alias: "Name" })
  public readonly name: string;

  @HasMany(() => Pet, { foreignKey: "ownerId" })
  public readonly pets: Pet[];

  @HasOne(() => Home, { foreignKey: "personId" })
  public readonly home: Home;

  @HasMany(() => Book, { foreignKey: "ownerId" })
  public readonly books: Book[];
}

@Entity
class Pet extends MockTable {
  declare readonly type: "Pet";

  @StringAttribute({ alias: "Name" })
  public readonly name: string;

  @ForeignKeyAttribute(() => Person, { alias: "OwnerId", nullable: true })
  public readonly ownerId?: NullableForeignKey<Person>;

  @BelongsTo(() => Person, { foreignKey: "ownerId" })
  public readonly owner?: Person;

  @DateAttribute({ alias: "AdoptedDate", nullable: true })
  public readonly adoptedDate?: Date;
}

@Entity
class Home extends MockTable {
  declare readonly type: "Home";

  @StringAttribute({ alias: "MLS#" })
  public readonly mlsNum: string;

  @StringAttribute({ alias: "Neighborhood", nullable: true })
  public readonly neighborhood?: string;

  @ForeignKeyAttribute(() => Person, { alias: "PersonId", nullable: true })
  public readonly personId?: NullableForeignKey<Person>;

  @BelongsTo(() => Person, { foreignKey: "personId" })
  public readonly person: Person;

  @HasOne(() => Address, { foreignKey: "homeId" })
  public readonly address: Address;
}

@Entity
class Address extends MockTable {
  declare readonly type: "Address";

  @StringAttribute({ alias: "State" })
  public readonly state: string;

  @ForeignKeyAttribute(() => Home, { alias: "HomeId" })
  public readonly homeId: ForeignKey<Home>;

  @BelongsTo(() => Home, { foreignKey: "homeId" })
  public readonly home: Home;

  @ForeignKeyAttribute(() => PhoneBook, { alias: "PhoneBookId" })
  public readonly phoneBookId: ForeignKey<PhoneBook>;

  @BelongsTo(() => PhoneBook, { foreignKey: "phoneBookId" })
  public readonly phoneBook: PhoneBook;
}

@Entity
class PhoneBook extends MockTable {
  declare readonly type: "PhoneBook";

  @StringAttribute({ alias: "Edition" })
  public readonly edition: string;

  @HasMany(() => Address, { foreignKey: "phoneBookId" })
  public readonly addresses: Address[];
}

@Entity
class Book extends MockTable {
  declare readonly type: "Book";

  @StringAttribute({ alias: "Name" })
  public readonly name: string;

  @NumberAttribute({ alias: "NumPages" })
  public readonly numPages: number;

  @ForeignKeyAttribute(() => Person, { alias: "PersonId", nullable: true })
  public readonly ownerId?: NullableForeignKey<Person>;

  @HasAndBelongsToMany(() => Author, {
    targetKey: "books",
    through: () => ({ joinTable: AuthorBook, foreignKey: "bookId" })
  })
  public readonly authors: Author[];

  @BelongsTo(() => Person, { foreignKey: "ownerId" })
  public readonly owner: Person;
}

@Entity
class Author extends MockTable {
  declare readonly type: "Author";

  @StringAttribute({ alias: "Name" })
  public readonly name: string;

  @HasAndBelongsToMany(() => Book, {
    targetKey: "authors",
    through: () => ({ joinTable: AuthorBook, foreignKey: "authorId" })
  })
  public readonly books: Book[];
}

class AuthorBook extends JoinTable<Author, Book> {
  public readonly bookId: ForeignKey;
  public readonly authorId: ForeignKey;
}

@Entity
class MyClassWithAllAttributeTypes extends MockTable {
  declare readonly type: "MyClassWithAllAttributeTypes";

  @StringAttribute()
  public stringAttribute: string;

  @StringAttribute({ nullable: true })
  public nullableStringAttribute?: string;

  @DateAttribute()
  public dateAttribute: Date;

  @DateAttribute({ nullable: true })
  public nullableDateAttribute?: Date;

  @BooleanAttribute()
  public boolAttribute: boolean;

  @BooleanAttribute({ nullable: true })
  public nullableBoolAttribute?: boolean;

  @NumberAttribute()
  public numberAttribute: number;

  @NumberAttribute({ nullable: true })
  public nullableNumberAttribute?: number;

  @ForeignKeyAttribute(() => Customer)
  public foreignKeyAttribute: ForeignKey<Customer>;

  @ForeignKeyAttribute(() => Customer, { nullable: true })
  public nullableForeignKeyAttribute?: NullableForeignKey<Customer>;

  @EnumAttribute({ values: ["val-1", "val-2"] })
  public enumAttribute: "val-1" | "val-2";

  @EnumAttribute({ values: ["val-1", "val-2"], nullable: true })
  public nullableEnumAttribute?: "val-1" | "val-2";

  @ObjectAttribute({ schema: contactSchema })
  public objectAttribute: InferObjectSchema<typeof contactSchema>;

  @ObjectAttribute({ schema: addressSchema })
  public addressAttribute: InferObjectSchema<typeof addressSchema>;
}

@Entity
class User extends MockTable {
  declare readonly type: "User";

  @IdAttribute
  @StringAttribute({ alias: "Email" })
  public readonly email: IdAttribute;

  @StringAttribute({ alias: "Name" })
  public readonly name: string;

  @BelongsTo(() => Organization, { foreignKey: "orgId" })
  public readonly org?: Organization;

  @ForeignKeyAttribute(() => Organization, {
    alias: "OrgId",
    nullable: true
  })
  public readonly orgId?: NullableForeignKey<Organization>;

  @BelongsTo(() => Desk, { foreignKey: "deskId" })
  public readonly desk: Desk;

  @ForeignKeyAttribute(() => Desk, { alias: "DeskId", nullable: true })
  public readonly deskId?: NullableForeignKey<Desk>;

  @HasAndBelongsToMany(() => Website, {
    targetKey: "users",
    through: () => ({ joinTable: UserWebsite, foreignKey: "userId" })
  })
  public readonly websites: Website[];
}

@Entity
class Organization extends MockTable {
  declare readonly type: "Organization";

  @StringAttribute({ alias: "Name" })
  public readonly name: string;

  @HasMany(() => User, { foreignKey: "orgId" })
  public readonly users: User[];

  @HasMany(() => Employee, {
    foreignKey: "organizationId",
    uniDirectional: true
  })
  public readonly employees: Employee[];

  @HasMany(() => Founder, {
    foreignKey: "organizationId",
    uniDirectional: true
  })
  public readonly founders: Founder[];
}

@Entity
class Founder extends MockTable {
  declare readonly type: "Founder";

  @StringAttribute({ alias: "Name" })
  public readonly name: string;

  @ForeignKeyAttribute(() => Organization, { alias: "OrganizationId" })
  public readonly organizationId: ForeignKey<Organization>;
}

@Entity
class Desk extends MockTable {
  declare readonly type: "Desk";

  @NumberAttribute({ alias: "Num" })
  public readonly num: number;

  @HasOne(() => User, { foreignKey: "deskId" })
  public readonly user?: User;
}

@Entity
class Website extends MockTable {
  declare readonly type: "Website";

  @StringAttribute({ alias: "Name" })
  public readonly name: string;

  @HasAndBelongsToMany(() => User, {
    targetKey: "websites",
    through: () => ({ joinTable: UserWebsite, foreignKey: "websiteId" })
  })
  public readonly users: User[];
}

class UserWebsite extends JoinTable<User, Website> {
  public readonly userId: ForeignKey;
  public readonly websiteId: ForeignKey;
}

@Entity
class Employee extends MockTable {
  declare readonly type: "Employee";

  @StringAttribute({ alias: "Name" })
  public readonly name: string;

  @ForeignKeyAttribute(() => Organization, {
    alias: "OrganizationId",
    nullable: true
  })
  public readonly organizationId: NullableForeignKey<Organization>;
}

@Table({ name: "other-table", delimiter: "|" })
abstract class OtherTable extends DynaRecord {
  @PartitionKeyAttribute()
  public readonly myPk: PartitionKey;

  @SortKeyAttribute()
  public readonly mySk: SortKey;
}

@Entity
class Teacher extends OtherTable {
  declare readonly type: "Teacher";

  @StringAttribute()
  public readonly name: string;

  @HasMany(() => Course, { foreignKey: "teacherId" })
  public readonly courses: Course[];

  @HasOne(() => Profile, { foreignKey: "teacherId" })
  public readonly profile: Profile;
}

@Entity
class Student extends OtherTable {
  declare readonly type: "Student";

  @StringAttribute()
  public readonly name: string;

  @HasAndBelongsToMany(() => Course, {
    targetKey: "students",
    through: () => ({ joinTable: StudentCourse, foreignKey: "studentId" })
  })
  public readonly courses: Course[];

  @HasOne(() => Profile, { foreignKey: "userId" })
  public readonly profile: Profile;

  @HasMany(() => Grade, { foreignKey: "studentId" })
  public readonly grades: Grade[];
}

@Entity
class Course extends OtherTable {
  declare readonly type: "Course";

  @StringAttribute()
  public readonly name: string;

  @ForeignKeyAttribute(() => Teacher, { nullable: true })
  public readonly teacherId?: NullableForeignKey<Teacher>;

  @BelongsTo(() => Teacher, { foreignKey: "teacherId" })
  public readonly teacher?: Teacher;

  @HasMany(() => Assignment, { foreignKey: "courseId" })
  public readonly assignments: Assignment[];

  @HasAndBelongsToMany(() => Student, {
    targetKey: "courses",
    through: () => ({ joinTable: StudentCourse, foreignKey: "courseId" })
  })
  public readonly students: Student[];
}

@Entity
class Assignment extends OtherTable {
  declare readonly type: "Assignment";

  @StringAttribute()
  public readonly title: string;

  @ForeignKeyAttribute(() => Course)
  public readonly courseId: ForeignKey<Course>;

  @BelongsTo(() => Course, { foreignKey: "courseId" })
  public readonly course: Course;

  @HasOne(() => Grade, { foreignKey: "assignmentId" })
  public readonly grade: Grade;
}

@Entity
class Grade extends OtherTable {
  declare readonly type: "Grade";

  @StringAttribute({ alias: "LetterValue" })
  public readonly gradeValue: string;

  @ForeignKeyAttribute(() => Assignment)
  public readonly assignmentId: ForeignKey<Assignment>;

  @BelongsTo(() => Assignment, { foreignKey: "assignmentId" })
  public readonly assignment: Assignment;

  @ForeignKeyAttribute(() => Student)
  public readonly studentId: ForeignKey<Student>;

  @BelongsTo(() => Student, { foreignKey: "studentId" })
  public readonly student: Student;
}

@Entity
class Profile extends OtherTable {
  declare readonly type: "Profile";

  @DateAttribute()
  public readonly lastLogin: Date;

  @ForeignKeyAttribute(() => Student)
  public readonly userId: ForeignKey<Student>;

  @ForeignKeyAttribute(() => Teacher, { nullable: true })
  public readonly teacherId?: NullableForeignKey<Teacher>;

  @StringAttribute({ nullable: true })
  public readonly alternateEmail?: string;
}

class StudentCourse extends JoinTable<Student, Course> {
  public readonly studentId: ForeignKey;
  public readonly courseId: ForeignKey;
}

export const deeplyNestedSchema = {
  label: { type: "string" },
  level1: {
    type: "object",
    fields: {
      value: { type: "string", nullable: true },
      tag: { type: "enum", values: ["a", "b", "c"], nullable: true },
      level2: {
        type: "object",
        fields: {
          score: { type: "number", nullable: true },
          note: { type: "string", nullable: true },
          level3: {
            type: "object",
            fields: {
              flag: { type: "boolean", nullable: true },
              detail: { type: "string", nullable: true }
            }
          }
        }
      }
    }
  }
} as const satisfies ObjectSchema;

export const duplicateFieldNameSchema = {
  name: { type: "string" },
  nested1: {
    type: "object",
    fields: {
      name: { type: "string" },
      value: { type: "number" }
    }
  },
  nested2: {
    type: "object",
    fields: {
      name: { type: "string" },
      value: { type: "number" }
    }
  }
} as const satisfies ObjectSchema;

export const locationSchema = {
  city: { type: "string" },
  state: { type: "string" },
  zip: { type: "number", nullable: true }
} as const satisfies ObjectSchema;

export const arrayOfObjectsSchema = {
  title: { type: "string" },
  entries: {
    type: "array",
    items: {
      type: "object",
      fields: {
        sku: { type: "string" },
        price: { type: "number" }
      }
    }
  },
  backup: {
    type: "array",
    items: {
      type: "object",
      fields: {
        sku: { type: "string" },
        price: { type: "number" }
      }
    },
    nullable: true
  }
} as const satisfies ObjectSchema;

@Entity
class ArrayOfObjectsEntity extends MockTable {
  declare readonly type: "ArrayOfObjectsEntity";

  @StringAttribute({ alias: "Name" })
  public readonly name: string;

  @ObjectAttribute({ alias: "Data", schema: arrayOfObjectsSchema })
  public readonly data: InferObjectSchema<typeof arrayOfObjectsSchema>;
}

@Entity
class DeepNestedEntity extends MockTable {
  declare readonly type: "DeepNestedEntity";

  @StringAttribute({ alias: "Name" })
  public readonly name: string;

  @ObjectAttribute({ alias: "Data", schema: deeplyNestedSchema })
  public readonly data: InferObjectSchema<typeof deeplyNestedSchema>;
}

@Entity
class DuplicateFieldEntity extends MockTable {
  declare readonly type: "DuplicateFieldEntity";

  @StringAttribute({ alias: "Name" })
  public readonly name: string;

  @ObjectAttribute({
    alias: "DuplicateFieldObj",
    schema: duplicateFieldNameSchema
  })
  public readonly duplicateFieldObj: InferObjectSchema<
    typeof duplicateFieldNameSchema
  >;
}

@Entity
class Warehouse extends MockTable {
  declare readonly type: "Warehouse";

  @StringAttribute({ alias: "Name" })
  public readonly name: string;

  @ObjectAttribute({ alias: "Location", schema: locationSchema })
  public readonly location: InferObjectSchema<typeof locationSchema>;

  @HasMany(() => Shipment, { foreignKey: "warehouseId" })
  public readonly shipments: Shipment[];
}

export const dimensionsSchema = {
  weight: { type: "number" },
  unit: { type: "string" },
  label: { type: "string", nullable: true }
} as const satisfies ObjectSchema;

@Entity
class Shipment extends MockTable {
  declare readonly type: "Shipment";

  @StringAttribute({ alias: "Destination" })
  public readonly destination: string;

  @ObjectAttribute({ alias: "Dimensions", schema: dimensionsSchema })
  public readonly dimensions: InferObjectSchema<typeof dimensionsSchema>;

  @ForeignKeyAttribute(() => Warehouse, { alias: "WarehouseId" })
  public readonly warehouseId: ForeignKey<Warehouse>;

  @BelongsTo(() => Warehouse, { foreignKey: "warehouseId" })
  public readonly warehouse: Warehouse;
}

export const inventorySchema = {
  quantity: { type: "number" },
  location: { type: "string" },
  notes: { type: "string", nullable: true }
} as const satisfies ObjectSchema;

@Entity
class Catalog extends MockTable {
  declare readonly type: "Catalog";

  @StringAttribute({ alias: "Name" })
  public readonly name: string;

  @ObjectAttribute({ alias: "Inventory", schema: inventorySchema })
  public readonly inventory: InferObjectSchema<typeof inventorySchema>;

  @HasOne(() => CatalogItem, { foreignKey: "catalogId" })
  public readonly catalogItem: CatalogItem;
}

@Entity
class CatalogItem extends MockTable {
  declare readonly type: "CatalogItem";

  @StringAttribute({ alias: "Description" })
  public readonly description: string;

  @ForeignKeyAttribute(() => Catalog, { alias: "CatalogId" })
  public readonly catalogId: ForeignKey<Catalog>;

  @BelongsTo(() => Catalog, { foreignKey: "catalogId" })
  public readonly catalog: Catalog;
}

@Entity
class Sponsor extends MockTable {
  declare readonly type: "Sponsor";

  @StringAttribute({ alias: "Name" })
  public readonly name: string;

  @ObjectAttribute({ alias: "Inventory", schema: inventorySchema })
  public readonly inventory: InferObjectSchema<typeof inventorySchema>;

  @HasAndBelongsToMany(() => Festival, {
    targetKey: "sponsors",
    through: () => ({ joinTable: SponsorFestival, foreignKey: "sponsorId" })
  })
  public readonly festivals: Festival[];
}

@Entity
class Festival extends MockTable {
  declare readonly type: "Festival";

  @StringAttribute({ alias: "Name" })
  public readonly name: string;

  @HasAndBelongsToMany(() => Sponsor, {
    targetKey: "festivals",
    through: () => ({ joinTable: SponsorFestival, foreignKey: "festivalId" })
  })
  public readonly sponsors: Sponsor[];
}

class SponsorFestival extends JoinTable<Sponsor, Festival> {
  public readonly sponsorId: ForeignKey;
  public readonly festivalId: ForeignKey;
}

// Self-referential HasMany: a Category's subcategories are Categories. The
// HasMany is uni-directional because a self-referential BelongsTo is not
// supported
@Entity
class Category extends MockTable {
  declare readonly type: "Category";

  @StringAttribute({ alias: "Name" })
  public readonly name: string;

  @ForeignKeyAttribute(() => Category, {
    alias: "ParentCategoryId",
    nullable: true
  })
  public readonly parentCategoryId?: NullableForeignKey<Category>;

  @HasMany(() => Category, {
    foreignKey: "parentCategoryId",
    uniDirectional: true
  })
  public readonly subcategories: Category[];
}

// Self-referential HasAndBelongsToMany: an Accessory is compatible with other
// Accessories, linked through the CompatibleAccessory join table
@Entity
class Accessory extends MockTable {
  declare readonly type: "Accessory";

  @StringAttribute({ alias: "Name" })
  public readonly name: string;

  @HasAndBelongsToMany(() => Accessory, {
    targetKey: "compatibleWith",
    through: () => ({
      joinTable: CompatibleAccessory,
      foreignKey: "accessoryId"
    })
  })
  public readonly compatibleAccessories: Accessory[];

  @HasAndBelongsToMany(() => Accessory, {
    targetKey: "compatibleAccessories",
    through: () => ({
      joinTable: CompatibleAccessory,
      foreignKey: "compatibleAccessoryId"
    })
  })
  public readonly compatibleWith: Accessory[];
}

class CompatibleAccessory extends JoinTable<Accessory, Accessory> {
  public readonly accessoryId: ForeignKey<Accessory>;
  public readonly compatibleAccessoryId: ForeignKey<Accessory>;
}

export const paymentSchema = {
  method: {
    type: "discriminatedUnion",
    discriminator: "type",
    variants: {
      creditCard: {
        cardNumber: { type: "string" },
        expiry: { type: "string" },
        expiryDate: { type: "date" },
        nickname: { type: "string", nullable: true }
      },
      bankTransfer: {
        bankName: { type: "string" },
        accountNumber: { type: "string" },
        routingNumber: { type: "string" }
      },
      crypto: {
        walletAddress: { type: "string" },
        network: { type: "enum", values: ["ethereum", "bitcoin", "solana"] }
      }
    }
  },
  amount: { type: "number" },
  note: { type: "string", nullable: true }
} as const satisfies ObjectSchema;

export const nullableUnionSchema = {
  preference: {
    type: "discriminatedUnion",
    discriminator: "channel",
    variants: {
      email: { address: { type: "string" } },
      sms: { phoneNumber: { type: "string" } }
    },
    nullable: true
  }
} as const satisfies ObjectSchema;

export const arrayOfUnionsSchema = {
  widgets: {
    type: "array",
    items: {
      type: "discriminatedUnion",
      discriminator: "type",
      variants: {
        "metric-card": {
          label: { type: "string" },
          value: { type: "number" },
          format: { type: "enum", values: ["currency", "number", "percent"] },
          trend: {
            type: "enum",
            values: ["up", "down", "flat"],
            nullable: true
          }
        },
        "narrative-block": {
          body: { type: "string" },
          tone: { type: "enum", values: ["positive", "neutral", "negative"] }
        },
        "date-marker": {
          date: { type: "date" },
          label: { type: "string", nullable: true }
        }
      }
    }
  },
  title: { type: "string" }
} as const satisfies ObjectSchema;

@Entity
class ArrayOfUnionsEntity extends MockTable {
  declare readonly type: "ArrayOfUnionsEntity";

  @ObjectAttribute({ alias: "Dashboard", schema: arrayOfUnionsSchema })
  public dashboard: InferObjectSchema<typeof arrayOfUnionsSchema>;
}

@Entity
class DiscriminatedUnionEntity extends MockTable {
  declare readonly type: "DiscriminatedUnionEntity";

  @ObjectAttribute({ alias: "Payment", schema: paymentSchema })
  public payment: InferObjectSchema<typeof paymentSchema>;

  @ObjectAttribute({ alias: "NullableUnion", schema: nullableUnionSchema })
  public nullableUnion: InferObjectSchema<typeof nullableUnionSchema>;
}

@Entity
class Vendor extends MockTable {
  declare readonly type: "Vendor";

  @StringAttribute({ alias: "Name" })
  public readonly name: string;

  @HasOne(() => Discovery, { foreignKey: "vendorId" })
  public readonly discovery?: Discovery;

  @HasMany(() => Rebate, { foreignKey: "vendorId" })
  public readonly rebates: Rebate[];
}

@Entity
class Rebate extends MockTable {
  declare readonly type: "Rebate";

  @NumberAttribute({ alias: "Amount" })
  public readonly amount: number;

  @ForeignKeyAttribute(() => Vendor, { alias: "VendorId" })
  public readonly vendorId: ForeignKey<Vendor>;

  @BelongsTo(() => Vendor, { foreignKey: "vendorId" })
  public readonly vendor: Vendor;
}

@Entity
class Discovery extends MockTable {
  declare readonly type: "Discovery";

  @IdAttribute
  @ForeignKeyAttribute(() => Vendor, { alias: "VendorId" })
  public readonly vendorId: IdAttribute<ForeignKey<Vendor>>;

  @StringAttribute({ alias: "Details" })
  public readonly details: string;

  @BelongsTo(() => Vendor, { foreignKey: "vendorId" })
  public readonly vendor: Vendor;
}

// Abstract base class holding shared persisted attributes. Intentionally NOT
// decorated with @Entity — only the concrete subclasses below are registered
// entities, and the base class itself must never appear in table metadata
abstract class Vehicle extends MockTable {
  @StringAttribute({ alias: "Make" })
  public readonly make: string;

  @NumberAttribute({ alias: "Year" })
  public readonly year: number;
}

@Entity
class Car extends Vehicle {
  declare readonly type: "Car";

  @NumberAttribute({ alias: "Doors" })
  public readonly doors: number;
}

@Entity
class Motorcycle extends Vehicle {
  declare readonly type: "Motorcycle";

  @BooleanAttribute({ alias: "HasSidecar" })
  public readonly hasSidecar: boolean;
}

/**
 * The text values passed to {@link mockEmbeddingProvider}, recorded so tests
 * can assert exactly when embedding occurs (and with what text). Tests should
 * clear this between runs
 */
export const mockEmbeddingProviderCalls: string[] = [];

/**
 * Deterministic embedding provider for vector search mock models. Plain
 * function so mock models carry no test-framework dependency
 */
export const mockEmbeddingProvider = (text: string): Promise<number[]> => {
  mockEmbeddingProviderCalls.push(text);
  return Promise.resolve(
    new Array<number>(TitanTextEmbedV2.dimensions).fill(0.1)
  );
};

/**
 * The text values passed to {@link mockArticleEmbeddingProvider}, recorded
 * separately from {@link mockEmbeddingProviderCalls} so tests can assert
 * which index's provider embedded a write
 */
export const mockArticleEmbeddingProviderCalls: string[] = [];

/**
 * The article index's own provider. Same dimensions as
 * {@link mockEmbeddingProvider} but a distinguishable fill value, so a write
 * routed through the wrong index's provider is visible in the written vector
 * as well as in the call log
 */
export const mockArticleEmbeddingProvider = (
  text: string
): Promise<number[]> => {
  mockArticleEmbeddingProviderCalls.push(text);
  return Promise.resolve(
    new Array<number>(TitanTextEmbedV2.dimensions).fill(0.7)
  );
};

@Table({
  name: "search-table",
  defaultFields: {
    id: { alias: "Id" },
    type: { alias: "Type" },
    createdAt: { alias: "CreatedAt" },
    updatedAt: { alias: "UpdatedAt" }
  }
})
abstract class SearchTable extends DynaRecord {
  @PartitionKeyAttribute({ alias: "PK" })
  public readonly pk: PartitionKey;

  @SortKeyAttribute({ alias: "SK" })
  public readonly sk: SortKey;
}

@Entity
class Store extends SearchTable {
  declare readonly type: "Store";

  @StringAttribute({ alias: "Name" })
  public readonly name: string;

  @HasMany(() => Listing, { foreignKey: "storeId" })
  public readonly listings: Listing[];
}

@Entity
class Listing extends SearchTable {
  declare readonly type: "Listing";

  @Searchable()
  @StringAttribute({ alias: "Description" })
  public readonly description: Searchable;

  @SearchFilterable()
  @StringAttribute({ alias: "Category" })
  public readonly category: SearchFilterable;

  // Shares the "Tier" alias with Review.tier but declares a disjoint value
  // set. One inline filter is one table attribute, so the two members must
  // agree on the scalar type it provisions as — both are enums, both store
  // as S — while their declared TS types differ, which is what the
  // union-across-members filter typing has to resolve.
  @SearchFilterable()
  @EnumAttribute({ alias: "Tier", values: ["gold", "silver"], nullable: true })
  public readonly tier?: SearchFilterable<Optional<"gold" | "silver">>;

  @ForeignKeyAttribute(() => Store, { alias: "StoreId" })
  public readonly storeId: ForeignKey<Store>;

  @BelongsTo(() => Store, { foreignKey: "storeId" })
  public readonly store: Store;
}

// Scoped index member that carries the scoping foreign key but has no
// declared inverse relationship on Store — membership comes from the
// members list alone
@Entity
class Review extends SearchTable {
  declare readonly type: "Review";

  @Searchable()
  @StringAttribute({ alias: "Body" })
  public readonly body: Searchable;

  // The other half of the shared "Tier" filter — see Listing.tier
  @SearchFilterable()
  @EnumAttribute({
    alias: "Tier",
    values: ["bronze", "copper"],
    nullable: true
  })
  public readonly tier?: SearchFilterable<Optional<"bronze" | "copper">>;

  // Declared on Review alone, so a filter key present on one member but not
  // the other has a subject in both directions (Listing.category is the
  // mirror case). Also the index's only N-provisioned inline filter.
  @SearchFilterable()
  @NumberAttribute({ alias: "Rating", nullable: true })
  public readonly rating?: SearchFilterable<Optional<number>>;

  @ForeignKeyAttribute(() => Store, { alias: "StoreId" })
  public readonly storeId: ForeignKey<Store>;
}

// Owned by the unscoped article index; has a nullable searchable attribute
@Entity
class Article extends SearchTable {
  declare readonly type: "Article";

  @StringAttribute({ alias: "Title" })
  public readonly title: string;

  @Searchable()
  @StringAttribute({ alias: "Content", nullable: true })
  public readonly content?: Searchable;
}

export const { storeSearchIndex, globalSearchIndex } =
  SearchTable.vectorIndexes({
    storeSearchIndex: {
      name: "store-search-index",
      vectorAttribute: "__dyna_vector",
      model: TitanTextEmbedV2,
      provider: mockEmbeddingProvider,
      scopedBy: () => Store,
      members: [() => Listing, () => Review]
    },
    // Unscoped index owning the Article corpus — disjoint from the
    // store-scoped index's membership per the one-owner rule
    globalSearchIndex: {
      name: "global-search-index",
      vectorAttribute: "__dyna_vector_articles",
      model: TitanTextEmbedV2,
      provider: mockArticleEmbeddingProvider,
      members: [() => Article]
    }
  });

// Polymorphic relationships: a Photo belongs to exactly one of a Product or a
// Showroom through one foreign key and its type field. The two parents relate
// to it differently — a Showroom has one cover photo, a Product has many
@Table({ name: "gallery-table", delimiter: "#" })
abstract class GalleryTable extends DynaRecord {
  @PartitionKeyAttribute({ alias: "PK" })
  public readonly pk: PartitionKey;

  @SortKeyAttribute({ alias: "SK" })
  public readonly sk: SortKey;
}

@Entity
class Showroom extends GalleryTable {
  declare readonly type: "Showroom";

  @StringAttribute({ alias: "Name" })
  public readonly name: string;

  @HasOne(() => Photo, { foreignKey: "ownerId" })
  public readonly coverPhoto?: Photo;

  @HasMany(() => Swatch, { foreignKey: "sampleOfId", uniDirectional: true })
  public readonly swatches: Swatch[];

  @HasOne(() => Poster, { foreignKey: "placementId" })
  public readonly featuredPoster?: Poster;

  @HasMany(() => Coupon, { foreignKey: "redeemableAtId", uniDirectional: true })
  public readonly coupons: Coupon[];
}

@Entity
class Product extends GalleryTable {
  declare readonly type: "Product";

  @StringAttribute({ alias: "Title" })
  public readonly title: string;

  @HasMany(() => Photo, { foreignKey: "ownerId" })
  public readonly photos: Photo[];

  @HasMany(() => Swatch, { foreignKey: "sampleOfId", uniDirectional: true })
  public readonly swatches: Swatch[];

  @HasMany(() => Decal, { foreignKey: "appliedToId", uniDirectional: true })
  public readonly decals: Decal[];

  @HasMany(() => Poster, { foreignKey: "placementId" })
  public readonly posters: Poster[];

  @HasMany(() => Coupon, { foreignKey: "redeemableAtId", uniDirectional: true })
  public readonly coupons: Coupon[];
}

@Entity
class Photo extends GalleryTable {
  declare readonly type: "Photo";

  @ForeignKeyAttribute(() => [Product, Showroom], {
    alias: "OwnerId"
  })
  public readonly ownerId: ForeignKey<Product | Showroom>;

  @TypeFieldAttribute({ foreignKey: "ownerId", alias: "OwnerType" })
  public readonly ownerType: TypeField<Product | Showroom, "ownerId">;

  @BelongsTo(() => [Product, Showroom], { foreignKey: "ownerId" })
  public readonly owner: Product | Showroom;

  @StringAttribute({ alias: "Url" })
  public readonly url: string;
}

// A Poster may be placed with a Product or a Showroom, or with neither
@Entity
class Poster extends GalleryTable {
  declare readonly type: "Poster";

  @ForeignKeyAttribute(() => [Product, Showroom], {
    alias: "PlacementId",
    nullable: true
  })
  public readonly placementId?: NullableForeignKey<Product | Showroom>;

  @TypeFieldAttribute({ foreignKey: "placementId", alias: "PlacementType" })
  public readonly placementType?: TypeField<Product | Showroom, "placementId">;

  @BelongsTo(() => [Product, Showroom], { foreignKey: "placementId" })
  public readonly placement?: Product | Showroom;

  @StringAttribute({ alias: "Caption" })
  public readonly caption: string;

  @StringAttribute({ alias: "Note", nullable: true })
  public readonly note?: string;
}

// A Swatch samples a Product or a Showroom through a foreign key alone; both
// parents keep their swatches as a uni-directional HasMany
@Entity
class Swatch extends GalleryTable {
  declare readonly type: "Swatch";

  @ForeignKeyAttribute(() => [Product, Showroom], {
    alias: "SampleOfId"
  })
  public readonly sampleOfId: ForeignKey<Product | Showroom>;

  @TypeFieldAttribute({ foreignKey: "sampleOfId", alias: "SampleOfType" })
  public readonly sampleOfType: TypeField<Product | Showroom, "sampleOfId">;

  @StringAttribute({ alias: "Color" })
  public readonly color: string;
}

// A Coupon may be redeemable at a Product or a Showroom, through a nullable
// foreign key alone; both parents keep their coupons as a uni-directional
// HasMany
@Entity
class Coupon extends GalleryTable {
  declare readonly type: "Coupon";

  @ForeignKeyAttribute(() => [Product, Showroom], {
    alias: "RedeemableAtId",
    nullable: true
  })
  public readonly redeemableAtId?: NullableForeignKey<Product | Showroom>;

  @TypeFieldAttribute({
    foreignKey: "redeemableAtId",
    alias: "RedeemableAtType"
  })
  public readonly redeemableAtType?: TypeField<
    Product | Showroom,
    "redeemableAtId"
  >;

  @StringAttribute({ alias: "Code" })
  public readonly code: string;
}

// An Annotation references a Product or a Showroom through a foreign key
// alone, and neither parent declares a relationship to it
@Entity
class Annotation extends GalleryTable {
  declare readonly type: "Annotation";

  @ForeignKeyAttribute(() => [Product, Showroom], {
    alias: "SubjectId"
  })
  public readonly subjectId: ForeignKey<Product | Showroom>;

  @TypeFieldAttribute({ foreignKey: "subjectId", alias: "SubjectType" })
  public readonly subjectType: TypeField<Product | Showroom, "subjectId">;

  @StringAttribute({ alias: "Body" })
  public readonly body: string;
}

// A Decal is applied to a Product or a Showroom through a foreign key alone;
// only Product keeps its decals, so a Showroom-typed Decal has no link
@Entity
class Decal extends GalleryTable {
  declare readonly type: "Decal";

  @ForeignKeyAttribute(() => [Product, Showroom], {
    alias: "AppliedToId"
  })
  public readonly appliedToId: ForeignKey<Product | Showroom>;

  @TypeFieldAttribute({ foreignKey: "appliedToId", alias: "AppliedToType" })
  public readonly appliedToType: TypeField<Product | Showroom, "appliedToId">;

  @StringAttribute({ alias: "Pattern" })
  public readonly pattern: string;
}

// A Thumbnail takes its owner's id as its own, through @IdAttribute on the
// polymorphic foreign key
@Entity
class Thumbnail extends GalleryTable {
  declare readonly type: "Thumbnail";

  @IdAttribute
  @ForeignKeyAttribute(() => [Product, Showroom], {
    alias: "OwnerId"
  })
  public readonly ownerId: IdAttribute<ForeignKey<Product | Showroom>>;

  @TypeFieldAttribute({ foreignKey: "ownerId", alias: "OwnerType" })
  public readonly ownerType: TypeField<Product | Showroom, "ownerId">;

  @StringAttribute({ alias: "Url" })
  public readonly url: string;
}

export {
  // MockTable exports
  MockTable,
  Order,
  PaymentMethodProvider,
  PaymentMethod,
  Customer,
  ContactInformation,
  Person,
  Pet,
  Home,
  Address,
  PhoneBook,
  Author,
  Book,
  AuthorBook,
  ArrayOfObjectsEntity,
  DeepNestedEntity,
  DuplicateFieldEntity,
  MyClassWithAllAttributeTypes,
  User,
  Organization,
  Website,
  UserWebsite,
  Desk,
  Employee,
  Founder,
  Warehouse,
  Shipment,
  Catalog,
  CatalogItem,
  Sponsor,
  Festival,
  SponsorFestival,
  Category,
  Accessory,
  CompatibleAccessory,
  ArrayOfUnionsEntity,
  DiscriminatedUnionEntity,
  Vendor,
  Rebate,
  Discovery,
  Vehicle,
  Car,
  Motorcycle,
  // OtherTable exports
  OtherTable,
  Teacher,
  Student,
  Course,
  Assignment,
  Profile,
  StudentCourse,
  Grade,
  // SearchTable exports
  SearchTable,
  Store,
  Listing,
  Review,
  Article,
  // GalleryTable exports
  GalleryTable,
  Showroom,
  Product,
  Photo,
  Poster,
  Swatch,
  Coupon,
  Annotation,
  Decal,
  Thumbnail
};
