import { INestApplication, ValidationPipe } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import * as express from 'express';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { ProblemDetailsFilter } from '../middleware/problem-details.filter';

export const IMAGES_DIR = resolve(__dirname, '../../images');

export function configureApp(app: INestApplication) {
  mkdirSync(IMAGES_DIR, { recursive: true });
  // Keep existing upload URLs and serve local catalog images through the API proxy.
  app.use(['/images', '/api/v1/images'], express.static(IMAGES_DIR, { maxAge: '7d', index: false }));
  if (process.env.REPAIRTECH_CONTAINER === '1') {
    // The writable volume keeps seller uploads. Seed photos are mounted read-only.
    app.use(['/images/products', '/api/v1/images/products'],
      express.static('/app/catalog-photos', { maxAge: '7d', index: false }));
  }

  app.setGlobalPrefix('api/v1', { exclude: ['health', 'metrics'] });
  app.useGlobalPipes(new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
    validationError: { target: false, value: false },
  }));
  app.useGlobalFilters(new ProblemDetailsFilter());

  const config = new DocumentBuilder()
    .setTitle('RepairTech AI API')
    .setDescription('Nền tảng thương mại điện tử linh kiện và dịch vụ sửa chữa laptop/PC tích hợp AI (SRS v1.1)')
    .setVersion('1.1')
    .addBearerAuth()
    .build();
  SwaggerModule.setup('docs', app, SwaggerModule.createDocument(app, config));
}
