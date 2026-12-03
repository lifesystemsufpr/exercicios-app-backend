import { Router, type Response } from 'express';

import { prisma } from '../prismaClient';
import { Prisma, FaseTreino, GeneroAvatar } from '../../generated/prisma/client';
import { selecionarTreinoAtivoDoParticipante, proximaOrdemTreino } from '../services/treinoAtivo';
import {
  calcularDuracaoEstimadaMinutos,
  faseParaLabel,
  labelParaFase,
  NIVEIS_VALIDOS,
  TEMPO_SERIE_MAXIMO_SEGUNDOS,
  TEMPO_SERIE_MINIMO_SEGUNDOS,
} from '../utils/treino';

export const treinosRouter = Router();

/**
 * Vídeo que o participante vê: o do gênero do avatar que ele escolheu (HU 3).
 * Sem perfil ainda (avatar não escolhido), usa o feminino; no app o avatar é escolhido
 * no primeiro acesso, antes de qualquer treino.
 */
export function videoParaAvatar(
  exercicio: { videoUrlFeminino: string; videoUrlMasculino: string },
  genero: GeneroAvatar | null | undefined,
): string {
  return genero === GeneroAvatar.MASCULINO ? exercicio.videoUrlMasculino : exercicio.videoUrlFeminino;
}

function formatarTreinoExecucao(
  treino: {
  id: number;
  nome: string;
  instrucao: string;
  fase: FaseTreino;
  nivel: number;
  ordem: number;
  duracaoEstimadaMinutos: number;
  exercicios: Array<{
    exercicioId: number;
    ordem: number;
    series: number;
    descansoSegundos: number;
    descansoTransicaoSegundos: number;
    tempoSerieSegundos: number;
    velocidadeExecucao: number;
    exercicio: {
      id: number;
      nome: string;
      videoUrlFeminino: string;
      videoUrlMasculino: string;
      instrucao: string[];
    };
  }>;
  },
  genero: GeneroAvatar | null | undefined,
) {
  return {
    id: treino.id,
    nome: treino.nome,
    instrucao: treino.instrucao,
    fase: treino.fase,
    nivel: treino.nivel,
    ordem: treino.ordem,
    duracaoEstimadaMinutos: treino.duracaoEstimadaMinutos,
    itens: treino.exercicios.map((te) => ({
      exercicioId: te.exercicioId,
      ordem: te.ordem,
      series: te.series,
      descansoSegundos: te.descansoSegundos,
      descansoTransicaoSegundos: te.descansoTransicaoSegundos,
      tempoSerieSegundos: te.tempoSerieSegundos,
      velocidadeExecucao: te.velocidadeExecucao,
      // Mantido para o app: duração de UMA série, em segundos (= tempoSerieSegundos).
      duracaoEstimadaSegundos: te.tempoSerieSegundos,
      exercicio: {
        id: te.exercicio.id,
        nome: te.exercicio.nome,
        // Só o vídeo do avatar do participante: o app continua lendo um único videoUrl.
        videoUrl: videoParaAvatar(te.exercicio, genero),
        instrucao: te.exercicio.instrucao,
      },
    })),
  };
}

treinosRouter.get('/participante/:participanteId/ativo', async (req, res) => {
  try {
    const participanteId = Number(req.params.participanteId);

    if (!Number.isInteger(participanteId) || participanteId <= 0) {
      res.status(400).json({ error: 'participanteId inválido' });
      return;
    }

    const participante = await prisma.participante.findUnique({
      where: { id: participanteId },
      include: { perfil: true },
    });

    if (!participante) {
      res.status(404).json({ error: 'Participante não encontrado' });
      return;
    }

    const fase = participante.perfil?.faseAtual ?? participante.faseInicial;
    const nivel = participante.perfil?.nivelAtual ?? 1;

    const treino = await selecionarTreinoAtivoDoParticipante(fase, nivel, participanteId);

    if (!treino) {
      res.status(404).json({ error: 'Nenhum treino ativo encontrado para a fase do participante' });
      return;
    }

    res.json(formatarTreinoExecucao(treino, participante.perfil?.avatarGenero));
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Erro desconhecido' });
  }
});

