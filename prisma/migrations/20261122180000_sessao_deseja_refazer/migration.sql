-- Resposta da opção opcional "Refazer treino" (sessões interrompidas ≥50%).
-- null = ainda não respondeu; true = manter o mesmo treino; false = avançar sequência.
ALTER TABLE "sessao_treino" ADD COLUMN "deseja_refazer" BOOLEAN;
