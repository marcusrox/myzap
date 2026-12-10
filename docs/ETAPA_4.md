# Etapa 4 — PWA utilizável

Data da revisão: 09/12/2026. Estado: implementação local entregue para homologação
em aparelhos reais. Lista, mensagens, fotos/zoom, áudio com avanço/retrocesso,
histórico, retorno do segundo plano/bloqueio, recuperação da rede e logout
confirmados pelo usuário nos dois aparelhos. Testes de recibos ainda pendentes.
Referências: [PRD](PRD.md), [arquitetura](ARCHITECTURE.md),
[plano](IMPLEMENTATION.md) e [homologação anterior](ETAPA_3.md).

## Consolidação das melhorias em 09/12/2026

- Interface compacta no celular, ícones compartilhados e barra única para paginação
  de conversas e atualização do histórico. Efeitos de hover das conversas restritos
  a dispositivos com mouse, evitando seleção visual presa após toque.
- Configurações em dialog com conexão do WhatsApp e temas claro/escuro salvos por usuário
  no navegador. Fechar por Escape devolve o foco ao botão de abertura.
- Prévias autenticadas de imagens em JPEG de até 560 px, com carregamento sob demanda,
  cache, limites de tamanho e proteção de acesso/revogação. O original só é solicitado
  ao abrir o visualizador, que oferece zoom até 4× e tentativa após erro.
- Fotos citadas acessíveis mesmo fora da página carregada; citações de originais
  revogados não expõem corpo nem mídia. Cabeçalhos de álbuns mostram contagens;
  o reparo de tipos reconhece álbuns antigos preservando identidade e datas.
- Ícones da PWA atualizados e rotina de geração preservada em
  `scripts/generate-icons.mjs`.

Revisão local: lint, typecheck, build, 102 testes Vitest e nove testes Playwright
aprovados no Windows com FFmpeg/ffprobe. Playwright usa banco temporário e provedor
simulado; cobre aparência/persistência do tema, larguras de 320 a 1280 px, vínculo,
imagens e citações, zoom, recuperação de falhas, foco, histórico, áudio, recibos,
logout, atualização de conversas e cache público da PWA. Capturas da interface
clara, ajustes escuros e visualizador móvel inspecionadas.

Na revisão automatizada, a homologação física ainda estava pendente; o resultado
posterior informado pelo usuário está registrado na seção seguinte.
Sem nova migration, alteração de dados do piloto ou implantação nesta revisão.
Notificações e envio continuam na etapa 5.

## Resultado dos testes físicos informado em 09/12/2026

Usuário informou os seguintes resultados para Samsung Galaxy S21 e iPhone:

| Cenário | Resultado informado |
| --- | --- |
| Fotos e zoom | OK |
| Áudio e avanço/retrocesso | OK |
| Histórico | OK |
| Retorno do segundo plano e bloqueio | OK |
| Recuperação da rede | OK |
| Logout | OK |
| Ausência de recibos com preferências desligadas | Ainda não testado |
| Recibos autorizados | Ainda não testado |

O relato não especifica uso do formato alternativo de áudio, modelo do iPhone
ou versões atuais dos sistemas. iOS 27.2 foi informado anteriormente; não foi
reconfirmado neste retorno. Não considerar os testes de recibos aprovados nem a
homologação completa. Validar com o remetente na conversa controlada; confirmar
reprodução também confirma leitura daquele áudio.

Decisão posterior em 09/12/2026: usuário adiou os testes físicos de recibos para
iniciar a especificação da etapa 5. Permanecem pendentes; não bloqueiam esse avanço
nem devem ser convertidos em resultados aprovados.

## Decisões confirmadas e detalhes pendentes

- Confirmado: manter aplicação na estação, em `https://myzap-dev.idevs.com.br`,
  separada do hostname de webhook. DNS/túnel configurados e HTTPS verificado.
- Confirmado: manter recibos opcionais, false por padrão, e ação explícita para
  marcar como lida nesta etapa.
- Disponíveis: iPhone do usuário, cuja conta já está vinculada ao MyZap, e Android
  de Pablo para enviar/receber mensagens de teste. Sem necessidade de um terceiro
  WhatsApp ou adoção de sessões anteriores.
- Confirmado: Android de Pablo também testará a PWA com acesso do proprietário.
- Confirmado: reprodução pode ser confirmada com a preferência geral de leitura
  desligada, mediante aviso explícito de que isso também confirma leitura daquele
  áudio. O consentimento é capturado ao iniciar a reprodução, sem efeito retroativo.
- Aparelhos informados: iPhone com iOS 27.2 e Galaxy S21 com sistema atualizado.
  Faltam modelo do iPhone e versão exata do Android.
