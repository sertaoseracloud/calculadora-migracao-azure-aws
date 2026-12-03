import { Module } from '@nestjs/common';
import { AwsPricingClient } from './aws-pricing.client.js';
import { AzurePricingClient } from './azure-pricing.client.js';
import { PriceHistoryStore } from './price-history.js';
import { PriceStore } from './price-store.service.js';
import { PricingController } from './pricing.controller.js';
import { PricingScheduler } from './pricing.scheduler.js';
import { PricingService } from './pricing.service.js';

/** Módulo base: coleta e armazenamento de preços, sem agendamento nem HTTP. */
@Module({
  providers: [PriceStore, PriceHistoryStore, PricingService, AzurePricingClient, AwsPricingClient],
  exports: [PriceStore, PriceHistoryStore, PricingService],
})
export class PricingCoreModule {}

/** Módulo completo: core + agendamento diário + endpoints /api/prices. */
@Module({
  imports: [PricingCoreModule],
  controllers: [PricingController],
  providers: [PricingScheduler],
  exports: [PricingCoreModule],
})
export class PricingModule {}
