import { Controller, ForbiddenException, Get, Headers, HttpCode, NotFoundException, Post } from '@nestjs/common';
import { PriceStore } from './price-store.service.js';
import { PRICES_CRON, PRICES_TZ, PricingScheduler } from './pricing.scheduler.js';
import { PricingService } from './pricing.service.js';

@Controller('api/prices')
export class PricingController {
  constructor(
    private readonly store: PriceStore,
    private readonly pricing: PricingService,
    private readonly scheduler: PricingScheduler,
  ) {}

  @Get()
  prices() {
    const data = this.store.get();
    if (!data) throw new NotFoundException('Preços ainda não coletados.');
    return data;
  }

  @Get('status')
  status() {
    const data = this.store.get();
    return {
      generatedAt: data?.generatedAt ?? null,
      ageHours: this.store.ageHours(),
      sources: data?.sources ?? null,
      warnings: data?.warnings ?? [],
      refreshing: this.pricing.refreshing,
      lastRun: this.pricing.lastRun,
      schedule: { cron: PRICES_CRON, timeZone: PRICES_TZ, nextRun: this.scheduler.nextRun() },
    };
  }

  /** Dispara a coleta manualmente. Se ADMIN_TOKEN estiver definido, exige o header x-admin-token. */
  @Post('refresh')
  @HttpCode(202)
  refresh(@Headers('x-admin-token') token?: string) {
    const required = process.env.ADMIN_TOKEN;
    if (required && token !== required) throw new ForbiddenException('Token inválido.');
    const alreadyRunning = this.pricing.refreshing;
    this.pricing.refresh().catch(() => undefined);
    return { started: !alreadyRunning, refreshing: true };
  }
}
