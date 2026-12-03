import { Controller, ForbiddenException, Get, Headers, HttpCode, NotFoundException, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { describePath, PriceHistoryStore, snapshots } from './price-history.js';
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
    const current = this.store.get();
    const history = await this.history.get();
    const ref = current?.generatedAt ?? new Date().toISOString();
    const since = new Date(Date.parse(ref) - q.days * 864e5).toISOString();
    const entries = history.entries.filter((e) => e.generatedAt >= since);
    const changes = entries
      .flatMap((e) =>
        e.changes
          .filter((c) => (!q.provider || c.provider === q.provider) && (!q.region || c.region === q.region))
          .map((c) => ({
            generatedAt: e.generatedAt,
            provider: c.provider,
            region: c.region,
            ...describePath(c.provider, c.path),
            from: c.from,
            to: c.to,
            pct: c.from ? Math.round(((c.to - c.from) / c.from) * 10000) / 100 : null,
          })),
      )
      .sort((a, b) => b.generatedAt.localeCompare(a.generatedAt) || Math.abs(b.pct ?? 0) - Math.abs(a.pct ?? 0));
    return {
      days: q.days,
      since,
      oldestAt: current ? snapshots(history, current)[0] : null,
      collections: entries.length,
      total: changes.length,
      changes: changes.slice(0, q.limit),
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
