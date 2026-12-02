import { Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { CalculatorService } from './calculator.service.js';
import { resourceSchema, type Resource } from './resource.schema.js';

const providerSchema = z.enum(['azure', 'aws']);
const suggestQuery = z.object({
  service: z.enum(['kubernetes']).default('kubernetes'),
  from: providerSchema,
  instance: z.string().min(1),
  targetRegion: z.string().optional(),
});

@Controller('api/calculator')
export class CalculatorController {
  constructor(private readonly calc: CalculatorService) {}

  @Post('calculate')
  @HttpCode(200)
  calculate(@Body({ schema: resourceSchema }) resource: Resource) {
    return this.calc.calculate(resource);
  }

  @Get('default')
  default(@Query('from', { schema: providerSchema.default('azure') }) from: 'azure' | 'aws') {
    return this.calc.defaultResource(from);
  }

  @Post('swap')
  @HttpCode(200)
  swap(@Body({ schema: resourceSchema }) resource: Resource) {
    return this.calc.swapDirection(resource);
  }

  @Get('suggest')
  suggest(@Query({ schema: suggestQuery }) q: z.infer<typeof suggestQuery>) {
    return { instance: this.calc.suggestInstance(q.service, q.from, q.instance, q.targetRegion) };
  }
}
