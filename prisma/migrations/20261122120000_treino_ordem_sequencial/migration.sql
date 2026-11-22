-- Ordem sequencial dos treinos dentro da mesma fase + nível (A→B→C→A…).
ALTER TABLE "treino" ADD COLUMN "ordem" INTEGER NOT NULL DEFAULT 1;

-- Backfill: ordem crescente por id dentro de cada (fase, nivel).
WITH ordenados AS (
  SELECT
    id,
    ROW_NUMBER() OVER (PARTITION BY fase, nivel ORDER BY id ASC) AS nova_ordem
  FROM "treino"
)
UPDATE "treino"
SET "ordem" = ordenados.nova_ordem
FROM ordenados
WHERE "treino".id = ordenados.id;

CREATE INDEX "treino_fase_nivel_ordem_idx" ON "treino"("fase", "nivel", "ordem");
