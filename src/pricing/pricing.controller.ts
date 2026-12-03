import { Controller, ForbiddenException, Get, Headers, HttpCode, NotFoundException, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { listChanges, PriceHistoryStore } from './price-history.js';
import { PriceStore } from './price-store.service.js';
import { PRICES_CRON, PRICES_TZ, PricingScheduler } from './pricing.scheduler.js';
import { PricingService } from './pricing.service.js';

const historyQuery = z.object({
  provider: z.enum(['azure', 'aws']).optional(),
  region: z.string().min(1).optional(),
  days: z.coerce.number().int().min(1).max(3650).default(30),
  limit: z.coerce.number().int().min(1).max(5000).default(500),
});
type HistoryQuery = z.infer<typeof historyQuery>;

@Controller('api/prices')
export class PricingController {
  constructor(
    private readonly store: PriceStore,
    private readonly pricing: PricingService,
    private readonly scheduler: PricingScheduler,
    private readonly history: PriceHistoryStore,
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

  /** Mudanças de preço das coletas dos últimos `days` dias (mais novas primeiro). */
  @Get('history')
  async priceHistory(@Query({ schema: historyQuery }) q: HistoryQuery) {
    return listChanges(await this.history.get(), this.store.get(), q);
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
