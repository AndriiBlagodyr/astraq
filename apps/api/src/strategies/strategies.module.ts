import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { StrategiesController } from './strategies.controller';
import { StrategiesRepository } from './strategies.repository';
import { StrategiesService } from './strategies.service';

@Module({
  imports: [DatabaseModule],
  controllers: [StrategiesController],
  providers: [StrategiesService, StrategiesRepository],
  exports: [StrategiesService],
})
export class StrategiesModule {}
