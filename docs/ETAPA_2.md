# Etapa 2 — sessões exclusivas, leitura e webhook local

Estado: implementada e verificada localmente em Windows com provedor simulado.
Homologação no WAHA e verificação Linux/container ainda pendentes.
Referências: [PRD](PRD.md), [arquitetura](ARCHITECTURE.md), [plano](IMPLEMENTATION.md)
e [base implementada](ETAPA_1.md).
Contratos detalhados obrigatórios: [ETAPA_2_CONTRATOS.md](ETAPA_2_CONTRATOS.md).
Esse complemento fecha payloads, erros, flags, transições, deduplicação ativa e HMAC.

## Resultado esperado e limites

Backend capaz de importar e servir conversas, mensagens e mídia, processando webhooks
assinados com persistência e recuperação de falhas. API verificável com fixtures,
sem depender da disponibilidade da instalação real. Frontend ganha somente o fluxo
mínimo de conectar WhatsApp, QR/código e estados, testado com provedor fake.
Telas de conversa, SSE, PWA e homologação móvel completa são da etapa 4.

Webhook é o transporte de eventos desde o início. Nesta etapa implementamos e
testamos o receptor local, sem cadastrar destino no WAHA ou expor túnel público.
Criação da nova sessão com seu webhook e comprovação de entrega real pertencem à etapa 3.

Não enviar mensagens, recibos de leitura/reprodução ou presença.
Gateways reais e operações do ciclo de vida são implementados, mas testados com fake/loopback nesta etapa, sem
criar ou controlar sessões reais. Provisionamento remoto permanece desligado.
Não reiniciar, desconectar, revincular, adotar ou editar sessões/webhooks preexistentes ao MyZap.
As preferências de recibos continuam desligadas e sem editor. GETs ao WhatsApp não
marcam mensagens como lidas; escrita no nosso banco/cache não é escrita no WhatsApp.

## Pré-requisitos e ajustes na base

- Preservar os testes, autenticação, filtros por proprietário e UnitOfWork da etapa 1.
- A API hoje limita bodies a 16 KiB e trata JSON globalmente. Webhook terá parser de
  Buffer e limite de 1 MiB somente no plugin de integração, sem aumentar o limite de auth.
- Registrar receptor fora de /api, separado de cookie, checagem de Origin e limitador de login.
  O isolamento é por plugin/escopo Fastify, não por desabilitação global dessas proteções.
- Manter readiness baseada na disponibilidade do banco e migrations; WAHA indisponível
  degrada a sincronização, sem derrubar login e leitura do histórico local.
- O lock de processo da etapa 1 continua válido. Conexão é um fluxo autenticado HTTP;
  worker roda no processo da API e não abre um segundo processo escritor independente.
- O registro de migrations é explícito em database.ts: novas migrations devem ser
  adicionadas ali, preservando 001_initial e dados de autenticação existentes.

## Configuração e reserva de conta

Adicionar configuração validada da integração, sem alterar o .env real automaticamente.
As chaves abaixo são suportadas pela aplicação; o arquivo .env real é preservado:

| Opção | Regra inicial |
| --- | --- |
| WAHA_ENABLED | false por padrão; presença da chave não habilita integração |
| WAHA_PROVISIONING_ENABLED | false por padrão; habilitar operações reais só após os pré-requisitos da etapa 3 |
| WAHA_PAIRING_CODE_ENABLED | false por padrão; habilitar somente após verificar suporte na instalação; QR permanece disponível |
| WAHA_PROVIDER_ID | identificador estável da instalação, por exemplo primary |
| WAHA_BASE_URL | origem HTTPS fixa, sem credenciais/query/fragmento; nunca vinda de requisição do usuário |
| WAHA_API_KEY | segredo somente do backend; obrigatório quando integração estiver habilitada |
| WAHA_WEBHOOK_HMAC_MASTER_KEY | segredo mestre diferente da chave API; derivar chave por sessão para nosso destino, com contexto versionado de provedor/conta/sessionId |
| WAHA_WEBHOOK_PUBLIC_BASE_URL | origem HTTPS fixa do receptor; na etapa 3, hostname do túnel para o backend local; obrigatória para provisionamento real |
| MEDIA_DIRECTORY | diretório persistente de cache; não servido como diretório público |
| MEDIA_MAX_BYTES | 25 MiB por arquivo inicialmente, configurável com limite validado |

