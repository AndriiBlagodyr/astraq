import {
  CreatePaperRunBodySchema,
  PaperRunIdParamSchema,
  PaperRunListQuerySchema,
  PaperRunListSchema,
  PaperRunSchema,
} from '@astraq/shared';
import { createZodDto } from 'nestjs-zod';

export class PaperRunIdParamDto extends createZodDto(PaperRunIdParamSchema) {}
export class PaperRunListQueryDto extends createZodDto(PaperRunListQuerySchema) {}
export class CreatePaperRunBodyDto extends createZodDto(CreatePaperRunBodySchema) {}
export class PaperRunDto extends createZodDto(PaperRunSchema) {}
export class PaperRunListDto extends createZodDto(PaperRunListSchema) {}
