/**
 * Seed de DEMONSTRAÇÃO do app TecnoAging.
 *
 * Apaga TODOS os dados e recria um cenário completo para apresentar o app e o painel
 * do pesquisador: treinos das 3 fases × 2 níveis, exercícios de força e equilíbrio
 * e 15 participantes, cada um num cenário diferente (veja CENARIOS abaixo).
 *
 * As datas são relativas ao dia em que o seed roda (a "semana atual" é a semana de hoje).
 * Por isso, rode o seed no dia da apresentação ou na véspera. Os cenários que dependem
 * da semana atual (ex.: "2 treinos nesta semana") ficam mais completos de quarta em diante;
 * numa segunda-feira só existe 1 dia na semana para colocar treinos.
 *
 * Pontos, estrelas, medalhas, troféus, fase e nível NÃO são inventados: são calculados
 * pela mesma função do back-end (recalcularGamificacaoParticipante) a partir das sessões.
 *
 * Vídeos: cada exercício tem um vídeo para o avatar feminino e outro para o masculino (o app
 * mostra o do avatar escolhido). Os vídeos reais ficam em prisma/videos-seed/ e são copiados para
 * uploads/videos/; quando só existe um vídeo do exercício, ele é usado nas duas versões. A URL gravada usa PUBLIC_BASE_URL do .env (ex.: http://192.168.0.10:3000,
 * o IP do computador na rede, para o celular conseguir abrir o vídeo); sem ela, localhost:3000.
 *
 * Como rodar (dentro da pasta do back-end):
 *   Banco vazio:        npm run db:seed
 *   Banco com dados:    PowerShell → $env:SEED_LIMPAR="sim"; npm run db:seed
 *                       bash       → SEED_LIMPAR=sim npm run db:seed
 *
 * Logins (senha de todos os participantes: teste123)
 *   App:  CPF de cada participante (listado no fim da execução)
 *   Web:  admin@ufpr.br / admin123   ·   pesquisador@ufpr.br / pesquisa123
 */
import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import { PrismaPg } from '@prisma/adapter-pg';

import {
  FaseTreino,
  GeneroAvatar,
  PrismaClient,
  Sexo,
  StatusSessao,
  TipoUsuario,
} from '../generated/prisma/client';
import {
  indiceConclusaoNivel,
  inicioDaSemana,
  PERCENTUAL_MINIMO_PARA_CONTAR,
  recalcularGamificacaoParticipante,
} from '../src/services/gamificacao';
import { gerarHashSenha } from '../src/utils/senha';
import { calcularDuracaoEstimadaMinutos } from '../src/utils/treino';

const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL });
const prisma = new PrismaClient({ adapter });

const SENHA_PARTICIPANTES = 'teste123';
const AGORA = new Date();
const SEGUNDA_ATUAL = inicioDaSemana(AGORA);
/** 0 = segunda ... 6 = domingo */
const DIA_DA_SEMANA_HOJE = (AGORA.getDay() + 6) % 7;

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------

/** Data local: `semanasAtras` semanas antes da segunda-feira atual, no dia `diaSemana` (0 = seg). */
function dataNaSemana(semanasAtras: number, diaSemana: number, hora: number, minuto = 0): Date {
  const data = new Date(SEGUNDA_ATUAL);
  data.setDate(data.getDate() - semanasAtras * 7 + diaSemana);
  data.setHours(hora, minuto, 0, 0);
  return data;
}

/** Gera um CPF válido (com dígitos verificadores) a partir de 9 dígitos. */
function gerarCpf(base9: string): string {
  const digitos = base9.split('').map(Number);
  const calcular = (lista: number[]) => {
    const soma = lista.reduce((acc, d, i) => acc + d * (lista.length + 1 - i), 0);
    const resto = (soma * 10) % 11;
    return resto === 10 ? 0 : resto;
  };
  const d1 = calcular(digitos);
  const d2 = calcular([...digitos, d1]);
  return `${base9}${d1}${d2}`;
}

function formatarCpf(cpf: string): string {
  return cpf.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
}

/** Data de nascimento que resulta exatamente na idade informada (aniversário ~1 a 9 meses atrás). */
function dataNascimentoComIdade(idade: number, mesesAtras: number): Date {
  const data = new Date(Date.UTC(AGORA.getFullYear() - idade, AGORA.getMonth(), 15));
  data.setUTCMonth(data.getUTCMonth() - mesesAtras);
  return data;
}

// ---------------------------------------------------------------------------
// Plano de cada participante
// ---------------------------------------------------------------------------

/** Uma sessão planejada. pct < 50 = interrompida que não conta (sem OMNI). */
type SessaoPlano = {
  pct?: number; // padrão 100
  omni?: number | null; // padrão: definido pela função omni do participante
  hoje?: boolean; // força a sessão para o dia de hoje (semana atual)
};

/** Semanas da mais antiga para a atual (a última posição é a semana de hoje). */
type SemanaPlano = SessaoPlano[];

