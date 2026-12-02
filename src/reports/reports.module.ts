import { Module } from '@nestjs/common';
import { CalculatorModule } from '../calculator/calculator.module.js';
import { PricingCoreModule } from '../pricing/pricing.module.js';
import { ReportExportService } from './report-export.service.js';
import { ReportsController } from './reports.controller.js';
import { ReportsRepository } from './reports.repository.js';
import { ReportsService } from './reports.service.js';

@Module({
  imports: [CalculatorModule, PricingCoreModule],
  controllers: [ReportsController],
  providers: [ReportsRepository, ReportsService, ReportExportService],
})
export class ReportsModule {}
