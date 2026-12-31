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
  CreatePaperRunBodyDto,
  PaperRunDto,
  PaperRunIdParamDto,
  PaperRunListDto,
  PaperRunListQueryDto,
} from './paper-runs.dto';
import { PaperRunsService } from './paper-runs.service';

@ApiTags('paper-runs')
@ApiBearerAuth()
@ApiProblemResponses()
@UseGuards(JwtAuthGuard)
@Controller('paper-runs')
export class PaperRunsController {
  constructor(private readonly runs: PaperRunsService) {}

  @Get()
  @ApiOperation({
    operationId: 'listPaperRuns',
    summary:
      'Strategies trading on paper, and those stopped, each with its newest 10 decisions; of one strategy or portfolio when given',
  })
  @ZodResponse({ status: 200, type: PaperRunListDto })
  list(@Req() req: AuthenticatedRequest, @Query() filter: PaperRunListQueryDto) {
    return this.runs.list(req.user.sub, filter);
  }

  @Post()
  @HttpCode(201)
  @ApiOperation({
    operationId: 'startPaperRun',
    summary: 'Trade a stored strategy on one symbol in a paper portfolio, from the next close on',
  })
  @ZodResponse({ status: 201, type: PaperRunDto })
  start(@Req() req: AuthenticatedRequest, @Body() body: CreatePaperRunBodyDto) {
    return this.runs.start(req.user.sub, body);
  }

  @Post(':id/stop')
  @HttpCode(200)
  @ApiOperation({
    operationId: 'stopPaperRun',
    summary: 'Stop a strategy trading; its shares and any waiting order stay in the portfolio',
  })
  @ZodResponse({ status: 200, type: PaperRunDto })
  stop(@Req() req: AuthenticatedRequest, @Param() { id }: PaperRunIdParamDto) {
    return this.runs.stop(req.user.sub, id);
  }
}
