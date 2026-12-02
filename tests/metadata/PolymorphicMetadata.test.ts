import {
  Customer,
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
import {
  buildEntityRelationshipMetaObj,
  requireSingleTarget
} from "../../src/operations/utils/utils.js";
import { includedRelationshipsFilter } from "../../src/query-utils/Filters.js";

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

  describe("buildEntityRelationshipMetaObj", () => {
    it("finds a polymorphic relationship under each target's name", () => {
      expect.assertions(3);

      const { relationsLookup, belongsToRelationships } =
        buildEntityRelationshipMetaObj(
          Object.values(Metadata.getEntity(Photo.name).relationships)
        );

      expect(relationsLookup.Product).toBe(owner());
      expect(relationsLookup.Showroom).toBe(owner());
      expect(belongsToRelationships).toEqual([owner()]);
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

  describe("includedRelationshipsFilter", () => {
    it("includes every target of an included polymorphic relationship", () => {
      expect.assertions(1);

      expect(includedRelationshipsFilter("Photo", [owner()])).toEqual({
        $or: [{ type: ["Photo", "Product", "Showroom"] }]
      });
    });
  });

  describe("requireSingleTarget", () => {
    it("throws for a polymorphic relationship, naming the operation and relationship", () => {
      expect.assertions(1);

      expect(() => requireSingleTarget(owner(), "Update")).toThrow(
        new Error(
          "Update does not support the polymorphic relationship 'owner' yet"
        )
      );
    });

    it("returns a single-target relationship unchanged", () => {
      expect.assertions(1);

      expect(requireSingleTarget(customer(), "Update")).toBe(customer());
    });
  });
});
