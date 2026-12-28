import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';

/**
 * Resolve qual cliente Prisma será usado em runtime.
 * - Padrão e produção: SQLite (PrismaClient de node_modules/@prisma/client).
 * - PostgreSQL: apenas homologação/testes, exigindo NODE_ENV=test e TRIBUTAI_PG_TEST=1.
 * Exportada para permitir testes automatizados das combinações de ambiente.
 */
export function resolveDatabaseClient(): 'sqlite' | 'postgresql' {
  const selected = String(process.env.TRIBUTAI_DB_CLIENT ?? 'sqlite').trim().toLowerCase();
  if (selected === '' || selected === 'sqlite') {
    return 'sqlite';
  }
  if (selected === 'postgresql' || selected === 'postgres') {
    const nodeEnv = String(process.env.NODE_ENV ?? '').trim().toLowerCase();
    if (nodeEnv !== 'test') {
      throw new Error(
        `TRIBUTAI_DB_CLIENT=postgresql é permitido apenas com NODE_ENV=test (recebido: "${nodeEnv || 'ausente'}").`,
      );
    }
    if (process.env.TRIBUTAI_PG_TEST !== '1') {
      throw new Error('TRIBUTAI_PG_TEST=1 é obrigatório para habilitar TRIBUTAI_DB_CLIENT=postgresql.');
    }
    return 'postgresql';
  }
  throw new Error(`TRIBUTAI_DB_CLIENT inválido: "${selected}". Use "sqlite" ou "postgresql".`);
}

/**
 * Seleciona o cliente Prisma em runtime.
 * Padrão (e produção): cliente SQLite gerado em node_modules/@prisma/client.
 * Homologação controlada: TRIBUTAI_DB_CLIENT=postgresql usa o cliente gerado em
 * generated/postgresql (fora do dist). Proibido fora de NODE_ENV=test.
 */
function resolvePrismaClient(): unknown {
  const selected = resolveDatabaseClient();
  if (selected === 'sqlite') {
    return PrismaClient;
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