- Usuário confirmou lista, mensagens e áudio funcionando nos dois aparelhos.
  Relatou conversas duplicadas e sem nome; correção descrita nas evidências abaixo.

## Objetivo e escopo

Entregar navegação móvel para consultar conversas individuais/grupos, acompanhar
mensagens e ouvir áudio na conta exclusiva já vinculada. Preservar identidade
visual, autenticação por convite, isolamento e vínculo existentes. Uma conta por
usuário. Não substituir nem recriar a sessão do piloto ao atualizar a interface.

Inclui: histórico local paginado, estados de conexão/sync/rede, atualização por SSE,
leitura local, áudio com seek e alternativa de formato, manifest e service worker.
Recibos opcionais confirmados; read antes de played com o aviso aprovado.
Sem compositor de mensagens nesta
etapa. Envio, gravação de áudio e Web Push permanecem na etapa 5; PostgreSQL na 6.
Não incluir presença/digitando, status/canais, busca global ou administração de grupos.

Imagens/documentos já existentes no histórico devem ter representação reconhecível
e ação autenticada de abrir/baixar quando suportado. Não baixar mídia ao listar
histórico. Conteúdo revogado ou de visualização única não deve ser recuperado.

## Base existente e lacunas

| Disponível | Trabalho desta etapa |
| --- | --- |
| Login/cadastro/logout e vínculo por QR | Integrar navegação após login e reconexão |
| GETs de conversas, mensagens e sync | Tipar contratos públicos e consumi-los na interface |
| Webhook, projeções, worker e scheduler | Sinalizar alterações já persistidas ao navegador |
| Mídia privada com HEAD/Range e cache | Player, alternativa de formato e homologação móvel |
| Preferências persistidas com defaults false | API/UI de alteração e comandos autorizados |
| E2E com setup/teardown corrigido | Fluxos de conversa, áudio, isolamento e PWA |

SSE, posições de leitura local, comandos de recibo, conversão de áudio e service
worker foram implementados. Interface usa React/fetch e EventSource nativo; service
worker gerado no build com allowlist de arquivos públicos. TanStack Query e Workbox
eram propostas, e não foram necessários para esta entrega. Sem dependências novas.

## Acesso HTTPS durante o piloto

Celular não acessa o PC por localhost. Instalação/service worker precisam de
contexto seguro; o piloto deve usar HTTPS e a mesma origem para interface e API.
Servir o build pelo Fastify, sem publicar Vite/HMR, usando cookie Secure HttpOnly
com prefixo __Host- e PUBLIC_ORIGIN exata. A configuração atual ativa esses cookies
com NODE_ENV=production; confirmar todo o comportamento nesse modo antes de expor.
A origem HTTPS e o cookie de produção exigem novo login; não copiar cookies/tokens
do localhost nem reaproveitar desafios de vínculo. A sessão WhatsApp no backend
permanece a mesma. Convites novos usam a PUBLIC_ORIGIN da aplicação móvel.

Para o acesso aprovado na estação: acrescentar uma regra de hostname específica para a aplicação,
preservando a regra restrita do hostname de webhook e o catch-all 404. No hostname
da interface, publicar somente rotas da PWA e API necessárias; bloquear /integrations,
/health, arquivos de configuração e diagnósticos. Conferir a ordem das regras e
as respostas HTTP em ambos os hostnames. Não habilitar trustProxy global nem mudar
sessões WAHA. Credenciais do túnel permanecem fora do Git. A estação precisa estar
ligada para servir dados; não prometer disponibilidade contínua.

## Navegação e histórico

- Após login: lista de conversas; conta sem vínculo usa o fluxo de conexão existente.
  Celular mostra lista ou conversa com voltar; desktop pode mostrar duas colunas.
- Lista combina individuais/grupos, identifica grupos e mostra nome disponível,
  horário e contagem local de não lidas. Sem nome, usar identificação neutra, sem
  transformar qualquer JID em telefone. Preview de texto pode ser truncado na UI.
- Conversa mostra texto como texto seguro, direção, horário, participante de grupo
  quando disponível, edição, revogação e referência citada disponível localmente.
  Não buscar histórico remoto adicional só para resolver uma citação ausente.
- Buscar a página recente primeiro; API retorna ordem decrescente, tela ordena
  cronologicamente. Carregar anteriores preserva âncora/posição de rolagem.
  Deduplicar por ID interno e atualizar mensagens editadas/revogadas sem ressuscitar
  conteúdo. Paginação de lista sujeita a nova atividade deve permitir atualizar o topo.
- Mensagem nova não desloca quem está lendo mensagens anteriores: oferecer indicador
  para ir às novas. Na posição final, acompanhar chegadas sem saltos inesperados.
