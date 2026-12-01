# Meraki — API

API REST do Meraki, plataforma de acompanhamento remoto de exercícios físicos para a terceira idade. Atende o [aplicativo do participante](https://github.com/lifesystemsufpr/exercicios-app-frontend) e a [área web](https://github.com/lifesystemsufpr/pesquisador-web-frontend).

**Endereço publicado:** https://meraki.lifesystems.dev/api. O mesmo domínio serve a área web na raiz (`/`). Verificação de saúde: `GET /api/health` e `GET /api/health/ready`.

**Stack:** Node.js 24, TypeScript, Express, Prisma 7 e PostgreSQL 15.

## Como subir

| Ambiente | Como |
| --- | --- |
| Infra (dev e prod) | Push em `develop` publica o ambiente de desenvolvimento. Push em `main` publica o de produção. Detalhes no [guia de implantação](https://github.com/lifesystemsufpr/lifesystems-infra/blob/main/docs/exercicios-pesquisador.md). |
| Máquina local | Passos abaixo. |

### Máquina local

Requisitos: Node.js 24 (`.nvmrc`), npm e Docker. O `docker compose` sobe apenas o PostgreSQL, na porta 5433.

```bash
docker compose up -d
cp .env.example .env
npm ci
npm run prisma:generate
npx prisma migrate dev
npm run dev
```

No `.env`, use a senha do Compose: `DATABASE_URL=postgresql://postgres:rootpassword@localhost:5433/meraki`.

A API responde em `http://localhost:3000`. `GET /health` verifica o processo e `GET /health/ready` verifica também o banco.

### Variáveis de ambiente

| Variável | Função |
| --- | --- |
| `DATABASE_URL` | Conexão com o PostgreSQL |
| `PORT` | Porta da API (padrão 3000) |
| `PUBLIC_BASE_URL` | Base das URLs de vídeo gravadas. No celular físico, use o IP da máquina |
| `FRONTEND_URL_PRODUCAO` | Origem extra liberada no CORS. `localhost:5173` e `localhost:8081` já estão liberadas |
| `TZ` | Mantenha `America/Sao_Paulo`: dia e semana de treino seguem esse fuso |

### Scripts

| Script | Função |
| --- | --- |
| `npm run dev` | API com recarga automática |
| `npm run build` | Gera o client do Prisma e compila para `dist/` |
| `npm run typecheck` | Checa os tipos |
| `npm run migrate:deploy` | Aplica as migrations existentes |
| `npm run db:seed` | Carrega os dados de demonstração |

## Dados de demonstração

```bash
SEED_LIMPAR=sim npm run db:seed
```

**O seed apaga todos os dados do banco.** Sem `SEED_LIMPAR=sim`, ele recusa rodar em banco com participantes.

| Perfil | Login | Senha |
| --- | --- | --- |
| Administrador | `admin@ufpr.br` | `admin123` |
| Pesquisador | `pesquisador@ufpr.br` | `pesquisa123` |
| Participante | CPF impresso no fim do seed | `teste123` |

## Autenticação

- `POST /login` (participante) devolve os dados da conta, sem token.
- `POST /web/login` atende administrador e pesquisador. Só o administrador recebe token, enviado depois em `Authorization: Bearer <token>`. Não há cookie.
- Rotas marcadas como **Admin** abaixo exigem esse token. As demais não validam sessão.
- Senhas são gravadas com scrypt. Regra: 8 ou mais caracteres, com letra e número.

## Rotas

Erros seguem `{ "error": "mensagem" }`. Categorias usam `{ "codigo", "mensagem" }`.

| Método | Caminho | Função | Acesso |
| --- | --- | --- | --- |
| `POST` | `/login` | Login do participante | — |
| `PATCH` | `/senha` | Redefine senha do participante | — |
| `POST` | `/web/login` | Login da área web | — |
| `POST` | `/web/logout` | Encerra sessão do administrador | — |
| `PATCH` | `/pesquisadores/senha` | Redefine senha do pesquisador | — |
| `GET` | `/participantes` | Lista participantes | Sem token |
| `POST` `PATCH` | `/participantes`, `/participantes/:id` | Cadastra e edita participante | Admin |
| `GET` | `/participantes/:id/perfil` | Perfil, fase e pontos | Sem token |
| `GET` | `/participantes/:id/inicio` | Calendário do mês (`mes`, `ano`) | Sem token |
| `PATCH` | `/participantes/:id/avatar` | Gênero e nome do avatar | Sem token |
| `PATCH` | `/participantes/:id/push-token` | Grava ou remove (`null`) o token Expo | Sem token |
| `GET` | `/treinos/participante/:id/ativo` | Próximo treino do participante | Sem token |
| `GET` | `/treinos/:id/execucao` | Payload de execução | Sem token |
| `POST` | `/sessoes` | Inicia sessão | Sem token |
| `PATCH` | `/sessoes/:id/progresso` | Grava uma série | Sem token |
| `PATCH` | `/sessoes/:id/finalizar` | Encerra a sessão | Sem token |
| `PATCH` | `/sessoes/:id/pergunta-refazer` | Responde se refaz o treino | Sem token |
| `POST` | `/avaliacoes` | Nota OMNI e recálculo de pontos | Sem token |
| `GET` | `/engajamento`, `/engajamento/ranking` | Ranking e progresso | Sem token |
| `GET` `POST` | `/categorias` | Lista (`busca`) e cria | Sem token |
| `PUT` `DELETE` | `/categorias/:id` | Edita e exclui | Sem token |
| `GET` `POST` | `/exercicios` | Lista e cria (`multipart/form-data`) | Sem token |
| `GET` `PATCH` `DELETE` | `/exercicios/:id` | Detalhe, edição e exclusão | Sem token |
| `GET` `POST` | `/treinos` | Lista e cria protocolo | Sem token |
| `GET` `PUT` `DELETE` | `/treinos/:id` | Detalhe, edição e exclusão | Sem token |
| `GET` | `/dashboard` | Indicadores do painel | Sem token |
| `GET` `POST` | `/pesquisadores` | Lista e cria pesquisador | Admin |
| `PATCH` `DELETE` | `/pesquisadores/:id` | Edita e exclui pesquisador | Admin |

- `/dashboard` aceita `periodoDias` (7, 30, 90 ou 365; padrão 30), `sexo` (`todos`, `feminino`, `masculino`) e `faixaEtaria` (`todas`, `60-64`, `65-69`, `70-74`, `75-79`, `80+`).
- Vídeo de exercício: MP4, WebM ou MOV, até 50 MB, servido em `/uploads`.

### Regras de treino

- Sessão válida: `CONCLUIDA`, ou `INTERROMPIDA` com 50% ou mais das séries.
- Limite de uma sessão válida por dia e três por semana. Excedido, `POST /sessoes` responde 409.
- A nota OMNI só é aceita para sessão válida.
- Pontos, prêmios e progressão de fase são recalculados em `POST /avaliacoes`, não em `/finalizar`.

## Implantação

- A imagem executa o JavaScript compilado, sem privilégios de root. O healthcheck usa `GET /health/ready`.
- `/app/uploads` precisa de volume persistente.
- Pull requests rodam o check `quality` (typecheck e build). Pushes em `develop` e `main` publicam a imagem no GHCR e notificam `lifesystems-infra`, que cuida da VPS, dos healthchecks e do rollback.
- Configuração do repositório: segredos `LIFESYSTEMS_APP_ID` e `LIFESYSTEMS_APP_PRIVATE_KEY`, environments `dev` e `prod`, check `quality` obrigatório em PRs para `main`, force-push bloqueado e aprovação no environment `prod`.

Não há testes automatizados: `npm test` é um placeholder.
