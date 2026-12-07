# Etapa 2 — contratos e decisões de implementação

Complemento obrigatório de [ETAPA_2.md](ETAPA_2.md), implementado e testado localmente
com provedor simulado. Este documento fixa contratos de API/domínio, concorrência e comportamento
dos gateways; a especificação principal define escopo e critérios gerais.

## Modos de execução e flags

| Configuração | Comportamento |
| --- | --- |
| WAHA_ENABLED=false | Sem chamadas ao provedor; login, estado local, histórico e mídia já em cache funcionam. Webhook e aquisição de mídia/QR retornam 503. Nenhuma reserva nova de conexão é criada. |
| WAHA_ENABLED=true e WAHA_PROVISIONING_ENABLED=false | Leitura/sync/eventos de contas gerenciadas continuam; criação, início, reinício e código de vínculo bloqueados. Jobs de controle aguardam sem consumir tentativas. |
| Ambas true | Ações permitidas somente para contas gerenciadas, conforme estado e proprietário; requer configuração pública e segredos válidos. |

False deve ser parseado como booleano falso, nunca por Boolean(string). Configuração
incompleta com integração habilitada falha no startup indicando nomes de campos, sem valores.
Provisionamento true com integração false é configuração inválida.

Fake é dependência injetada pela fábrica de testes, nunca um fallback automático,
variável de ambiente ou implementação selecionável pelo usuário em produção. Os testes
podem fornecer configuração habilitada e origem sintética ao fake, sem exceção que
permita tráfego real. Adaptadores HTTP reais são implementados nesta etapa e testados
por transport fake/loopback; sua homologação remota fica na etapa 3.

## Operação remota permitida e correlação

WhatsAppReadGateway expõe getSession, listConversations, listMessages e getMessageMedia.
O domínio recebe páginas normalizadas, mídia por referência tipada e erros enumerados,
não paths, métodos HTTP ou instância de cliente genérico.
Referências de leitura externa também exigem management_mode=myzap. Contas external
podem exibir somente dados locais já autorizados, sem importar/controlar a sessão antiga.

SessionLifecycleGateway expõe createReservedSession, startManagedSession,
restartManagedSession, getQr e requestPairingCode. Cada chamada recebe referência
gerenciada obtida do banco, nunca nome de sessão livre da requisição HTTP.

Criação usa nome reservado explícito, configuração completa e start=false, seguida
de início controlado. Confirmar semântica da versão instalada na etapa 3. Timeout
de criação nunca vira falha confirmada: ler o mesmo nome antes de repetir qualquer
POST. Start/restart também exigem observação do estado após resposta ambígua.

Identificadores distintos:

- creationOperationId: imutável, criado com a reserva; vai nos metadados remotos de criação.
- currentOperationId: tentativa atual de criação/retomada; pode mudar sem alterar os metadados de criação.
- jobId/leaseToken: execução de trabalho, sem conceder propriedade sobre sessão.

Metadados comparados: myzap.accountId e myzap.creationOperationId, junto de providerId
e nome reservado. Falha/ausência de correlação impede adoção ou controle; prefixo
myzap_ não autoriza operação. Conta external retorna conflito e nunca é promovida.
Logout do MyZap revoga somente login local, sem parar/desvincular WhatsApp.
São duas chaves literais de metadata, com valores UUID locais, não campos de telefone.

## Estados e retomada

Estado remoto e estado local têm campos separados. Uma falha de HTTP não comprova
perda de vínculo: guardar lastError/lastObservedAt e manter o último estado conhecido.

| Situação observada | Estado/ação |
| --- | --- |
| Reserva persistida | reserved; uma operação de criação pendente |
| Criação/início em curso | provisioning; não aceitar segunda criação |
| Provedor pede vinculação | awaiting_link; consultar QR/código privado |
| Estado operacional autenticado | connected; agendar importação inicial deduplicada |
| Perda confirmada de autorização | relink_required; aguardar ação explícita |
| Resultado de escrita ambíguo | reconciliation_required; consultar mesmo nome, sem novo nome |
| Erro confirmado de credencial/capacidade/colisão | error com código sanitizado; sem reparo global |

