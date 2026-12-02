import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { ServeStaticModule } from '@nestjs/serve-static';
import { join } from 'node:path';
import { CalculatorModule } from './calculator/calculator.module.js';
import { CatalogController } from './catalog/catalog.controller.js';
import { PricingModule } from './pricing/pricing.module.js';
import { ReportsModule } from './reports/reports.module.js';

@Module({
  imports: [
    ScheduleModule.forRoot(),
    // Frontend estático (public/) — as rotas /api continuam com os controllers
    ServeStaticModule.forRoot({
      rootPath: join(import.meta.dirname, '..', 'public'),
      exclude: ['/api/{*path}'],
    }),
    PricingModule,
    CalculatorModule,
    ReportsModule,
  ],
  controllers: [CatalogController],
})
export class AppModule {}
