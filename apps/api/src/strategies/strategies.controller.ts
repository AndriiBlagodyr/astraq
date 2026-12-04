import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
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
  CreateStrategyBodyDto,
  StrategyDto,
  StrategyIdParamDto,
  StrategyListDto,
} from './strategies.dto';
import { StrategiesService } from './strategies.service';

@ApiTags('strategies')
@ApiBearerAuth()
@ApiProblemResponses()
@UseGuards(JwtAuthGuard)
@Controller('strategies')
export class StrategiesController {
  constructor(private readonly strategies: StrategiesService) {}

  @Get()
  @ApiOperation({
    operationId: 'listStrategies',
    summary: "The user's stored strategies, newest first",
  })
  @ZodResponse({ status: 200, type: StrategyListDto })
  list(@Req() req: AuthenticatedRequest) {
    return this.strategies.list(req.user.sub);
  }

  @Post()
  @HttpCode(201)
  @ApiOperation({
    operationId: 'createStrategy',
    summary: 'Validate a strategy document and store it under a name',
  })
  @ZodResponse({ status: 201, type: StrategyDto })
  create(@Req() req: AuthenticatedRequest, @Body() body: CreateStrategyBodyDto) {
    return this.strategies.create(req.user.sub, body.name, body.definition);
  }

  @Get(':id')
  @ApiOperation({
    operationId: 'getStrategy',
    summary: 'A stored strategy with its document',
  })
  @ZodResponse({ status: 200, type: StrategyDto })
  get(@Req() req: AuthenticatedRequest, @Param() { id }: StrategyIdParamDto) {
    return this.strategies.get(req.user.sub, id);
  }
}
