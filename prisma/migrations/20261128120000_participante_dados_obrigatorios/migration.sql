-- Todos os dados do cadastro do participante são obrigatórios: sexo e data de
-- nascimento deixam de aceitar valor vazio.
-- Se existir participante sem esses dados, a migration para com uma mensagem
-- clara: complete o cadastro dele pela área do administrador (ou recrie os
-- dados de demonstração com o seed) e rode a migration de novo.
DO $$
DECLARE
  incompletos INTEGER;
BEGIN
  SELECT COUNT(*) INTO incompletos
  FROM "participante"
  WHERE "sexo" IS NULL OR "data_nascimento" IS NULL;

  IF incompletos > 0 THEN
    RAISE EXCEPTION 'Existem % participante(s) sem sexo ou data de nascimento. Complete esses cadastros antes de aplicar esta migration.', incompletos;
  END IF;
END $$;

ALTER TABLE "participante" ALTER COLUMN "sexo" SET NOT NULL;
ALTER TABLE "participante" ALTER COLUMN "data_nascimento" SET NOT NULL;
