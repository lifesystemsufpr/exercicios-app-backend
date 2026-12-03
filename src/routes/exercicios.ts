import { Router } from 'express';

import { prisma } from '../prismaClient';
import { Prisma } from '../../generated/prisma/client';
import { obterPesquisadorPadraoId } from '../pesquisadorPadrao';
import {
  arquivoDoCampo,
  CAMPO_VIDEO_FEMININO,
  CAMPO_VIDEO_MASCULINO,
  descartarUploads,
  montarUrlVideo,
  removerArquivoVideo,
  uploadVideosExercicio,
} from '../uploads';

export const exerciciosRouter = Router();

function parseInstrucao(valor: unknown): string[] {
  if (Array.isArray(valor)) {
    return valor.map(String);
  }

  if (typeof valor === 'string') {
    try {
      const parsed = JSON.parse(valor);
      if (Array.isArray(parsed)) {
        return parsed.map(String);
      }
    } catch {
      // Não é JSON: trata o próprio texto como uma instrução única.
    }
    return valor.trim() ? [valor.trim()] : [];
  }

  return [];
}

/** Inclui no exercício a indicação `emUso` (usado em algum treino ou sessão), usada pela web. */
const INCLUIR_USO = { _count: { select: { treinos: true, sessoes: true } } } as const;

function comUso<T extends { _count: { treinos: number; sessoes: number } }>(exercicio: T) {
  const { _count, ...resto } = exercicio;
  return { ...resto, emUso: _count.treinos > 0 || _count.sessoes > 0 };
}

function lerAtivo(valor: unknown): boolean | undefined | null {
  if (valor === undefined) return undefined;
  if (valor === true || valor === 'true') return true;
  if (valor === false || valor === 'false') return false;
  return null;
}

/**
 * Apaga do disco os vídeos que nenhum exercício usa mais. O mesmo arquivo pode estar nas duas
 * versões (feminino e masculino) ou em outro exercício, por isso confere no banco antes de apagar.
 */
async function removerVideosSemUso(urls: string[]): Promise<void> {
  for (const url of new Set(urls)) {
    const emUso = await prisma.exercicio.count({
      where: { OR: [{ videoUrlFeminino: url }, { videoUrlMasculino: url }] },
    });
    if (emUso === 0) {
      removerArquivoVideo(url);
    }
  }
}

exerciciosRouter.get('/', async (req, res) => {
  try {
    const busca = typeof req.query.busca === 'string' ? req.query.busca.trim() : '';
    const categoriaId = req.query.categoriaId ? Number(req.query.categoriaId) : undefined;

    const exercicios = await prisma.exercicio.findMany({
      where: {
        ...(busca ? { nome: { contains: busca, mode: 'insensitive' as const } } : {}),
        ...(categoriaId ? { categoriaId } : {}),
      },
      orderBy: { id: 'asc' },
      include: INCLUIR_USO,
    });

    res.json(exercicios.map(comUso));
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Erro desconhecido' });
  }
});

exerciciosRouter.get('/:id', async (req, res) => {
  try {
    const id = Number(req.params.id);
    const exercicio = await prisma.exercicio.findUnique({ where: { id }, include: INCLUIR_USO });
    if (!exercicio) {
      res.status(404).json({ error: 'Exercício não encontrado' });
      return;
    }
    res.json(comUso(exercicio));
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Erro desconhecido' });
  }
});

exerciciosRouter.post('/', uploadVideosExercicio, async (req, res) => {
  try {
    const { nome, categoriaId } = req.body as { nome?: string; categoriaId?: string };
    const arquivoFeminino = arquivoDoCampo(req, CAMPO_VIDEO_FEMININO);
    const arquivoMasculino = arquivoDoCampo(req, CAMPO_VIDEO_MASCULINO);

    if (!nome || !nome.trim()) {
      descartarUploads(req);
      res.status(400).json({ error: 'nome é obrigatório' });
      return;
    }
    if (!categoriaId) {
      descartarUploads(req);
      res.status(400).json({ error: 'categoriaId é obrigatório' });
      return;
    }
    // Os dois vídeos são obrigatórios: o participante vê o vídeo do avatar que escolheu.
    if (!arquivoFeminino || !arquivoMasculino) {
      descartarUploads(req);
      const faltando = [
        !arquivoFeminino ? 'avatar feminino' : null,
        !arquivoMasculino ? 'avatar masculino' : null,
      ].filter(Boolean);
      res.status(400).json({ error: `Envie o vídeo do ${faltando.join(' e do ')}. Os dois vídeos são obrigatórios.` });
      return;
    }

    const pesquisadorId = await obterPesquisadorPadraoId();

    const exercicio = await prisma.exercicio.create({
      data: {
        pesquisadorId,
        categoriaId: Number(categoriaId),
        nome: nome.trim(),
        videoUrlFeminino: montarUrlVideo(req, arquivoFeminino.filename),
        videoUrlMasculino: montarUrlVideo(req, arquivoMasculino.filename),
        instrucao: parseInstrucao(req.body.instrucao),
      },
    });

    res.status(201).json(exercicio);
  } catch (error) {
    descartarUploads(req);
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003') {
      res.status(400).json({ error: 'Categoria informada não existe' });
      return;
    }
    res.status(500).json({ error: error instanceof Error ? error.message : 'Erro desconhecido' });
  }
});

