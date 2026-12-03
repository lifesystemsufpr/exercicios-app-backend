import { FaseTreino } from '../../generated/prisma/client';

const FASE_PARA_LABEL: Record<FaseTreino, string> = {
  [FaseTreino.INICIANTE]: 'Iniciante',
  [FaseTreino.INTERMEDIARIO]: 'Intermediário',
  [FaseTreino.AVANCADO]: 'Avançado',
};

const LABEL_PARA_FASE = new Map<string, FaseTreino>(
  Object.entries(FASE_PARA_LABEL).map(([enumValue, label]) => [label, enumValue as FaseTreino]),
);

export function faseParaLabel(fase: FaseTreino): string {
  return FASE_PARA_LABEL[fase];
}

export function labelParaFase(label: string): FaseTreino | null {
  return LABEL_PARA_FASE.get(label) ?? null;
}

export const NIVEIS_VALIDOS = [1, 2] as const;

type ItemDuracao = {
  series: number;
  descansoSegundos: number;
  descansoTransicaoSegundos: number;
  tempoSerieSegundos: number;
};

/** Limites do "Tempo de Série" cadastrado pelo pesquisador, em segundos. */
export const TEMPO_SERIE_MINIMO_SEGUNDOS = 1;
export const TEMPO_SERIE_MAXIMO_SEGUNDOS = 600;

/**
 * Estima a duração total do treino em minutos, arredondando para cima.
 *
 * Para cada exercício: séries × tempo de série + descanso entre as séries daquele
 * exercício (`descansoSegundos`, aplicado `series - 1` vezes, pois não há descanso
 * depois da última série). Entre um exercício e o seguinte soma-se o descanso de
 * transição do exercício que terminou; depois do último exercício não há transição,
 * porque o treino acaba. O total em segundos é convertido para minutos com
 * arredondamento para cima (mínimo de 1 minuto).
 */
export function calcularDuracaoEstimadaMinutos(exercicios: ItemDuracao[]): number {
  const segundosPorExercicio = exercicios.reduce((total, item, indice) => {
    const tempoExecucaoSegundos = item.series * item.tempoSerieSegundos;
    const descansoProprioSegundos = item.descansoSegundos * Math.max(item.series - 1, 0);
    const ehUltimoExercicio = indice === exercicios.length - 1;
    const descansoTransicaoSegundos = ehUltimoExercicio ? 0 : item.descansoTransicaoSegundos;
    return total + tempoExecucaoSegundos + descansoProprioSegundos + descansoTransicaoSegundos;
  }, 0);

  return Math.max(1, Math.ceil(segundosPorExercicio / 60));
}
