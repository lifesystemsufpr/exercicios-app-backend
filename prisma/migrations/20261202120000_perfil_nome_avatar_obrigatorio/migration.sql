-- O nome do avatar passa a ser obrigatório: é o único nome exibido no ranking (LGPD).
-- Perfis antigos sem nome recebem um nome provisório ("Participante <id>"),
-- que o participante pode trocar na tela de avatar.
UPDATE "perfil_gamificado"
SET "nome_avatar" = 'Participante ' || "participante_id"
WHERE "nome_avatar" IS NULL OR BTRIM("nome_avatar") = '';

UPDATE "perfil_gamificado"
SET "nome_avatar" = BTRIM("nome_avatar")
WHERE "nome_avatar" <> BTRIM("nome_avatar");

ALTER TABLE "perfil_gamificado" ALTER COLUMN "nome_avatar" SET NOT NULL;
