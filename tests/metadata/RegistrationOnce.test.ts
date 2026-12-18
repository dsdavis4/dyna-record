/* eslint-disable @typescript-eslint/no-unused-vars */
import { z } from "zod";
import type {
  ForeignKey,
  IdAttribute as IdAttributeValue,
  PartitionKey,
  SortKey,
  TypeField
} from "../../src/index.js";

/**
 * Loads a fresh module registry so each scenario gets its own MetadataStorage
 * instance, and so its entity classes are registered against nothing else
 */
const loadFresh = async () => {
  vi.resetModules();
  const dynaRecord = await import("../../index.js");
  const metadata = await import("../../src/metadata/index.js");
  return { ...dynaRecord, Metadata: metadata.default };
};

type FreshModules = Awaited<ReturnType<typeof loadFresh>>;

const freshTable = (modules: FreshModules) => {
  const {
    default: DynaRecord,
    Table,
    PartitionKeyAttribute,
    SortKeyAttribute
  } = modules;

  @Table({ name: "fresh-table" })
  abstract class FreshTable extends DynaRecord {
    @PartitionKeyAttribute({ alias: "PK" })
    public readonly pk: PartitionKey;

    @SortKeyAttribute({ alias: "SK" })
    public readonly sk: SortKey;
  }

  return FreshTable;
};

const constructMany = (EntityClass: new () => unknown, count = 1000) => {
  for (let i = 0; i < count; i++) new EntityClass();
};

