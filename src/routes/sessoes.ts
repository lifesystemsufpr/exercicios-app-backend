import { Router } from 'express';

import { prisma } from '../prismaClient';
import { StatusSessao } from '../../generated/prisma/client';
import { filtroSessoesQueContam, inicioDaSemana } from '../services/gamificacao';

export const sessoesRouter = Router();

/** Mesmo limite usado em engajamento/participantes (meta semanal). */
const SESSOES_POR_SEMANA = 3;

/**
 * Mensagem devolvida quando o participante tenta iniciar um 2º treino no
 * mesmo dia. Regra de negócio: só 1 treino "que conta" (ver
 * filtroSessoesQueContam) por participante por dia. O texto é o mesmo exibido
 * no card "Próximo Treino" do app quando o botão de iniciar já está desativado
 * — chega aqui só se alguém tentar contornar a tela (ex.: requisição manual).
 */
export const MENSAGEM_TREINO_JA_REALIZADO_HOJE =
  'Você já completou o treino de hoje! Parabéns pela sua dedicação e cuidado com a saúde. Descanse bem, te espero amanhã para o próximo treino!';

/**
 * Mensagem quando o participante já atingiu a meta de 3 treinos na semana.
 * Alinhada às mensagens de entrada da tela inicial (próximo treino na segunda).
 */
export const MENSAGEM_LIMITE_TREINOS_SEMANA =
  'Você já realizou os 3 treinos desta semana! Parabéns pela dedicação. Seu próximo treino estará disponível na segunda-feira.';

sessoesRouter.post('/', async (req, res) => {
  try {
    const { treinoId, participanteId } = req.body as { treinoId: number; participanteId: number };

    const agora = new Date();
    const inicioHoje = new Date(agora.getFullYear(), agora.getMonth(), agora.getDate());
    const inicioAmanha = new Date(inicioHoje.getTime() + 24 * 60 * 60 * 1000);
    const inicioSemana = inicioDaSemana(agora);

    const [jaTreinouHoje, treinosNaSemana] = await Promise.all([
      prisma.sessaoTreino.findFirst({
        where: {
          participanteId,
          ...filtroSessoesQueContam,
          dataInicio: { gte: inicioHoje, lt: inicioAmanha },
        },
        select: { id: true },
      }),
      prisma.sessaoTreino.count({
        where: {
          participanteId,
          ...filtroSessoesQueContam,
          dataInicio: { gte: inicioSemana },
        },
      }),
    ]);

    if (jaTreinouHoje) {
      res.status(409).json({ error: MENSAGEM_TREINO_JA_REALIZADO_HOJE });
      return;
    }

    if (treinosNaSemana >= SESSOES_POR_SEMANA) {
      res.status(409).json({ error: MENSAGEM_LIMITE_TREINOS_SEMANA });
      return;
    }

    const sessao = await prisma.sessaoTreino.create({
      data: {
        treinoId,
        participanteId,
        status: StatusSessao.EM_ANDAMENTO,
      },
    });

    res.status(201).json({ sessaoId: sessao.id });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Erro desconhecido' });
  }
});

sessoesRouter.patch('/:sessaoId/progresso', async (req, res) => {
  try {
    const sessaoId = Number(req.params.sessaoId);
    const { exercicioId, serie } = req.body as { exercicioId: number; serie: number };

    const sessao = await prisma.sessaoTreino.findUnique({ where: { id: sessaoId } });
    if (!sessao) {
      res.status(404).json({ error: 'Sessão não encontrada' });
      return;
    }

    const treinoExercicio = await prisma.treinoExercicio.findUnique({
      where: { treinoId_exercicioId: { treinoId: sessao.treinoId, exercicioId } },
    });
    if (!treinoExercicio) {
      res.status(404).json({ error: 'Exercício não pertence a esse treino' });
      return;
    }

    const existente = await prisma.sessaoExercicio.findUnique({
      where: { sessaoId_exercicioId: { sessaoId, exercicioId } },
    });
    const seriesConcluidas = Math.max(existente?.seriesConcluidas ?? 0, serie);
    const concluido = seriesConcluidas >= treinoExercicio.series;

    await prisma.sessaoExercicio.upsert({
      where: { sessaoId_exercicioId: { sessaoId, exercicioId } },
      create: { sessaoId, exercicioId, seriesConcluidas, concluido },
      update: { seriesConcluidas, concluido },
    });

    res.status(204).end();
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Erro desconhecido' });
  }
});

sessoesRouter.patch('/:sessaoId/finalizar', async (req, res) => {
  try {
    const sessaoId = Number(req.params.sessaoId);
    const { status, tempoRealizadoSegundos, percentualConcluido } = req.body as {
      status: 'CONCLUIDA' | 'INTERROMPIDA';
      tempoRealizadoSegundos: number;
      percentualConcluido: number;
    };

    if (status !== 'CONCLUIDA' && status !== 'INTERROMPIDA') {
      res.status(400).json({ error: 'status inválido' });
      return;
    }

    const sessao = await prisma.sessaoTreino.findUnique({ where: { id: sessaoId } });
    if (!sessao) {
      res.status(404).json({ error: 'Sessão não encontrada' });
      return;
    }

    await prisma.sessaoTreino.update({
      where: { id: sessaoId },
      data: {
        status: status === 'CONCLUIDA' ? StatusSessao.CONCLUIDA : StatusSessao.INTERROMPIDA,
        tempoRealizadoSegundos,
        percentualConcluido,
        dataFim: new Date(),
      },
    });

    res.status(204).end();
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Erro desconhecido' });
  }
});

/**
 * Registra a resposta da opção opcional "deseja refazer esse treino?" (≥50%).
 * Body: { desejaRefazer: boolean }
 *  - true  → mantém o mesmo treino na fila (próxima sessão disponível = este)
 *  - false → avança a sequência A→B→C
 * Também marca perguntaRefazerExibida para não repetir o modal.
 */
sessoesRouter.patch('/:sessaoId/pergunta-refazer', async (req, res) => {
  try {
    const sessaoId = Number(req.params.sessaoId);
    const { desejaRefazer } = req.body as { desejaRefazer?: unknown };

    if (!Number.isInteger(sessaoId) || sessaoId <= 0) {
      res.status(400).json({ error: 'sessaoId inválido' });
      return;
    }

    if (typeof desejaRefazer !== 'boolean') {
      res.status(400).json({ error: 'desejaRefazer (boolean) é obrigatório' });
      return;
    }

    const sessao = await prisma.sessaoTreino.findUnique({ where: { id: sessaoId } });
    if (!sessao) {
      res.status(404).json({ error: 'Sessão não encontrada' });
      return;
    }

    await prisma.sessaoTreino.update({
      where: { id: sessaoId },
      data: {
        perguntaRefazerExibida: true,
        desejaRefazer,
      },
    });

    res.status(204).end();
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Erro desconhecido' });
  }
});
