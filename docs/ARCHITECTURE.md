# MyZap — arquitetura e decisões técnicas

Revisado em 2026-12-09. Requisitos: [PRD](PRD.md). Execução: [plano](IMPLEMENTATION.md).
Detalhamento aprovado da próxima etapa: [envio e notificações](ETAPA_5.md).
Texto/respostas/nova conversa: [contratos da etapa 5A](ETAPA_5A_CONTRATOS.md).

## Decisão principal

Monólito modular TypeScript, uma instância persistente inicialmente, com PWA separada
na organização do código e servida sob a mesma origem da API em produção.
WAHA é o conector com o WhatsApp. Nosso banco mantém o estado local da aplicação;
não acessar ou alterar diretamente o banco interno do WAHA.
Cada usuário terá uma sessão exclusiva criada pelo MyZap. Sessões preexistentes não
são importadas, adotadas ou modificadas. O novo piloto usa outra conta; o número não
faz parte de documentação, configuração de exemplo, fixtures ou evidências públicas.

Implementação atual: etapas 1 e 2 e scheduler local da etapa 3, com SQLite e
homologação real local concluída. O fluxo de criação/configuração por API, QR/código, inbox, worker, leitura
e cache privado está em apps/api/src/integration; IntegrationStore mantém os serviços
separados do adaptador Kysely. A etapa 4 acrescentou SSE, leitura local, recibos
opcionais, player/MP3 privado e shell instalável, com testes automatizados e
homologação física pendente. PostgreSQL e push seguem o plano.
A integração real permanece desabilitada por padrão na configuração distribuída.
O piloto local já possui sessão exclusiva, sem adoção de sessões anteriores.
Especificação e evidências da etapa atual: [ETAPA_4.md](ETAPA_4.md). Acesso HTTPS
na estação, uso da PWA no Android e iPhone e recibos opcionais foram confirmados.
Opt-in de reprodução avisa que também confirma leitura daquele áudio.

```mermaid
flowchart TD
    PWA[PWA React] -->|HTTPS| API[API Fastify]
    API --> SERVICES[Serviços de aplicação]
    SERVICES --> REPOS[Interfaces de repositórios e transações]
    REPOS --> DB[(SQLite / PostgreSQL)]
    SERVICES --> ADAPTER[Adaptador WAHA REST]
    ADAPTER --> WAHA[WAHA existente]
    WAHA -->|Webhook autenticado| INBOX[Recepção e persistência de eventos]
    INBOX --> DB
    DB --> WORKER[Processador de tarefas]
    WORKER --> SERVICES
    SERVICES -->|SSE| PWA
    WORKER --> PUSH[Web Push]
    PUSH --> PWA
```

## Stack proposta

| Área | Tecnologia |
| --- | --- |
| Linguagem | TypeScript em modo estrito |
| Interface | React, Vite, Tailwind CSS |
| Estado remoto e paginação | React/fetch com invalidação SSE e revalidação das páginas carregadas |
| PWA | Manifest e service worker gerado no build, cache restrito ao shell público |
| Runtime/API | Node.js LTS, Fastify, validação com Zod |
| Persistência | Kysely; better-sqlite3 inicialmente, pg para PostgreSQL |
| Atualização da interface | SSE autenticado; comandos e consultas via HTTP |
| Notificações | Web Push com VAPID e inscrições por dispositivo |
| Áudio | Reprodução HTML; FFmpeg para conversão sob demanda |
| Operação | Docker Compose, proxy HTTPS, volumes persistentes |
| Testes | Vitest para contratos/serviços; Playwright para fluxos web |

Fixar versões compatíveis e lockfile ao criar a base. Validar versão efetiva do
SQLite embarcado pelo driver. Não instalar Redis ou broker externo inicialmente.
Baseline inicial: Node.js 24 LTS e pnpm com versão exata no campo packageManager.
Confirmar instalação dos módulos nativos better-sqlite3 e Argon2 em Windows e Linux
antes de consolidar as dependências. Não escolher versões sem verificar engines/peer dependencies.

## Organização e dependências

Estrutura prevista: `apps/web`, `apps/api`, `packages/contracts`, `docs` e `scripts`.
Módulos do backend: auth, accounts, conversations, messages, media, receipts,
sync, notifications e jobs. Serviços dependem de interfaces, não do Fastify,
do cliente WAHA ou de SQL direto. Contratos públicos não expõem estruturas `_data` do WAHA.

