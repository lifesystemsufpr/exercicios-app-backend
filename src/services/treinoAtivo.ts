import { FaseTreino, StatusSessao } from '../../generated/prisma/client';
import { prisma } from '../prismaClient';
import { filtroSessoesQueContam } from './gamificacao';

/**
 * Escolhe o próximo treino ativo da fase/nível do participante.
 *
 * Regra (alinhada ao seed e à progressão do protocolo):
 * 1. Lista os treinos ativos da fase+nível ordenados por `ordem` (depois `id`).
 * 2. Conta quantas sessões VÁLIDAS (≥50%) o participante já fez nesses treinos
 *    (nessa fase/nível), em ordem cronológica.
 * 3. Se a última sessão válida foi CONCLUÍDA, o próximo é (i+1) % N
 *    — ao concluir o último da sequência, cicla para o primeiro.
 * 4. Se a última válida foi INTERROMPIDA (≥50%):
 *    - ainda sem resposta / desejaRefazer=true → mantém o MESMO treino
 *      (opção "Refazer" ou pendente);
 *    - desejaRefazer=false → avança como se tivesse concluído.
 * 5. Sessões <50% não entram em filtroSessoesQueContam: o participante
 *    permanece no treino atual (refazer obrigatório).
 * 6. Sem histórico válido, começa pelo primeiro da sequência (ordem mínima).
 *
 * Avanço de fase/nível NÃO é feito aqui — fica a cargo da gamificação
 * (`recalcularGamificacaoParticipante`), que atualiza `perfil.faseAtual/nivelAtual`.
 */
export async function selecionarTreinoAtivoDoParticipante(
  fase: FaseTreino,
  nivel: number,
  participanteId: number,
) {
  const treinosDoNivel = await prisma.treino.findMany({
    where: { ativo: true, fase, nivel },
    include: {
      exercicios: {
        include: { exercicio: true },
        orderBy: { ordem: 'asc' },
      },
    },
    orderBy: [{ ordem: 'asc' }, { id: 'asc' }],
  });

  if (treinosDoNivel.length === 0) {
    return null;
  }

  if (treinosDoNivel.length === 1) {
    return treinosDoNivel[0];
  }

  const idsDoNivel = treinosDoNivel.map((t) => t.id);

  const sessoesValidas = await prisma.sessaoTreino.findMany({
    where: {
      participanteId,
      treinoId: { in: idsDoNivel },
      ...filtroSessoesQueContam,
    },
    select: {
      treinoId: true,
      dataInicio: true,
      status: true,
      desejaRefazer: true,
    },
    orderBy: { dataInicio: 'asc' },
  });

  if (sessoesValidas.length === 0) {
    return treinosDoNivel[0];
  }

  const ultimaValida = sessoesValidas[sessoesValidas.length - 1];
  const indiceUltimo = treinosDoNivel.findIndex((t) => t.id === ultimaValida.treinoId);

  if (indiceUltimo < 0) {
    return treinosDoNivel[0];
  }

  // Interrompida ≥50%: fica no mesmo treino enquanto a opção de refazer
  // estiver pendente ou o participante tiver escolhido "Sim, refazer".
  const manterMesmoTreino =
    ultimaValida.status === StatusSessao.INTERROMPIDA && ultimaValida.desejaRefazer !== false;

  if (manterMesmoTreino) {
    return treinosDoNivel[indiceUltimo];
  }

  const proximoIndice = (indiceUltimo + 1) % treinosDoNivel.length;
  return treinosDoNivel[proximoIndice];
}

/** Próxima ordem livre dentro de fase+nível (max+1, ou 1 se vazio). */
export async function proximaOrdemTreino(fase: FaseTreino, nivel: number): Promise<number> {
  const maior = await prisma.treino.aggregate({
    where: { fase, nivel },
    _max: { ordem: true },
  });
  return (maior._max.ordem ?? 0) + 1;
}
