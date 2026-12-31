import { Module } from '@nestjs/common';
import { OrdersController } from './orders.controller';
import { PortfoliosController } from './portfolios.controller';
import { PortfoliosCoreModule } from './portfolios-core.module';

/**
 * Paper trading (ROADMAP Phase 3 items 3 and 4): portfolios, their orders
 * and fills, and the splits and dividends that reach them. The rules are
 * pure code in `src/trading` and `src/ledger`; this module is their HTTP
 * edge, over the services in `PortfoliosCoreModule`.
 */
@Module({
  imports: [PortfoliosCoreModule],
  controllers: [PortfoliosController, OrdersController],
})
export class PortfoliosModule {}
