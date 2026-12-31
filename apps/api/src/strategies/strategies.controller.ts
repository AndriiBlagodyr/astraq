import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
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
  UpdateStrategyBodyDto,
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

  @Put(':id')
  @ApiOperation({
    operationId: 'updateStrategy',
    summary: 'Replace a strategy’s name and document; runs keep the one they ran',
  })
  @ZodResponse({ status: 200, type: StrategyDto })
  update(
    @Req() req: AuthenticatedRequest,
    @Param() { id }: StrategyIdParamDto,
    @Body() body: UpdateStrategyBodyDto,
  ) {
    return this.strategies.update(req.user.sub, id, body.name, body.definition);
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({
    operationId: 'deleteStrategy',
    summary:
      'Delete a strategy; its runs stay. 409 while it is trading on paper',
  })
  delete(@Req() req: AuthenticatedRequest, @Param() { id }: StrategyIdParamDto) {
    return this.strategies.delete(req.user.sub, id);
  }
}
