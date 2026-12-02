import { Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { CATALOG } from '../catalog/catalog.data.js';
import { USAGE_SERVICES } from '../catalog/catalog.types.js';
import { TEMPLATES, templateServices } from '../catalog/templates.data.js';
import { CalculatorService } from './calculator.service.js';
import { resourceSchema, type Resource } from './resource.schema.js';

const providerSchema = z.enum(['azure', 'aws']);
const serviceSchema = z.enum(['kubernetes', 'vm', ...USAGE_SERVICES]);
const computeServiceSchema = z.enum(['kubernetes', 'vm']);
const suggestQuery = z.object({
  service: computeServiceSchema.default('kubernetes'),
  os: z.enum(['linux', 'windows']).default('linux'),
  from: providerSchema,
  instance: z.string().min(1),
  targetRegion: z.string().optional(),
});

const defaultQuery = z.object({ from: providerSchema.default('azure'), service: serviceSchema.default('kubernetes') });
const itemQuery = z.object({ from: providerSchema, service: z.enum(USAGE_SERVICES), kind: z.string().min(1) });

@Controller('api/calculator')
export class CalculatorController {
  constructor(private readonly calc: CalculatorService) {}

  @Post('calculate')
  @HttpCode(200)
  calculate(@Body({ schema: resourceSchema }) resource: Resource) {
    return this.calc.calculate(resource);
  }

  @Get('default')
  default(@Query({ schema: defaultQuery }) q: z.infer<typeof defaultQuery>) {
    return this.calc.defaultResource(q.from, q.service);
  }

  @Post('swap')
  @HttpCode(200)
  swap(@Body({ schema: resourceSchema }) resource: Resource) {
    return this.calc.swapDirection(resource);
  }

  /** Item de uso com valores padrão (o destino já recebe a opção equivalente). */
  @Get('item')
  item(@Query({ schema: itemQuery }) q: z.infer<typeof itemQuery>) {
    return this.calc.defaultUsageItem(q.service, q.kind, q.from);
  }

  @Get('suggest')
  suggest(@Query({ schema: suggestQuery }) q: z.infer<typeof suggestQuery>) {
    return { instance: this.calc.suggestInstance(q.service, q.from, q.instance, q.targetRegion, q.os) };
  }

  /** Modelos de arquitetura disponíveis (os recursos são montados em POST /api/reports/templates/:id). */
  @Get('templates')
  templates() {
    return TEMPLATES.map((t) => ({
      id: t.id,
      name: t.name,
      description: t.description,
      services: templateServices(t).map((s) => CATALOG.services[s].label.split(' (')[0]),
      resources: t.resources.length,
    }));
  }
}
