import type DynaRecord from "../../DynaRecord.js";
import type { EntityClass } from "../../types.js";
import Create from "../Create/Create.js";
import Delete from "../Delete/Delete.js";
import Update from "../Update/Update.js";
import type { WriteTurn } from "../utils/index.js";

/**
 * A create built in its turn of a combined transaction: it queues into the
 * turn's view of the shared transaction, builds from its read only when its
 * turn comes, and commits with the other writes
 */
export class PreparedCreate<T extends DynaRecord> extends Create<T> {
  readonly #turn: WriteTurn;

  /**
   * @param Entity - The entity being created
   * @param turn - The create's turn in the combined transaction
   */
  constructor(Entity: EntityClass<T>, turn: WriteTurn) {
    super(Entity, turn.transactionBuilder);
    this.#turn = turn;
  }

  protected override async readyToBuild(): Promise<void> {
    await this.#turn.readyToBuild();
  }

  protected override async commitTransaction(): Promise<void> {
    await this.#turn.commitTransaction();
  }
}

/**
 * An update built in its turn of a combined transaction: it queues into the
 * turn's view of the shared transaction, builds from its read only when its
 * turn comes, and commits with the other writes. Unlike `UpdateDryRun`,
 * it embeds and pins exactly as a standalone update does
 */
export class PreparedUpdate<T extends DynaRecord> extends Update<T> {
  readonly #turn: WriteTurn;

  /**
   * @param Entity - The entity being updated
   * @param turn - The update's turn in the combined transaction
   */
  constructor(Entity: EntityClass<T>, turn: WriteTurn) {
    super(Entity, turn.transactionBuilder);
    this.#turn = turn;
  }

  protected override async readyToBuild(): Promise<void> {
    await this.#turn.readyToBuild();
  }

  protected override async commitTransaction(): Promise<void> {
    await this.#turn.commitTransaction();
  }
}

/**
 * A delete built in its turn of a combined transaction: it queues into the
 * turn's view of the shared transaction, builds from its read (re-reading the
 * children whose foreign keys it clears) only when its turn comes, and
 * commits with the other writes
 */
export class PreparedDelete<T extends DynaRecord> extends Delete<T> {
  readonly #turn: WriteTurn;

  /**
   * @param Entity - The entity being deleted
   * @param turn - The delete's turn in the combined transaction
   */
  constructor(Entity: EntityClass<T>, turn: WriteTurn) {
    super(Entity, turn.transactionBuilder);
    this.#turn = turn;
  }

  protected override async readyToBuild(): Promise<void> {
    await this.#turn.readyToBuild();
  }

  protected override async commitTransaction(): Promise<void> {
    await this.#turn.commitTransaction();
  }
}