treinosRouter.get('/:treinoId/execucao', async (req, res) => {
  try {
    const treinoId = Number(req.params.treinoId);

    const treino = await prisma.treino.findUnique({
      where: { id: treinoId },
      include: {
        exercicios: {
          include: { exercicio: true },
          orderBy: { ordem: 'asc' },
        },
      },
    });

    if (!treino) {
      res.status(404).json({ error: 'Treino não encontrado' });
      return;
    }

    // ?participanteId=… define o vídeo pelo avatar do participante.
    const participanteId = Number(req.query.participanteId);
    const perfil = Number.isInteger(participanteId) && participanteId > 0
      ? await prisma.perfilGamificado.findUnique({
          where: { participanteId },
          select: { avatarGenero: true },
        })
      : null;

    res.json(formatarTreinoExecucao(treino, perfil?.avatarGenero));
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Erro desconhecido' });
  }
});

// ==========================================
// CRUD de Treinos (protocolos de treino)
// ==========================================

type ItemTreinoExercicioEntrada = {
  exercicioId: number;
  ordem: number;
  series: number;
  descansoSegundos: number;
  descansoTransicaoSegundos: number;
  tempoSerieSegundos: number;
  velocidadeExecucao: number;
};

// Velocidade de reprodução do vídeo: faixa suportada pelos players
// (HTML5 <video> e expo-av) sem distorção relevante.
const VELOCIDADE_EXECUCAO_MINIMA = 0.25;
const VELOCIDADE_EXECUCAO_MAXIMA = 2;

type TreinoEntradaValidada = {
  nome: string;
  instrucao: string;
  fase: FaseTreino;
  nivel: number;
  quantidadeSemanas: number;
  /** Se omitido na criação, o backend atribui max(ordem)+1 na fase+nível. */
  ordem?: number;
  ativo?: boolean;
  exercicios: ItemTreinoExercicioEntrada[];
};

type TreinoComExercicios = Prisma.TreinoGetPayload<{ include: { exercicios: true } }>;

function enviarErro(res: Response, status: number, mensagem: string) {
  res.status(status).json({ error: mensagem });
}

function ehInteiro(valor: unknown): valor is number {
  return typeof valor === 'number' && Number.isFinite(valor) && Number.isInteger(valor);
}