`WhatsAppGateway` encapsula consultas, envio, mídia, recibos e sessão.
O adaptador de webhook normaliza eventos para o domínio independentemente do transporte.
`MediaStorage` encapsula arquivos locais para permitir armazenamento de objetos depois.
Na etapa 2, a fatia implementada do conector se chama WhatsAppReadGateway e contém
somente operações GET. Especificação e critérios: [ETAPA_2.md](ETAPA_2.md).
SessionLifecycleGateway separa criação, início, reinício explícito de sessão
gerenciada em FAILED e obtenção de QR/código. Somente ele
pode executar a allowlist de operações de provisionamento; todas exigem conta local
gerenciada, sessão com nome gerado pelo servidor e verificação de proprietário.
Proibir encaminhamento genérico de métodos/paths e parâmetros de sessão enviados pelo cliente.
Payloads, transições e limites constam em [ETAPA_2_CONTRATOS.md](ETAPA_2_CONTRATOS.md).
Derivação HMAC v1 é fixa e testável; o segredo não muda em resume. A criação remota
usa start=false e só depois inicia, com webhook e correlação já configurados.
Criar módulos, tabelas e interfaces conforme a etapa que os utiliza. A etapa 1 tem
escopo próprio em [ETAPA_1.md](ETAPA_1.md), sem esqueletos de todos os módulos futuros.

## Webhook desde o início

Usar endpoint público HTTPS, validando autenticação e associação da sessão à conta.
Preferir HMAC do WAHA, verificando a assinatura sobre os bytes originais; conferir
suporte e configuração na versão instalada antes do cadastro. Rejeitar assinaturas
inválidas e limitar tamanho das requisições. Não escolher conta com base em um userId
arbitrário enviado no payload.
Na etapa 2, HMAC-SHA512 é obrigatório no receptor local; não há modo sem autenticação.
Usar plugin Fastify com parser de Buffer e limites próprios fora de /api; manter
Origin/cookie e limite de body da autenticação do navegador inalterados. Cadastro
do nosso destino na instalação real ocorre na criação da sessão exclusiva, após
exposição do receptor local por túnel HTTPS fixo na etapa 3. Não complementar arrays de webhook de sessões antigas.

Persistir o evento válido antes de responder 2xx. Falha de persistência retorna erro
para permitir reentrega. Trabalho posterior ocorre em tarefas duráveis. Guardar o ID
do evento para deduplicação; usar também chave de mensagem por conta/conversa/ID.
Edições e recibos devem atualizar mensagens, não ser descartados como duplicatas de criação.
Tratar eventos fora de ordem e estados de entrega sem regressões indevidas.
Reservar conta/sessão localmente antes do POST remoto e configurar endpoint específico
da conta. Autenticar assinatura e conferir provedor/sessão contra essa reserva.
Eventos iniciais podem chegar antes da resposta do POST, sem exigir estado WORKING.
Inbox e job são
gravados na mesma transação; evento válido desconhecido vira ignored. Deduplicação
de evento é distinta da unicidade da mensagem. Revogações deixam tombstones e
impedem restauração do conteúdo por importações antigas. Worker usa lease/token de
posse e tentativas limitadas conforme ETAPA_2.md.

Reentregas são limitadas pela configuração do WAHA: reconciliar periodicamente via REST.
Reconciliação recupera apenas o que a API ainda disponibiliza. Notificação e envio
não têm garantia genérica de execução exatamente uma vez.
Sync manual e serviço de reconciliação entram na etapa 2; agendamento automático e
validação operacional com o provedor entram na etapa 3. Histórico local fica acessível
com o provedor offline, e a indisponibilidade dele não redefine a prontidão do banco.

## Sessões exclusivas e preservação das integrações existentes

Antes de criar qualquer sessão real, disponibilizar e testar o receptor HTTPS, assinatura,
persistência, duplicatas e resposta de erro. Procedimento de homologação: [ETAPA_3.md](ETAPA_3.md).

Na etapa 3, frontend/API, SQLite, cache e worker executam na estação. Cloudflare
Tunnel nomeado com hostname fixo encaminha somente a rota de webhook ao loopback
da API, com catch-all 404. Interface e comandos autenticados continuam locais;
trustProxy permanece desligado. Timer no processo, default de cinco minutos,
consulta estado e reutiliza sync/fila existentes, sem restart automático. Não há
agenda persistida nem infraestrutura adicional. Implantação em servidor e validação
Linux/container ficam para depois; execução contínua não é requisito do piloto local.

