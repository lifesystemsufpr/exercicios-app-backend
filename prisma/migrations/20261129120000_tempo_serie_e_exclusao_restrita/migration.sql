-- Item 31: o "Tempo de Série" passa a ser gravado em segundos.
-- Antes ele era guardado como multiplicador_velocidade = 40 / tempo_da_serie.
-- A conversão abaixo recupera o tempo original (40 / multiplicador), arredondado.
ALTER TABLE "treino_exercicio" ADD COLUMN "tempo_serie_segundos" INTEGER;

UPDATE "treino_exercicio"
SET "tempo_serie_segundos" = GREATEST(1, ROUND(40 / "multiplicador_velocidade"))::INTEGER;

ALTER TABLE "treino_exercicio" ALTER COLUMN "tempo_serie_segundos" SET NOT NULL;
ALTER TABLE "treino_exercicio" DROP COLUMN "multiplicador_velocidade";

-- Item 33: excluir um exercício não pode apagar em cascata os treinos e o histórico
-- das sessões que o usam. Exercício em uso deve ser inativado, não excluído.
ALTER TABLE "treino_exercicio" DROP CONSTRAINT "treino_exercicio_exercicio_id_fkey";
ALTER TABLE "treino_exercicio" ADD CONSTRAINT "treino_exercicio_exercicio_id_fkey"
  FOREIGN KEY ("exercicio_id") REFERENCES "exercicio"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "sessao_exercicio" DROP CONSTRAINT "sessao_exercicio_exercicio_id_fkey";
ALTER TABLE "sessao_exercicio" ADD CONSTRAINT "sessao_exercicio_exercicio_id_fkey"
  FOREIGN KEY ("exercicio_id") REFERENCES "exercicio"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