describe("decorated fields register once per entity class", () => {
  it("keeps the attribute metadata init() derived, as the same objects, across later constructions", async () => {
    expect.assertions(4);
    const modules = await loadFresh();
    const { Entity, ForeignKeyAttribute, TypeFieldAttribute, StringAttribute } =
      modules;
    const { Metadata } = modules;
    const FreshTable = freshTable(modules);

    @Entity
    class Customer extends FreshTable {
      declare readonly type: "Customer";
    }

    @Entity
    class Pet extends FreshTable {
      declare readonly type: "Pet";
    }

    @Entity
    class Sticker extends FreshTable {
      declare readonly type: "Sticker";

      @StringAttribute()
      public readonly label: string;

      @ForeignKeyAttribute(() => [Customer, Pet])
      public readonly ownerId: ForeignKey<Customer | Pet>;

      @TypeFieldAttribute({ foreignKey: "ownerId" })
      public readonly ownerType: TypeField<Customer | Pet, "ownerId">;
    }

    const before = { ...Metadata.getEntity("Sticker").attributes };
    expect(before.ownerId.typeField).toBe("ownerType");

    constructMany(Sticker);

    const after = Metadata.getEntity("Sticker").attributes;
    expect(after.ownerId.typeField).toBe("ownerType");
    expect(Object.keys(after)).toEqual(Object.keys(before));
    expect(
      Object.entries(after).every(([name, attr]) => attr === before[name])
    ).toBe(true);
  });

  it("keeps a polymorphic foreign key paired with its type field when the key is registered again after initialization", async () => {
    expect.assertions(1);
    const modules = await loadFresh();
    const { Entity, ForeignKeyAttribute, TypeFieldAttribute, Metadata } =
      modules;
    const FreshTable = freshTable(modules);

    @Entity
    class Customer extends FreshTable {
      declare readonly type: "Customer";
    }

    @Entity
    class Pet extends FreshTable {
      declare readonly type: "Pet";
    }

    @Entity
    class Sticker extends FreshTable {
      declare readonly type: "Sticker";

      @ForeignKeyAttribute(() => [Customer, Pet])
      public readonly ownerId: ForeignKey<Customer | Pet>;

      @TypeFieldAttribute({ foreignKey: "ownerId" })
      public readonly ownerType: TypeField<Customer | Pet, "ownerId">;
    }

    Metadata.getEntity("Sticker");
    Metadata.addEntityAttribute("Sticker", {
      attributeName: "ownerId",
      kind: "foreignKey",
      type: z.string(),
      foreignKeyTargets: [Customer, Pet]
    });

    expect(Metadata.getEntityAttributes("Sticker").ownerId.typeField).toBe(
      "ownerType"
    );
  });

  it("registers a base class's attributes under each concrete entity, in any construction order", async () => {
    expect.assertions(4);
    const modules = await loadFresh();
    const { Entity, StringAttribute, NumberAttribute, Metadata } = modules;
    const FreshTable = freshTable(modules);

    abstract class Animal extends FreshTable {
      @StringAttribute({ alias: "AnimalName" })
      public readonly name: string;
    }

    @Entity
    class Dog extends Animal {
      declare readonly type: "Dog";

      @NumberAttribute()
      public readonly barkVolume: number;
    }

    @Entity
    class Cat extends Animal {
      declare readonly type: "Cat";

      @NumberAttribute()
      public readonly lives: number;
    }

    // Constructed before metadata initialization, out of declaration order
    new Cat();
    new Dog();
    constructMany(Cat, 10);
    constructMany(Dog, 10);

    const dogAttributes = Metadata.getEntity("Dog").attributes;
    const catAttributes = Metadata.getEntity("Cat").attributes;
    expect(dogAttributes.name.alias).toBe("AnimalName");
    expect(catAttributes.name.alias).toBe("AnimalName");
    expect("lives" in dogAttributes).toBe(false);
    expect("barkVolume" in catAttributes).toBe(false);
  });

  it("keeps a subclass's redeclaration of a base class field across later constructions", async () => {
    expect.assertions(2);
    const modules = await loadFresh();
    const { Entity, StringAttribute, Metadata } = modules;
    const FreshTable = freshTable(modules);

    abstract class Named extends FreshTable {
      @StringAttribute({ alias: "BaseName" })
      public readonly name: string;
    }

    @Entity
    class Product extends Named {
      declare readonly type: "Product";

      @StringAttribute({ alias: "ProductName" })
      public override readonly name: string = "";
    }

    expect(Metadata.getEntity("Product").attributes.name.alias).toBe(
      "ProductName"
    );

    constructMany(Product);

    expect(Metadata.getEntity("Product").attributes.name.alias).toBe(
      "ProductName"
    );
  });

  it("registers an entity class defined after metadata initialization on its first construction", async () => {
    expect.assertions(2);
    const modules = await loadFresh();
    const { Entity, StringAttribute, Metadata } = modules;
    const FreshTable = freshTable(modules);

    @Entity
    class Early extends FreshTable {
      declare readonly type: "Early";
    }

    // Initializes metadata
    Metadata.getEntity("Early");

    @Entity
    class Late extends FreshTable {
      declare readonly type: "Late";

      @StringAttribute()
      public readonly note: string;
    }

    expect("note" in Metadata.getEntity("Late").attributes).toBe(false);

    new Late();

    expect(Metadata.getEntity("Late").attributes.note.name).toBe("note");
  });

  it("registers a uni-directional HasMany's owned-by relationship on its target once", async () => {
    expect.assertions(2);
    const modules = await loadFresh();
    const { Entity, ForeignKeyAttribute, HasMany, Metadata } = modules;
    const FreshTable = freshTable(modules);

    @Entity
    class Tag extends FreshTable {
      declare readonly type: "Tag";

      @ForeignKeyAttribute(() => Blog)
      public readonly blogId: ForeignKey<Blog>;
    }

    @Entity
    class Blog extends FreshTable {
      declare readonly type: "Blog";

      @HasMany(() => Tag, { foreignKey: "blogId", uniDirectional: true })
      public readonly tags: Tag[];
    }

    const before = Metadata.getEntity("Tag").relationships;
    const ownedBy = before.blogId;

    constructMany(Blog);

    const after = Metadata.getEntity("Tag").relationships;
    expect(Object.keys(after)).toEqual(Object.keys(before));
    expect(after.blogId).toBe(ownedBy);
  });

  it("still sets an @IdAttribute field on every construction while registering it once", async () => {
    expect.assertions(3);
    const modules = await loadFresh();
    const { Entity, StringAttribute, IdAttribute, Metadata } = modules;
    const FreshTable = freshTable(modules);

    @Entity
    class Account extends FreshTable {
      declare readonly type: "Account";

      @IdAttribute
      @StringAttribute()
      public readonly email: IdAttributeValue<string>;
    }

    expect(Metadata.getEntity("Account").idField).toBe("email");

    const accounts = Array.from({ length: 3 }, () => new Account());
    // A field initialized to undefined is still an own property
    expect(accounts.every(account => Object.hasOwn(account, "email"))).toBe(
      true
    );
    expect(Metadata.getEntity("Account").idField).toBe("email");
  });

  it("throws on every construction while a foreign key's target cannot be resolved", async () => {
    expect.assertions(2);
    const modules = await loadFresh();
    const { Entity, ForeignKeyAttribute } = modules;
    const FreshTable = freshTable(modules);

    // A target thunk naming a class that is not defined yet
    const unresolved = (): typeof FreshTable => {
      throw new Error("target not yet defined");
    };

    @Entity
    class Link extends FreshTable {
      declare readonly type: "Link";

      // @ts-expect-error: the target is resolved lazily and may be undefined
      @ForeignKeyAttribute(unresolved)
      public readonly targetId: ForeignKey<Link>;
    }

    expect(() => new Link()).toThrow("target not yet defined");
    expect(() => new Link()).toThrow("target not yet defined");
  });
});
