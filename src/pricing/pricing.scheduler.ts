import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Cron, Interval, SchedulerRegistry } from '@nestjs/schedule';
import { PriceStore } from './price-store.service.js';
import { PricingService } from './pricing.service.js';

// 07:30 por padrão: a tarefa do Windows (07:00) é a fonte principal; o cron do servidor
// só coleta se os preços ainda não tiverem sido atualizados nas últimas FRESH_HOURS.
export const PRICES_CRON = process.env.PRICES_CRON ?? '30 7 * * *';
export const PRICES_TZ = process.env.PRICES_TZ ?? 'America/Sao_Paulo';
export const PRICES_JOB = 'update-prices';
const STALE_HOURS = 24;
const FRESH_HOURS = 12;

/**
 * Atualização diária dos preços enquanto o servidor estiver no ar.
 * Na inicialização, atualiza em segundo plano se os preços tiverem mais de 24 h ou não existirem.
 */
@Injectable()
export class PricingScheduler implements OnApplicationBootstrap {
  private readonly logger = new Logger(PricingScheduler.name);

  constructor(
    private readonly pricing: PricingService,
    private readonly store: PriceStore,
    private readonly registry: SchedulerRegistry,
  ) {}

  onApplicationBootstrap() {
    if (process.env.PRICES_REFRESH_ON_BOOT === 'false') return;
    const age = this.store.ageHours();
    if (age === null || age > STALE_HOURS) {
      this.logger.log(age === null ? 'Sem preços: coletando agora.' : `Preços com ${age.toFixed(1)} h: atualizando.`);
      this.pricing.refresh().catch(() => undefined);
    }
  }

  @Cron(PRICES_CRON, { name: PRICES_JOB, timeZone: PRICES_TZ, waitForCompletion: true })
  async daily() {
    await this.store.reloadIfChanged();
    const age = this.store.ageHours();
    if (age !== null && age < FRESH_HOURS) {
      this.logger.log(`Preços já atualizados há ${age.toFixed(1)} h; coleta ignorada.`);
      return;
    }
    await this.pricing.refresh().catch(() => undefined);
  }

  /** Pega atualizações feitas fora do servidor (CLI / Agendador de Tarefas). */
  @Interval(60_000)
  async watchFile() {
    if (!this.pricing.refreshing) await this.store.reloadIfChanged();
  }

  nextRun(): string | null {
    try {
      return this.registry.getCronJob(PRICES_JOB).nextDate()?.toISO() ?? null;
    } catch {
      return null;
    }
  }
}