function validarRequisicaoTreino(body: unknown): { dados: TreinoEntradaValidada } | { erro: string } {
  if (typeof body !== 'object' || body === null) {
    return { erro: 'Corpo da requisição inválido.' };
  }

  const { nome, instrucao, fase, nivel, quantidadeSemanas, ordem, ativo, exercicios } = body as Record<
    string,
    unknown
  >;

  if (typeof nome !== 'string' || !nome.trim()) {
    return { erro: "O campo 'nome' é obrigatório." };
  }

  if (typeof instrucao !== 'string' || !instrucao.trim()) {
    return { erro: "O campo 'instrucao' é obrigatório." };
  }

  if (typeof fase !== 'string' || !fase.trim()) {
    return { erro: "O campo 'fase' é obrigatório." };
  }

  const faseEnum = labelParaFase(fase);
  if (!faseEnum) {
    return { erro: "O campo 'fase' deve ser um dos valores: Iniciante, Intermediário, Avançado." };
  }

  if (!ehInteiro(nivel) || !NIVEIS_VALIDOS.includes(nivel as 1 | 2)) {
    return { erro: "O campo 'nivel' é obrigatório e deve ser 1 ou 2." };
  }

  if (!ehInteiro(quantidadeSemanas) || quantidadeSemanas <= 0) {
    return { erro: "O campo 'quantidadeSemanas' é obrigatório e deve ser um número inteiro maior que zero." };
  }

  if (ordem !== undefined && (!ehInteiro(ordem) || ordem <= 0)) {
    return { erro: "O campo 'ordem' deve ser um número inteiro maior que zero." };
  }

  if (ativo !== undefined && typeof ativo !== 'boolean') {
    return { erro: "O campo 'ativo' deve ser um boolean." };
  }

  if (!Array.isArray(exercicios) || exercicios.length < 1) {
    return { erro: "O treino deve ter ao menos 1 exercício em 'exercicios'." };
  }

  const itensValidados: ItemTreinoExercicioEntrada[] = [];
  const idsVistos = new Set<number>();

  for (let indice = 0; indice < exercicios.length; indice += 1) {
    const item = exercicios[indice];
    if (typeof item !== 'object' || item === null) {
      return { erro: `O exercício na posição ${indice} de 'exercicios' é inválido.` };
    }

    const {
      exercicioId,
      ordem,
      series,
      descansoSegundos,
      descansoTransicaoSegundos,
      tempoSerieSegundos,
      velocidadeExecucao = 1,
    } = item as Record<string, unknown>;

    if (!ehInteiro(exercicioId)) {
      return { erro: `O campo 'exercicioId' do exercício na posição ${indice} é obrigatório e deve ser um número inteiro.` };
    }

    if (!ehInteiro(ordem) || ordem <= 0) {
      return {
        erro: `O campo 'ordem' do exercício na posição ${indice} é obrigatório e deve ser um número inteiro maior que zero.`,
      };
    }

    if (!ehInteiro(series) || series <= 0) {
      return {
        erro: `O campo 'series' do exercício na posição ${indice} é obrigatório e deve ser um número inteiro maior que zero.`,
      };
    }

    if (!ehInteiro(descansoSegundos) || descansoSegundos < 0) {
      return {
        erro: `O campo 'descansoSegundos' do exercício na posição ${indice} é obrigatório e deve ser um número inteiro maior ou igual a zero.`,
      };
    }

    if (!ehInteiro(descansoTransicaoSegundos) || descansoTransicaoSegundos < 0) {
      return {
        erro: `O campo 'descansoTransicaoSegundos' do exercício na posição ${indice} é obrigatório e deve ser um número inteiro maior ou igual a zero.`,
      };
    }

    if (
      !ehInteiro(tempoSerieSegundos) ||
      tempoSerieSegundos < TEMPO_SERIE_MINIMO_SEGUNDOS ||
      tempoSerieSegundos > TEMPO_SERIE_MAXIMO_SEGUNDOS
    ) {
      return {
        erro: `O campo 'tempoSerieSegundos' do exercício na posição ${indice} é obrigatório e deve ser um número inteiro de ${TEMPO_SERIE_MINIMO_SEGUNDOS} a ${TEMPO_SERIE_MAXIMO_SEGUNDOS} segundos.`,
      };
    }

    if (
      typeof velocidadeExecucao !== 'number' ||
      !Number.isFinite(velocidadeExecucao) ||
      velocidadeExecucao < VELOCIDADE_EXECUCAO_MINIMA ||
      velocidadeExecucao > VELOCIDADE_EXECUCAO_MAXIMA
    ) {
      return {
        erro: `O campo 'velocidadeExecucao' do exercício na posição ${indice} deve ser um número entre ${VELOCIDADE_EXECUCAO_MINIMA} e ${VELOCIDADE_EXECUCAO_MAXIMA}.`,
      };
    }

    if (idsVistos.has(exercicioId)) {
      return { erro: `O exercício com id ${exercicioId} está duplicado na lista de 'exercicios'.` };
    }
    idsVistos.add(exercicioId);

    itensValidados.push({
      exercicioId,
      ordem,
      series,
      descansoSegundos,
      descansoTransicaoSegundos,
      tempoSerieSegundos,
      velocidadeExecucao,
    });
  }

  return {
    dados: {
      nome: nome.trim(),
      instrucao: instrucao.trim(),
      fase: faseEnum,
      nivel,
      quantidadeSemanas,
      ...(ehInteiro(ordem) ? { ordem } : {}),
      ...(typeof ativo === 'boolean' ? { ativo } : {}),
      exercicios: itensValidados,
    },
  };
}

