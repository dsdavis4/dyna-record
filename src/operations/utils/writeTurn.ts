import type DynamoClient from "../../dynamo-utils/DynamoClient.js";
import TransactWriteBuilder from "../../dynamo-utils/TransactWriteBuilder.js";

/**
 * How one write takes part in the transaction it is queued into: a
 * standalone write owns its transaction, while each write of a combined
 * transaction queues into its own view of a shared one and commits with the
 * others
 *
 * @property {TransactWriteBuilder} transactionBuilder - The transaction the write queues its items into
 * @property {Function} readyToBuild - Resolves when the write may queue the items it builds from its read
 * @property {Function} commitTransaction - Commits the transaction, or, for one write of a combined transaction, waits for the shared commit
 */
export interface WriteTurn {
  transactionBuilder: TransactWriteBuilder;
  readyToBuild: () => Promise<void>;
  commitTransaction: () => Promise<void>;
}

/**
 * The turn of a standalone write: a transaction of its own, built as soon as
 * its read returns and committed by the write itself
 * @param dynamo - The client of the table the write is on
 * @returns The turn
 */
export const standaloneTurn = (dynamo: DynamoClient): WriteTurn => {
  const transactionBuilder = new TransactWriteBuilder(dynamo);
  return {
    transactionBuilder,
    readyToBuild: async () => {
      // A standalone write builds as soon as its read returns
    },
    commitTransaction: async () => {
      await transactionBuilder.executeTransaction();
    }
  };
};