Uma instalação configurada inicialmente; manter providerId nos contratos para expansão
posterior. Não expor mapa de provedores nem segredos em endpoints. WAHA_SESSION e
WAHA_READ_ONLY dos diagnósticos anteriores não associam usuários nem habilitam tarefas.
O adaptador de leitura permite somente seus GETs explicitamente implementados.
SessionLifecycleGateway tem allowlist própria de criação, início, reinício explícito gerenciado e QR/código, sem
operações genéricas de edição de sessão, exclusão ou logout. Testes injetam um fake;
não usar flags de ambiente como atalho para acessar a instalação real nas suítes.

Substituir a proposta anterior de associação administrativa de sessão existente por
reserva e criação exclusiva. Não implementar admin:attach-account neste fluxo.
Em uma transação, reservar a conta do usuário autenticado, external_session_id=myzap_<uuid> gerado no
servidor e operação de provisionamento antes de qualquer chamada remota. Respeitar
unicidade de conta por usuário e de provedor/sessão. Nome não contém número ou apelido.

Uma sessão exclusiva será vinculada a outra conta WhatsApp no piloto. O número não
entra nestes documentos, exemplos, fixtures, screenshots de evidência ou logs.
Se usado pareamento por código, receber o telefone somente no corpo autenticado,
tratar como dado sensível transitório e não colocá-lo em URL, nome de sessão ou
payload durável de tarefa. Novos códigos exigem nova entrada quando necessário.
QR não exige número como configuração persistida do produto.

Não criar contas ao receber webhook desconhecido. Não associar ou assumir sessões
reais por seed, startup, importação de .env, prefixo do nome ou evento de metadata.

## Ciclo de vida e interface mínima

Estados locais: reserved, provisioning, awaiting_link, connected, relink_required,
error e reconciliation_required. Manter status remoto observado separado e normalizar
as diferenças de versão. Nome e operação são imutáveis durante uma tentativa de criação.

1. POST autenticado de conexão reserva a conta e tarefa de provisionamento; repetição
   retorna a operação existente. Cliente não escolhe providerId, sessionId ou webhook.
2. Worker consulta/cria somente a sessão reservada com start=false, incluindo nosso
   webhook HTTPS, HMAC derivado, eventos e metadata accountId/creationOperationId sem
   telefone. Após confirmar criação e correlação, iniciar de forma controlada.
3. Exibir QR atualizado ao proprietário e solicitar código como ação opcional e limitada.
   Atualização de status/QR tem polling com backoff e para ao sair da tela ou conectar.
4. Confirmar estado operacional por observação autenticada do provedor, não pelo
   clique de confirmação do navegador; só então importar histórico.
5. Em QR/código expirado ou vínculo perdido, retomar a mesma sessão com operação
   explícita e limitada. Se os desafios esgotarem e a sessão gerenciada estiver FAILED,
   resume pode reiniciá-la após verificar propriedade/correlação. Nunca executar
   restart silencioso por GET, recriação, logout/delete ou controle de sessão antiga.
Uma resposta tardia de criação não pode regredir connected para awaiting_link nem
sobrescrever status mais recente recebido por webhook; comparar operação e observação.