1. Reservar conta local e nome opaco myzap_<uuid>, com operação de criação persistida.
2. Gerar configuração própria: webhook, HMAC por sessão e metadados de controle sem telefone.
3. Criar somente esse nome; não procurar sessão existente para reutilizar ou renomear.
4. Em timeout, consultar o mesmo nome e verificar reserva/metadados de controle antes
   de continuar. Não criar outro nome ou adotar colisão desconhecida.
5. Expor QR/código somente ao proprietário; confirmar estado remoto e iniciar importação.
6. Recuperação de vínculo atua na mesma sessão gerenciada, com limites de tentativa.
7. Confirmar preservação das sessões e destinos antigos sem disparar mensagens por eles.

Prefixo de nome sozinho não prova propriedade: exigir registro local de gerenciamento,
providerId, sessionId e correlação da operação/metadata remota quando aplicável.
CreationOperationId é imutável e distinto da operação atual de retomada; correlacionar
a criação remota com aquele ID, sem reescrever metadata a cada resume.
Bloquear controle de sessões anteriores mesmo que chamadas diretamente por ID ou nome.
Não oferecer exclusão/logout destrutivos na primeira versão do ciclo de vida.
Retentativas não podem disparar reinício de container, troca de engine ou mudanças
globais de worker, armazenamento ou configurações do servidor compartilhado.

O banco da etapa 1 já exige external_session_id: gerar seu valor ao reservar a conta,
antes da chamada remota. Novas migrations acrescentam management_mode, estado local,
operação de provisionamento e metadados observados, sem reescrever 001_initial.
Registros legados recebem management_mode=external e não ganham controle remoto
automaticamente. Uma conta por usuário continua protegida por constraint.

Estados locais: reserved, provisioning, awaiting_link, connected, relink_required,
error e reconciliation_required. Não são cópias literais dos estados de todas as
versões WAHA. QR/código são transitórios; expiração/erro não significa permissão para
criar nova sessão. Eventos de sessão não habilitam vínculo de conta por metadata recebida.

Segredo HMAC do novo destino é derivado por sessão a partir de segredo mestre do
backend, com contexto versionado de provedor/conta/sessionId, nunca a chave API WAHA.
Endpoint planejado: /integrations/waha/:providerId/:accountId/events. Validar conta
reservada, assinatura e session do envelope. Backup de segredos é separado do banco;
restauração não deve gerar outro segredo silenciosamente e invalidar vínculos existentes.

Nenhuma ação remota é executada por esta documentação. Criação real fica na etapa 3;
etapa 2 implementa contratos, operação durável e interface com provedor fake.

## Persistência e migração

Interfaces: UserRepository, AccountRepository, ConversationRepository,
MessageRepository, ReadStateRepository, PushSubscriptionRepository, EventRepository
e JobRepository. Uma unidade de trabalho fornece os repositórios ligados à mesma transação.
InviteRepository e AuthSessionRepository atendem os fluxos iniciais de autenticação.
Evitar um repositório genérico que exponha SQL, tabelas ou builders aos serviços.

Entidades: users, auth_sessions, whatsapp_accounts, conversations, messages,
media_assets, read_states, user_preferences, push_subscriptions, incoming_events e jobs.
Toda entidade vinculada ao WhatsApp carrega account_id e tem autorização conferida no serviço.
UUIDs internos gerados pela aplicação; identificadores externos preservados como texto,
incluindo variantes de JID. Não inferir telefone a partir de todo identificador externo.

Mensagens têm chave única composta por conta, conversa e ID externo. Guardar horário
do evento e de ingestão; paginação usa horário e ID como desempate. Recibos remotos,
posição local e preferência de confirmação são estados separados.

Datas UTC, booleans e JSON com conversões explícitas por dialeto. Dados de negócio
consultáveis em colunas; payload bruto complementar com retenção limitada.
Migrações versionadas; diferenças de DDL e SQL isoladas por banco. Evitar dependência
dos serviços em JSONB, FTS, enums nativos ou semântica particular de autoincremento.
Nos contratos, datas usam strings UTC ISO 8601 canônicas com precisão de milissegundos,
booleans usam boolean e IDs usam string. Adaptadores convertem SQLite/PostgreSQL;
não retornar Date, bigint ou 0/1 no lugar dos tipos do contrato. Migrações históricas
não importam modelos atuais. A portabilidade será preparada na etapa 1 e só será
considerada comprovada após rodar os contratos em PostgreSQL na etapa 6.

SQLite: volume local persistente, WAL, foreign_keys, busy_timeout e transações curtas.
Um processador de tarefas inicialmente; aquisição de tarefas e recuperação de leases
expirados são responsabilidade do adaptador de persistência. Não usar volume de rede.
Chave de deduplicação de trabalho lógico é distinta de slot ativo de sync/conexão;
liberar slots ao terminar permite novas sincronizações sem reaplicar eventos antigos.
Backup consistente pela API de backup, com restauração testada; não copiar somente
o arquivo principal de um banco ativo em WAL.

