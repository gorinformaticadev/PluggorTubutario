'use strict';

/**
 * Seed inicial do TributAI.
 * Cria o usuario SUPER_ADMIN somente quando o banco ainda nao possui usuarios.
 * Nunca sobrescreve usuarios existentes.
 */
const { PrismaClient } = require('@prisma/client');
const bcrypt = require('bcryptjs');

function normalizePhone(input) {
  const digits = String(input || '').replace(/\D/g, '');
  if (digits.length < 10 || digits.length > 15) {
    throw new Error('Telefone do administrador invalido: informe de 10 a 15 digitos.');
  }
  return digits;
}

async function main() {
  const prisma = new PrismaClient();
  try {
    const existing = await prisma.user.count();
    if (existing > 0) {
      console.log(`SEED_SKIPPED users=${existing}`);
      return;
    }

    const phone = normalizePhone(process.env.INITIAL_ADMIN_PHONE);
    const password = process.env.INITIAL_ADMIN_PASSWORD;
    if (!password || password.length < 12) {
      throw new Error('INITIAL_ADMIN_PASSWORD ausente ou com menos de 12 caracteres.');
    }

    const passwordHash = bcrypt.hashSync(password, 12);
    const admin = await prisma.user.create({
      data: {
        phone,
        passwordHash,
        role: 'SUPER_ADMIN',
        active: true,
        mustChangePassword: true,
      },
    });

    await prisma.setting.upsert({
      where: { key: 'installation.initializedAt' },
      update: {},
      create: { key: 'installation.initializedAt', value: new Date().toISOString() },
    });

    console.log(`SEED_CREATED admin=${admin.phone} role=${admin.role}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error('Falha no seed:', error.message || error);
  process.exit(1);
});