Uma constraint e uma chave idempotente por conta/tipo impedem tarefas duplicadas;
timeout do POST remoto é resultado ambíguo. Reconciliar por GET do nome reservado e
correlação accountId/creationOperationId remota, sem criar outro nome. Colisão sem correlação
entra em error e não é adotada. Sessões legadas/external nunca são controladas.
Após erro de criação não confirmado, usar reconciliation_required em vez de uma
repetição cega. Se não existir, retomar criação com o mesmo nome e correlação.

QR/código não são gravados em banco, cache persistente, logs, traces ou service worker;
respostas usam no-store. O estado/operação duráveis não carregam o desafio secreto.
Taxa de criação/código/retomada limitada por usuário/conta. Botões repetidos e
requests concorrentes não geram novas sessões. Nenhuma sessão de outro usuário
pode ser consultada ou controlada alterando IDs. Interface só oferece reconectar
quando esse estado for compatível, preservando login e histórico local.

Entrega local desta etapa: testes API e Playwright contra lifecycle fake, incluindo
clique repetido, timeout, expiração e evento inicial anterior à resposta de criação.
Não oferecer botão habilitado para criação real em instalação ainda sem receptor público.

## Contratos do conector e normalização

Começar com WhatsAppReadGateway: consultar estado da sessão, listar conversas,
listar mensagens e obter metadados/mídia de uma mensagem conhecida. Métodos tipados,
sem cliente HTTP, URLs livres ou payloads GOWS nos serviços. Não implementar operações
de envio/recibos agora; a interface será estendida nas etapas correspondentes.

Normalizar IDs externos como strings opacas, direção, participante de grupo,
timestamp original, tipo, texto, referência de resposta, recibos observados e mídia.
Converter timestamps de segundos/milissegundos conforme o campo de origem, nunca por
suposição única para o payload inteiro. Publicar datas ISO UTC canônicas.
O booleano fromMe é a referência de direção; não compará-lo apenas com telefone.

Não deduzir equivalência entre JIDs @lid, @c.us e outros formatos: preservar aliases
quando a API fornecer associação confiável; caso contrário manter IDs distintos.
Eventos de edição/exclusão apontam para a mensagem-alvo, que pode ter ID diferente
do ID da notificação. Tipo desconhecido vira placeholder unsupported, sem crash.

Grupo é identificado pelo tipo/ID disponibilizado pelo conector, com participante
preservado. A lista de conversas é a base de descoberta. Endpoint específico de
grupos vazio não apaga conversas já conhecidas nem comprova ausência de grupos.
Documentar a divergência do piloto; não exigir troca de engine/revinculação para resolver.

## Migrations e modelo local

Criar migrations incrementais 002 e seguintes conforme a separação implementada;
não alterar 001_initial. Todos os timestamps/IDs/booleans respeitam os contratos da etapa 1.
Evoluir whatsapp_accounts com management_mode (external por padrão para registros
anteriores, myzap nas novas reservas), lifecycle_status, operationId e estado remoto
observado. O external_session_id não nulo existente recebe o nome gerado na reserva.
CreationOperationId é imutável e separado da operação atual de retomada; registros
external mantêm correlação/estado desconhecidos e não são promovidos a gerenciados.
Adicionar provisioning_operations com ID, conta, tipo, status, idempotency_key,
correlação remota, erro sanitizado e timestamps; constraints impedem duas criações
ativas por conta. Não promover registros legados a myzap automaticamente.

| Entidade | Identidade, estado e restrições mínimas |
| --- | --- |
| conversations | id interno, account_id, external_chat_id, tipo, nome opcional, atividade observada, created_at; UNIQUE(account_id, external_chat_id) |
| messages | id interno, account_id, conversation_id, external_message_id, direção, participante opcional, tipo, content_state, texto opcional, sent_at, ingested_at, target/reply opcionais, edited_at/revoked_at, recibo remoto; UNIQUE(account_id, conversation_id, external_message_id) |
| media_assets | id interno, account_id, message_id, MIME, tamanho conhecido, chave local opaca, estado de cache e validade; sem URL externa na resposta pública |
| incoming_events | id interno, provider_id, account_id, external_event_key, body_hash, event_type, payload bruto limitado, received_at e estado; chave de deduplicação por origem/conta/evento |
| jobs | id, account_id, tipo, dedupe_key de trabalho lógico, active_slot nullable, referência à entrada, status, attempts, available_at, lease_token, lease_expires_at, erro sanitizado e timestamps; unicidade e liberação de slot conforme ETAPA_2_CONTRATOS.md |
| sync_states | account_id e recurso como chave, cursor/progresso, status, last_success_at e erro sanitizado |

