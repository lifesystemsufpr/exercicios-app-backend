-- Fase em que o participante começa o programa, escolhida pelo administrador
-- no cadastro. Participantes já existentes ficam como INICIANTE, que era o
-- comportamento anterior (a progressão sempre começava em Iniciante).

-- AlterTable
ALTER TABLE "participante"
ADD COLUMN "fase_inicial" "FaseTreino" NOT NULL DEFAULT 'INICIANTE';
