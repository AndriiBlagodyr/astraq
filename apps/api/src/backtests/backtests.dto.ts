import {
  BacktestIdParamSchema,
  BacktestListQuerySchema,
  BacktestRunListSchema,
  BacktestRunSchema,
  BacktestRunSummarySchema,
  CreateBacktestBodySchema,
} from '@astraq/shared';
import { createZodDto } from 'nestjs-zod';

export class BacktestIdParamDto extends createZodDto(BacktestIdParamSchema) {}
export class BacktestListQueryDto extends createZodDto(
  BacktestListQuerySchema,
) {}
export class CreateBacktestBodyDto extends createZodDto(
  CreateBacktestBodySchema,
) {}
export class BacktestRunSummaryDto extends createZodDto(
  BacktestRunSummarySchema,
) {}
export class BacktestRunDto extends createZodDto(BacktestRunSchema) {}
export class BacktestRunListDto extends createZodDto(BacktestRunListSchema) {}