type CenarioParticipante = {
  chave: string;
  cenario: string; // descrição para a apresentação
  nome: string;
  sexo: Sexo;
  idade: number;
  avatar: GeneroAvatar | null; // null = primeiro acesso (ainda não escolheu avatar)
  nomeAvatar?: string;
  semanas: SemanaPlano[];
  /** Nota OMNI de cada sessão que conta, pelo índice da sessão no nível e pela fase/nível. */
  omni: (indiceNoNivel: number, fase: FaseTreino, nivel: number) => number;
  /** A última sessão (≥50% interrompida) ainda não mostrou a opção "deseja refazer?". */
  perguntaRefazerPendente?: boolean;
};

const s = (pct = 100, omni?: number | null): SessaoPlano => ({ pct, omni });
/** n semanas iguais com `porSemana` treinos completos. */
const semanasIguais = (n: number, porSemana: number): SemanaPlano[] =>
  Array.from({ length: n }, () => Array.from({ length: porSemana }, () => s()));

const omniLeve = () => 3; // 0–4: conta para a progressão antecipada
const omniVariado = (i: number) => [5, 6, 4, 6, 5, 5][i % 6]; // moderado (5–6), sem sequência de leves
/** Adaptação ao treino: começa em 6 e cai 1 ponto a cada 4 sessões, até 3 (gráfico de PSE descendo). */
const omniAdaptacao = (i: number) => Math.max(3, 6 - Math.floor(i / 4));

