# Etapa 1 — especificação para implementação

Estado: implementada e validada localmente em Windows; validação Linux/container pendente
por indisponibilidade de Docker/WSL no computador. CI e smoke do container preparados,
sem execução remota nesta etapa. Consulte os comandos no README.
Referências: [PRD](PRD.md), [arquitetura](ARCHITECTURE.md) e [plano](IMPLEMENTATION.md).

## Resultado esperado e limites

Uma base executável com login por convite, sessão persistida, autorização por conta,
migrações, backup e interface mínima. Nenhuma chamada ao WAHA é necessária para
instalar, iniciar ou testar esta etapa. Não alterar sessões preexistentes nem seus webhooks.
O .env existente com a chave do WAHA deve permanecer intacto e fora do Git.

Entram apenas módulos auth, accounts, preferences, config e persistence. Conversas,
mensagens, áudio, recibos, push, SSE, webhook, fila durável e vinculação real ficam
para as etapas seguintes. Não criar tabelas vazias para esses recursos agora.

## Base do repositório

- pnpm workspaces: apps/api, apps/web e packages/contracts.
- Node.js 24 LTS, TypeScript strict e ESM. Fixar pnpm e dependências com lockfile.
- API Fastify; React/Vite e Tailwind para a interface mínima. Zod nos contratos HTTP.
- Kysely com better-sqlite3, Vitest e testes HTTP via Fastify inject.
- Playwright somente para o fluxo mínimo de autenticação.
- Separar construção da aplicação de listen/process.exit para facilitar testes e shutdown.
- Não exportar repositórios, configuração, drivers ou segredos em packages/contracts.
- Desenvolvimento: Vite encaminha /api ao backend, mantendo a mesma origem do navegador.
- Produção: API serve o build estático; proxy HTTPS será configurado no deploy posterior.

Comandos da raiz: dev, build, typecheck, lint, test, test:e2e, db:migrate,
db:backup, db:restore, admin:invite e admin:reset-password. Documentar argumentos
e exemplos em README. Testes e comandos administrativos usam banco definido explicitamente;
nenhum teste usa o arquivo de dados real por padrão.

## Configuração e execução

Criar .env.example com placeholders, sem copiar valores do .env real.
Backend carrega explicitamente o arquivo da raiz, sem depender do diretório corrente;
variáveis do processo têm precedência. Frontend recebe apenas configurações públicas,
nunca o .env completo ou variáveis WAHA. Não usar prefixo VITE_ em segredos.

Validar ambiente, host, porta, origem pública esperada, caminho SQLite e parâmetros
de autenticação. Rejeitar origem/cookie inseguros em produção. Informar somente nomes
dos campos inválidos, sem seus valores. Variáveis WAHA existentes não são obrigatórias
para a etapa 1 e não devem causar chamadas externas por efeito de importação ou startup.

SQLite: WAL, foreign_keys=ON, busy_timeout=5000 e synchronous=FULL em cada conexão
relevante. Banco em diretório persistente configurável; testes usam diretórios temporários.
Preparar o diretório ou falhar com mensagem clara sobre permissões.

Migrações são comando explícito antes do startup em produção, em um único processo.
API recusa prontidão se o esquema estiver desatualizado; não migrar ao atender requisições.
Migrações ordenadas e imutáveis, sem importar modelos ou serviços atuais.

## Modelo de dados mínimo

| Tabela | Campos e restrições principais |
| --- | --- |
| users | id UUID, email_normalized único, password_hash, created_at, updated_at |
| invitations | id UUID, email_normalized, token_hash único, expires_at, consumed_at, created_at |
| auth_sessions | id UUID, user_id FK, token_hash único, expires_at, created_at |
| whatsapp_accounts | id UUID, owner_user_id FK único, provider_id, external_session_id, created_at; UNIQUE(provider_id, external_session_id) |
| user_preferences | user_id PK/FK, send_read_receipts=false, send_played_receipts=false, updated_at |

Email é trim + lowercase antes de consultas e gravações. UUIDs são gerados pela
aplicação. Datas no domínio/HTTP: strings ISO 8601 UTC com milissegundos, sempre no
mesmo formato; SQLite armazena como TEXT canônico. Booleans SQLite são INTEGER com
CHECK IN (0,1), convertidos no adaptador. PostgreSQL poderá usar tipos nativos com
conversão explícita de entrada/saída. Definir ON DELETE de cada FK em migração;
não expor exclusão de usuário/conta nesta etapa.

provider_id identifica uma instalação configurada no servidor, não uma URL arbitrária
fornecida pelo cliente. Uma conta por usuário e uma sessão externa por instalação
evitam associação duplicada. External_session_id é interno e não precisa aparecer na API.
Não cadastrar automaticamente sessões preexistentes para qualquer usuário criado.

## Persistência e transações

Implementar UserRepository, InviteRepository, AuthSessionRepository, AccountRepository,
PreferenceRepository e UnitOfWork. Métodos assíncronos tipados sem Kysely/SQL nos
contratos. Consultas de conta recebem ownerUserId; não carregar por ID e esquecer
a autorização posteriormente. Listagens também filtram proprietário.

UnitOfWork.run fornece repositórios ligados à mesma transação. Testar rollback real
com erro entre duas gravações. Não fazer HTTP, hash de senha ou conversão de mídia
dentro da transação. Não misturar transações nativas better-sqlite3 com as do Kysely.
Validações sujeitas a concorrência dependem de constraints/updates condicionais,
não apenas de consultas prévias.

Preparar suíte de contratos parametrizada por fábrica de repositórios. Nesta etapa,
executar em SQLite; não criar adaptador PostgreSQL fictício nem alegar paridade testada.
Etapa 6 executa a mesma suíte em PostgreSQL real.