Fks compostas devem garantir que mensagem/conversa/mídia pertencem à mesma conta;
não depender somente da validação HTTP. Criar índices para paginação, chave externa,
aquisição de tarefas e deduplicação. Estados são strings validadas e CHECKs quando
apropriado, sem enums nativos de um banco. Payload bruto não substitui colunas consultáveis.
Para projeções anteriores à mensagem-base, content_state=pending e sent_at/direção
podem ser desconhecidos. Não inventar texto, data original ou remetente. Esses
marcadores ficam fora da listagem até que haja informação suficiente; continuam
protegendo contra perda de edição/recibo e ressurreição após revogação. Estados de
conteúdo previstos: pending, available, revoked e unsupported, distintos do estado de entrega.

Interfaces novas: ConversationRepository, MessageRepository, MediaRepository,
EventRepository, JobRepository e SyncStateRepository, incluídas na UnitOfWork.
MediaStorage abstrai armazenamento de bytes; Sqlite/Kysely permanece no adaptador.
Não adicionar push_subscriptions, envio offline ou contadores de leitura local agora.

## Leitura e sincronização

GETs de conversas/mensagens consultam nosso banco, sem chamadas externas implícitas.
Uma conta reservada retorna lista vazia e syncStatus=never até conexão e primeira importação.
Disparar sincronização por comando HTTP autenticado com Origin válido, persistindo
uma tarefa deduplicada. Sem scheduler periódico nesta etapa; etapa 3 habilita e
homologa a rotina automática de reconciliação usando o mesmo serviço.
Uma transição confirmada para connected agenda a primeira importação uma única vez.
Sync solicitado antes do vínculo operacional retorna conflito de estado, sem consultar histórico remoto.

Proposta inicial de lote: até 50 conversas e 50 mensagens por conversa por tarefa,
com cursor/progresso persistido e indicação de cobertura parcial. Cada execução tem
orçamento de 60 requisições ou 5 minutos; ao atingir o orçamento, persistir progresso
e retomar em nova fatia, sem declarar cobertura completa. Não baixar mídias durante listagem/importação
(downloadMedia=false). Não usar sortBy=messageTimestamp como requisito: essa opção
retornou 400 no piloto; paginação básica funcionou. Confirmar capacidades no adaptador.

REST usa timeout de 10 segundos por requisição, concorrência máxima 2 por provedor e
erros tipados indisponível, não autorizado, sessão inativa e formato não suportado.
Tentativas ficam no worker, sem multiplicar retries escondidos no cliente HTTP.
401/403 não geram tentativas contínuas nem aparecem como dados vazios. Não registrar
body de erro externo, URLs de mídia, chaves ou conteúdos pessoais.

Importação faz upsert, não remove dados ausentes de uma página incompleta e não
restaura corpo/mídia de uma mensagem já revogada. Edição recente prevalece sobre
snapshot antigo. Persistir marcadores para eventos cuja mensagem-base ainda não
chegou, identificados por conta/conversa/mensagem; chegada tardia completa campos
sem apagar edição, exclusão ou recibo mais recente. Histórico não gera notificações.

Retentativas de sync podem repetir páginas: upserts e chaves únicas devem produzir
o mesmo estado. Em falha, preservar dados importados e expor status de erro/progresso,
sem afirmar que a lista parcial corresponde a todo o histórico do aplicativo oficial.