const CENARIOS: CenarioParticipante[] = [
  {
    chave: 'maria',
    cenario: 'Iniciante N1 recém-chegada: 1 treino nesta semana e poucos pontos (aparece abaixo do top 5 no ranking)',
    nome: 'Maria Aparecida Souza',
    sexo: Sexo.FEMININO,
    idade: 67,
    avatar: GeneroAvatar.FEMININO,
    nomeAvatar: 'Cida',
    semanas: [[s()], [s()], [s()]],
    omni: (i) => [7, 6, 7][i % 3], // recém-chegada achando o treino difícil (alerta vigoroso)
  },
  {
    chave: 'joao',
    cenario: 'Iniciante N1: 2 treinos nesta semana ("mais 1 treino: +50 e medalha") e semana anterior completa (sequência para a estrela)',
    nome: 'João Batista Pereira',
    sexo: Sexo.MASCULINO,
    idade: 72,
    avatar: GeneroAvatar.MASCULINO,
    nomeAvatar: 'Seu João',
    semanas: [[s(), s(), s()], [s(), s()], [s(), s(), s()], [s(), s()]],
    omni: omniAdaptacao,
  },
  {
    chave: 'ana',
    cenario: 'Passou para Iniciante N2 pelo TOTAL de treinos (18 em 6 semanas, notas moderadas) e completou a semana atual',
    nome: 'Ana Lúcia Ferreira',
    sexo: Sexo.FEMININO,
    idade: 64,
    avatar: GeneroAvatar.FEMININO,
    nomeAvatar: 'Aninha',
    semanas: [...semanasIguais(6, 3), [s(), s(), s()]],
    omni: omniVariado,
  },
  {
    chave: 'jose',
    cenario: 'Passou para Iniciante N2 pela OMNI (9 treinos seguidos com nota 0–4 em 3 semanas)',
    nome: 'José Carlos Oliveira',
    sexo: Sexo.MASCULINO,
    idade: 70,
    avatar: GeneroAvatar.MASCULINO,
    nomeAvatar: 'Zé',
    semanas: [...semanasIguais(5, 3), [s()]],
    omni: (i, fase, nivel) => (fase === FaseTreino.INICIANTE && nivel === 1 ? 3 : omniVariado(i)),
  },
  {
    chave: 'teresinha',
    cenario: 'Intermediário N1: subiu os dois níveis de Iniciante pela OMNI e entrou no Intermediário há ~2 semanas (aparece na progressão de fase do painel)',
    nome: 'Teresinha Ramos',
    sexo: Sexo.FEMININO,
    idade: 76,
    avatar: GeneroAvatar.FEMININO,
    nomeAvatar: 'Teca',
    semanas: [...semanasIguais(7, 3), [s(), s(), s()], [s(), s()]],
    omni: (i, fase) => (fase === FaseTreino.INICIANTE ? 2 : omniVariado(i)),
  },
  {
    chave: 'carlos',
    cenario: 'Intermediário N2: Intermediário N1 concluído pelo total de 24 treinos; algumas semanas com 2 treinos',
    nome: 'Carlos Alberto Lima',
    sexo: Sexo.MASCULINO,
    idade: 68,
    avatar: GeneroAvatar.MASCULINO,
    nomeAvatar: 'Carlão',
    semanas: [
      ...semanasIguais(7, 3), // Iniciante pela OMNI (9 + 12)
      ...semanasIguais(4, 3),
      [s(), s()],
      ...semanasIguais(4, 3),
      [s(), s()],
      ...semanasIguais(2, 3), // fecha os 24 do Intermediário N1
      [s(), s(), s()],
      [s()],
    ],
    omni: (i, fase) => (fase === FaseTreino.INICIANTE ? 3 : omniVariado(i)),
  },
  {
    chave: 'lucia',
    cenario: 'Avançado N1: progrediu pela OMNI em todos os níveis anteriores (esforço caindo ao longo do tempo)',
    nome: 'Lúcia Helena Costa',
    sexo: Sexo.FEMININO,
    idade: 81,
    avatar: GeneroAvatar.FEMININO,
    nomeAvatar: 'Lu',
    semanas: [...semanasIguais(17, 3), [s(), s()]],
    // notas leves (0–4) caindo de 4 para 2 ao longo de cada nível; no Avançado, moderadas
    omni: (i, fase) => (fase === FaseTreino.AVANCADO ? omniVariado(i) : Math.max(2, 4 - Math.floor(i / 4))),
  },
  {
    chave: 'sebastiao',
    cenario: 'PROGRAMA CONCLUÍDO: terminou o Avançado N2 (último nível vai até o fim das semanas, sem OMNI)',
    nome: 'Sebastião Nunes',
    sexo: Sexo.MASCULINO,
    idade: 74,
    avatar: GeneroAvatar.MASCULINO,
    nomeAvatar: 'Tião',
    semanas: [...semanasIguais(27, 3), []],
    omni: () => 3,
  },
  {
    chave: 'benedito',
    cenario: 'INATIVO: treinou 4 semanas e parou há 7 semanas (fora do período do painel; mensagem de "sem treino")',
    nome: 'Benedito Alves',
    sexo: Sexo.MASCULINO,
    idade: 79,
    avatar: GeneroAvatar.MASCULINO,
    nomeAvatar: 'Bené',
    semanas: [[s(), s(), s()], [s(), s()], [s(), s()], [s()], ...Array.from({ length: 7 }, () => [])],
    omni: omniVariado,
  },
  {
    chave: 'rita',
    cenario: 'Interrompeu o último treino com 30% (não conta): sem card opcional de refazer — refazer é obrigatório (treino ativo não avança)',
    nome: 'Rita de Cássia Mendes',
    sexo: Sexo.FEMININO,
    idade: 66,
    avatar: GeneroAvatar.FEMININO,
    nomeAvatar: 'Ritinha',
    semanas: [[s(), s(), s()], [s(), s()], [s(), s(30)]],
    omni: omniAdaptacao,
  },
  {
    chave: 'raimundo',
    cenario: 'Último treino interrompido com 75% (conta): ao entrar, aparece a opção opcional "deseja refazer?"',
    nome: 'Raimundo Santos',
    sexo: Sexo.MASCULINO,
    idade: 71,
    avatar: GeneroAvatar.MASCULINO,
    nomeAvatar: 'Mundinho',
    semanas: [
      [s(), s(70), s()],
      [s(60), s(), s(85)],
      [s(), s(55), s(20)], // 20% não conta
      [s(75)],
    ],
    omni: omniAdaptacao,
    perguntaRefazerPendente: true,
  },
  {
    chave: 'helena',
    cenario: 'JÁ TREINOU HOJE: a tela de treino mostra "você já completou o treino de hoje"',
    nome: 'Helena Martins',
    sexo: Sexo.FEMININO,
    idade: 63,
    avatar: GeneroAvatar.FEMININO,
    nomeAvatar: 'Lena',
    semanas: [[s(), s(), s()], [s(), s(), s()], [{ pct: 100, hoje: true }]],
    omni: omniAdaptacao,
  },
  {
    chave: 'cecilia',
    cenario: 'Esforço VIGOROSO (notas 7–9): aparece no alerta de esforço do painel junto com a Maria; faixa etária 80+',
    nome: 'Cecília Rocha',
    sexo: Sexo.FEMININO,
    idade: 85,
    avatar: GeneroAvatar.FEMININO,
    nomeAvatar: 'Ceci',
    semanas: [[s(), s()], [s(), s()], [s(), s()], [s()]],
    omni: (i) => [8, 9, 7, 8, 7, 9][i % 6],
  },
  {
    chave: 'geraldo',
    cenario: 'Treina de forma irregular (1 ou 2 treinos por semana, sem treino na semana atual); faixa etária 75–79',
    nome: 'Geraldo Barbosa',
    sexo: Sexo.MASCULINO,
    idade: 77,
    avatar: GeneroAvatar.MASCULINO,
    nomeAvatar: 'Geraldão',
    semanas: [[s()], [s(), s()], []],
    omni: omniAdaptacao,
  },
  {
    chave: 'antonio',
    cenario: 'PRIMEIRO ACESSO: sem avatar e sem treinos (após o login vai para a escolha do avatar)',
    nome: 'Antônio Silva',
    sexo: Sexo.MASCULINO,
    idade: 69,
    avatar: null,
    semanas: [],
    omni: omniVariado,
  },
];

// ---------------------------------------------------------------------------
// Dados fixos: usuários web, exercícios e treinos
// ---------------------------------------------------------------------------

/**
 * Vídeos reais de teste: ficam em prisma/videos-seed/ e são copiados para uploads/videos/
 * (a mesma pasta usada pelo cadastro de exercícios do site). Se um arquivo não existir,
 * o exercício usa um vídeo de exemplo e o seed avisa no final.
 */
const PASTA_VIDEOS_SEED = path.resolve(__dirname, 'videos-seed');
const PASTA_UPLOADS_VIDEOS = path.resolve(__dirname, '..', 'uploads', 'videos');
const VIDEO_EXEMPLO = 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4';

