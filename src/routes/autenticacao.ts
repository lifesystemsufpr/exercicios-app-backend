import { Router } from 'express';
import { prisma } from '../prismaClient';
import { TipoUsuario } from '../../generated/prisma/client';
import { mesmasDatasCivis, parseDataNascimento } from '../utils/dataNascimento';
import { gerarHashSenha, senhaAtendeRegra, senhaEstaComHash, verificarSenha } from '../utils/senha';
import { extrairTokenBearer, gerarTokenSessao, hashTokenSessao } from '../utils/tokenSessao';

export const autenticacaoRouter = Router();

const MENSAGEM_REGRA_SENHA = 'A senha deve ter pelo menos 8 caracteres, com letras e números';
/** Mensagem genérica: não revela se o CPF existe ou se a data está errada. */
const MENSAGEM_DADOS_NAO_CONFEREM = 'Os dados informados não conferem';

autenticacaoRouter.post('/login', async (req, res) => {
  try {
    const { cpf, senha } = req.body as { cpf?: string; senha?: string };

    if (!cpf || typeof cpf !== 'string' || !cpf.trim()) {
      return res.status(400).json({ error: 'CPF é obrigatório' });
    }

    if (!senha || typeof senha !== 'string' || !senha.trim()) {
      return res.status(400).json({ error: 'Senha é obrigatória' });
    }

    const participante = await prisma.participante.findUnique({
      where: { cpf: cpf.replace(/\D/g, '') },
      include: { usuario: true },
    });

    if (!participante || !(await verificarSenha(senha, participante.senha))) {
      return res.status(401).json({ error: 'CPF ou senha inválidos' });
    }

    // Senha antiga ainda em texto puro: aproveita o login válido para gravar o hash.
    if (!senhaEstaComHash(participante.senha)) {
      await prisma.participante.update({
        where: { id: participante.id },
        data: { senha: await gerarHashSenha(senha) },
      });
    }

    res.json({
      usuarioId: participante.usuario.id,
      participanteId: participante.id,
      nome: participante.usuario.nome,
      cpf: participante.cpf,
      email: participante.usuario.email,
      tipo: participante.usuario.tipo,
    });
  } catch (error) {
    res
      .status(500)
      .json({ error: error instanceof Error ? error.message : 'Erro desconhecido' });
  }
});

autenticacaoRouter.patch('/senha', async (req, res) => {
  try {
    const { cpf, novaSenha, dataNascimento } = req.body as {
      cpf?: string;
      novaSenha?: string;
      dataNascimento?: unknown;
    };

    if (!cpf || typeof cpf !== 'string' || !cpf.trim()) {
      return res.status(400).json({ error: 'CPF é obrigatório' });
    }

    const dataNascimentoParseada = parseDataNascimento(dataNascimento);
    if (dataNascimentoParseada === undefined) {
      return res.status(400).json({ error: 'Data de nascimento é obrigatória' });
    }
    if (dataNascimentoParseada === null) {
      return res.status(400).json({ error: 'Data de nascimento inválida' });
    }

    if (!novaSenha || typeof novaSenha !== 'string' || !novaSenha.trim()) {
      return res.status(400).json({ error: 'Nova senha é obrigatória' });
    }

    if (!senhaAtendeRegra(novaSenha)) {
      return res.status(400).json({ error: MENSAGEM_REGRA_SENHA });
    }

    const cpfNormalizado = cpf.replace(/\D/g, '');

    const participante = await prisma.participante.findUnique({
      where: { cpf: cpfNormalizado },
    });

    // Mesma resposta se CPF inexistente, sem data cadastrada ou data divergente —
    // evita enumeração de participantes.
    if (
      !participante ||
      !participante.dataNascimento ||
      !mesmasDatasCivis(participante.dataNascimento, dataNascimentoParseada)
    ) {
      return res.status(401).json({ error: MENSAGEM_DADOS_NAO_CONFEREM });
    }

    await prisma.participante.update({
      where: { cpf: cpfNormalizado },
      data: { senha: await gerarHashSenha(novaSenha) },
    });

    res.json({ message: 'Senha atualizada com sucesso' });
  } catch (error) {
    res
      .status(500)
      .json({ error: error instanceof Error ? error.message : 'Erro desconhecido' });
  }
});