exerciciosRouter.patch('/:id', uploadVideosExercicio, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const { nome, categoriaId } = req.body as { nome?: string; categoriaId?: string };

    const existente = await prisma.exercicio.findUnique({ where: { id } });
    if (!existente) {
      descartarUploads(req);
      res.status(404).json({ error: 'Exercício não encontrado' });
      return;
    }

    // Inativar tira o exercício da biblioteca para novos treinos, sem apagar treinos e histórico.
    const ativo = lerAtivo(req.body.ativo);
    if (ativo === null) {
      descartarUploads(req);
      res.status(400).json({ error: "O campo 'ativo' deve ser true ou false" });
      return;
    }

    // Na edição cada vídeo é opcional: o que não for enviado continua o mesmo.
    const arquivoFeminino = arquivoDoCampo(req, CAMPO_VIDEO_FEMININO);
    const arquivoMasculino = arquivoDoCampo(req, CAMPO_VIDEO_MASCULINO);
    const videoUrlFeminino = arquivoFeminino ? montarUrlVideo(req, arquivoFeminino.filename) : existente.videoUrlFeminino;
    const videoUrlMasculino = arquivoMasculino ? montarUrlVideo(req, arquivoMasculino.filename) : existente.videoUrlMasculino;

    const exercicio = await prisma.exercicio.update({
      where: { id },
      data: {
        ...(nome ? { nome: nome.trim() } : {}),
        ...(categoriaId ? { categoriaId: Number(categoriaId) } : {}),
        ...(req.body.instrucao !== undefined ? { instrucao: parseInstrucao(req.body.instrucao) } : {}),
        videoUrlFeminino,
        videoUrlMasculino,
        ...(ativo !== undefined ? { ativo } : {}),
      },
    });

    // Só depois de salvar: apaga os vídeos substituídos que não ficaram em uso.
    const substituidos = [
      arquivoFeminino ? existente.videoUrlFeminino : null,
      arquivoMasculino ? existente.videoUrlMasculino : null,
    ].filter((url): url is string => Boolean(url));
    await removerVideosSemUso(substituidos);

    res.json(exercicio);
  } catch (error) {
    descartarUploads(req);
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003') {
      res.status(400).json({ error: 'Categoria informada não existe' });
      return;
    }
    res.status(500).json({ error: error instanceof Error ? error.message : 'Erro desconhecido' });
  }
});

exerciciosRouter.delete('/:id', async (req, res) => {
  try {
    const id = Number(req.params.id);
    const existente = await prisma.exercicio.findUnique({ where: { id } });
    if (!existente) {
      res.status(404).json({ error: 'Exercício não encontrado' });
      return;
    }

    // Exercício já usado em treino ou sessão não pode ser excluído: o histórico depende dele.
    const [usosEmTreinos, usosEmSessoes] = await Promise.all([
      prisma.treinoExercicio.count({ where: { exercicioId: id } }),
      prisma.sessaoExercicio.count({ where: { exercicioId: id } }),
    ]);
    if (usosEmTreinos > 0 || usosEmSessoes > 0) {
      res.status(409).json({
        error:
          'Não é possível excluir: este exercício já é usado em treinos ou em sessões realizadas. ' +
          'Para tirá-lo da biblioteca, edite o exercício e desmarque "Exercício ativo".',
      });
      return;
    }

    await prisma.exercicio.delete({ where: { id } });
    await removerVideosSemUso([existente.videoUrlFeminino, existente.videoUrlMasculino]);
    res.status(204).end();
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003') {
      res.status(409).json({ error: 'Não é possível excluir: este exercício já é usado em treinos ou em sessões realizadas.' });
      return;
    }
    res.status(500).json({ error: error instanceof Error ? error.message : 'Erro desconhecido' });
  }
});