/** Mesmo formato de URL do upload pelo site (src/uploads.ts → montarUrlVideo). */
function urlVideo(nomeArquivo: string): string {
  const base = process.env.PUBLIC_BASE_URL ?? `http://localhost:${process.env.PORT ?? 3000}`;
  return `${base.replace(/\/$/, '')}/uploads/videos/${nomeArquivo}`;
}

/** Copia um vídeo de prisma/videos-seed/ para uploads/videos/ e devolve a URL (ou o vídeo de exemplo). */
function copiarVideoSeed(arquivo: string, nomeExercicio: string, avisos: string[]): string {
  const origem = path.join(PASTA_VIDEOS_SEED, arquivo);
  if (!fs.existsSync(origem)) {
    avisos.push(`Vídeo não encontrado: prisma/videos-seed/${arquivo} (o exercício "${nomeExercicio}" ficou com vídeo de exemplo).`);
    return VIDEO_EXEMPLO;
  }
  const nomeDestino = `seed-${arquivo}`;
  fs.copyFileSync(origem, path.join(PASTA_UPLOADS_VIDEOS, nomeDestino));
  return urlVideo(nomeDestino);
}

type ExercicioSeed = {
  nome: string;
  categoria: 'Aquecimento' | 'Força' | 'Coordenação' | 'Equilíbrio';
  instrucao: string[];
  /** Arquivo em prisma/videos-seed/: um só (usado nas duas versões) ou um por avatar. */
  video?: string | { feminino: string; masculino: string };
};

// Instruções dos exercícios com vídeo real: provisórias, para a pesquisadora revisar.
const EXERCICIOS: Record<string, ExercicioSeed> = {
  alongamentoLateral: {
    nome: 'Alongamento lateral dinâmico',
    categoria: 'Aquecimento',
    video: 'aquec_fem_alongamento_lateral_dinamico.mp4',
    instrucao: ['Fique em pé com os pés afastados na largura do quadril.', 'Leve um braço por cima da cabeça, inclinando o tronco para o lado oposto.', 'Volte ao centro e repita para o outro lado, sem pressa.'],
  },
  alternandoBracos: {
    nome: 'Elevação alternada dos braços',
    categoria: 'Aquecimento',
    video: 'aquec_alternando_bracos.mp4',
    instrucao: ['Fique em pé, com o corpo reto.', 'Eleve um braço à frente até a altura do ombro e desça.', 'Alterne os braços em ritmo constante.'],
  },
  agachamento: {
    nome: 'Agachamento',
    categoria: 'Força',
    video: 'forca_agachamento.mp4',
    instrucao: ['Fique em pé com os pés afastados na largura dos ombros.', 'Desça o quadril para trás, como se fosse sentar em uma cadeira.', 'Suba empurrando o chão com os pés, mantendo a coluna reta.'],
  },
  marcha: {
    nome: 'Marcha estacionária',
    categoria: 'Coordenação',
    video: { feminino: 'coord_fem_marcha_estacionaria.mp4', masculino: 'coord_masc_marcha_estacionaria.mp4' },
    instrucao: ['Fique em pé, com apoio próximo se precisar.', 'Eleve os joelhos alternadamente, como se marchasse no lugar.', 'Movimente os braços junto, no ritmo das pernas.'],
  },
  hopserlauf: {
    nome: 'Hopserlauf estacionário',
    categoria: 'Coordenação',
    video: 'coord_hopserlauf_estacionario.mp4',
    instrucao: ['Fique em pé no lugar.', 'Eleve um joelho com um pequeno impulso no pé de apoio, alternando as pernas.', 'Faça o movimento leve e ritmado; sem saltar, se preferir.'],
  },
  // Sem vídeo real (usam vídeo de exemplo)
  flexaoParede: {
    nome: 'Flexão de braço na parede',
    categoria: 'Força',
    instrucao: ['Fique de frente para a parede, a um braço de distância.', 'Apoie as mãos na altura dos ombros.', 'Dobre os cotovelos aproximando o peito da parede e volte.'],
  },
  remadaElastico: {
    nome: 'Remada com elástico',
    categoria: 'Força',
    instrucao: ['Prenda o elástico em um ponto firme à sua frente.', 'Puxe as pontas em direção ao abdômen, juntando as escápulas.', 'Volte controlando o movimento.'],
  },
  elevacaoLateral: {
    nome: 'Elevação lateral com garrafas',
    categoria: 'Força',
    instrucao: ['Segure uma garrafa de água em cada mão.', 'Eleve os braços pelas laterais até a altura dos ombros.', 'Desça devagar.'],
  },
  panturrilha: {
    nome: 'Elevação de panturrilha',
    categoria: 'Força',
    instrucao: ['Fique em pé, apoiado no encosto de uma cadeira.', 'Suba na ponta dos pés.', 'Desça devagar até apoiar os calcanhares.'],
  },
  apoioUmaPerna: {
    nome: 'Apoio em uma perna',
    categoria: 'Equilíbrio',
    instrucao: ['Fique ao lado de uma cadeira, segurando o encosto.', 'Levante um pé do chão e mantenha a posição.', 'Troque de perna.'],
  },
  calcanharPonta: {
    nome: 'Caminhada calcanhar-ponta',
    categoria: 'Equilíbrio',
    instrucao: ['Caminhe em linha reta encostando o calcanhar na ponta do outro pé.', 'Olhe para frente.', 'Use a parede como apoio se precisar.'],
  },
  transferenciaPeso: {
    nome: 'Transferência de peso lateral',
    categoria: 'Equilíbrio',
    instrucao: ['Fique com os pés afastados na largura do quadril.', 'Passe o peso do corpo para uma perna e depois para a outra.', 'Faça o movimento devagar.'],
  },
};

