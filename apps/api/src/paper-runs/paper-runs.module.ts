import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { PortfoliosCoreModule } from '../portfolios/portfolios-core.module';
import { StrategiesModule } from '../strategies/strategies.module';
import { SymbolsModule } from '../symbols/symbols.module';
import { PaperDecisionsWorker } from './paper-decisions.worker';
import { PaperRunQueue } from './paper-run.queue';
import { PaperRunsController } from './paper-runs.controller';
import { PaperRunsRepository } from './paper-runs.repository';
import { PaperRunsService } from './paper-runs.service';
import { PaperTradingService } from './paper-trading.service';

/** The api server's side of strategies trading on paper: the endpoints. */
@Module({
  imports: [DatabaseModule, PortfoliosCoreModule, StrategiesModule, SymbolsModule],
  controllers: [PaperRunsController],
  providers: [PaperRunsService, PaperRunsRepository],
})
export class PaperRunsModule {}

/**
 * The worker process's side (`WorkerModule`): what asks for each session's
 * signals and what trades on them.
 */
@Module({
  imports: [DatabaseModule, PortfoliosCoreModule],
  providers: [
    PaperRunsRepository,
    PaperTradingService,
    PaperRunQueue,
    {
      provide: PaperDecisionsWorker,
      inject: [PaperTradingService],
      useFactory: (paper: PaperTradingService) =>
        new PaperDecisionsWorker((payload, outcome) => paper.decide(payload, outcome)),
    },
  ],
  exports: [PaperTradingService],
})
export class PaperTradingModule {}