Resume consulta estado e correlação antes de agir. Se sessão estiver conectada, é
no-op; se só o desafio expirou e o provedor ainda o renova, obter novo QR. Se a sessão
gerenciada estiver STOPPED, iniciar. Se FAILED após esgotar os desafios, permitir
restart somente por POST explícito do proprietário, sem logout/delete e na mesma
sessão. Não reiniciar estado desconhecido, conectado ou sessão preexistente.
Necessidade de passo de autenticação não suportado retorna ADDITIONAL_AUTH_REQUIRED,
sem substituição automática por outra conta/sessão.

Resposta de uma operação anterior não regride estado mais recente. Comparar geração
de operação e timestamp do evento quando confiável. Snapshot REST iniciado antes
de um evento de sessão não o sobrescreve na volta; em empate/contradição sem ordem
confiável, preservar estado e agendar uma verificação GET limitada.

A implementação usa job durável verify-session, com slot ativo verification por
conta, para reconciliar empates contraditórios. Usa GET, correlação e versão da
observação; segue leases e até cinco tentativas do worker, inclusive com
provisionamento desligado. Falha terminal de uma operação de conexão não apaga
observação mais recente. Esgotar retries de timeout conserva o estado conhecido;
sem observação, conserva reconciliation_required e permite retomada explícita.

## HTTP público e formato de respostas

Bodies de conexão/resume/sync são objetos JSON vazios e estritos; campos extras
como sessionId, ownerId, providerId ou webhookUrl são rejeitados com 400.
Pairing-code aceita apenas phoneNumber em E.164 com + e 8 a 15 dígitos, validado
antes da chamada; o adaptador remove + se exigido pelo provedor. Nunca persistir
esse body nem respostas de desafio em logs, inbox, jobs ou operação durável.

| Rota | Sucesso e conteúdo |
| --- | --- |
| POST /api/accounts/connect | 202 {accountId, operationId, status} para criação nova/pendente; 200 para conta existente sem nova execução, inclusive conectada ou em erro. Uma conta gerenciada já existente é retornada, sem recriação. |
| GET /api/accounts/:id/connection | 200 {accountId, status, remoteStatus, lastObservedAt, operation, capabilities, lastError}; campos desconhecidos null. Não inclui nome externo nem telefone. |
| GET /api/accounts/:id/connection/qr | 200 {qr: {mimeType: image/png, dataBase64}, expiresAt}; null se validade não informada, sem prazo inventado. Somente imagem validada, sem SVG/HTML externo. |
| POST /api/accounts/:id/connection/pairing-code | 200 {code, expiresAt}; resposta transitória, sem tarefa durável com telefone |
| POST /api/accounts/:id/connection/resume | 202 {accountId, operationId, status}, ou 200 se já conectada |
| POST /api/accounts/:id/sync | 202 {jobId, status}; reutiliza job pendente/em execução, nova execução após término |
| GET /api/accounts/:id/sync | 200 {status, lastSuccessAt, coverage, progress, lastError}; null para dados ainda não conhecidos |

operation é null ou {id, kind, status}. capabilities é {qr, pairingCode, resume},
com booleans determinados pelo adaptador e estado; não prometer capacidade antes
da verificação. Nenhuma dessas respostas inclui configuração ou payload bruto.
GET connection pode atualizar a observação por GET remoto, no máximo uma vez a cada
3 segundos por conta, compartilhando a requisição em curso. Não inicia ou reinicia
sessão. Com integração desligada ou erro transitório, retorna observação local com
lastError/lastObservedAt; não converte conta conectada em vínculo perdido por timeout.

