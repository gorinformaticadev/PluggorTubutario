import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { Logger, ValidationPipe } from '@nestjs/common';
import { AppModule } from './app.module';
import { headerString } from './auth/auth.types';

async function bootstrap(): Promise<void> {
  const logger = new Logger('TributAI');
  const app = await NestFactory.create(AppModule, {
    logger: ['error', 'warn', 'log'],
  });
  app.setGlobalPrefix('api');

  const instance = app.getHttpAdapter().getInstance();
  instance.disable('x-powered-by');
  // Confia apenas no proxy local (Nginx em 127.0.0.1) para IP e protocolo originais.
  instance.set('trust proxy', 'loopback');

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  // Cabeçalhos de segurança e verificação de origem para métodos que alteram estado.
  app.use((req: any, res: any, next: () => void) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
    const requestPath = String(req.path ?? req.url ?? '');
    if (requestPath.startsWith('/api/auth') || requestPath.startsWith('/api/admin')) {
      res.setHeader('Cache-Control', 'no-store');
    }

    const method = String(req.method ?? '').toUpperCase();
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
      const origin = headerString(req.headers.origin);
      if (origin) {
        let originHost = '';
        try {
          originHost = new URL(origin).host.toLowerCase();
        } catch {
          res.status(403).json({ statusCode: 403, message: 'Origem inválida.' });
          return;
        }
        const expected = (
          headerString(req.headers['x-forwarded-host']) ||
          headerString(req.headers.host)
        ).toLowerCase();
        if (expected && originHost !== expected) {
          res.status(403).json({ statusCode: 403, message: 'Origem não permitida.' });
          return;
        }
      }
    }
    next();
  });

  app.enableShutdownHooks();

  const host = process.env.HOST ?? '127.0.0.1';
  const port = Number.parseInt(process.env.PORT ?? '3001', 10);
  await app.listen(port, host);
  logger.log(`Backend TributAI ouvindo em http://${host}:${port}`);
}

bootstrap().catch((error) => {
  // eslint-disable-next-line no-console
  console.error('Falha ao iniciar o backend:', error);
  process.exit(1);
});