- Diferenciar carregando, vazio, erro, offline, vínculo necessário e histórico
  parcial. Manter janela remota de até 50 conversas/50 mensagens por conversa;
  paginação local não promete ampliar essa importação. Sync manual reutiliza a fila.
- Controles acessíveis por teclado/leitor de tela, foco previsível ao voltar,
  áreas de toque adequadas e layout sem rolagem horizontal em largura móvel.

## Estado de leitura local

Visualização local, recibo observado de mensagem enviada e recibo enviado pelo
MyZap são estados distintos. Não usar ack como posição de leitura local.

Registrar visualização apenas de mensagens efetivamente visíveis na conversa ativa,
com documento em primeiro plano. Persistir pelo servidor para manter consistência
entre sessões do mesmo usuário. Pré-busca, SSE, importação, aba oculta e scroll que
não mostrou a mensagem não avançam leitura. Não marcar toda a conversa ao abri-la.

Proposta de contagem local: ao ativar a etapa 4, registrar um marco inicial por conta;
histórico anterior não aparece todo como novo. Mensagens recebidas posteriores ao
marco podem ficar não lidas, inclusive recuperadas por sync. Estado por mensagem
evita perder chegadas atrasadas ao avançar um simples cursor de horário. Mensagens
sem horário confiável não ganham classificação inventada. Contagem é do MyZap,
não uma reprodução garantida da contagem do WhatsApp oficial.

## SSE e consistência

GET `/api/accounts/:accountId/events`, autenticado pelo cookie da mesma
origem; sem token em query string. Somente proprietário. Emitir avisos de invalidação
com revisão da conta, sem corpos de mensagens, telefone ou credenciais.

Alterações de mensagem, conversa, conexão, sync e leitura local atualizam revisão
durável dentro da mesma transação dos dados. Publicar somente dados confirmados.
Um observador compartilhado por conta pode consultar essa revisão; não introduzir
broker, tabela por cliente ou consultas remotas WAHA no SSE.

Evento inicial/reconexão/retorno ao primeiro plano provocam revalidação HTTP das
consultas. Não prometer replay completo do stream; histórico durável fica no banco.
Usar heartbeat, limite de conexões, backpressure e encerramento no shutdown. Revalidar
sessão periodicamente e fechar por expiração/revogação. 401 limpa estado privado.
Na perda do SSE, indicar reconexão e permitir atualização HTTP com atraso limitado.
Não acumular retries nem transformar polling local em sync remoto contínuo.

## Áudio e mídia

Player HTML acionado por gesto: play/pause, progresso, seek, duração quando conhecida
e estados de carregamento/erro. Sem autoplay ou pré-download do histórico; apenas
um áudio toca por vez. Pausar ao sair da conversa, sair da conta ou encerrar sessão.
Não prometer reprodução com tela bloqueada ou continuidade em segundo plano.

Tentar original OGG/Opus quando suportado e tratar também falhas reais de decode.
Propor alternativa MP3 produzida no backend sob demanda quando necessário, sem
alterar o original. Suporte declarado por canPlayType não substitui teste no aparelho.
Não presumir que todo Safari exige conversão: WebKit documenta Ogg/Opus a partir
de iOS 18.4. A matriz aprovada e os testes reais definem compatibilidade.

Representação alternativa continua privada: autorização por proprietário antes de
cache/bytes, HEAD/Range, MIME correto, no-store, quota/TTL comuns e invalidação na
revogação. Deduplicar conversões; limitar concorrência, tempo de FFmpeg e tamanho de
saída. Iniciar processo com argumentos tipados, sem shell/URL fornecida pelo cliente.
Cancelar trabalho/stream ao revogar. Arquivo indisponível mostra erro recuperável,
sem repetição infinita nem troca silenciosa para URL pública do provedor.

## Recibos opcionais

Duas preferências persistidas por usuário, false por padrão, com a dependência de
autorização read/played explicitada na UI. Ativação
não aplica recibos a histórico já carregado/reproduzido. Leitura automática, se
ativada, só para mensagens que se tornem visíveis depois da ativação, em primeiro
plano. Reprodução, se ativada, só após evento real de playback iniciado por gesto;
download, seek, preload, pause ou erro não contam. Informar que iniciar a reprodução
pode confirmar o áudio; não exigir ouvir o arquivo inteiro para comunicar played.
O consentimento deve contemplar também leitura daquele áudio conforme a regra
escolhida. Não enviar read implicitamente só por a preferência played estar ativa
sem a autorização correspondente na interface.

Ação explícita no menu da conversa: “Marcar mensagens exibidas como lidas”.
Mostrar que a ação envia confirmação ao WhatsApp, independentemente da preferência
automática desligada. Enviar IDs recebidos e carregados até aquele momento; não
incluir mensagens futuras ou o restante desconhecido do histórico. Nenhum GET,
worker de sync ou scheduler emite esses comandos.

