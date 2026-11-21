import { Router } from 'express';

import { exigirAdmin } from '../middlewares/exigirAdmin';
import { prisma } from '../prismaClient';
import { Prisma, TipoUsuario } from '../../generated/prisma/client';
import { gerarHashSenha, senhaAtendeRegra } from '../utils/senha';

export const pesquisadoresRouter = Router();

const FORMATO_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function textoPreenchido(valor: unknown): valor is string {
  return typeof valor === 'string' && valor.trim().length > 0;
}

// Listagem de pesquisadores para a área do administrador.
pesquisadoresRouter.get('/', exigirAdmin, async (_req, res) => {
  try {
    const pesquisadores = await prisma.pesquisador.findMany({
      orderBy: { usuario: { nome: 'asc' } },
      select: {
        id: true,
        usuario: { select: { id: true, nome: true, email: true } },
      },
    });

    return res.json(
      pesquisadores.map((pesquisador) => ({
        pesquisadorId: pesquisador.id,
        usuarioId: pesquisador.usuario.id,
        nome: pesquisador.usuario.nome,
        email: pesquisador.usuario.email,
      })),
    );
  } catch (error) {
    return res
      .status(500)
      .json({ error: error instanceof Error ? error.message : 'Erro desconhecido' });
  }
});

// Cadastro de pesquisador feito pelo administrador na área web.
pesquisadoresRouter.post('/', exigirAdmin, async (req, res) => {
  const { nome, email, senha } = req.body as {
    nome?: unknown;
    email?: unknown;
    senha?: unknown;
  };

  if (!textoPreenchido(nome)) {
    return res.status(400).json({ error: 'Nome é obrigatório' });
  }

  if (nome.includes('@')) {
    return res.status(400).json({ error: 'Informe o nome do pesquisador, não o email' });
  }

  if (!textoPreenchido(email) || !FORMATO_EMAIL.test(email.trim())) {
    return res.status(400).json({ error: 'Informe um email válido' });
  }

  if (!textoPreenchido(senha)) {
    return res.status(400).json({ error: 'Senha é obrigatória' });
  }

  if (!senhaAtendeRegra(senha)) {
    return res.status(400).json({ error: 'A senha deve ter pelo menos 8 caracteres, com letras e números' });
  }

  try {
    const emailNormalizado = email.trim().toLowerCase();

    const emailEmUso = await prisma.usuario.findFirst({
      where: { email: { equals: emailNormalizado, mode: 'insensitive' } },
    });

    if (emailEmUso) {
      return res.status(409).json({ error: 'Já existe um usuário cadastrado com este email' });
    }

    const usuario = await prisma.usuario.create({
      data: {
        nome: nome.trim(),
        email: emailNormalizado,
        tipo: TipoUsuario.PESQUISADOR,
        pesquisador: {
          create: {
            senha: await gerarHashSenha(senha),
          },
        },
      },
      include: { pesquisador: true },
    });

    return res.status(201).json({
      pesquisadorId: usuario.pesquisador!.id,
      usuarioId: usuario.id,
      nome: usuario.nome,
      email: usuario.email,
    });
  } catch (error) {
    return res
      .status(500)
      .json({ error: error instanceof Error ? error.message : 'Erro desconhecido' });
  }
});