## API autenticada de conexão e leitura

Adicionar comandos do ciclo de vida sob as mesmas proteções de login e Origin:

| Rota planejada | Contrato |
| --- | --- |
| POST /api/accounts/connect | reserva conta/operação ou retorna a existente; sem nome de sessão/número obrigatório |
| GET /api/accounts/:accountId/connection | estado local/remoto e operação sanitizada |
| GET /api/accounts/:accountId/connection/qr | desafio privado e transitório quando disponível |
| POST /api/accounts/:accountId/connection/pairing-code | número somente no body, código privado e transitório, quando suportado |
| POST /api/accounts/:accountId/connection/resume | retoma vínculo permitido na mesma sessão gerenciada |

Implementação do desafio respeita métodos efetivamente suportados pelo provedor;
um GET da nossa API não pode iniciar criação, logout ou reinício silenciosamente.
Chamadas de controle ficam somente no gateway específico e têm autorização própria.
Payloads, status HTTP, capabilities e erros são definidos em ETAPA_2_CONTRATOS.md;
não inventar outro envelope nem remover o campo error já usado pela etapa 1.

| Rota planejada | Contrato |
| --- | --- |
| GET /api/accounts/:accountId/conversations | items, nextCursor, syncStatus, lastSyncedAt |
| GET /api/accounts/:accountId/conversations/:conversationId/messages | items, nextCursor e indicação de cobertura parcial |
| GET /api/accounts/:accountId/media/:mediaId | bytes autorizados; Range suportado |
| GET /api/accounts/:accountId/sync | estado/progresso local e último erro sanitizado |
| POST /api/accounts/:accountId/sync | 202 com ID de tarefa nova ou já pendente, após autenticação/Origin |

IDs da API são internos; nunca aceitar externalSessionId, URL de mídia ou proprietário
como autorização. Conta/recurso de outro usuário retorna 404; ausência de login, 401.
Continuar Cache-Control: no-store em respostas privadas. Não retornar _data, segredos,
paths de disco ou URLs do provedor. Limite de página padrão 30, máximo 100.

Cursores opacos e validados, vinculados ao recurso/conta, com ordenação determinística:
mensagens por (sent_at, id) decrescente, sem mudar sent_at quando editadas; conversas
por (atividade observada, id) decrescente. Garantir continuidade sem empates em dados
estáticos. Não prometer snapshot de uma lista cuja atividade muda entre páginas:
documentar necessidade de atualizar/deduplicar no cliente na etapa 4.

## Mídia e áudio

Autorizar conta e mensagem antes de consultar metadados ou bytes. Se necessário,
GET de mensagem com downloadMedia=true prepara o arquivo no WAHA; isso pode criar
cache no provedor, mas não envia recibos nem modifica configurações de integração.
Em seguida baixar do caminho de mídia permitido na origem exata configurada, com
X-Api-Key somente para essa origem. Desabilitar redirects; rejeitar userinfo,
protocolos alternativos, paths fora do namespace conhecido e query contendo segredo.
Validar o caminho concreto da versão instalada antes de habilitar o download real.

Limitar bytes efetivamente recebidos, não confiar só em Content-Length. Usar timeout,
cancelamento, limite de downloads concorrentes e arquivo temporário seguido de rename
atômico no diretório próprio. Nunca derivar caminho local de nome de arquivo externo.
Não servir bytes parciais de um download falho como arquivo íntegro.

Após cache completo, servir 200/HEAD e Range simples com 206 e Content-Range corretos;
intervalo impossível retorna 416. Definir Accept-Ranges e Content-Length. Não
implementar multipart-range agora. Repetição/concorrrência não baixa o mesmo ativo
indefinidamente. Arquivo ausente/corrompido permite recuperação controlada.