async function buscarExercicioIdsInexistentes(exercicioIds: number[]): Promise<number[]> {
  const encontrados = await prisma.exercicio.findMany({
    where: { id: { in: exercicioIds } },
    select: { id: true },
  });
  const encontradosSet = new Set(encontrados.map((exercicio) => exercicio.id));
  return exercicioIds.filter((id) => !encontradosSet.has(id));
}

function formatarTreinoDetalhado(treino: TreinoComExercicios, possuiSessoes: boolean) {
  return {
    id: treino.id,
    /** Treino já realizado por algum participante: só nome, instrução e ativo podem mudar. */
    possuiSessoes,
    nome: treino.nome,
    instrucao: treino.instrucao,
    fase: faseParaLabel(treino.fase),
    nivel: treino.nivel,
    ordem: treino.ordem,
    ativo: treino.ativo,
    quantidadeSemanas: treino.quantidadeSemanas,
    duracaoEstimadaMinutos: treino.duracaoEstimadaMinutos,
    exercicios: [...treino.exercicios]
      .sort((a, b) => a.ordem - b.ordem || a.id - b.id)
      .map((item) => ({
        exercicioId: item.exercicioId,
        ordem: item.ordem,
        series: item.series,
        descansoSegundos: item.descansoSegundos,
        descansoTransicaoSegundos: item.descansoTransicaoSegundos,
        tempoSerieSegundos: item.tempoSerieSegundos,
        velocidadeExecucao: item.velocidadeExecucao,
      })),
  };
}

/** Treino já usado em alguma sessão de participante (concluída, interrompida ou em andamento). */
async function treinoPossuiSessoes(treinoId: number): Promise<boolean> {
  return (await prisma.sessaoTreino.count({ where: { treinoId } })) > 0;
}

type TreinoComItens = Prisma.TreinoGetPayload<{ include: { exercicios: true } }>;

/**
 * Compara a estrutura do treino salvo com a enviada. Estrutura = tudo o que define o
 * protocolo executado e entra no histórico (fase, nível, semanas, ordem e exercícios
 * com séries, tempos e velocidade). Nome, instrução e ativo não fazem parte dela.
 */
function estruturaAlterada(existente: TreinoComItens, dados: TreinoEntradaValidada): boolean {
  if (
    existente.fase !== dados.fase ||
    existente.nivel !== dados.nivel ||
    existente.quantidadeSemanas !== dados.quantidadeSemanas ||
    (dados.ordem !== undefined && existente.ordem !== dados.ordem)
  ) {
    return true;
  }

  const chave = (item: {
    exercicioId: number;
    ordem: number;
    series: number;
    descansoSegundos: number;
    descansoTransicaoSegundos: number;
    tempoSerieSegundos: number;
    velocidadeExecucao: number;
  }) =>
    [
      item.exercicioId,
      item.ordem,
      item.series,
      item.descansoSegundos,
      item.descansoTransicaoSegundos,
      item.tempoSerieSegundos,
      item.velocidadeExecucao,
    ].join('|');

  const atuais = [...existente.exercicios].map(chave).sort();
  const novos = [...dados.exercicios].map(chave).sort();
  return atuais.length !== novos.length || atuais.some((valor, indice) => valor !== novos[indice]);
}

const MENSAGEM_TREINO_EM_USO =
  'Este treino já foi realizado por participantes. Para preservar o histórico, só é possível alterar ' +
  'o nome, a instrução e se ele está ativo. Para mudar fase, nível, semanas, ordem ou exercícios, ' +
  'inative este treino e cadastre um novo.';

