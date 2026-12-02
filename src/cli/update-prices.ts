/**
 * Atualiza os preços sem subir o servidor HTTP (usado pelo Agendador de Tarefas / CI).
 *   npm run build && npm run update-prices
 */
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { PricingCoreModule } from '../pricing/pricing.module.js';
import { PricingService } from '../pricing/pricing.service.js';

const app = await NestFactory.createApplicationContext(PricingCoreModule, { logger: ['log', 'warn', 'error'] });
try {
  const data = await app.get(PricingService).refresh();
  Logger.log(`Concluído: ${data.generatedAt} (${data.warnings.length} aviso(s))`, 'update-prices');
  process.exitCode = 0;
} catch (e) {
  Logger.error(e instanceof Error ? e.message : String(e), 'update-prices');
  process.exitCode = 1;
} finally {
  await app.close();
}
