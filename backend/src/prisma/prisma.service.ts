import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';

/**
 * Seleciona o cliente Prisma em runtime.
 * Padrão (e produção): cliente SQLite gerado em node_modules/@prisma/client.
 * Homologação controlada: TRIBUTAI_DB_CLIENT=postgresql usa o cliente gerado em
 * generated/postgresql (fora do dist). Proibido com NODE_ENV=production.
 */
function resolvePrismaClient(): unknown {
  const selected = String(process.env.TRIBUTAI_DB_CLIENT ?? 'sqlite').trim().toLowerCase();
  if (selected === '' || selected === 'sqlite') {
    return PrismaClient;
  }
  if (selected === 'postgresql' || selected === 'postgres') {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('TRIBUTAI_DB_CLIENT=postgresql não é permitido com NODE_ENV=production.');
    }
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const mod = require(path.resolve(__dirname, '../../generated/postgresql/index.js')) as {
      PrismaClient?: unknown;
    };
    if (!mod || typeof mod.PrismaClient !== 'function') {
      throw new Error(
        'Cliente Prisma PostgreSQL não encontrado em generated/postgresql. Rode prisma generate --schema prisma/postgresql/schema.prisma.',
      );
    }
    return mod.PrismaClient;
  }
  throw new Error(`TRIBUTAI_DB_CLIENT inválido: "${selected}". Use "sqlite" ou "postgresql".`);
}

// Classe base selecionada uma vez na carga do módulo. A tipagem é preservada
// como typeof PrismaClient para manter os tipos de modelos e transações.
const SelectedPrismaClient = resolvePrismaClient() as typeof PrismaClient;

@Injectable()
export class PrismaService extends SelectedPrismaClient implements OnModuleInit, OnModuleDestroy {
  async onModuleInit(): Promise<void> {
    await this.$connect();
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}