function parseIdParam(valor: string): number | null {
  const id = Number(valor);
  return Number.isInteger(id) ? id : null;
}

treinosRouter.get('/', async (req, res) => {
  try {
    const busca = typeof req.query.busca === 'string' ? req.query.busca.trim() : undefined;
    const faseQuery = typeof req.query.fase === 'string' ? req.query.fase.trim() : undefined;

    let faseEnum: FaseTreino | undefined;
    if (faseQuery) {
      const faseEncontrada = labelParaFase(faseQuery);
      if (!faseEncontrada) {
        enviarErro(res, 400, "O parâmetro 'fase' deve ser um dos valores: Iniciante, Intermediário, Avançado.");
        return;
      }
      faseEnum = faseEncontrada;
    }

    const treinos = await prisma.treino.findMany({
      where: {
        nome: busca ? { contains: busca, mode: 'insensitive' } : undefined,
        fase: faseEnum,
      },
      include: { _count: { select: { exercicios: true, sessoes: true } } },
      orderBy: [{ fase: 'asc' }, { nivel: 'asc' }, { ordem: 'asc' }, { id: 'asc' }],
    });

    res.json(
      treinos.map((treino) => ({
        id: treino.id,
        nome: treino.nome,
        fase: faseParaLabel(treino.fase),
        nivel: treino.nivel,
        ordem: treino.ordem,
        ativo: treino.ativo,
        quantidadeSemanas: treino.quantidadeSemanas,
        duracaoEstimadaMinutos: treino.duracaoEstimadaMinutos,
        quantidadeExercicios: treino._count.exercicios,
        possuiSessoes: treino._count.sessoes > 0,
      })),
    );
  } catch (error) {
    enviarErro(res, 500, error instanceof Error ? error.message : 'Erro inesperado ao listar os treinos.');
  }
});

treinosRouter.get('/:id', async (req, res) => {
  try {
    const id = parseIdParam(req.params.id);
    if (id === null) {
      enviarErro(res, 400, "O 'id' do treino deve ser um número inteiro.");
      return;
    }

    const treino = await prisma.treino.findUnique({
      where: { id },
      include: { exercicios: { orderBy: { ordem: 'asc' } } },
    });

    if (!treino) {
      enviarErro(res, 404, 'Treino não encontrado.');
      return;
    }

    res.json(formatarTreinoDetalhado(treino, await treinoPossuiSessoes(treino.id)));
  } catch (error) {
    enviarErro(res, 500, error instanceof Error ? error.message : 'Erro inesperado ao buscar o treino.');
  }
});

treinosRouter.post('/', async (req, res) => {
  try {
    const resultado = validarRequisicaoTreino(req.body);
    if ('erro' in resultado) {
      enviarErro(res, 400, resultado.erro);
      return;
    }

    const { dados } = resultado;
    const idsInexistentes = await buscarExercicioIdsInexistentes(dados.exercicios.map((item) => item.exercicioId));
    if (idsInexistentes.length > 0) {
      enviarErro(res, 404, `Exercício(s) não encontrado(s): ${idsInexistentes.join(', ')}.`);
      return;
    }

    const duracaoEstimadaMinutos = calcularDuracaoEstimadaMinutos(dados.exercicios);
    const ordem = dados.ordem ?? (await proximaOrdemTreino(dados.fase, dados.nivel));

    const treinoCriado = await prisma.treino.create({
      data: {
        nome: dados.nome,
        instrucao: dados.instrucao,
        fase: dados.fase,
        nivel: dados.nivel,
        ordem,
        ativo: dados.ativo ?? true,
        quantidadeSemanas: dados.quantidadeSemanas,
        duracaoEstimadaMinutos,
        exercicios: { create: dados.exercicios },
      },
      include: { exercicios: { orderBy: { ordem: 'asc' } } },
    });

    res.status(201).json(formatarTreinoDetalhado(treinoCriado, false));
  } catch (error) {
    enviarErro(res, 500, error instanceof Error ? error.message : 'Erro inesperado ao criar o treino.');
  }
});

