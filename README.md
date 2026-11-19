# API de exercícios

## CI/CD

PRs passam pelas validações disponíveis e pelo build. Pushes em `develop`
publicam imagens para desenvolvimento; pushes em `main`, para produção.
O GitHub Actions publica imagens imutáveis no GHCR e notifica `lifesystems-infra`,
que centraliza o acesso à VPS, healthchecks e rollback.

Configure `LIFESYSTEMS_APP_ID` e `LIFESYSTEMS_APP_PRIVATE_KEY` nos repositórios,
os environments `dev`/`prod` e permita o uso dos workflows reutilizáveis da infra.
Exija o check `quality`, revisão e branch atualizada em PRs para `main`, bloqueie
force-push e proteja o environment `prod` com aprovação.

O [guia de implantação](https://github.com/lifesystemsufpr/lifesystems-infra/blob/main/docs/exercicios-pesquisador.md)
descreve variáveis, profiles, domínios e ativação na VPS.

Use Node 24 e `npm ci`. Copie `.env.example` para `.env`, preencha o PostgreSQL,
execute `npm run prisma:generate` e `npm run dev`. Para compilar, execute
`npm run build`; o artefato principal — `dist/src/server.js`.
O Dockerfile executa o JavaScript compilado com usuário sem privilégios,
mantendo Prisma CLI para `npm run migrate:deploy` no deploy central.
`GET /health` verifica o processo; `/health/ready` verifica também o banco.
Os uploads em `/app/uploads` usam volume persistente na infraestrutura.
Não há testes automatizados configurados; `npm test` — um placeholder original.
