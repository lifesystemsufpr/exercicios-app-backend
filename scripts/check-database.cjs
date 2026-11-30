// Read-only database diagnostic. Never prints DATABASE_URL, passwords or raw errors.
require('dotenv/config');
const net = require('node:net');
const { Client } = require('pg');

const TIMEOUT_MS = 5000;
let etapa = 'configuracao';
let client;

function tcp(host, port) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host, port });
    socket.setTimeout(TIMEOUT_MS);
    socket.once('connect', () => { socket.destroy(); resolve(); });
    socket.once('timeout', () => {
      const error = new Error('TCP timeout');
      error.code = 'ETIMEDOUT';
      socket.destroy();
      reject(error);
    });
    socket.once('error', reject);
  });
}

async function main() {
  const raw = process.env.DATABASE_URL;
  if (!raw?.trim()) throw new Error('Missing DATABASE_URL');
  const url = new URL(raw);
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) throw new Error('Invalid database protocol');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const port = Number(url.port || 5432);
  console.log(JSON.stringify({
    destino: { host, port, sslmode: url.searchParams.get('sslmode') || 'driver-default' },
  }));
  etapa = 'tcp';
  await tcp(host, port);
  console.log('TCP: OK');
  client = new Client({
    connectionString: raw,
    connectionTimeoutMillis: TIMEOUT_MS,
    query_timeout: TIMEOUT_MS,
    statement_timeout: TIMEOUT_MS,
    application_name: 'exercicios-db-check',
  });
  etapa = 'autenticacao_postgresql';
  await client.connect();
  console.log('PostgreSQL (autenticacao/TLS): OK');
  etapa = 'select_1';
  await client.query('SELECT 1');
  console.log('SELECT 1: OK');
  etapa = 'tabela_participante';
  await client.query('SELECT 1 FROM "public"."participante" LIMIT 1');
  console.log('Leitura de participante: OK');
}

main().catch((error) => {
  console.error(JSON.stringify({
    etapa,
    codigo: typeof error.code === 'string' ? error.code : 'SEM_CODIGO',
    causa: typeof error.cause?.code === 'string' ? error.cause.code : undefined,
  }));
  process.exitCode = 1;
}).finally(async () => {
  if (client) await client.end().catch(() => {});
});
