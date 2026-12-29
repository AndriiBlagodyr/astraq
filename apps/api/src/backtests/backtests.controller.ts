import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ZodResponse } from 'nestjs-zod';
import {
  type AuthenticatedRequest,
  JwtAuthGuard,
} from '../auth/jwt-auth.guard';
import { ApiProblemResponses } from '../common/problem';
import {
  BacktestIdParamDto,
  BacktestListQueryDto,
  BacktestRunDto,
  BacktestRunListDto,
  BacktestRunSummaryDto,
  CreateBacktestBodyDto,
} from './backtests.dto';
import { BacktestsService } from './backtests.service';

@ApiTags('backtests')
@ApiBearerAuth()
@ApiProblemResponses()
@UseGuards(JwtAuthGuard)
@Controller('backtests')
export class BacktestsController {
  constructor(private readonly backtests: BacktestsService) {}

  @Get()
  @ApiOperation({
    operationId: 'listBacktests',
    summary:
      "The user's newest 100 backtest runs, without their results; of one strategy with `strategyId`",
  })
  @ZodResponse({ status: 200, type: BacktestRunListDto })
  list(
    @Req() req: AuthenticatedRequest,
    @Query() { strategyId }: BacktestListQueryDto,
  ) {
    return this.backtests.list(req.user.sub, strategyId);
  }

  @Post()
  // Accepted, not created: the run exists, its result doesn't yet.
  @HttpCode(202)
  @ApiOperation({
    operationId: 'createBacktest',
    summary: 'Queue a backtest of a stored strategy over one symbol',
  })
  @ZodResponse({ status: 202, type: BacktestRunSummaryDto })
  create(@Req() req: AuthenticatedRequest, @Body() body: CreateBacktestBodyDto) {
    return this.backtests.create(req.user.sub, body);
  }

  @Get(':id')
  @ApiOperation({
    operationId: 'getBacktest',
    summary: 'A backtest run with its orders, trades, and equity curve',
  })
  @ZodResponse({ status: 200, type: BacktestRunDto })
  get(@Req() req: AuthenticatedRequest, @Param() { id }: BacktestIdParamDto) {
    return this.backtests.get(req.user.sub, id);
  }
}
