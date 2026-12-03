import Metadata, {
  type PolymorphicBelongsToRelationship,
  type PolymorphicOwnedByRelationship
} from "../../../src/metadata/index.js";
import { planPolymorphicMove } from "../../../src/operations/Update/polymorphicMovePlan.js";
import {
  Decal,
  Photo,
  Poster,
  Product,
  Showroom
} from "../../integration/mockModels.js";

const relationshipOf = (
  entityName: string,
  propertyName: string
): PolymorphicBelongsToRelationship | PolymorphicOwnedByRelationship => {
  const rel = Metadata.getEntity(entityName).relationships[propertyName];
  if (!("polymorphic" in rel)) {
    throw new Error(`${entityName}.${propertyName} is not polymorphic`);
  }
  return rel;
};

const plan = (
  entityName: string,
  propertyName: string,
  before: Record<string, unknown>,
  after: Record<string, unknown>
) =>
  planPolymorphicMove(
    Metadata.getEntity(entityName),
    relationshipOf(entityName, propertyName),
    { id: "1", ...before },
    { id: "1", ...after }
  );

/**
 * Matches a relationship resolved to one target, by the fields a resolved
 * relationship carries
 */
const resolvedRel = (
  type: "BelongsTo" | "OwnedBy",
  propertyName: string,
  foreignKey: string,
  target: typeof Product | typeof Showroom
): unknown =>
  expect.objectContaining({ type, propertyName, foreignKey, target });

const photoParent = (target: typeof Product | typeof Showroom, id: string) => ({
  rel: resolvedRel("BelongsTo", "owner", "ownerId", target),
  foreignKey: id
});

describe("planPolymorphicMove", () => {
  it("updates the link in place when the pair is unchanged", () => {
    expect.assertions(1);

    expect(
      plan(
        Photo.name,
        "owner",
        { ownerId: "s1", ownerType: "Showroom" },
        { ownerId: "s1", ownerType: "Showroom", url: "b.png" }
      )
    ).toEqual({ kind: "updateLink", parent: photoParent(Showroom, "s1") });
  });

  it("changes the foreign key in place for another id of the same type", () => {
    expect.assertions(1);

    expect(
      plan(
        Photo.name,
        "owner",
        { ownerId: "s1", ownerType: "Showroom" },
        { ownerId: "s2", ownerType: "Showroom" }
      )
    ).toEqual({
      kind: "changeForeignKey",
      rel: photoParent(Showroom, "s2").rel,
      oldForeignKey: "s1",
      newForeignKey: "s2"
    });
  });

  it.each([
    ["another type and id", { ownerId: "p1", ownerType: "Product" }, "p1"],
    [
      "another type with the same id",
      { ownerId: "s1", ownerType: "Product" },
      "s1"
    ]
  ])(
    "moves for %s, removing the old parent and adding the new",
    (_label, after, newId) => {
      expect.assertions(1);

      expect(
        plan(
          Photo.name,
          "owner",
          { ownerId: "s1", ownerType: "Showroom" },
          after
        )
      ).toEqual({
        kind: "move",
        remove: photoParent(Showroom, "s1"),
        add: photoParent(Product, newId)
      });
    }
  );

  it("only adds when a nullable pair is set on a child that had none", () => {
    expect.assertions(1);

    expect(
      plan(
        Poster.name,
        "placement",
        {},
        { placementId: "p1", placementType: "Product" }
      )
    ).toEqual({
      kind: "move",
      add: {
        rel: resolvedRel("BelongsTo", "placement", "placementId", Product),
        foreignKey: "p1"
      }
    });
  });

  it("only removes when a nullable pair is cleared", () => {
    expect.assertions(1);

    expect(
      plan(
        Poster.name,
        "placement",
        { placementId: "s1", placementType: "Showroom" },
        { placementId: null, placementType: null }
      )
    ).toEqual({
      kind: "move",
      remove: {
        rel: resolvedRel("BelongsTo", "placement", "placementId", Showroom),
        foreignKey: "s1"
      }
    });
  });

  it("only adds or only removes when one side's type no relationship covers", () => {
    expect.assertions(2);

    const productDecals = {
      rel: resolvedRel("OwnedBy", "appliedToId", "appliedToId", Product),
      foreignKey: "p1"
    };

    // Only Product keeps its decals
    expect(
      plan(
        Decal.name,
        "appliedToId",
        { appliedToId: "s1", appliedToType: "Showroom" },
        { appliedToId: "p1", appliedToType: "Product" }
      )
    ).toEqual({ kind: "move", add: productDecals });
    expect(
      plan(
        Decal.name,
        "appliedToId",
        { appliedToId: "p1", appliedToType: "Product" },
        { appliedToId: "s1", appliedToType: "Showroom" }
      )
    ).toEqual({ kind: "move", remove: productDecals });
  });

  it.each([
    [
      "an unchanged pair names no parent",
      Poster.name,
      "placement",
      {},
      { caption: "c" }
    ],
    [
      "both pairs name a type no relationship covers",
      Decal.name,
      "appliedToId",
      { appliedToId: "s1", appliedToType: "Showroom" },
      { appliedToId: "s2", appliedToType: "Showroom" }
    ]
  ])(
    "plans nothing when %s",
    (_label, entityName, propertyName, before, after) => {
      expect.assertions(1);

      expect(plan(entityName, propertyName, before, after)).toBeUndefined();
    }
  );
});
