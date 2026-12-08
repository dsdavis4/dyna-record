import type { NativeAttributeValue } from "@aws-sdk/util-dynamodb";
import {
  TransactionWriteFailedError,
  EntityNotFoundError,
  ForeignKeyConstraintError,
  HasOneConstraintError,
  OptimisticLockError,
  RelationshipConstraintError,
  UniqueConstraintError,
  type ConditionalCheckFailedError,
  type OptimisticLockReason,
  type TransactWritePosition,
  type WriteIdentity
} from "./errors.js";

/**
 * The row a failed check is on, and the write that added the check when that
 * row is not the write's own
 */
export interface CheckedRow {
  /**
   * The name of the entity whose row is checked, or the join table for a
   * join-table link
   */
  entity: string;
  /**
   * The id of the row, or the join table's keys for a join-table link
   */
  id: string;
  /**
   * The write that added the check, when the row is not its own
   */
  write?: WriteIdentity;
  /**
   * The error message, worded as the library has always worded it
   */
  message: string;
}

/**
 * What a check dyna-record adds to a transaction item reports when it fails.
 * Each kind maps to one error class; two kinds decide the class from the row
 * DynamoDB returns, so the item carrying them must ask for it
 * (`ReturnValuesOnConditionCheckFailure: "ALL_OLD"`):
 * - `uniqueConstraint`, `entityNotFound`, `foreignKeyConstraint`,
 *   `relationshipConstraint`, `optimisticLock` — the class of the same name
 * - `hasOneLink` — a has-one link that already exists: when the returned
 *   link names the child being written, the class `ownLink` names, otherwise
 *   a `HasOneConstraintError`
 * - `searchableValue` — the searchable-value check on an update: an
 *   `EntityNotFoundError` when no row is returned, otherwise an
 *   `OptimisticLockError` whose reason is `searchableValueChanged`
 */
export type CheckFailureSpec = CheckedRow &
  (
    | {
        kind:
          | "uniqueConstraint"
          | "entityNotFound"
          | "foreignKeyConstraint"
          | "relationshipConstraint";
      }
    | { kind: "optimisticLock"; reason: OptimisticLockReason }
    | {
        kind: "hasOneLink";
        /**
         * The id of the child being linked
         */
        childId: string;
        /**
         * The table attribute holding the linked child's id on the link row
         */
        childIdAttribute: string;
        /**
         * What a link naming the child being written reports. A create finds
         * its own earlier link, so the write was already done: a
         * `UniqueConstraintError`. An update links only a child that held
         * another parent when it was read, so its own link means a
         * concurrent write linked it first: an `OptimisticLockError` whose
         * reason is `rowChanged`
         */
        ownLink: "uniqueConstraint" | "rowChanged";
      }
    | { kind: "searchableValue" }
  );

/**
 * The failure of a check that a row still holds what the write read: an
 * `OptimisticLockError` whose reason is `rowChanged`
 * @param row - The checked row, the write that added the check when the row is not its own, and the message
 * @returns The failure spec
 */
export const rowChanged = (row: CheckedRow): CheckFailureSpec => ({
  kind: "optimisticLock",
  reason: "rowChanged",
  ...row
});

/**
 * Builds the error a failed check reports.
 *
 * The returned row is read only to choose the class; nothing from it is kept
 * on the error.
 * @param spec - The check's failure spec
 * @param options - The row DynamoDB returned, when the item asked for one, and the writes of a combined transaction that contributed the check
 * @param options.row - The row DynamoDB returned
 * @param options.transactWrites - The writes of a combined transaction that contributed the check, the write that queued it first
 * @param options.prefix - Prefixed to the message, as DynamoDB's cancellation code is (EX: `ConditionalCheckFailed`)
 * @returns The error
 */
export const checkFailedError = (
  spec: CheckFailureSpec,
  options: {
    row?: Record<string, NativeAttributeValue>;
    transactWrites?: readonly TransactWritePosition[];
    prefix?: string;
  } = {}
): ConditionalCheckFailedError => {
  const message =
    options.prefix === undefined
      ? spec.message
      : `${options.prefix}: ${spec.message}`;
  const failure = {
    entity: spec.entity,
    id: spec.id,
    ...(spec.write !== undefined && { write: spec.write }),
    ...(options.transactWrites !== undefined && {
      transactWrites: options.transactWrites
    })
  };

  switch (spec.kind) {
    case "uniqueConstraint":
      return new UniqueConstraintError(message, failure);
    case "entityNotFound":
      return new EntityNotFoundError(message, failure);
    case "foreignKeyConstraint":
      return new ForeignKeyConstraintError(message, failure);
    case "relationshipConstraint":
      return new RelationshipConstraintError(message, failure);
    case "optimisticLock":
      return new OptimisticLockError(message, {
        ...failure,
        reason: spec.reason
      });
    case "hasOneLink":
      if (
        options.row !== undefined &&
        options.row[spec.childIdAttribute] !== spec.childId
      ) {
        return new HasOneConstraintError(message, failure);
      }

      return spec.ownLink === "uniqueConstraint"
        ? new UniqueConstraintError(message, failure)
        : new OptimisticLockError(message, {
            ...failure,
            reason: "rowChanged"
          });
    case "searchableValue":
      return options.row === undefined
        ? new EntityNotFoundError(message, failure)
        : new OptimisticLockError(message, {
            ...failure,
            reason: "searchableValueChanged"
          });
  }
};

/**
 * Builds the error for checks a write found failing before anything was sent,
 * such as an entity its read found missing: each check's error, without a
 * cancellation code, inside a `TransactionWriteFailedError`, the way a
 * write condition that cannot be resolved is reported.
 * @param specs - The failed checks
 * @param transactWrite - The write's position, when it is part of a combined transaction
 * @returns The error to throw
 */
export const failedBeforeSending = (
  specs: CheckFailureSpec[],
  transactWrite?: TransactWritePosition
): TransactionWriteFailedError =>
  new TransactionWriteFailedError(
    specs.map(spec =>
      checkFailedError(spec, {
        ...(transactWrite !== undefined && {
          transactWrites: [
            { index: transactWrite.index, label: transactWrite.label }
          ]
        })
      })
    ),
    "Failed Validations"
  );