type ChaveExercicio = keyof typeof EXERCICIOS;

/**
 * Exercícios de cada treino, na ordem: aquecimento, força/coordenação e equilíbrio.
 * Cada nível tem 3 treinos (A, B e C) com ordem 1, 2 e 3: é a sequência em que
 * o app alterna os treinos do participante dentro do nível (cicla ao concluir o último).
 */
const COMPOSICAO_TREINOS: Record<string, ChaveExercicio[][]> = {
  'INICIANTE:1': [
    ['alongamentoLateral', 'alternandoBracos', 'agachamento', 'marcha', 'hopserlauf', 'apoioUmaPerna'],
    ['alternandoBracos', 'alongamentoLateral', 'flexaoParede', 'marcha', 'panturrilha', 'calcanharPonta'],
    ['alongamentoLateral', 'alternandoBracos', 'elevacaoLateral', 'hopserlauf', 'agachamento', 'transferenciaPeso'],
  ],
  'INICIANTE:2': [
    ['alternandoBracos', 'alongamentoLateral', 'agachamento', 'marcha', 'flexaoParede', 'calcanharPonta'],
    ['alongamentoLateral', 'alternandoBracos', 'remadaElastico', 'marcha', 'panturrilha', 'apoioUmaPerna'],
    ['alternandoBracos', 'alongamentoLateral', 'elevacaoLateral', 'hopserlauf', 'agachamento', 'transferenciaPeso'],
  ],
  'INTERMEDIARIO:1': [
    ['alongamentoLateral', 'alternandoBracos', 'agachamento', 'hopserlauf', 'remadaElastico', 'apoioUmaPerna'],
    ['alternandoBracos', 'alongamentoLateral', 'flexaoParede', 'marcha', 'elevacaoLateral', 'calcanharPonta'],
    ['alongamentoLateral', 'alternandoBracos', 'panturrilha', 'marcha', 'agachamento', 'transferenciaPeso'],
  ],
  'INTERMEDIARIO:2': [
    ['alternandoBracos', 'alongamentoLateral', 'elevacaoLateral', 'marcha', 'agachamento', 'transferenciaPeso'],
    ['alongamentoLateral', 'alternandoBracos', 'remadaElastico', 'hopserlauf', 'flexaoParede', 'apoioUmaPerna'],
    ['alternandoBracos', 'alongamentoLateral', 'agachamento', 'marcha', 'panturrilha', 'calcanharPonta'],
  ],
  'AVANCADO:1': [
    ['alongamentoLateral', 'alternandoBracos', 'agachamento', 'hopserlauf', 'panturrilha', 'calcanharPonta'],
    ['alternandoBracos', 'alongamentoLateral', 'remadaElastico', 'marcha', 'elevacaoLateral', 'apoioUmaPerna'],
    ['alongamentoLateral', 'alternandoBracos', 'flexaoParede', 'marcha', 'agachamento', 'transferenciaPeso'],
  ],
  'AVANCADO:2': [
    ['alternandoBracos', 'alongamentoLateral', 'remadaElastico', 'marcha', 'agachamento', 'apoioUmaPerna'],
    ['alongamentoLateral', 'alternandoBracos', 'elevacaoLateral', 'hopserlauf', 'panturrilha', 'calcanharPonta'],
    ['alternandoBracos', 'alongamentoLateral', 'flexaoParede', 'marcha', 'agachamento', 'transferenciaPeso'],
  ],
};

const NOMES_TREINO = ['A', 'B', 'C'];

/**
 * TREINOS CURTOS PARA TESTE: 1 série por exercício, sem descanso entre séries e 10 s entre
 * exercícios e tempo de série de 20 s → ~170 s (≈ 3 min). Para voltar ao tempo real (32–40 min),
 * use séries 3–4, descansos de 60–90 s e tempo de série de 30–40 s.
 */
const NIVEIS: { fase: FaseTreino; nivel: number; semanas: number; series: number; descanso: number; transicao: number; tempoSerie: number }[] = [
  { fase: FaseTreino.INICIANTE, nivel: 1, semanas: 6, series: 1, descanso: 0, transicao: 10, tempoSerie: 20 },
  { fase: FaseTreino.INICIANTE, nivel: 2, semanas: 8, series: 1, descanso: 0, transicao: 10, tempoSerie: 20 },
  { fase: FaseTreino.INTERMEDIARIO, nivel: 1, semanas: 8, series: 1, descanso: 0, transicao: 10, tempoSerie: 20 },
  { fase: FaseTreino.INTERMEDIARIO, nivel: 2, semanas: 8, series: 1, descanso: 0, transicao: 10, tempoSerie: 20 },
  { fase: FaseTreino.AVANCADO, nivel: 1, semanas: 8, series: 1, descanso: 0, transicao: 10, tempoSerie: 20 },
  { fase: FaseTreino.AVANCADO, nivel: 2, semanas: 8, series: 1, descanso: 0, transicao: 10, tempoSerie: 20 },
];

