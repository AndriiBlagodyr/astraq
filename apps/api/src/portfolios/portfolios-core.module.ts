import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { LedgerModule } from '../ledger/ledger.module';
import { MarketDataCoreModule } from '../market-data/market-data-core.module';
import { SymbolsRepository } from '../symbols/symbols.repository';
import { OrdersRepository } from './orders.repository';
import { OrdersService } from './orders.service';
import { PortfoliosRepository } from './portfolios.repository';
import { PortfoliosService } from './portfolios.service';

/**
 * Paper trading without an HTTP surface: the one order path, wired once for
 * the api server (`PortfoliosModule` adds the controllers) and for the
 * worker process, where strategies place orders (`PaperTradingModule`).
 */
@Module({
  imports: [DatabaseModule, LedgerModule, MarketDataCoreModule],
  providers: [
    PortfoliosService,
    PortfoliosRepository,
    OrdersService,
    OrdersRepository,
    SymbolsRepository,
  ],
  exports: [
    PortfoliosService,
    PortfoliosRepository,
    OrdersService,
    OrdersRepository,
    MarketDataCoreModule,
  ],
})
export class PortfoliosCoreModule {}