Criar gateway de recibos separado do gateway GET e do provisionamento. Backend
resolve sessão, conversa, IDs externos completos/aliases e participante de grupo a
partir dos registros autorizados. Cliente envia somente IDs internos e chave de
comando. Rejeitar mistura entre contas/conversas, mensagens revogadas, IDs inválidos
e lotes excessivos; não usar endpoint genérico de encaminhamento ao WAHA.

Allowlist implementada: POST /api/sendSeen, com messageIds não vazio e type read/played,
se confirmado na instalação GOWS. Para áudio, a documentação orienta read antes de
played. Registrar separadamente o resultado de cada fase; se read falhar/não tiver
autorização ou ficar ambíguo, não avançar silenciosamente para played. Se read for
confirmado e played falhar, não afirmar reprodução confirmada. Sem fallback para
“ler toda conversa”. Capacidade
insuficiente mantém ação indisponível; não afirmar sucesso. Configurar habilitação
de recibos independente de WAHA_PROVISIONING_ENABLED, desabilitada por padrão.

Persistir comando/resultado com dedupe. Desligar preferência cancela comandos
automáticos ainda não enviados; revalidar consentimento no worker. Resultado remoto
ambíguo não permite reenvio cego. Interface distingue pendente, confirmado, falhou
e resultado desconhecido. Homologação desses comandos usa somente mensagens de teste
na sessão nova. Confirmar ausência/presença dos recibos com o remetente; outros
dispositivos podem emitir recibos independentemente do MyZap.

## Contratos e persistência

Preservar GETs e cursors existentes. Acrescentar tipos públicos de conversa,
mensagem, mídia, sync, leitura local, preferências e eventos em packages/contracts.
Campos de apresentação novos exigem consultas de repositório; UI não consome _data.

| Contrato novo | Finalidade |
| --- | --- |
| GET /api/accounts/:id/events | Invalidação SSE da conta autorizada |
| POST /api/accounts/:id/conversations/:conversationId/local-read | IDs internos efetivamente vistos; sem escrita WAHA |
| GET/POST /api/preferences | Ler/alterar preferências |
| POST /api/accounts/:id/conversations/:conversationId/receipts | Comando explícito/automático validado |
| GET /api/accounts/:id/receipt-commands/:commandId | Resultado próprio do comando |
| GET/HEAD /api/accounts/:id/media/:mediaId?format=original\|mp3 | Representação privada validada |

Definir schemas Zod, limites e erros tipados antes de implementar cada fatia.
Rotas privadas mantêm no-store, Origin para comandos e isolamento por proprietário.
Somente opções de formato fechadas; nunca aceitar paths/URLs livres.

Migrations incrementais a partir de 005: estado local/marco de acompanhamento,
revisão da conta, representações de mídia e comandos de recibos.
Escolher separação das migrations conforme fatias implementadas; não alterar
001–004. Atualizar testes de migrations, readiness e smoke que hoje esperam quatro
versões. Banco local real recebe backup com API parada antes de novas migrations;
preservar IDs, histórico, segredo HMAC e correlação da sessão existente.

## PWA, sessão e privacidade

Manifest com nome, ícones, start_url/scope, cores e display standalone. Instalação
com orientação específica para Android/iPhone; não depender de um prompt automático.
Atualização do service worker deve ser oferecida sem interromper áudio/leitura.

Cache offline apenas da interface pública e assets versionados. Excluir /api,
SSE, /integrations, /health, desafios QR/código e toda mídia privada. Não persistir
mensagens, preferências privadas ou tokens em Cache Storage, IndexedDB ou localStorage.
Sem rede, a interface instalada mostra indisponibilidade; histórico fica disponível
quando o backend está acessível, mesmo com WAHA offline. Não prometer histórico
offline no telefone nem envio/recibos offline automáticos.

Logout, troca de usuário e expiração cancelam requests/SSE, pausam áudio, revogam
object URLs e limpam caches de estado em memória. Notificar outras abas sem conteúdo
privado. Logout sem rede limpa a interface, mas não deve alegar revogação remota já
concluída; manter intenção de saída sem credenciais e concluir revogação ao reconectar,
antes de restaurar automaticamente a sessão anterior.

## Sequência de implementação e aceite

1. Registrar aparelhos; regra read-played e HTTPS aprovados e implementados.
2. Contratos e estado local; conversas/grupos, páginas e navegação responsiva.
3. SSE, revalidação, conexão/sync/offline e limpeza de sessão.
4. Player e conversão privada; mídias e erros/revogações.
5. Recibos conforme consentimento definido; manifest/service worker e instalação.
6. Migrations/contratos, E2E sintéticos e homologação real na matriz escolhida.

