import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { StrategiesModule } from '../strategies/strategies.module';
import { SymbolsModule } from '../symbols/symbols.module';
import { BacktestQueue } from './backtest.queue';
import { BacktestResultsProcessor } from './backtest-results.processor';
import { BacktestResultsWorker } from './backtest-results.worker';
import { BacktestsController } from './backtests.controller';
import { BacktestsRepository } from './backtests.repository';
import { BacktestsService } from './backtests.service';

/**
 * The api server's side of a backtest: the endpoints, and the producer
 * that enqueues a run.
 */
@Module({
  imports: [DatabaseModule, StrategiesModule, SymbolsModule],
  controllers: [BacktestsController],
  providers: [
    BacktestsService,
    BacktestsRepository,
    { provide: BacktestQueue, useFactory: () => new BacktestQueue() },
  ],
})
export class BacktestsModule {}

/**
 * The worker process's side (`WorkerModule`): the consumer that stores
 * what the Python worker returned. It needs the database and Redis, and
 * nothing of the market data provider.
 */
@Module({
  imports: [DatabaseModule],
  providers: [
    BacktestsRepository,
    BacktestResultsProcessor,
    {
      provide: BacktestResultsWorker,
      inject: [BacktestResultsProcessor],
      useFactory: (processor: BacktestResultsProcessor) =>
        new BacktestResultsWorker((runId, outcome) =>
          processor.persist(runId, outcome),
        ),
    },
  ],
})
export class BacktestResultsModule {}