## Convites, login e recuperação

- Convite criado por CLI com email, token aleatório criptográfico de 32 bytes e validade padrão de 24 horas.
- Armazenar apenas hash SHA-256 do token; mostrar link uma vez no terminal administrativo, nunca em logs ou argumentos com token.
- Emitir novo convite para o mesmo email invalida os anteriores não consumidos.
- Convite não autentica o usuário: cadastro exige definição da senha e consumo válido.
- Consumo, criação de usuário e preferências são atômicos; dois consumos concorrentes têm somente um vencedor.
- Cadastro rejeita convite expirado/consumido ou email já cadastrado sem revelar segredos.
- Hash Argon2id com biblioteca mantida, parâmetros explícitos e teste de compatibilidade no container.
- Senha de 12 a 128 caracteres, sem trim silencioso; entrada limitada antes do hash.
- Login retorna erro genérico para usuário/senha inválidos. Limitar tentativas por origem e identificador normalizado.
- Sessão usa token opaco aleatório de 32 bytes, hash no banco e expiração absoluta de 7 dias, sem renovação nesta etapa.
- Cookie HttpOnly, SameSite=Lax, Path=/ e sem Domain; Secure em produção. Cookie de desenvolvimento distinto, sem prefixo __Host-.
- Em produção, usar prefixo __Host- com os atributos exigidos; logout limpa o mesmo cookie com os mesmos atributos.
- Logout remove a sessão do banco; expiração é verificada em cada requisição, não depende de tarefa de limpeza.
- Recuperação por CLI local com senha oculta, sem senha em argumento; atualizar hash e revogar todas as sessões em transação.
- Não criar credenciais padrão, cadastro público sem convite ou endpoint administrativo aberto.

Links de convite usam fragmento da URL para não carregar token em logs de acesso;
frontend remove o fragmento após leitura, mantém token só em memória e o envia no corpo
do cadastro. Não registrar bodies de auth nem cookies. Rate limiting vale também
para cadastro; configurar trustProxy apenas para os proxies efetivamente confiáveis.

## API e interface mínimas

| Rota | Função |
| --- | --- |
| GET /health/live | Processo ativo; não consulta WAHA |
| GET /health/ready | Banco acessível e esquema atualizado; sem detalhes sensíveis |
| POST /api/auth/register | Consome convite e define senha; depois direciona ao login |
| POST /api/auth/login | Cria nova sessão e cookie |
| POST /api/auth/logout | Revoga sessão atual e limpa cookie |
| GET /api/auth/me | Identidade pública do usuário autenticado |
| GET /api/accounts | Contas locais do usuário, sem segredos ou consulta WAHA |
| GET /api/accounts/:id | Conta pertencente ao usuário; 404 para ausente ou de outro usuário |

Comandos de navegador verificam Origin contra a origem configurada, inclusive login
e cadastro; não habilitar CORS aberto com credenciais. Esses endpoints JSON rejeitam
Content-Type inesperado. CLI opera diretamente nos serviços, sem usar cookies de navegador.

Interface: aceitar convite/definir senha, login, página autenticada com conta ou estado
vazio e logout. Não mostrar botão funcional de vinculação nem mensagens simuladas como
se fossem dados reais. Preferências nascem desligadas; editor entra na etapa 4.
Respostas privadas usam Cache-Control: no-store. Nenhum service worker nesta etapa.

## Operação e critérios de conclusão

Container Linux em usuário não root, volume para SQLite, encerramento gracioso e
healthcheck. Compose não cria, atualiza nem reinicia o WAHA existente. Gerar build
antes de subir; falha de migração impede startup. Deployment público e domínio ficam
para etapa 3 e não bloqueiam a base local.

Backup usa API de backup do driver para arquivo fora do Git, com origem/destino
explícitos; não copiar apenas o arquivo principal em WAL. Restauração ocorre com API
parada, recusa sobrescrever destino existente e verifica integrity_check e foreign_key_check.
Preservar banco anterior para reversão. Documentar que mídia terá backup próprio depois.

Aceite verificável:

1. Instalação com lockfile, lint, typecheck, build e testes passam em ambiente limpo; dependências nativas funcionam em Windows e container Linux.
2. Migração em arquivo vazio funciona; repetir migração não duplica schema/dados.
3. Rollback de duas gravações, FKs, unicidade de email/sessão externa e defaults de preferências são verificados.
4. Convites expirados, repetidos e concorrentes falham corretamente; recuperação revoga sessões.
5. Sessões persistem após reinício e expiram/revogam corretamente, com relógio controlado nos testes.
6. Usuário B não lista nem acessa conta de A, mesmo conhecendo seu ID; usar fixtures locais para dois usuários.
7. Sem Origin válido, comandos de navegador são rejeitados; logs de erros não expõem tokens, senhas ou chave WAHA.
8. Backup restaurado em outro caminho preserva usuários, contas e preferências e passa verificações de integridade.
9. Fluxo web convite → cadastro → login → página autenticada → logout passa com dados locais.
10. A aplicação inicia sem credenciais WAHA e testes bloqueiam conexões externas inesperadas; integrações existentes permanecem intocadas.

Não contar esta etapa como validação de webhook, áudio móvel, push, envio ou PostgreSQL.
Não executar suíte de desenvolvimento contra credenciais/sessão reais do .env.

## Fontes técnicas consultadas na revisão

- [Releases Node.js](https://nodejs.org/en/about/previous-releases): Node 24 permanece LTS; baseline sujeito a patch suportado no momento da instalação.
- [Migrações Kysely](https://kysely.dev/docs/migrations): migrações independentes do modelo atual e execução ordenada.
- [API better-sqlite3](https://github.com/WiseLibs/better-sqlite3/blob/master/docs/api.md): configuração, transações e backup do driver.
