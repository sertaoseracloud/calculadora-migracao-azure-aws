import { Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { CalculatorService } from './calculator.service.js';
import { resourceSchema, type Resource } from './resource.schema.js';

const providerSchema = z.enum(['azure', 'aws']);
const serviceSchema = z.enum(['kubernetes', 'vm']);
const suggestQuery = z.object({
  service: serviceSchema.default('kubernetes'),
  os: z.enum(['linux', 'windows']).default('linux'),
  from: providerSchema,
  instance: z.string().min(1),
  targetRegion: z.string().optional(),
});

const defaultQuery = z.object({ from: providerSchema.default('azure'), service: serviceSchema.default('kubernetes') });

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

  @Get('suggest')
  suggest(@Query({ schema: suggestQuery }) q: z.infer<typeof suggestQuery>) {
    return { instance: this.calc.suggestInstance(q.service, q.from, q.instance, q.targetRegion, q.os) };
  }
}
