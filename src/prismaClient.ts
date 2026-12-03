import 'dotenv/config';
import { PrismaClient } from '../generated/prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

function inteiroPositivo(nome: string, padrao: number): number {
  const valor = Number(process.env[nome] ?? padrao);
  if (!Number.isSafeInteger(valor) || valor <= 0) {
    throw new Error(`${nome} deve ser um inteiro positivo.`);
  }
  return valor;
}

if (!process.env.DATABASE_URL?.trim()) {
  throw new Error('DATABASE_URL deve ser configurada antes de iniciar a API.');
}

const adapter = new PrismaPg({
  connectionString: process.env.DATABASE_URL,
  max: inteiroPositivo('DATABASE_POOL_MAX', 10),
  connectionTimeoutMillis: inteiroPositivo('DATABASE_CONNECTION_TIMEOUT_MS', 5000),
});

// Login, agendador e readiness compartilham o mesmo pool por processo.
export const prisma = new PrismaClient({ adapter });