treinosRouter.put('/:id', async (req, res) => {
  try {
    const id = parseIdParam(req.params.id);
    if (id === null) {
      enviarErro(res, 400, "O 'id' do treino deve ser um número inteiro.");
      return;
    }

    const treinoExistente = await prisma.treino.findUnique({ where: { id }, include: { exercicios: true } });
    if (!treinoExistente) {
      enviarErro(res, 404, 'Treino não encontrado.');
      return;
    }

    const resultado = validarRequisicaoTreino(req.body);
    if ('erro' in resultado) {
      enviarErro(res, 400, resultado.erro);
      return;
    }

    const { dados } = resultado;

    // Treino já realizado: a estrutura fica congelada (o histórico e a gamificação dependem dela).
    if (await treinoPossuiSessoes(id)) {
      if (estruturaAlterada(treinoExistente, dados)) {
        enviarErro(res, 409, MENSAGEM_TREINO_EM_USO);
        return;
      }

      const treinoAtualizado = await prisma.treino.update({
        where: { id },
        data: {
          nome: dados.nome,
          instrucao: dados.instrucao,
          ...(typeof dados.ativo === 'boolean' ? { ativo: dados.ativo } : {}),
        },
        include: { exercicios: { orderBy: { ordem: 'asc' } } },
      });
      res.json(formatarTreinoDetalhado(treinoAtualizado, true));
      return;
    }
    const idsInexistentes = await buscarExercicioIdsInexistentes(dados.exercicios.map((item) => item.exercicioId));
    if (idsInexistentes.length > 0) {
      enviarErro(res, 404, `Exercício(s) não encontrado(s): ${idsInexistentes.join(', ')}.`);
      return;
    }

    const duracaoEstimadaMinutos = calcularDuracaoEstimadaMinutos(dados.exercicios);

    const treinoAtualizado = await prisma.treino.update({
      where: { id },
      data: {
        nome: dados.nome,
        instrucao: dados.instrucao,
        fase: dados.fase,
        nivel: dados.nivel,
        ordem: dados.ordem ?? treinoExistente.ordem,
        ...(typeof dados.ativo === 'boolean' ? { ativo: dados.ativo } : {}),
        quantidadeSemanas: dados.quantidadeSemanas,
        duracaoEstimadaMinutos,
        exercicios: {
          deleteMany: {},
          create: dados.exercicios,
        },
      },
      include: { exercicios: { orderBy: { ordem: 'asc' } } },
    });

    res.json(formatarTreinoDetalhado(treinoAtualizado, false));
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
      enviarErro(res, 404, 'Treino não encontrado.');
      return;
    }
    enviarErro(res, 500, error instanceof Error ? error.message : 'Erro inesperado ao atualizar o treino.');
  }
});

treinosRouter.delete('/:id', async (req, res) => {
  try {
    const id = parseIdParam(req.params.id);
    if (id === null) {
      enviarErro(res, 400, "O 'id' do treino deve ser um número inteiro.");
      return;
    }

    if (await treinoPossuiSessoes(id)) {
      enviarErro(
        res,
        409,
        'Não é possível excluir: este treino já foi realizado por participantes e faz parte do histórico. Inative-o para que não seja mais oferecido.',
      );
      return;
    }

    await prisma.treino.delete({ where: { id } });
    res.status(204).end();
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === 'P2025') {
        enviarErro(res, 404, 'Treino não encontrado.');
        return;
      }
      if (error.code === 'P2003') {
        enviarErro(res, 409, 'Não é possível excluir o treino pois há sessões de treino vinculadas a ele.');
        return;
      }
    }
    enviarErro(res, 500, error instanceof Error ? error.message : 'Erro inesperado ao excluir o treino.');
  }
});
