import {
  CreateStrategyBodySchema,
  StrategyIdParamSchema,
  StrategyListSchema,
  StrategySchema,
  UpdateStrategyBodySchema,
} from '@astraq/shared';
import { createZodDto } from 'nestjs-zod';

export class StrategyIdParamDto extends createZodDto(StrategyIdParamSchema) {}
export class CreateStrategyBodyDto extends createZodDto(
  CreateStrategyBodySchema,
) {}
export class UpdateStrategyBodyDto extends createZodDto(
  UpdateStrategyBodySchema,
) {}
export class StrategyDto extends createZodDto(StrategySchema) {}
export class StrategyListDto extends createZodDto(StrategyListSchema) {}