PostgreSQL: implementar dialeto/adaptadores, executar contratos comuns, criar esquema,
pausar gravações e processamento, copiar dados preservando IDs, validar contagens e
restrições e trocar configuração. Manter rollback controlado e não permitir gravações
concorrentes nos dois bancos durante o corte. Abstração reduz reescrita; não elimina migração.

## Áudio e confirmações

Rota autenticada de mídia com autorização por conta e suporte a Range. Nunca colocar
a chave WAHA no frontend ou na URL de áudio. Validar origem de URLs retornadas pelo
provedor para evitar encaminhar credenciais ou realizar requisições arbitrárias.
Cache local com metadados no banco; tamanho e retenção limitados.
Somente mídia pode fazer aquisição GET sob demanda; listagens de mensagens usam o
banco local. Cache de mídia é privado, valida origem/path, bloqueia redirects e tem
quota/TTL. Documentos/conteúdo ativo não são servidos inline sem allowlist de MIME.
Preservar OGG/Opus e gerar formato alternativo suportado quando o aparelho exigir.
Não tratar decodificação no FFmpeg como homologação em Safari/Chrome móvel.
Na etapa 2, entregar bytes e validar decodificação; fallback de conversão e player
em aparelhos reais fazem parte da etapa 4.

Consultas, reprodução e carregamento de mídia não acionam recibos. Confirmações
são comandos separados, sujeitos às preferências e autorização. Recibos enviados
por outro dispositivo não podem ser desfeitos pela PWA.

## Autenticação, notificações e recuperação

Login por convite inicialmente; sessões revogáveis no banco e cookie HttpOnly,
Secure e SameSite. Senhas com hash Argon2id. Proteger comandos contra CSRF e aplicar
limites de tentativas. Definir recuperação de acesso antes de abrir o piloto a terceiros.
Na etapa 1, convites são emitidos por CLI local, sem envio de email, e a recuperação
é administrativa por CLI com entrada oculta de senha e revogação de sessões.
Detalhes de validade, rotas, cookies e proteção de comandos estão em ETAPA_1.md.

SSE entrega somente eventos da conta autorizada; em reconexão, atualizar consultas.
Service worker faz cache da interface; respostas privadas e mídias não entram
automaticamente no cache offline. Limpar estado local ao sair ou trocar usuário.

Push vem de tarefa persistida após a mensagem, com chave de deduplicação por mensagem
e inscrição. Não notificar histórico importado ou mensagens enviadas pelo próprio usuário.
Remover inscrições inválidas e suprimir avisos obsoletos quando possível. Preferência
aprovada em 09/12/2026: nome e prévia da mensagem, com alternativa discreta também aprovada.
ETAPA_5.md propõe push com IDs opacos e obtenção autenticada da prévia pelo service
worker, ainda sujeito a validação nos aparelhos. Permissões, Foco e restrições do
sistema podem atrasar/suprimir entrega.

Envios têm ID de comando local e estado explícito. Em timeout após possível envio,
reconciliar antes de tentar novamente; não pressupor idempotência no endpoint do provedor.
Na etapa 5A, `OutboundService` e `OutboundStore` persistem comandos e jobs na mesma
transação; o início remoto é durável, e recuperação de lease não refaz a tentativa.
`WahaTextGateway` separa envio de texto e consulta de número dos gateways de leitura,
provisionamento e recibos. A capacidade possui flag própria desligada por padrão.
Resposta/webhook/sync convergem por identidade externa e aliases comprovados.
O compositor conserva rascunhos em memória; apenas a chave opaca de aceitação
pendente fica em sessionStorage, removida na confirmação/logout.
Logs com IDs internos, sem texto de mensagens, chaves, cookies ou URLs de webhook com segredos.

## Pendências técnicas conhecidas

Webhook/HMAC, criação/vinculação da sessão exclusiva e recuperação foram validados
na etapa 3, preservando sessões anteriores. Eventos reais de edição, exclusão e
saída ainda exigem homologação própria, além da cobertura simulada existente.
Investigar lista específica de grupos vazia; a interface deve usar conversas locais
do tipo grupo, sem prometer descoberta completa. Player, alternativa de áudio,
instalação e acesso HTTPS móvel foram implementados na etapa 4 e aguardam
homologação física completa; push e envio permanecem na etapa 5.