MIME validado e nosniff. Documentos e conteúdo não permitido para reprodução inline
são attachment; não executar HTML/SVG arbitrário sob a origem autenticada.
Áudio OGG/Opus recebido deve ser acessível e decodificável sem recibos. Não converter
automaticamente tudo: fallback FFmpeg e reprodução em aparelhos reais são da etapa 4.
Mídia de visualização única fica unsupported nesta etapa, sem tentativa de contornar
o fluxo do aplicativo oficial.

Cache é descartável: TTL inicial 7 dias, quota inicial 250 MiB, configuráveis;
expiração/evicção atualiza estado local sem apagar a mensagem. Rotina de limpeza usa
somente chaves geradas e diretório verificado, sem atravessar paths fornecidos pelo cliente.
Backup continua protegendo o banco; cache pode ser reconstruído quando o provedor
ainda tiver o arquivo. Não prometer recuperação de mídia que expirou na origem.

## Webhook: autenticação e persistência antes de resposta

POST /integrations/waha/:providerId/:accountId/events não utiliza login do navegador nem Origin.
Limitar tamanho a 1 MiB; JSON UTF-8 sem Content-Encoding comprimido inicialmente.
Capturar os bytes originais antes de parse; não recalcular assinatura com JSON.stringify.

Verificar X-Webhook-Hmac-Algorithm=sha512 e X-Webhook-Hmac como digest hex de 128
caracteres, usando HMAC-SHA512 e comparação em tempo constante com buffers de mesmo
tamanho. O segredo é o do nosso destino configurado, não o da integração existente.
Sem chave válida, recusar; não habilitar modo sem autenticação nem fallback permissivo.
Headers com segredo/digest e payloads não entram nos logs.

Usar providerId/accountId da rota somente para localizar reserva e derivar a chave
com o segredo mestre; então verificar assinatura e conferir session do envelope
contra external_session_id dessa conta. Não confiar no accountId da URL como autenticação.
Metadata/userId/owner recebidos não concedem permissão. A reserva é feita antes do
POST remoto e já aceita eventos assinados de provisioning/awaiting_link, evitando
perda quando o evento chegar antes da resposta de criação.
X-Webhook-Request-Id identifica entrega, não necessariamente o evento entre retries.
Usar ID do envelope para deduplicação; se ausente, fallback SHA-256 dos bytes originais
com escopo de provedor/sessão e marcação explícita da estratégia. Um mesmo ID com
body diferente é conflito a registrar sem sobrescrever o evento original.

Headers externos de timestamp não são prova isolada de autenticidade. Não rejeitar
eventos válidos apenas por serem antigos: pode ser reentrega legítima. Deduplicação
e regras de versão protegem contra reaplicação; HMAC não garante entrega exatamente uma vez.

Persistir entrada e tarefa de processamento na mesma transação, sem chamar o WAHA
ou baixar arquivos nela. Falha de banco não retorna 2xx. Eventos válidos sem handler
são persistidos como ignored, sem criar tarefa e sem loop de reentrega.

| Situação | Resposta |
| --- | --- |
| Evento válido persistido ou duplicata idêntica já persistida | 200 |
| Assinatura ausente/inválida | 401 |
| Provedor/associação não configurados | 404, sem criar conta |
| JSON/envelope inválidos ou ID reutilizado com corpo diferente | 400 |
| Corpo acima do limite / tipo não aceito | 413 / 415 |
| Integração desligada, migrations pendentes ou falha de persistência | 503 |

Conteúdo bruto de entradas processadas pode expirar após 7 dias por rotina limitada;
reter chave de deduplicação, hash e resultado. Não purgar entradas pendentes/reprocessáveis.
Não apagar marcadores de revogação que impedem ressurreição de conteúdo antigo.
Política de retenção das mensagens permanece decisão de produto antes da abertura do piloto.

## Worker e eventos suportados