function buscarUsuarioWebPorEmail(email: string) {
  return prisma.usuario.findFirst({
    where: { email: { equals: email.trim(), mode: 'insensitive' } },
    include: { pesquisador: true, administrador: true },
  });
}

// Login único da área web: o mesmo formulário atende administradores e
// pesquisadores, e o campo `tipo` da resposta diz para onde o frontend leva.
autenticacaoRouter.post('/web/login', async (req, res) => {
  try {
    const { email, senha } = req.body as { email?: string; senha?: string };

    if (!email || typeof email !== 'string' || !email.trim()) {
      return res.status(400).json({ error: 'Email é obrigatório' });
    }

    if (!senha || typeof senha !== 'string' || !senha.trim()) {
      return res.status(400).json({ error: 'Senha é obrigatória' });
    }

    const usuario = await buscarUsuarioWebPorEmail(email);

    if (usuario?.administrador && (await verificarSenha(senha, usuario.administrador.senha))) {
      // Só o administrador recebe token: é o que libera as rotas de cadastro.
      // Um novo login substitui o token anterior.
      const { token, hash } = gerarTokenSessao();
      await prisma.usuario.update({ where: { id: usuario.id }, data: { token: hash } });

      return res.json({
        tipo: TipoUsuario.ADMIN,
        token,
        usuarioId: usuario.id,
        nome: usuario.nome,
        email: usuario.email,
      });
    }

    const pesquisador = usuario?.pesquisador;
    if (usuario && pesquisador?.senha && (await verificarSenha(senha, pesquisador.senha))) {
      return res.json({
        tipo: TipoUsuario.PESQUISADOR,
        usuarioId: usuario.id,
        pesquisadorId: pesquisador.id,
        nome: usuario.nome,
        email: usuario.email,
      });
    }

    res.status(401).json({ error: 'Email ou senha inválidos' });
  } catch (error) {
    res
      .status(500)
      .json({ error: error instanceof Error ? error.message : 'Erro desconhecido' });
  }
});

// Encerra a sessão da área web invalidando o token no servidor.
autenticacaoRouter.post('/web/logout', async (req, res) => {
  const token = extrairTokenBearer(req.header('authorization'));

  try {
    if (token) {
      await prisma.usuario.updateMany({ where: { token: hashTokenSessao(token) }, data: { token: null } });
    }
    res.status(204).end();
  } catch (error) {
    res
      .status(500)
      .json({ error: error instanceof Error ? error.message : 'Erro desconhecido' });
  }
});

autenticacaoRouter.patch('/pesquisadores/senha', async (req, res) => {
  try {
    const { email, novaSenha } = req.body as { email?: string; novaSenha?: string };

    if (!email || typeof email !== 'string' || !email.trim()) {
      return res.status(400).json({ error: 'Email é obrigatório' });
    }

    if (!novaSenha || typeof novaSenha !== 'string' || !novaSenha.trim()) {
      return res.status(400).json({ error: 'Nova senha é obrigatória' });
    }

    if (!senhaAtendeRegra(novaSenha)) {
      return res.status(400).json({ error: MENSAGEM_REGRA_SENHA });
    }

    const usuario = await buscarUsuarioWebPorEmail(email);

    if (!usuario?.pesquisador) {
      return res.status(404).json({ error: 'Email não encontrado' });
    }

    await prisma.pesquisador.update({
      where: { id: usuario.pesquisador.id },
      data: { senha: await gerarHashSenha(novaSenha) },
    });

    res.json({ message: 'Senha atualizada com sucesso' });
  } catch (error) {
    res
      .status(500)
      .json({ error: error instanceof Error ? error.message : 'Erro desconhecido' });
  }
});
