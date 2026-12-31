import { Injectable, NotFoundException } from '@nestjs/common';
import {
  type Strategy,
  type StrategyDefinition,
  StrategyDefinitionSchema,
  type StrategyList,
} from '@astraq/shared';
import {
  StrategiesRepository,
  type StrategyRow,
} from './strategies.repository';

/**
 * A stored document as the DSL's type, or an error naming the strategy.
 *
 * The api validated it when it was saved, so this fails only for a row
 * written by a build whose schema this one no longer reads (ADR 0012
 * section 4: an engine refuses a version it doesn't know). That is a fault
 * to see, not a document to serve half-read.
 */
export function storedDefinition(row: {
  id: string;
  definition: unknown;
}): StrategyDefinition {
  const parsed = StrategyDefinitionSchema.safeParse(row.definition);
  if (!parsed.success) {
    throw new Error(
      `Strategy ${row.id} holds a document this build can't read: ${parsed.error.message}`,
    );
  }
  return parsed.data;
}

const toStrategy = (row: StrategyRow): Strategy => ({
  id: row.id,
  name: row.name,
  definition: storedDefinition(row),
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});

/** Strategies a user saved (ROADMAP Phase 5 item 4). */
@Injectable()
export class StrategiesService {
  constructor(private readonly strategies: StrategiesRepository) {}

  async list(userId: string): Promise<StrategyList> {
    const rows = await this.strategies.findAll(userId);
    return { strategies: rows.map(toStrategy) };
  }

  /** A strategy; 404 when it isn't the user's. */
  async get(userId: string, id: string): Promise<Strategy> {
    return toStrategy(await this.find(userId, id));
  }

  /** The row itself, for what runs a strategy. 404 when it isn't the user's. */
  async find(userId: string, id: string): Promise<StrategyRow> {
    const row = await this.strategies.findOne(userId, id);
    if (!row) throw new NotFoundException(`Strategy ${id} not found`);
    return row;
  }

  /**
   * Stores a document. The request's body was validated against the DSL's
   * schema on its way in (`CreateStrategyBodyDto`), so what is stored is a
   * document every engine reads the same way.
   */
  async create(
    userId: string,
    name: string,
    definition: StrategyDefinition,
  ): Promise<Strategy> {
    return toStrategy(await this.strategies.create(userId, name, definition));
  }

  /**
   * Replaces the name and the document. A run copied the document it was
   * asked to run, so its result still means what it did.
   */
  async update(
    userId: string,
    id: string,
    name: string,
    definition: StrategyDefinition,
  ): Promise<Strategy> {
    return toStrategy(
      await this.strategies.update(userId, id, name, definition),
    );
  }

  /**
   * Deletes a strategy. Its runs stay, with the name and document they had.
   * 409 while it trades on paper.
   */
  delete(userId: string, id: string): Promise<void> {
    return this.strategies.delete(userId, id);
  }
}