const LABEL_FASE: Record<FaseTreino, string> = {
  [FaseTreino.INICIANTE]: 'Iniciante',
  [FaseTreino.INTERMEDIARIO]: 'Intermediário',
  [FaseTreino.AVANCADO]: 'Avançado',
};

// ---------------------------------------------------------------------------
// Execução
// ---------------------------------------------------------------------------

async function limparBanco() {
  const existentes = await prisma.participante.count();
  if (existentes > 0 && process.env.SEED_LIMPAR !== 'sim') {
    throw new Error(
      `O banco já tem ${existentes} participante(s). Este seed APAGA todos os dados.\n` +
        'Para confirmar, rode com SEED_LIMPAR=sim (PowerShell: $env:SEED_LIMPAR="sim"; npm run db:seed).',
    );
  }

  await prisma.$executeRawUnsafe(`
    TRUNCATE TABLE
      sessao_exercicio, sessao_treino, perfil_gamificado, participante,
      treino_exercicio, treino, exercicio, categoria,
      pesquisador, administrador, usuario
    RESTART IDENTITY CASCADE
  `);
}

async function criarUsuariosWeb() {
  await prisma.usuario.create({
    data: {
      nome: 'Administrador',
      email: 'admin@ufpr.br',
      tipo: TipoUsuario.ADMIN,
      administrador: { create: { senha: await gerarHashSenha('admin123') } },
    },
  });

  const usuario = await prisma.usuario.create({
    data: {
      nome: 'Pesquisadora Responsável',
      email: 'pesquisador@ufpr.br',
      tipo: TipoUsuario.PESQUISADOR,
      pesquisador: { create: { senha: await gerarHashSenha('pesquisa123') } },
    },
    include: { pesquisador: true },
  });

  return usuario.pesquisador!.id;
}

type TreinoCriado = { id: number; duracaoMin: number; exercicioIds: number[]; series: number };
type TreinosPorNivel = Map<string, { quantidadeSemanas: number; lista: TreinoCriado[] }>;

async function criarTreinos(pesquisadorId: number, avisos: string[]) {
  fs.mkdirSync(PASTA_UPLOADS_VIDEOS, { recursive: true });

  const categorias = new Map<string, number>();
  for (const nome of ['Aquecimento', 'Força', 'Coordenação', 'Equilíbrio']) {
    const categoria = await prisma.categoria.create({ data: { nome } });
    categorias.set(nome, categoria.id);
  }

  const idsExercicios = new Map<ChaveExercicio, number>();
  for (const [chave, exercicio] of Object.entries(EXERCICIOS) as [ChaveExercicio, ExercicioSeed][]) {
    const arquivos =
      typeof exercicio.video === 'string'
        ? { feminino: exercicio.video, masculino: exercicio.video }
        : exercicio.video;
    const videoUrlFeminino = arquivos ? copiarVideoSeed(arquivos.feminino, exercicio.nome, avisos) : VIDEO_EXEMPLO;
    const videoUrlMasculino = arquivos ? copiarVideoSeed(arquivos.masculino, exercicio.nome, avisos) : VIDEO_EXEMPLO;

    const criado = await prisma.exercicio.create({
      data: {
        pesquisadorId,
        categoriaId: categorias.get(exercicio.categoria)!,
        nome: exercicio.nome,
        instrucao: exercicio.instrucao,
        videoUrlFeminino,
        videoUrlMasculino,
        ativo: true,
      },
    });
    idsExercicios.set(chave, criado.id);
  }

  const treinos: TreinosPorNivel = new Map();

  for (const config of NIVEIS) {
    const chaveNivel = `${config.fase}:${config.nivel}`;
    const lista: TreinoCriado[] = [];

    for (const [posicao, composicao] of COMPOSICAO_TREINOS[chaveNivel].entries()) {
      const itens = composicao.map((chave, ordem) => ({
        exercicioId: idsExercicios.get(chave)!,
        ordem: ordem + 1,
        series: config.series,
        descansoSegundos: config.descanso,
        descansoTransicaoSegundos: config.transicao,
        tempoSerieSegundos: config.tempoSerie,
        velocidadeExecucao: 1,
      }));

      const duracao = calcularDuracaoEstimadaMinutos(itens);
      // ordem 1,2,3 = A→B→C; o app cicla após sessões válidas (≥50%).
      const treino = await prisma.treino.create({
        data: {
          nome: `${LABEL_FASE[config.fase]} – Nível ${config.nivel} · Treino ${NOMES_TREINO[posicao]}`,
          instrucao: 'Cadeira firme, garrafas de água (ou halteres leves) e elástico',
          fase: config.fase,
          nivel: config.nivel,
          ordem: posicao + 1,
          quantidadeSemanas: config.semanas,
          duracaoEstimadaMinutos: duracao,
          ativo: true,
          exercicios: { create: itens },
        },
      });

      lista.push({ id: treino.id, duracaoMin: duracao, exercicioIds: itens.map((item) => item.exercicioId), series: config.series });
    }

    treinos.set(chaveNivel, { quantidadeSemanas: config.semanas, lista });
  }

  return treinos;
}