Um worker no processo da API, com concorrência 1 inicialmente. Aquisição de tarefa
é transação curta/atômica, com lease de 60 segundos e token de posse; renovação a
cada 20 segundos para tarefas longas. Conclusão/falha exige token ainda vigente.
Crash libera tarefa por expiração, não por truncar a fila no startup.

Retentativas transitórias: até 5 tentativas consecutivas por falha de uma fatia, backoff exponencial de base 2 segundos,
máximo 5 minutos, jitter testável e respeito a Retry-After quando válido. Falha de
credencial/configuração fica failed com código sanitizado, sem repetição contínua.
Poison event termina em failed após o limite, preservando diagnóstico/referência.
Shutdown para novas aquisições e encerra trabalho de forma limitada antes de fechar banco.

Handlers iniciais: message/message.any (upsert inclusive saída pelo oficial),
message.edited, message.revoked, message.ack e session.status. Convergir eventos
message e message.any pela chave da mensagem, sem descartar eventos de edição/recibo.
Receber ack é observar um recibo existente, nunca enviar um recibo novo.
Não somar indiscriminadamente ack de participantes a um estado global de grupo.

Status de sessão atrasado não substitui observação mais recente. Recibos comuns
não regridem por snapshot/evento antigo; erro de entrega tem estado separado.
Revogação cria tombstone, limpa corpo e bloqueia mídia local; edição anterior à
revogação não ressuscita conteúdo. Payload bruto redundante da mensagem também deve
ser saneado para não manter o corpo revogado além do processamento necessário.

Processamento do evento, mutação de projeções e conclusão da tarefa usam a mesma
transação quando forem operações só de banco. I/O externo ocorre fora dela.
Notificações e SSE ainda não existem; não criar jobs de push antecipadamente.

## Testes e critérios de conclusão

Testes padrão usam provedores fake, bytes sintéticos e bancos/diretórios temporários;
continuam bloqueando conexões externas e nunca carregam o .env real da integração.
Um teste do adaptador HTTP pode usar servidor loopback com allowlist de teste,
isolado do modo produção, sem relaxar o bloqueio das demais suítes.

1. Migration desde banco 001 com usuários/convites/sessões existentes preserva dados,
   cookies e defaults; reaplicação não duplica; falha de atualização não deixa esquema parcial.
2. FKs e consultas impedem vínculo ou leitura cruzada de conversa, mensagem e mídia
   entre dois usuários/contas, mesmo conhecendo IDs internos.
3. GETs privados e worker de sync usam apenas operações de leitura no fake WAHA;
   operações de escrita falham nesse adaptador. Gateway de lifecycle tem allowlist
   separada e rejeita qualquer sessão sem propriedade/correlação local gerenciada.
4. Texto, áudio, grupo/participante, reply, JID @lid, formato desconhecido e timestamps
   são normalizados; endpoint de grupos vazio não apaga a conversa de grupo.
5. Paginação estática lida com timestamps empatados e cursor inválido/de outra conta.
6. Importação parcial expõe progresso; repetir página não duplica; snapshot antigo
   não apaga edição, recibo mais recente ou tombstone de revogação.
7. Assinatura usa bytes exatos: mudança de whitespace com digest antigo falha; JSON
   equivalente reserializado não é aceito com assinatura dos bytes anteriores.
8. Webhook funciona sem Origin/cookie, mas comandos /api continuam protegidos;
   limite de 16 KiB de auth continua independente do limite do webhook.
9. Evento desconhecido válido vira ignored; assinatura inválida/envelope inválido
   não criam entrada/tarefa; falha da transação retorna 503 sem gravação parcial.
10. Duplicatas concorrentes geram uma entrada/tarefa; IDs distintos para a mesma
    mensagem convergem sem duplicar; edição antes da criação e exclusão antes do
    histórico preservam o estado final correto.
11. Crash/lease expirado, retry, limite de tentativas e token de posse vencido são
    testados com relógio controlado, sem sleeps demorados e sem perder tarefa persistida.