// Edição de pesquisador. Senha opcional (só altera se enviada).
pesquisadoresRouter.patch('/:pesquisadorId', exigirAdmin, async (req, res) => {
  const pesquisadorId = Number(req.params.pesquisadorId);
  if (!Number.isFinite(pesquisadorId) || pesquisadorId <= 0) {
    return res.status(400).json({ error: 'pesquisadorId inválido' });
  }

  const { nome, email, senha } = req.body as {
    nome?: unknown;
    email?: unknown;
    senha?: unknown;
  };

  if (!textoPreenchido(nome)) {
    return res.status(400).json({ error: 'Nome é obrigatório' });
  }
  if (nome.includes('@')) {
    return res.status(400).json({ error: 'Informe o nome do pesquisador, não o email' });
  }
  if (!textoPreenchido(email) || !FORMATO_EMAIL.test(email.trim())) {
    return res.status(400).json({ error: 'Informe um email válido' });
  }

  const atualizarSenha = textoPreenchido(senha);
  if (atualizarSenha && !senhaAtendeRegra(senha)) {
    return res.status(400).json({ error: 'A senha deve ter pelo menos 8 caracteres, com letras e números' });
  }

  const emailNormalizado = email.trim().toLowerCase();

  try {
    const pesquisador = await prisma.pesquisador.findUnique({
      where: { id: pesquisadorId },
      select: { id: true, usuarioId: true },
    });
    if (!pesquisador) {
      return res.status(404).json({ error: 'Pesquisador não encontrado' });
    }

    const emailEmUso = await prisma.usuario.findFirst({
      where: {
        email: { equals: emailNormalizado, mode: 'insensitive' },
        id: { not: pesquisador.usuarioId },
      },
      select: { id: true },
    });
    if (emailEmUso) {
      return res.status(409).json({ error: 'Já existe um usuário cadastrado com este email' });
    }

    const atualizado = await prisma.usuario.update({
      where: { id: pesquisador.usuarioId },
      data: {
        nome: nome.trim(),
        email: emailNormalizado,
        pesquisador: atualizarSenha
          ? { update: { senha: await gerarHashSenha(senha) } }
          : undefined,
      },
      include: { pesquisador: true },
    });

    return res.json({
      pesquisadorId: atualizado.pesquisador!.id,
      usuarioId: atualizado.id,
      nome: atualizado.nome,
      email: atualizado.email,
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return res.status(409).json({ error: 'Email já cadastrado' });
    }
    return res
      .status(500)
      .json({ error: error instanceof Error ? error.message : 'Erro desconhecido' });
  }
});

// Exclusão de pesquisador. Exercícios vinculados são transferidos a outro pesquisador.
pesquisadoresRouter.delete('/:pesquisadorId', exigirAdmin, async (req, res) => {
  const pesquisadorId = Number(req.params.pesquisadorId);
  if (!Number.isFinite(pesquisadorId) || pesquisadorId <= 0) {
    return res.status(400).json({ error: 'pesquisadorId inválido' });
  }

  const adminUsuarioId = Number(res.locals.usuarioId);

  try {
    const pesquisador = await prisma.pesquisador.findUnique({
      where: { id: pesquisadorId },
      select: { id: true, usuarioId: true },
    });
    if (!pesquisador) {
      return res.status(404).json({ error: 'Pesquisador não encontrado' });
    }

    // Impede o administrador logado de remover a própria conta, caso coincida.
    if (pesquisador.usuarioId === adminUsuarioId) {
      return res.status(403).json({ error: 'Você não pode excluir a própria conta' });
    }

    await prisma.$transaction(async (tx) => {
      const outroPesquisador = await tx.pesquisador.findFirst({
        where: { id: { not: pesquisadorId } },
        orderBy: { id: 'asc' },
        select: { id: true },
      });

      const quantidadeExercicios = await tx.exercicio.count({ where: { pesquisadorId } });
      if (quantidadeExercicios > 0) {
        if (!outroPesquisador) {
          throw new Error('NAO_PODE_EXCLUIR_ULTIMO_COM_EXERCICIOS');
        }
        await tx.exercicio.updateMany({
          where: { pesquisadorId },
          data: { pesquisadorId: outroPesquisador.id },
        });
      }

      await tx.usuario.delete({ where: { id: pesquisador.usuarioId } });
    });

    return res.status(204).send();
  } catch (error) {
    if (error instanceof Error && error.message === 'NAO_PODE_EXCLUIR_ULTIMO_COM_EXERCICIOS') {
      return res.status(409).json({
        error: 'Não é possível excluir o único pesquisador que possui exercícios cadastrados',
      });
    }
    return res
      .status(500)
      .json({ error: error instanceof Error ? error.message : 'Erro desconhecido' });
  }
});
