import { Module } from '@nestjs/common';
import { PricingCoreModule } from '../pricing/pricing.module.js';
import { CalculatorController } from './calculator.controller.js';
import { CalculatorService } from './calculator.service.js';

@Module({
  imports: [PricingCoreModule],
  controllers: [CalculatorController],
  providers: [CalculatorService],
  exports: [CalculatorService],
})
export class CalculatorModule {}