const ORDEM_NIVEIS = NIVEIS.map((n) => ({ fase: n.fase, nivel: n.nivel }));

type SessaoGerada = {
  dataInicio: Date;
  pct: number;
  omni: number | null;
  fase: FaseTreino;
  nivel: number;
};

/**
 * Distribui as sessões planejadas nos dias e escolhe o treino de cada uma seguindo a
 * progressão real (indiceConclusaoNivel do back-end): quando um nível termina, as
 * sessões seguintes usam o treino do próximo nível.
 */
function gerarSessoes(
  cenario: CenarioParticipante,
  treinos: Map<string, { quantidadeSemanas: number }>,
): { sessoes: SessaoGerada[]; avisos: string[] } {
  const avisos: string[] = [];
  const sessoes: SessaoGerada[] = [];
  let indiceNivel = 0;
  let sessoesDoNivel: { dataInicio: Date; esforcoOmni: number | null; treino: { fase: FaseTreino; nivel: number; quantidadeSemanas: number } }[] = [];
  let programaConcluido = false;

  const totalSemanas = cenario.semanas.length;
  cenario.semanas.forEach((semana, posicao) => {
    const semanasAtras = totalSemanas - 1 - posicao;
    const ehSemanaAtual = semanasAtras === 0;

    // Dias para treinos que contam: seg, qua, sex. Interrompidos < 50% vão para ter/qui.
    const diasQueContam = [0, 2, 4];
    const diasExtras = [1, 3, 5];
    const diasDisponiveis = (dias: number[]) =>
      ehSemanaAtual ? dias.filter((d) => d < DIA_DA_SEMANA_HOJE) : dias;

    const livresContam = diasDisponiveis(diasQueContam);
    const livresExtras = diasDisponiveis(diasExtras);

    for (const plano of semana) {
      if (programaConcluido) break;
      const pct = plano.pct ?? 100;
      const conta = pct >= PERCENTUAL_MINIMO_PARA_CONTAR;

      let dia: number | undefined;
      if (plano.hoje) {
        dia = DIA_DA_SEMANA_HOJE;
      } else {
        dia = (conta ? livresContam : livresExtras).shift() ?? (conta ? livresExtras : livresContam).shift();
      }
      if (dia === undefined) {
        avisos.push(`${cenario.nome}: sem dia livre nesta semana para uma sessão (rode o seed mais para o fim da semana).`);
        continue;
      }

      const { fase, nivel } = ORDEM_NIVEIS[indiceNivel];
      const quantidadeSemanas = treinos.get(`${fase}:${nivel}`)!.quantidadeSemanas;
      const omni = conta ? (plano.omni !== undefined ? plano.omni : cenario.omni(sessoesDoNivel.length, fase, nivel)) : null;
      const dataInicio = dataNaSemana(semanasAtras, dia, plano.hoje ? Math.min(AGORA.getHours(), 9) : 9, 0);

      sessoes.push({ dataInicio, pct, omni, fase, nivel });

      if (!conta) continue;
      sessoesDoNivel.push({ dataInicio, esforcoOmni: omni, treino: { fase, nivel, quantidadeSemanas } });

      if (indiceConclusaoNivel(sessoesDoNivel) !== null) {
        if (indiceNivel === ORDEM_NIVEIS.length - 1) {
          programaConcluido = true;
        } else {
          indiceNivel += 1;
          sessoesDoNivel = [];
        }
      }
    }
  });

  return { sessoes, avisos };
}

