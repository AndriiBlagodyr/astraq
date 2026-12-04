import {
  CreateStrategyBodySchema,
  StrategyIdParamSchema,
  StrategyListSchema,
  StrategySchema,
} from '@astraq/shared';
import { createZodDto } from 'nestjs-zod';

export class StrategyIdParamDto extends createZodDto(StrategyIdParamSchema) {}
export class CreateStrategyBodyDto extends createZodDto(
  CreateStrategyBodySchema,
) {}
export class StrategyDto extends createZodDto(StrategySchema) {}
export class StrategyListDto extends createZodDto(StrategyListSchema) {}