Páginas retornam {items, nextCursor}, nextCursor=null no fim; conversations inclui
syncStatus/lastSyncedAt e messages inclui coverage. Items seguem a ordem decrescente
documentada. Cursor é base64url de estrutura versionada validada (máximo 1 KiB) com
conta, recurso e última chave de ordenação. Não é segredo nem autorização; validar
escopo mesmo que o cliente consiga decodificar/modificar. Nenhum offset remoto é
aceito diretamente do browser como cursor local.

Erros privados usam {error: mensagem pública, code: código estável}. Preservar o
campo error usado pelo frontend da etapa 1; adicionar code sem quebrar auth.
Autenticar e autorizar recurso antes de divulgar estado/limite/capacidade.

| HTTP | Códigos novos principais |
| --- | --- |
| 400 | INVALID_REQUEST, INVALID_CURSOR |
| 401 / 404 | AUTH_REQUIRED / RESOURCE_NOT_FOUND |
| 409 | CONNECTION_NOT_READY, UNMANAGED_ACCOUNT, CHALLENGE_NOT_READY, SESSION_CONFLICT |
| 422 | CAPABILITY_UNSUPPORTED, ADDITIONAL_AUTH_REQUIRED, MEDIA_UNSUPPORTED |
| 429 | RATE_LIMITED; fornecer Retry-After |
| 502 / 504 | PROVIDER_UNAVAILABLE ou PROVIDER_RESPONSE_INVALID / PROVIDER_TIMEOUT |
| 503 | INTEGRATION_DISABLED, PROVISIONING_DISABLED, DATABASE_UNAVAILABLE |

Não devolver detalhes internos do provedor. A enumeração de códigos em contracts
será a fonte compartilhada entre API/frontend; domínio não usa status HTTP.

## Limites e interface

Além do limite de auth existente: conectar/resume até 5 comandos por 10 minutos
por usuário e conta; pairing-code até 1 solicitação por minuto por conta; status/QR
até 30 consultas por minuto por conta. Essas barreiras são no servidor, além dos
botões desabilitados. Limites de GET status e QR são separados por rota/conta, para
não bloquear o polling normal. Um código com resultado ambíguo não é repetido automaticamente;
nova solicitação exige ação do usuário após o intervalo.

Polling status a cada 3 segundos, com backoff até 15 segundos após erro, sem requests
sobrepostas. QR só é consultado em awaiting_link e ao mudar observação/desafio,
com intervalo mínimo de 5 segundos. Parar polling ao sair da tela, logout, aba oculta
ou connected; ao voltar, revalidar estado. Limpar desafio ao conectar/sair/expirar.
Não armazenar QR/código/telefone em storage do browser nem em screenshots de teste real.

Tela indica falha e ação possível; não simula conta conectada. Fake só aparece nos
testes isolados; com produção desabilitada mostrar indisponibilidade e não criar
conta local como efeito de um botão que não pode prosseguir.

## Persistência, deduplicação e transações

Planejar migrations 002_session_lifecycle, 003_inbox_jobs e 004_message_store,
com registro explícito. 002 conserva os campos da 001, acrescenta gerenciamento,
correlação e operações; linhas existentes ficam external e com estado remoto
desconhecido, sem nome reescrito. 003/004 acrescentam fila/projeções e FKs compostas.
Testar evolução de um banco 001 populado e banco vazio até a última migration.
Nomes SQL dos campos de correlação: creation_operation_id, current_operation_id e
webhook_derivation_version; no domínio, usar camelCase. Somente novas reservas myzap
recebem versão de derivação v1; não gerar chave para um vínculo external como efeito da migration.
Datas usam ISO UTC e booleans têm conversão de adaptador. Para operações de conexão,
active_slot=connection e UNIQUE(account_id, active_slot) impedem create e resume
simultâneos; liberar com null em conclusão/falha terminal. Unicidade de tarefa por
tipo não substitui essa exclusão entre tipos de operação.

