import {
  Annotation,
  Customer,
  Decal,
  Order,
  Photo,
  Product,
  Showroom
} from "../integration/mockModels.js";
import Metadata, {
  BelongsToRelationship,
  HasManyRelationship,
  HasOneRelationship
} from "../../src/metadata/index.js";
import {
  relationshipTargets,
  resolveRelationshipTarget
} from "../../src/metadata/utils.js";
import { buildEntityRelationshipMetaObj } from "../../src/operations/utils/utils.js";

const belongsTo = (entityName: string, propertyName: string) => {
  const rel = Metadata.getEntity(entityName).belongsToRelationships.find(
    meta => meta.propertyName === propertyName
  );
  if (rel === undefined) throw new Error(`No ${propertyName} on ${entityName}`);
  return rel;
};

const owner = () => belongsTo(Photo.name, "owner");
const customer = () => belongsTo(Order.name, "customer");

describe("polymorphic relationship metadata", () => {
  describe("relationshipTargets", () => {
    it("lists every target of a polymorphic relationship", () => {
      expect.assertions(1);

      expect(relationshipTargets(owner())).toEqual([Product, Showroom]);
    });

    it("lists the single target of any other relationship", () => {
      expect.assertions(1);

      expect(relationshipTargets(customer())).toEqual([Customer]);
    });
  });

  describe("resolveRelationshipTarget", () => {
    it("resolves a polymorphic relationship to the target its type names", () => {
      expect.assertions(2);

      const resolved = resolveRelationshipTarget(owner(), "Showroom");

      expect(resolved).toBeInstanceOf(BelongsToRelationship);
      expect({ ...resolved }).toEqual({
        type: "BelongsTo",
        propertyName: "owner",
        foreignKey: "ownerId",
        target: Showroom
      });
    });

    it("resolves to undefined for a type that is not a target", () => {
      expect.assertions(1);

      expect(resolveRelationshipTarget(owner(), "Order")).toBeUndefined();
    });

    it("resolves to undefined when the row stores no type", () => {
      expect.assertions(1);

      expect(resolveRelationshipTarget(owner(), undefined)).toBeUndefined();
    });

    it("resolves a single-target relationship to itself whatever the type", () => {
      expect.assertions(1);

      expect(resolveRelationshipTarget(customer(), "anything")).toBe(
        customer()
      );
    });
  });

  describe("EntityMetadata.unlinkedPolymorphicParents", () => {
    it("returns a parent whose type no relationship covers, and skips a covered one", () => {
      expect.assertions(2);

      const decal = Metadata.getEntity(Decal.name);

      // Only Product keeps its decals, as a uniDirectional HasMany
      expect(
        decal.unlinkedPolymorphicParents({
          appliedToId: "s1",
          appliedToType: "Showroom"
        })
      ).toEqual([{ target: Showroom, id: "s1" }]);
      expect(
        decal.unlinkedPolymorphicParents({
          appliedToId: "p1",
          appliedToType: "Product"
        })
      ).toEqual([]);
    });

    it("returns every parent of an entity with no relationship to it", () => {
      expect.assertions(1);

      expect(
        Metadata.getEntity(Annotation.name).unlinkedPolymorphicParents({
          subjectId: "p1",
          subjectType: "Product"
        })
      ).toEqual([{ target: Product, id: "p1" }]);
    });

    it("returns nothing when a BelongsTo covers every target", () => {
      expect.assertions(1);

      expect(
        Metadata.getEntity(Photo.name).unlinkedPolymorphicParents({
          ownerId: "s1",
          ownerType: "Showroom"
        })
      ).toEqual([]);
    });

    it.each([
      ["the foreign key is unset", { appliedToType: "Showroom" }],
      [
        "the foreign key is cleared",
        { appliedToId: null, appliedToType: null }
      ],
      [
        "the type field names no target",
        { appliedToId: "s1", appliedToType: "Order" }
      ],
      ["the row writes neither", { pattern: "dots" }]
    ])("returns nothing when %s", (_label, row) => {
      expect.assertions(1);

      expect(
        Metadata.getEntity(Decal.name).unlinkedPolymorphicParents(row)
      ).toEqual([]);
    });
  });

  describe("buildEntityRelationshipMetaObj", () => {
    it("finds a polymorphic relationship under each target's name", () => {
      expect.assertions(2);

      const { relationsLookup } = buildEntityRelationshipMetaObj(
        Object.values(Metadata.getEntity(Photo.name).relationships)
      );

      expect(relationsLookup.Product).toBe(owner());
      expect(relationsLookup.Showroom).toBe(owner());
    });

    it("finds a parent's relationship to a polymorphic child under the child's name", () => {
      expect.assertions(2);

      const showroom = buildEntityRelationshipMetaObj(
        Object.values(Metadata.getEntity(Showroom.name).relationships)
      );
      const product = buildEntityRelationshipMetaObj(
        Object.values(Metadata.getEntity(Product.name).relationships)
      );

      expect(showroom.relationsLookup.Photo).toBeInstanceOf(HasOneRelationship);
      expect(product.relationsLookup.Photo).toBeInstanceOf(HasManyRelationship);
    });
  });
});
