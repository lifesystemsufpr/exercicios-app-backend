import { FaseTreino } from '../../generated/prisma/client';
import { prisma } from '../prismaClient';
import { faseParaLabel } from '../utils/treino';

const SESSOES_POR_SEMANA = 3;
const ORDEM_FASES: FaseTreino[] = [FaseTreino.INICIANTE, FaseTreino.INTERMEDIARIO, FaseTreino.AVANCADO];

export interface ProgressoNivel {
  fase: FaseTreino;
  nivelAtual: number;
  /** Ex.: "Iniciante – Nível 1" */
  nivelAtualLabel: string;
  /** Ex.: "Iniciante – Nível 2"; null no último nível (Avançado – Nível 2). */
  proximoNivelLabel: string | null;
  sessoesRealizadas: number;
  sessoesNecessarias: number;
  treinosFaltantes: number;
  progressoPercentual: number;
  programaConcluido: boolean;
}

function rotuloNivel(fase: FaseTreino, nivel: number): string {
  return `${faseParaLabel(fase)} – Nível ${nivel}`;
}

function proximoNivel(fase: FaseTreino, nivel: number): { fase: FaseTreino; nivel: number } | null {
  if (nivel === 1) {
    return { fase, nivel: 2 };
  }
  const proximaFase = ORDEM_FASES[ORDEM_FASES.indexOf(fase) + 1];
  return proximaFase ? { fase: proximaFase, nivel: 1 } : null;
}

/**
 * Progresso no nível atual pela regra do total de treinos: quantidadeSemanas × 3 sessões
 * do treino desse nível (Iniciante N1: 6 semanas = 18; demais: 8 semanas = 24).
 * A progressão antecipada pela OMNI é aplicada em services/gamificacao.ts: quando ela
 * acontece, faseAtual/nivelAtual do perfil já mudam e este cálculo passa para o nível novo.
 *
 * Usado pela tela de ranking (GET /engajamento) e pelo Perfil (GET /participantes/:id/perfil),
 * para as duas mostrarem sempre o mesmo número.
 *
 * @param sessoesQueContam sessões do participante que contam (filtroSessoesQueContam), com fase/nível do treino
 */
export async function calcularProgressoNivel(
  fase: FaseTreino,
  nivelAtual: number,
  sessoesQueContam: { treino: { fase: FaseTreino; nivel: number } }[],
): Promise<ProgressoNivel> {
  const treinoDoNivel = await prisma.treino.findFirst({
    where: { fase, nivel: nivelAtual, ativo: true },
    select: { quantidadeSemanas: true },
    orderBy: [{ ordem: 'asc' }, { id: 'asc' }],
  });

  const sessoesNecessarias = Math.max(1, treinoDoNivel?.quantidadeSemanas ?? 1) * SESSOES_POR_SEMANA;
  const sessoesNoNivel = sessoesQueContam.filter(
    (sessao) => sessao.treino.fase === fase && sessao.treino.nivel === nivelAtual,
  ).length;
  const sessoesRealizadas = Math.min(sessoesNoNivel, sessoesNecessarias);
  const proximo = proximoNivel(fase, nivelAtual);

  return {
    fase,
    nivelAtual,
    nivelAtualLabel: rotuloNivel(fase, nivelAtual),
    proximoNivelLabel: proximo ? rotuloNivel(proximo.fase, proximo.nivel) : null,
    sessoesRealizadas,
    sessoesNecessarias,
    treinosFaltantes: sessoesNecessarias - sessoesRealizadas,
    // Percentual alinhado às sessões exibidas (teto em sessoesNecessarias).
    progressoPercentual: Math.round((sessoesRealizadas / sessoesNecessarias) * 100),
    programaConcluido: proximo === null && sessoesNoNivel >= sessoesNecessarias,
  };
}