O domínio terá serviços ConnectionService, SyncService, WebhookIngressService e
MessageProjectionService. Repositórios tipados em UnitOfWork, inclusive account e
provisioning operations, recebem proprietário ou escopo de conta já autorizado.
Nenhuma query SQL/constraint/código SQLITE é tratado diretamente no serviço.
Ampliar AccountRepository com reserva/atualização condicionais, sem API de reatribuir
conta external ao MyZap. Erros do driver são normalizados no adaptador.

Separar identidade de tarefa de exclusividade ativa:

- dedupe_key identifica um trabalho lógico e permanece única em (account_id, type, dedupe_key).
- active_slot nullable tem UNIQUE(account_id, type, active_slot). pending/running
  de sync usam slot constante; ao concluir/falhar definitivamente, liberar com null.
- Reutilizar job ativo não reinicializa status, progresso ou último erro de sync;
  somente a criação de um job novo inicializa esses campos. Checkpoint e orçamento
  de retry do trabalho existente permanecem intactos.
- Primeiro sync usa chave estável initial-sync-v1; execuções manuais posteriores
  recebem chave nova, reutilizada somente por retry daquela execução.
- create tem operação estável por conta; resume pode ter várias operações históricas,
  com somente uma ativa. Não usar chave permanente por tipo para bloquear toda execução futura.

Duplicata de conexão em andamento retorna a operação reservada. Conta existente em
error/reconciliation_required retorna sua identidade e estado, sem enfileirar nova
criação por connect; resume decide ação permitida. SESSION_CONFLICT não é recuperado
automaticamente e exige diagnóstico administrativo, sem adotar o alvo encontrado.

Na aquisição do job, incrementar attempts e atribuir lease/token atomicamente.
Na conclusão, exigir token e lease válidos e finalizar projeção/evento/job juntos.
Worker que perdeu posse não confirma nem aplica mudanças. Efeitos HTTP são fora
da transação: quando a chamada teve resultado ambíguo, o próximo dono reconcilia.
Não prometer fencing remoto do WAHA; nomes imutáveis, correlação e operações
limitadas reduzem os efeitos de workers que perdem lease durante I/O.

Sync faz orçamento máximo de 60 chamadas ou 5 minutos por job, retomando cursor
persistido em nova fatia quando necessário. Não marcar cobertura complete só porque
atingiu o orçamento/limite de conversas. Reiniciar manualmente permite varredura
nova sem apagar dados locais; cobertura refere-se apenas ao que o provedor disponibiliza.
Fatiamento normal mantém o mesmo job lógico e seu active_slot: persistir checkpoint,
limpar lease e voltar a pending. Uma fatia concluída com progresso reinicia attempts
para zero; não é uma falha. As 5 tentativas limitam falhas consecutivas da fatia,
não a quantidade de páginas de uma importação saudável. Liberar o slot somente no
fim lógico ou falha terminal. Testar importação que precise de mais de cinco fatias.

Normalizar IDs de mensagem entre REST/webhook/edição/exclusão no adaptador antes
do upsert. ID serializado do WAHA e ID original do protocolo não são automaticamente
iguais. Preservar aliases com escopo de conta/conversa quando a correspondência for
comprovada; colisão/target não resolvido mantém marcador pendente, sem unir mensagens
por texto/data/telefone. Se exigir tabela de aliases, incluí-la em 004_message_store
com unicidade de escopo, não em uma migration antiga modificada.

## Segredo do webhook e desafios

Master é 32 bytes aleatórios representados por 64 caracteres hex, validado e guardado
no ambiente seguro. Derivação v1: HMAC-SHA256 com master decodificado de hex como chave
e UTF-8 de JSON.stringify(["myzap-webhook-v1", providerId, accountId, externalSessionId])
como mensagem. Resultado hex minúsculo de 64 caracteres é a string configurada em
hmac.key do nosso destino. A verificação HMAC-SHA512 do body usa essa string como
chave UTF-8, não o master nem a decodificação hex do resultado derivado.