async function criarParticipantes(treinos: TreinosPorNivel) {
  const senhaHash = await gerarHashSenha(SENHA_PARTICIPANTES);
  const resumo: { cpf: string; nome: string; cenario: string; fase: string; pontos: number }[] = [];
  const avisos: string[] = [];

  for (const [index, cenario] of CENARIOS.entries()) {
    const cpf = gerarCpf(String(123456700 + index * 7).padStart(9, '0'));
    const { sessoes, avisos: avisosCenario } = gerarSessoes(cenario, treinos);
    // Em ordem cronológica: é assim que o app decide qual treino vem depois.
    sessoes.sort((a, b) => a.dataInicio.getTime() - b.dataInicio.getTime());
    avisos.push(...avisosCenario);

    const primeiraSessao = sessoes[0]?.dataInicio ?? AGORA;
    const dataAdesao = new Date(primeiraSessao);
    dataAdesao.setDate(dataAdesao.getDate() - 2);

    const usuario = await prisma.usuario.create({
      data: {
        nome: cenario.nome,
        email: `${cenario.chave}@teste.tecnoaging.br`,
        tipo: TipoUsuario.PARTICIPANTE,
        participante: {
          create: {
            cpf,
            senha: senhaHash,
            dataAdesao,
            sexo: cenario.sexo,
            dataNascimento: dataNascimentoComIdade(cenario.idade, 1 + (index % 9)),
            ...(cenario.avatar
              ? { perfil: { create: { avatarGenero: cenario.avatar, nomeAvatar: nomeAvatarObrigatorio(cenario) } } }
              : {}),
          },
        },
      },
      include: { participante: true },
    });
    const participanteId = usuario.participante!.id;

    // Mesma regra do app (services/treinoAtivo): sessão que conta avança A → B → C → A…;
    // sessão < 50% não conta e a próxima repete o mesmo treino.
    const proximoNoNivel = new Map<string, number>();

    for (const [indiceSessao, sessao] of sessoes.entries()) {
      const chaveNivel = `${sessao.fase}:${sessao.nivel}`;
      const listaDoNivel = treinos.get(chaveNivel)!.lista;
      const posicaoTreino = proximoNoNivel.get(chaveNivel) ?? 0;
      const treino = listaDoNivel[posicaoTreino];
      if (sessao.pct >= PERCENTUAL_MINIMO_PARA_CONTAR) {
        proximoNoNivel.set(chaveNivel, (posicaoTreino + 1) % listaDoNivel.length);
      }
      const tempo = Math.round(treino.duracaoMin * 60 * (sessao.pct / 100));
      const ultima = indiceSessao === sessoes.length - 1;
      const exerciciosFeitos = Math.round(treino.exercicioIds.length * (sessao.pct / 100));

      await prisma.sessaoTreino.create({
        data: {
          participanteId,
          treinoId: treino.id,
          dataInicio: sessao.dataInicio,
          dataFim: new Date(sessao.dataInicio.getTime() + tempo * 1000),
          tempoRealizadoSegundos: tempo,
          percentualConcluido: sessao.pct,
          status: sessao.pct >= 100 ? StatusSessao.CONCLUIDA : StatusSessao.INTERROMPIDA,
          esforcoOmni: sessao.omni,
          // Opção "refazer" só para ≥50% interrompido; <50% não tem card opcional.
          // desejaRefazer null = pendente (mantém o treino); false = já recusou (avança).
          perguntaRefazerExibida:
            sessao.pct >= PERCENTUAL_MINIMO_PARA_CONTAR && sessao.pct < 100
              ? !(ultima && cenario.perguntaRefazerPendente)
              : true,
          desejaRefazer:
            sessao.pct >= PERCENTUAL_MINIMO_PARA_CONTAR &&
            sessao.pct < 100 &&
            ultima &&
            cenario.perguntaRefazerPendente
              ? null
              : sessao.pct >= PERCENTUAL_MINIMO_PARA_CONTAR && sessao.pct < 100
                ? false
                : null,
          exercicios: {
            create: treino.exercicioIds.map((exercicioId, i) => ({
              exercicioId,
              seriesConcluidas: i < exerciciosFeitos ? treino.series : 0,
              concluido: i < exerciciosFeitos,
            })),
          },
        },
      });
    }

    let fase = '— (primeiro acesso)';
    let pontos = 0;
    if (cenario.avatar) {
      // Mesma função que o back-end usa após cada feedback: pontos, prêmios, fase e nível reais.
      const perfil = await recalcularGamificacaoParticipante(prisma, participanteId);
      fase = `${LABEL_FASE[perfil.faseAtual]} N${perfil.nivelAtual}`;
      pontos = perfil.pontos;
    }

    resumo.push({ cpf: formatarCpf(cpf), nome: cenario.nome, cenario: cenario.cenario, fase, pontos });
  }

  return { resumo, avisos };
}

function nomeAvatarObrigatorio(cenario: { nome: string; nomeAvatar?: string }): string {
  if (!cenario.nomeAvatar?.trim()) {
    throw new Error(`Cenário "${cenario.nome}" tem avatar mas não tem nome de avatar.`);
  }
  return cenario.nomeAvatar.trim();
}

async function main() {
  console.log('Seed de demonstração TecnoAging — apagando dados e recriando...');
  await limparBanco();

  const pesquisadorId = await criarUsuariosWeb();
  const avisosVideos: string[] = [];
  const treinos = await criarTreinos(pesquisadorId, avisosVideos);
  const { resumo, avisos: avisosSessoes } = await criarParticipantes(treinos);
  const avisos = [...avisosVideos, ...avisosSessoes];

  console.log('\nParticipantes (senha de todos: %s)\n', SENHA_PARTICIPANTES);
  console.table(resumo.map((r) => ({ CPF: r.cpf, Nome: r.nome, 'Fase/nível': r.fase, Pontos: r.pontos })));
  console.log('\nCenários:');
  for (const r of resumo) {
    console.log(`  • ${r.nome} (${r.cpf}): ${r.cenario}`);
  }
  console.log('\nWeb: admin@ufpr.br / admin123  ·  pesquisador@ufpr.br / pesquisa123');

  if (avisos.length > 0) {
    console.log('\nAvisos:');
    for (const aviso of avisos) console.log(`  ! ${aviso}`);
  }
  console.log('\nSeed concluído.');
}

main()
  .catch((erro) => {
    console.error('Erro durante o seed:', erro instanceof Error ? erro.message : erro);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
