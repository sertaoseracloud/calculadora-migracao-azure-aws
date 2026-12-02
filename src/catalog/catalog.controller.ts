import { Controller, Get } from '@nestjs/common';
import { CATALOG } from './catalog.data.js';

@Controller('api/catalog')
export class CatalogController {
  @Get()
  catalog() {
    return CATALOG;
  }
}