12. Mídia respeita autenticação, Range/HEAD, limites de bytes e cache; redirects,
    origem diferente, traversal e conteúdo ativo indevido são rejeitados sem vazar chave.
13. Áudio sintético OGG/Opus é entregue e decodificado em teste de integração com
    FFmpeg/ffprobe quando instalados; documentar pré-requisito, não pular silenciosamente
    a validação exigida. Navegadores móveis reais continuam para etapa 4.
14. Sem WAHA_ENABLED, login/histórico local funcionam e não há conexão externa;
    WAHA indisponível não derruba /health/ready quando o banco está saudável.
15. Lint, typecheck, build, suíte da etapa 1 e novos contratos/testes passam. Backup
    e restauração passam também com mensagens, tombstones, inbox e tarefas pendentes.
16. Migration marca vínculos legados como external sem alterar dono/sessão; duas
    solicitações de conexão concorrentes reservam uma conta/operação/nome apenas.
17. Fake simula criação que teve sucesso mas respondeu timeout: retomar não duplica
    sessão; colisão desconhecida não é adotada nem alterada, mesmo com prefixo myzap_.
18. Evento assinado durante criação é persistido antes do retorno do provedor;
    confirmação de conexão agenda só uma importação. QR/código expirado não cria conta nova.
19. Outro usuário não acessa QR/código/status ou retoma sessão; desafios reais e
    número real do piloto não aparecem em logs, banco de tarefas, URLs, fixtures ou
    screenshot de evidência. Testes usam somente desafios e dados sintéticos.
20. Flags de integração/provisionamento desligadas bloqueiam ações remotas. Fake
    comprova que sessões preexistentes nunca recebem escrita e o E2E local cobre
    conectar, apresentar QR/código e retomar, sem contato com WAHA real.

Os casos adicionais de ETAPA_2_CONTRATOS.md também são obrigatórios: incluem novas
execuções após liberar slots, checkpoint de sync sem gastar orçamento de falha,
preservação da correlação de criação em resume e identidade de mensagens entre formatos.

Consultas reais são diagnóstico separado para a futura sessão exclusiva na etapa 3;
não fazer novos testes nas sessões antigas por herança do diagnóstico anterior.
Registrar evidências, capacidades ausentes e limites da amostra sem conteúdo privado.

## Passagem para etapa 3

Evidências da implementação local estão em [IMPLEMENTATION.md](IMPLEMENTATION.md).
As migrations 002 a 004 preservam 001 e classificam vínculos anteriores como external.
O inbox associa eventos processados à mensagem para sanear corpos redundantes quando
ela é revogada, preservando hash e chave de deduplicação.

Entregar receptor local, normalizadores, migrations, worker, API de leitura e fluxo
de provisionamento/vinculação testado com fake, além de configuração sem segredos.
Depois expor somente o receptor local via Cloudflare Tunnel com hostname HTTPS fixo
e criar sessão exclusiva com nosso webhook desde a criação, sem implantar em servidor.
Não acrescentar destino a sessão antiga. [ETAPA_3.md](ETAPA_3.md) define a homologação:
nova conta conectada, eventos recebidos, sessões antigas intactas e ausência de recibos.

## Fontes e limites de compatibilidade

- [WAHA — eventos e HMAC](https://waha.devlike.pro/docs/how-to/events/): envelope, assinatura do corpo bruto e eventos documentados.
- [WAHA — conversas](https://waha.devlike.pro/docs/how-to/chats/): listagem, mensagens e separação dos endpoints de leitura/consulta.
- [WAHA — segurança de mídia](https://waha.devlike.pro/docs/how-to/security/): autenticação de arquivos com chave API.

A documentação consultada pode refletir versões posteriores à instalação 2026.11.1.
Assinatura, formatos e capacidades reais precisam de homologação na versão instalada;
diferenças não autorizam alteração de engine, reconfiguração da integração anterior ou fallback inseguro.