Guardar derivation_version=v1 na reserva. Não regenerar master silenciosamente
no startup/restore; contexto e IDs são estáveis mesmo após resume. Mudança de master
exige migração/rotação própria das sessões gerenciadas, fora desta etapa.
Testar determinismo e separação entre contas/provedores com segredos sintéticos.

Verificar assinatura nos bytes originais, manter body_hash calculado antes de
sanear, mas nunca persistir QR/código/chave contidos em campos de desafio. Rejeitar
ou sanear esses campos antes de inbox/jobs; persistir estado e referências, não o
desafio. Leitura futura para replay usa payload saneado e não tenta validar HMAC
novamente sobre bytes diferentes. Chaves/hash de deduplicação preservam a identidade.

## Limites de mídia e exclusão

Quota de cache inclui arquivos completos e reservas para downloads em andamento.
Concorrência de downloads máxima 2, timeout de conexão/idle 10 segundos e deadline
total 60 segundos; limite de bytes vale mesmo sem Content-Length. Reserva insuficiente
gera erro controlado e não inicia download ilimitado. Não usar servidor estático
do frontend para servir cache. HEAD sem arquivo completo retorna 409 MEDIA_NOT_READY;
GET autorizado faz aquisição controlada. Conteúdo revogado retorna 410 MEDIA_REVOKED
após autorização, mesmo que bytes antigos ainda aguardem remoção física.

GET de mídia revalida permissão e tombstone depois do download, antes de servir e
publicar cache; revogação cancela download/stream ativo quando possível. Remoção
de disco é tarefa pós-commit idempotente. Não prometer recolher bytes já entregues
ou restaurar estado anterior de backups históricos. Backup de mensagens obedece
política de retenção a definir antes do piloto ampliado.

Manutenção e reserva de quota reconciliam arquivos UUID sem referência no banco,
incluindo temporários abandonados por crash. Publicação de arquivo e referência
é serializada com a limpeza; arquivos ativos são protegidos. A reconciliação não
segue links, não percorre subdiretórios nem apaga arquivos de outros formatos.

## Casos adicionais obrigatórios de teste

- Flags bloqueiam reserva/escrita real sem quebrar leitura local e recepção permitida de eventos.
- Resume de FAILED usa somente restart da sessão gerenciada; connected é no-op; sessão external é recusada.
- Segunda sincronização após sucesso/falha pode executar, mantendo dedupe de um evento já processado.
- Finalização com lease vencido não modifica projeção; snapshot REST atrasado não regride conexão.
- REST e webhook com representações distintas do mesmo ID convergem; alias incerto não mistura mensagens.
- HMAC derivado é igual antes/depois de reinício e restore; troca de conta/provedor/contexto invalida assinatura.
- Telefone de pairing e desafios não aparecem no banco/logs/storage, inclusive em erro, evento bruto e crash simulado.
- Revogação durante download impede novo acesso; HEAD/Range respeitam autorização, cache e estado da mensagem.

## Fontes de compatibilidade

Adicionar FFmpeg/ffprobe como pré-requisito dos testes de mídia no ambiente local,
CI e imagem da etapa 2. Usar áudio de tom sintético pequeno e sem fala pessoal;
ausência das ferramentas é falha de pré-requisito, não teste silenciosamente ignorado.
Não adicionar player/conversão de compatibilidade de navegador a esta etapa.

[WAHA — sessões e QR](https://waha.devlike.pro/docs/how-to/sessions/#get-qr)
documenta expiração de desafios e necessidade de restart após esgotamento. A tabela
geral e exemplos de QR apresentam métodos diferentes; implementar método do contrato
validado no adaptador e homologar na versão instalada na etapa 3, sem tentativa
automática de método alternativo após um erro. A sequência de criação separa
create/start para configurar a sessão antes da vinculação.
