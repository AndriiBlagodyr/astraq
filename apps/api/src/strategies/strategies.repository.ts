import { Injectable } from '@nestjs/common';
import type { StrategyDefinition } from '@astraq/shared';
import { ConflictError } from '../common/domain-errors';
import { isUniqueViolation } from '../common/prisma-errors';
import { PrismaService } from '../database/prisma.service';
import type { Prisma } from '../generated/prisma/client';

/** Thrown when a create would reuse one of the user's strategy names: a 409. */
export class StrategyNameTakenError extends ConflictError {
  constructor(readonly strategyName: string) {
    super(`A strategy named "${strategyName}" already exists`);
    this.name = 'StrategyNameTakenError';
  }
}

export interface StrategyRow {
  id: string;
  name: string;
  /** As stored: a document the api validated when it was saved. */
  definition: unknown;
  createdAt: Date;
  updatedAt: Date;
}

const columns = {
  id: true,
  name: true,
  definition: true,
  createdAt: true,
  updatedAt: true,
} as const;

/**
 * Stored strategies. Every query takes the owner's `userId` and puts it in
 * the WHERE clause, as the watchlists' do: a strategy that isn't the user's
 * is indistinguishable from one that doesn't exist.
 */
@Injectable()
export class StrategiesRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** The user's strategies, newest first. */
  findAll(userId: string): Promise<StrategyRow[]> {
    return this.prisma.strategy.findMany({
      where: { userId },
      select: columns,
      orderBy: { createdAt: 'desc' },
    });
  }

  findOne(userId: string, id: string): Promise<StrategyRow | null> {
    return this.prisma.strategy.findFirst({
      where: { id, userId },
      select: columns,
    });
  }

  /** Stores a document the caller has validated. */
  async create(
    userId: string,
    name: string,
    definition: StrategyDefinition,
  ): Promise<StrategyRow> {
    try {
      return await this.prisma.strategy.create({
        data: {
          userId,
          name,
          // The DSL's types are interfaces, which have no index signature.
          definition: definition as unknown as Prisma.InputJsonValue,
        },
        select: columns,
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw new StrategyNameTakenError(name);
      throw error;
    }
  }
}