Aceite automatizado: isolamento entre dois usuários em HTTP/SSE/mídia/comandos;
paginação com empates/chegadas e scroll preservado; edições/revogações aplicadas;
SSE após commit, reconexão/revogação de login; defaults sem recibos; limites e
dedupe de comandos; Range e fallback privado; logout sem vazamento; service worker
sem cache privado. Nenhum teste usa .env real, sessão piloto ou WAHA externo.
Manter lint, typecheck, build, Vitest e E2E passando com encerramento normal.

Aceite em cada aparelho: login na origem HTTPS, instalação e abertura standalone,
individuais/grupos, paginação, texto em tempo real, rolagem, áudio/seek/alternativa,
interrupção/retorno ao app, perda/retorno de rede e logout/troca de usuário. Com
preferências desligadas, confirmar ausência de recibos no remetente;
testar opt-in e ação explícita apenas nos IDs selecionados. Registrar versões e
resultados separados, sem telefone/conteúdo/desafios em evidências públicas.

## Fontes técnicas consultadas em 07/12/2026

- [MDN — contextos seguros](https://developer.mozilla.org/en-US/docs/Web/Security/Defenses/Secure_Contexts): requisito de contexto seguro para service worker.
- [WebKit — Safari 18.4](https://webkit.org/blog/16574/webkit-features-in-safari-18-4/): suporte a Ogg/Opus no iOS 18.4; teste real continua obrigatório.
- [WAHA — envio de recibos](https://waha.devlike.pro/docs/how-to/send-messages/): escopo de messageIds e participantes.
- [WAHA — releases](https://github.com/devlikeapro/waha/releases/tag/2026.11.1): anúncio de type read/played em sendSeen. Homologar contrato na instalação; documentação não autoriza envio.

## Evidências da implementação local

- Migrations 005_pwa e 006_media_variants: leitura local/marco inicial, revisão
  transacional, comandos/tentativas de recibo e variantes privadas de mídia.
  Triggers de revisão são específicos do adaptador SQLite; PostgreSQL exige
  implementação equivalente na etapa 6. Migrations 001–004 preservadas.
- Backend: SSE com revalidação de sessão e encerramento antes do fechamento HTTP;
  páginas enriquecidas; leitura local atômica; preferências; comandos no worker
  existente. Tentativas ambíguas não são repetidas automaticamente. Gateway de
  recibos verifica sessão/correlação remota antes do POST restrito a sendSeen.
- MP3 sob demanda, um conversor por vez, timeout de 30 segundos, limite de bytes e
  quota/TTL compartilhados com originais. Revogação bloqueia ambas representações.
- Frontend: individuais/grupos, paginação, rolagem preservada, SSE/revalidação,
  áudio, mídia autenticada, preferências e confirmação explícita. Shell instalável
  com ícones e atualização do service worker oferecida ao usuário. Sem cache privado.
- Lint, typecheck e build aprovados; 98 testes Vitest e sete cenários Playwright
  aprovados, com saída normal. Novos casos cobrem consentimento, resultado ambíguo,
  revogação, correlação, leitura atômica, revisão após commit, MP3 privado, SSE,
  atualização da conversa, ausência de recibos por padrão, opt-in e cache da PWA.
- Smoke compilado valida registro completo de migrations, autenticação, prontidão
  e FFprobe. Docker/Linux continuam sem homologação neste computador.
- Piloto atualizado após backup em backups/stage4-before.sqlite. IDs de usuários,
  sessões de login, conta, mensagens, eventos e mídia preservados; oito migrations,
  integrity_check ok e nenhuma falha de chave estrangeira. Segredo HMAC preservado.
- Aplicação em https://myzap-dev.idevs.com.br com NODE_ENV=production e cookies
  Secure; exige novo login em relação ao localhost. Gateway de recibos habilitado,
  preferências individuais preservadas desligadas. Nenhum recibo real enviado pelos
  testes de desenvolvimento; homologação usa consentimento e mensagens controladas.
- HTTPS público: página/manifest/service worker/ícone retornam 200; APIs sem cookie
  retornam 401; saúde/.env/webhook no hostname da aplicação retornam 404. Hostname
  de webhook continua recusando raiz e /api. Configuração em arquivo no perfil local,
  com cópia da configuração anterior; credenciais permanecem fora do Git.

### Correção de identidade e nomes das conversas

Migration 007_conversation_identity registra aliases e fusões lógicas, sem apagar
IDs, mensagens ou mídias. Apenas relações PN/LID comprovadas pelos metadados do
WAHA permitem agrupar conversas; nomes iguais ou semelhança de números não bastam.
IDs antigos continuam resolvendo a conversa canônica; paginação, leitura local,
recibos e revogações consideram os membros comprovados da mesma conversa.
SSE atualiza também as páginas já carregadas, removendo entradas incorporadas.

Enriquecimento de nomes usa somente GET de metadados, com orçamento limitado e
cache diário. Nomes de contatos/grupos têm prioridade sobre o nome enviado pelo
remetente. Sem nome disponível, a lista apresenta um identificador distinto; LID
não é interpretado como telefone. Canais e broadcasts ficam fora da lista suportada.

Reparo do piloto em 07/12/2026: backup conversation-identity-before.sqlite,
migration 007 e execução administrativa com API parada. Oito aliases reconciliados;
39 de 67 conversas com nome disponível (antes, 25), nenhum grupo sem nome.
Todos os IDs anteriores preservados; integrity_check ok e nenhuma falha de FK.
Backup posterior criado em backups/conversation-identity-validated.sqlite.
A contagem de conversas lógicas permaneceu 67; isso não comprova que toda duplicata
percebida pelo usuário foi eliminada. Posteriormente o usuário confirmou nomes dos
grupos e nenhuma duplicação percebida após atualizar e instalar a PWA nos dois aparelhos.

Para repetir o reparo administrativo: parar a API, criar backup e executar os
comandos abaixo na raiz, com o ambiente local configurado. Reiniciar a API ao final.
O reparo consulta metadados remotos por GET e altera apenas o banco local.

```powershell
pnpm db:backup --db ./data/myzap.sqlite --destination ./backups/antes-do-reparo.sqlite
pnpm exec tsx apps/api/src/cli.ts repair-conversations --db ./data/myzap.sqlite
```

Usar um destino de backup novo a cada execução. O comando exige as migrations
atuais e o lock exclusivo do banco; não executar junto da API.

### Nomes de remetentes dos grupos

Corrigido descarte de Info.PushName em mensagens de grupo. Migration
008_participant_names mantém nomes por conta e identificador de participante;
SenderAlt só associa PN/LID quando descreve exatamente o remetente daquela mensagem.
O identificador original continua sendo usado por recibos e operações de mensagem.
Nomes de contatos disponíveis têm prioridade sobre nomes de perfil; nomes mais
antigos não substituem os mais recentes de mesma prioridade. Alterações invalidam
as páginas via revisão/SSE. API retorna participantName separado de participant;
a interface usa o nome, ou o identificador quando não há nome disponível.

Reparo local em 07/12/2026: backup backups/before-participant-names.sqlite, API
parada e migration 008. Eventos já validados pelo webhook e metadados GET do WAHA
permitiram resolver 59 de 62 remetentes distintos do histórico recebido de grupos.
Os três restantes não tiveram nome fornecido pelo provedor. IDs anteriores e
vínculos preservados, integrity_check ok e nenhuma falha de FK; zero comandos de
recibo e preferências desligadas após o reparo. Novas mensagens e páginas de
sincronização também passam a aproveitar o nome fornecido pelo WAHA.

Para repetir, com API parada e backup novo, após aplicar as migrations:

```powershell
pnpm exec tsx apps/api/src/cli.ts repair-participants --db ./data/myzap.sqlite
```

O comando limita consultas de metadados a orçamento de 60 GET por conta (LID pode
usar dois GET) e não envia mensagens ou recibos. Validação visual no aparelho
após atualizar a PWA continua pendente.

### Conversas provisórias e ordenação

Usuário confirmou nomes dos remetentes após atualizar a PWA. Investigação posterior
identificou seis conversas compostas somente de placeholders de message.ack, sem
conteúdo ou horário de envio. A criação desses registros antecedia o reparo dos nomes.

A lista agora exige pelo menos uma mensagem com sent_at e content_state diferente
de pending; registros provisórios permanecem no banco e podem ser completados
quando o conteúdo chega. Não são apagados eventos, mensagens ou aliases.
Ordenação e cursores usam o maior horário de envio das mensagens exibíveis,
considerando todos os membros de uma conversa unificada. Atualizações de status,
edições e revogações não avançam a atividade armazenada de conversas existentes;
timestamps antigos inflados por status ou sincronização não determinam a lista.
Mensagens apagadas ou não suportadas continuam visíveis quando têm horário e
estado exibível. Nenhuma migration ou reparo destrutivo foi necessário.

Verificação no piloto: 76 conversas lógicas armazenadas, 70 visíveis e seis ocultas;
todas as ocultas continham somente registros pending sem sent_at. Backup anterior
em backups/before-provisional-conversations.sqlite. Testes cobrem evento preservado,
placeholder completado com mesmo ID/ack, ordenação, paginação com empates e aliases.

### Reações e comentários

Usuário confirmou que as conversas provisórias desapareceram. Os avisos genéricos
restantes no grupo analisado eram 12 encReactionMessage e três encCommentMessage.
Todos traziam targetMessageKey.ID e uma publicação correspondente no histórico local.

Normalização passa a reconhecer reactionMessage, encReactionMessage, commentMessage
e encCommentMessage. Tipos conhecidos têm rótulos específicos; quando emoji/texto
não vêm legíveis, content_state unavailable mantém essa limitação explícita, sem
fabricar conteúdo nem interpretar encPayload. Reações em texto vazio são exibidas
como removidas. Formatos de visualização única continuam bloqueados.

reply_to guarda a referência da publicação; targetMessageKey/key aceitam ID/id e
remoteJID/remoteJid, rejeitando referências explícitas a outra conversa. A API
resolve a mensagem dentro da conta e conversa canônica (incluindo aliases), devolve
trecho de até 240 caracteres mesmo fora da página carregada e oculta conteúdo
revogado. Na interface, a publicação é identificada e, se carregada, o botão
“Ver publicação original” rola até ela e move o foco. Sem mensagem correspondente,
o app informa que a publicação não está disponível; não busca conteúdo remoto
implicitamente. Previews também distinguem reação e comentário.

Em 07/12/2026, backup backups/before-message-addons.sqlite e reclassificação local
de 15 mensagens, com API parada. Nenhuma migration necessária. Eventos, aliases,
contas, mídia e nomes de participantes permaneceram iguais ao backup; IDs, horários
e acknowledgements das mensagens preservados, integrity_check ok, nenhuma falha
de FK e zero comandos de recibo. Uma repetição não altera registros já classificados.

Para aplicar a históricos antigos, com API parada, migrations atuais e backup novo:

```powershell
pnpm exec tsx apps/api/src/cli.ts repair-message-kinds --db ./data/myzap.sqlite
```

O comando lê apenas eventos locais processados, da sessão gerenciada correspondente,
e altera tipo/estado/referência de mensagens existentes não revogadas. Não faz chamadas
ao WAHA nem recria mensagens. Conteúdo já decodificado não é substituído por uma
cópia cifrada posterior. Testes cobrem formatos legíveis/cifrados, remoção de reação,
limites de conversa, revogação e associação fora da página; UI móvel inspecionada
com dados sintéticos. Validação visual do usuário na PWA pendente.

### Recuperação do conteúdo cifrado de reações/comentários

Consultas GET ao WAHA 2026.11.1/GOWS/CORE confirmaram que a API mantém os conteúdos
encReactionMessage/encCommentMessage cifrados, mas as duas publicações originais
conservam messageContextInfo.messageSecret. A prova em memória autenticou os 15
payloads. A sessão usa storage padrão (messageSecrets habilitado) e não assina
message.reaction; nenhum ajuste remoto foi necessário para recuperar esses dados.

Backend implementa recuperação autenticada com HKDF-SHA256 e AES-256-GCM, conforme
o protocolo [Whatsmeow](https://github.com/tulir/whatsmeow/blob/main/msgsecret.go).
Chave derivada considera ID original, identidades comprovadas dos remetentes PN/LID
e finalidade Enc Reaction/Enc Comment. Decodificação protobuf limitada aos campos
de emoji e texto simples/extendedTextMessage, com limites de tamanho, campos e
UTF-8. Conteúdo adulterado, chave ausente ou formato desconhecido mantém unavailable.

Original é consultado por GET com downloadMedia=false, na sessão e conversa da
mensagem. Gateway confere ID, conversa e bloqueio de visualização única; recuperação
não busca chave de original localmente revogado. Chaves ficam apenas em memória,
com buffers derivados e plaintext temporário limpos, sem banco, logs ou resposta
pública. O banco guarda somente corpo decodificado/estado da mensagem existente.

Recebimento por webhook tenta recuperar antes da projeção e fora da transação SQL;
falha opcional não bloqueia ingestão. Sincronização recupera no máximo oito conteúdos
por fatia, contabilizando o GET no orçamento total de 60 consultas. Mensagens já
decodificadas não consomem novas consultas; snapshots cifrados não sobrescrevem
corpo disponível, edições ou revogações. Preferências de recibos não são alteradas
e recuperação não enfileira comandos de recibo.

Em 07/12/2026, com API parada e backup backups/before-addon-content-recovery.sqlite,
foram recuperadas as 12 reações e os três comentários, sem indisponíveis restantes
nesse lote. Comparação com backup: somente body/content_state das 15 mensagens e
revisões da UI alterados; IDs, horários, relações, acknowledgements, eventos, mídia,
leituras locais, jobs, preferências e sessões preservados. Integrity_check ok,
nenhuma falha de FK, zero comandos/tentativas de recibo e preferências desligadas.

Para repetir em um lote antigo, com API parada, migrations atuais e backup novo:

```powershell
pnpm exec tsx apps/api/src/cli.ts repair-addon-content --db ./data/myzap.sqlite
```

Comando verifica a correlação da sessão remota, consulta até 500 candidatos locais
e revalida cada mensagem antes de escrever. Não recria eventos ou mensagens, não
envia recibos e uma repetição ignora os já recuperados. Novos conteúdos sem os
metadados necessários continuam identificados com aviso de indisponibilidade.
Testes incluem autenticação criptográfica, adulteração/identidades inválidas,
protobuf malformado, limites de conversa, webhook, orçamento de sync, idempotência
e preservação do histórico. E2E também verifica emoji e texto recuperado na interface.

### Reações anexadas à publicação original

Interface passa a apresentar reações em um botão compacto na parte inferior da
mensagem original, com até três emojis distintos e contagem de pessoas. Ao tocar,
um dialog modal mostra emoji e nome de cada pessoa; suporta fechar pelo botão/Escape,
mantém foco e acompanha alterações por SSE enquanto aberto. Comentários também são
agrupados, conforme seção seguinte. Não há ação de enviar reação.

Backend deriva estado atual dos registros preservados: última reação por participante
e publicação; troca substitui o emoji anterior, corpo vazio remove a reação e
revogação desativa o registro. Identidades PN/LID são unificadas somente por aliases
de contato já comprovados; nomes iguais não unem pessoas. Emoji ainda indisponível
é indicado por “?” e descrição acessível. Reações próprias mostram “Você”.

Resumo considera todo o histórico local da conversa canônica, incluindo aliases,
independentemente da página da reação. Reações vinculadas a uma publicação exibível
são retiradas da sequência antes da paginação; não contam como mensagens não lidas.
Referências aceitam ID externo, alias ou ID interno, restritas à conta e conversa.
Se a publicação não está no histórico, a reação mantém apresentação separada até
ser possível associá-la. Nenhum evento/mensagem é apagado, reescrito ou marcado
como lido para montar o resumo; abrir o dialog não gera comando de recibo.

Validação em 07/12/2026: 12 registros de reação preservados, 12 reações ativas
anexadas a duas publicações e zero cartões separados no grupo analisado. Backup
backups/before-attached-reactions.sqlite; sem migration ou reparo de dados.
Testes cobrem troca/remoção, aliases comprovados, reação não decodificada, revogação,
paginação, original recebido depois, isolamento, lista de participantes e ausência
de recibos. Layout móvel e dialog inspecionados com dados sintéticos.

### Comentários anexados à publicação original

Comentários diretos de uma publicação passam a aparecer em botão com contagem ao
lado das reações. O dialog mostra autor, texto e horário de cada comentário em
ordem cronológica; preserva múltiplos comentários da mesma pessoa, indicação de
edição, aviso de texto indisponível e placeholder de comentário apagado, sem expor
o corpo revogado. Recebimento e revogação atualizam o painel aberto por SSE; fechar
devolve o foco ao botão, inclusive após alterar a contagem.

Backend agrega registros da conta e conversa canônica, com aliases comprovados,
independentemente da página de chegada. Comentários vinculados diretamente a uma
publicação exibível saem da sequência antes de paginar, preservando acesso ao
original mesmo quando há muitos comentários recentes. Publicações de reação ou
comentário não são tratadas como raízes desse agrupamento: respostas encadeadas
e referências sem original exibível mantêm apresentação separada, sem desaparecer.
Resumos não cruzam conversas ou contas e não reescrevem mensagens/eventos.

Comentários continuam participando da contagem local de não lidas. Dentro do dialog,
IntersectionObserver registra leitura somente dos comentários realmente visíveis,
via endpoint local-read existente. Abrir o painel não cria comandos de confirmação
ao WhatsApp, independentemente da disponibilidade do conteúdo.

Verificação no piloto: três comentários existentes, todos anexados à publicação
original; zero cartões de comentário separados. Backup
backups/before-attached-comments.sqlite; nenhuma migration ou reclassificação.
Os 98 testes automatizados e sete E2E cobrem ordenação, autores repetidos, edição,
revogação, texto indisponível, aliases, paginação, isolamento, leitura local e
atualização do dialog sem recibos. Layout inspecionado com dados sintéticos.

Atualização em 09/12/2026: usuário confirmou áudio com avanço/retrocesso,
retorno do segundo plano/bloqueio e rede/logout no iPhone e Galaxy S21.
Recibos desligados e autorizados ainda não foram testados; formato alternativo
de áudio não foi explicitado. Resultados e identificação pendente dos aparelhos
estão na seção de testes físicos acima.
