# MyZap — plano de implementação

Referências: [PRD](PRD.md) e [arquitetura](ARCHITECTURE.md).
Estado atual: etapas 1 e 2 implementadas; integração real da etapa 3 homologada
localmente em Windows em 07/12/2026, incluindo sessão exclusiva, HMAC, texto/áudio,
scheduler e recuperação. Encerramento E2E Windows corrigido: setup/teardown direto,
63 testes Vitest e dois cenários Playwright aprovados com saída normal.
Evidências em ETAPA_3.md. Integração continua desabilitada nos defaults distribuídos.
Verificação Linux/container depende de execução
em ambiente com Docker ou do CI configurado; ainda não foi realizada neste computador.

## Etapa 1 — base e persistência

Especificação executável: [ETAPA_1.md](ETAPA_1.md). Ela define os detalhes da base;
os requisitos gerais continuam no PRD e na arquitetura.

- Criar workspace pnpm/TypeScript, apps web/api e contratos compartilhados.
- Fixar Node.js 24 LTS como baseline; verificar módulos nativos em Windows e Linux.
- Implementar configuração validada, logs sem segredos e execução sem conexão ao WAHA.
- Criar somente tabelas e repositórios de usuários, convites, sessões, contas e preferências.
- Implementar unidade de trabalho, migrações SQLite e contratos reutilizáveis de persistência.
- Implementar convite emitido por CLI, cadastro, login, logout e sessões revogáveis.
- Entregar interface mínima de autenticação e lista de contas vazia ou localmente cadastrada.
- Preparar container, volumes e backup/restauração local, sem implantar em servidor público.

Aceite: instalação e build reproduzíveis; migração inicial e reaplicação sem efeitos;
rollback e isolamento entre dois usuários verificados; convites de uso único e sessões
expiradas/revogadas rejeitados; reinício e restauração preservam os dados.
Fila durável, inbox e integração WAHA entram na etapa 2, não nesta etapa.

Evidências locais: instalação frozen-lockfile, lint, typecheck, build, 15 testes
Vitest e fluxo web Playwright aprovados. Smoke do JavaScript compilado verifica
SQLite, Argon2, sessão e prontidão em Windows. Não equivale à homologação Linux.
Nenhuma chamada ou alteração ao WAHA foi realizada durante a implementação.

## Etapa 2 — sessões exclusivas, leitura e webhook local

Especificação de implementação: [ETAPA_2.md](ETAPA_2.md). Estado: implementada localmente;
homologação com integração real local permanece na etapa 3; implantação fica para depois.
Contratos de payload/estado, flags e concorrência: [ETAPA_2_CONTRATOS.md](ETAPA_2_CONTRATOS.md).

- Implementar reserva de conta/sessão própria e operação de criação idempotente, com gateway de controle separado do gateway de leitura.
- Entregar interface mínima Conectar WhatsApp com QR/código, estados e retomada, homologada com provedor fake.
- Implementar WhatsAppReadGateway GET-only e normalização GOWS com capacidades explícitas.
- Adicionar migrations incrementais para propriedade/ciclo de vida de sessão, provisionamento, conversas, mensagens, mídia, inbox, tarefas e progresso de sync.
- Servir histórico local paginado e mídia autenticada, sem enviar recibos ou baixar mídia durante importação.
- Implementar sync manual limitado e repetível; scheduler automático fica na etapa 3.
- Receber webhook em plugin separado, com corpo bruto, HMAC-SHA512 e limites próprios.
- Persistir entrada e tarefa atomicamente antes de 2xx; implementar worker, leases e retries limitados.
- Tratar duplicatas e eventos fora de ordem, preservando edições, recibos e revogações.
- Testar mídia/Range, isolamento entre contas, falhas e recuperação sem acessar o WAHA real.
- Verificar slots ativos liberados, correlação de criação imutável, restart apenas de
  sessão própria em FAILED e HMAC derivado estável após restore, conforme os contratos.

Aceite: critérios detalhados de ETAPA_2.md aprovados, sem regressão da etapa 1.
Não cadastrar webhook real, expor túnel público, mudar sessão real ou enviar confirmações.
Criação e vinculação remotas são testadas com fake nesta etapa. Nenhuma sessão real
é criada ou adotada; a etapa 3 habilita provisionamento após disponibilizar o receptor local por túnel HTTPS fixo.

Evidências locais da etapa 2: lint, typecheck, build e 45 testes Vitest aprovados;
2 fluxos Playwright cobrem autenticação e conexão/QR/código/retomada com fake.
Smoke do JavaScript compilado verifica quatro migrations, Argon2, sessão, readiness
e FFprobe em Windows. O teste de mídia gera e decodifica áudio OGG/Opus com FFmpeg.
Nenhum desses resultados representa homologação do WAHA ou de dispositivos móveis.
Docker não está disponível neste computador; Linux/container permanece pendente.
O .env real, as sessões e as integrações existentes foram preservados.

A revisão acrescentou oito testes de regressão em stage2-regressions.test.ts:
timeouts sem perda de observação, criação ambígua retomável, empates de status com
verificação GET durável e proteção contra snapshot atrasado, recuperação de arquivos
órfãos, publicação concorrente com limpeza e código de validação da integração.
Essas correções usam as tabelas existentes; não há migration nova nem alteração
das migrations já aplicadas.

## Etapa 3 — execução local e homologação da sessão exclusiva

Especificação: [ETAPA_3.md](ETAPA_3.md). Estado: scheduler local implementado;
túnel fixo validado e integração/provisionamento ativos em 07/12/2026.
Vinculação pelo usuário concluída; sessão WORKING e eventos de estado assinados
processados. Assinaturas ausentes/inválidas rejeitadas com 401, sem gravação.
Texto e áudio reais recebidos/processados. Serviço de mídia baixou e decodificou
OGG/Opus usando somente GET e reutilizou cache. Usuário confirmou ausência de
recibos no remetente. Scheduler real, dedupe manual/automático, retomada de tarefa
pending após reinício e interrupção/reconexão do túnel validados. Configuração
anterior preservada; scheduler local ativo a cada cinco minutos. Evidências e
limites de cobertura registrados em ETAPA_3.md.
Dependências: estação de desenvolvimento, hostname fixo no Cloudflare Tunnel,
segredos, receptor local pronto e etapa 2 aprovada. Sem servidor de produção nesta etapa.

- Executar MyZap na estação; expor somente webhook via Cloudflare Tunnel com endereço fixo.
- Validar capacidade da instalação e habilitar provisionamento de sessões gerenciadas.
- Criar uma sessão exclusiva com nosso webhook/HMAC já configurados; não alterar as preexistentes.
- Vincular a outra conta fornecida pelo usuário em tempo de execução, sem documentar seu número.
- Validar eventos, recuperação e ausência de recibos na nova sessão; verificar preservação das antigas.
- Implementar timer simples, default de cinco minutos, para observar estado e agendar
  sync pelas tarefas existentes; manter janela de 50 conversas/50 mensagens e cobertura parcial.

Aceite: conta operacional na nova sessão, sem duplicação por retry; webhook da nova
sessão entrega evento persistido e sessões/integrações antigas permanecem intactas.
Mensagem controlada e áudio são consultados sem recibos, com confirmação no remetente.
Não realizar mudanças remotas antes de completar os pré-requisitos desta etapa.
Linux/container, proxy e implantação de produção ficam para trabalho posterior,
quando solicitado; não bloqueiam homologação local Windows. Critérios e testes
do scheduler estão em ETAPA_3.md, sem serviço separado ou tabela de agenda.

Evidências da parte local: 61 testes Vitest (16 do scheduler), lint,
typecheck e build aprovados; smoke do JavaScript compilado em Windows preserva
as quatro migrations, autenticação, readiness e FFprobe. Os dois fluxos Playwright
continuam usando servidor temporário e provedor simulado. Configuração estrita
do timer, primeira rodada, flags, seleção/rechecagem de contas, isolamento de falhas,
dedupe manual/automático, snapshots atrasados, restart e shutdown limitado têm testes.
A revisão local corrigiu a exclusão de sessões já observadas em STARTING e a perda
de progresso/erro ao reutilizar um sync pending/running. O teste de reinício agora
fecha/reabre SQLite e recria API, worker, timer e fake; verifica a retomada da tarefa
persistida, sem rodadas acumuladas. Não foram necessárias novas migrations.
Na implementação simulada inicial não houve configuração de Cloudflare/DNS,
acesso ao WAHA real nem alteração do .env ou das integrações existentes.
A homologação real posterior está registrada em ETAPA_3.md.

## Etapa 4 — PWA utilizável

Especificação: [ETAPA_4.md](ETAPA_4.md), implementada localmente em 07/12/2026.
PWA entregue em https://myzap-dev.idevs.com.br. Recibos opcionais desligados por
padrão; confirmar reprodução inclui leitura daquele áudio com aviso explícito.
Usuário confirmou lista, mensagens e áudio nos dois aparelhos: iPhone/iOS 27.2 e
Galaxy S21 atualizado. Em 09/12/2026 confirmou também fotos/zoom, áudio com
avanço/retrocesso, histórico, retorno do segundo plano/bloqueio, recuperação da
rede e logout nos dois aparelhos. Recibos desligados e autorizados ainda não
testados; faltam modelo do iPhone e versões atuais dos sistemas. Uso do formato
alternativo de áudio não explicitado; homologação completa ainda pendente.

Evidências locais: lint, tipos, build, 98 testes Vitest e sete E2E aprovados.
Migrations 005–008 aplicadas com backup e preservação dos vínculos e dados do piloto.
Usuário confirmou instalação nos dois aparelhos, nomes de grupos e ausência de
duplicações percebidas. Nomes dos remetentes de grupos corrigidos posteriormente;
validação visual dessa correção pendente. Os testes físicos gerais posteriores
estão registrados acima e detalhados em ETAPA_4.md.
SSE, histórico paginado, leitura local, áudio/MP3 privado e cache público da PWA
implementados. Detalhes e limites estão em ETAPA_4.md.

Consolidação local em 09/12/2026: interface compacta, ajustes com temas por usuário,
prévias/visualizador de imagens, fotos citadas fora da página e identificação de
álbuns revisados. Lint, tipos, build, 102 testes Vitest e nove E2E aprovados no
Windows; capturas móveis inspecionadas. Sem nova migration nem implantação.
Os cenários físicos pendentes acima continuam necessários para concluir a
homologação; evidências detalhadas em ETAPA_4.md.

- Login, conversas, grupos, histórico paginado, estados de conexão e SSE.
- Estado local de leitura separado de recibos; revalidação após reconexão.
- Reprodução de áudio, seek, tratamento de erro e fallback de formato.
- Preferências de leitura/reprodução e ação explícita de marcar mensagens exibidas
  como lidas; defaults desligados e autorização explícita da dependência read/played.
- Manifest, instalação e service worker sem cache acidental de respostas privadas.
- Acesso móvel sob mesma origem HTTPS para interface/API; build sem Vite público.

Aceite: navegação e áudio em Android/iPhone reais; logout limpa dados locais;
recibos desligados mantêm a ausência de confirmação e comandos explícitos
afetam somente mensagens autorizadas. Sem homologação declarada em
aparelhos indisponíveis nem promessa de histórico offline no celular.

## Etapa 5 — notificações e envio

Especificação detalhada: [ETAPA_5.md](ETAPA_5.md). Propostas e limites aprovados em
09/12/2026. Usuário autorizou avançar mantendo os testes físicos de recibos da
etapa 4 pendentes. Não declarar a etapa anterior inteiramente homologada.

Decisões confirmadas: notificações com nome e prévia; nova conversa por número;
ordem de implementação texto/respostas → imagens/documentos → voz → Web Push.
Limites e comportamentos complementares aprovados. Etapa 5A implementada localmente:
compositor de texto, respostas citadas, consulta de número/nova conversa, comandos
duráveis, recuperação de resposta perdida, cancelamento antes do início e estado
incerto sem reenvio automático. Contratos: [ETAPA_5A_CONTRATOS.md](ETAPA_5A_CONTRATOS.md).
Migration 009 preparada; configuração `WAHA_SEND_ENABLED=false` por padrão.
Homologação do WAHA e testes físicos de envio ainda pendentes; não habilitada
na estação piloto nesta implementação. Anexos, gravação e push continuam posteriores.
Evidências em 09/12/2026: lint, tipos, build, 114 testes Vitest, 12 E2E e smoke do
JavaScript compilado aprovados. Capturas móveis inspecionadas nos dois temas e
com viewport reduzido; validação de teclado e envio nos aparelhos reais pendente.
Piloto habilitado posteriormente em 09/12/2026: contrato conferido na release
2026.11.1/GOWS/CORE, backup verificado, migration 009 aplicada preservando registros
anteriores e `WAHA_SEND_ENABLED=true` no `.env` local. API reiniciada, pronta
localmente e aplicação pública disponível. Sessão própria WORKING; nenhum envio
real pelo agente. [Roteiro e resultados pendentes](ETAPA_5A_HOMOLOGACAO.md).
Revisão visual posterior em 09/12/2026: conversa compacta com referência ao Telegram,
cabeçalho móvel único, metadados discretos, resposta por ícone, agrupamento visual
e compositor expansível. Lint, tipos, build web e 13 E2E aprovados; aparência
inspecionada nos dois temas e disponibilizada no piloto. Usuário manteve os testes
físicos de envio/recibos pendentes para priorizar esse ajuste visual.

Em 10/12/2026, a lista passou a carregar páginas automaticamente perto do fim da
rolagem, substituindo o botão Mais conversas e preservando Atualizar histórico.
Paginação e revalidação SSE são serializadas; deduplicação, preservação da posição,
indicador de carregamento, timeout e recuperação explícita de falhas incluídos.
Testes físicos de envio/recibos permanecem pendentes.

Verificação desta alteração: lint, tipos, build web e 16 E2E aprovados. Novos
cenários cobrem 90 conversas em páginas, deduplicação e fim da lista, falha com
nova tentativa explícita/offline, Atualizar histórico independente e revalidação
concorrente preservando a conversa visível e as páginas já carregadas.

Também em 10/12/2026, mensagens antigas passaram a carregar automaticamente perto
do topo da conversa, substituindo Mensagens anteriores. A abertura continua nas
mensagens recentes; a mensagem visível serve de referência para preservar a posição
ao inserir páginas ou revalidar o histórico. Paginação serializada com revalidação,
deduplicação, timeout, cancelamento na troca de conversa e tentativa explícita após
falhas. A revalidação cobre a mensagem mais antiga já aberta mesmo com novas chegadas.
Verificação: lint, tipos, build web e 20 E2E aprovados. Quatro novos cenários cobrem
90 mensagens, posição de leitura, falha/offline, resposta tardia após troca e chegada
de mensagem durante paginação. Captura móvel de recuperação inspecionada; arquivos
JS/CSS e service worker do piloto público conferidos contra o build local.
Homologação física de envio/recibos permanece pendente.

Em 10/12/2026, o painel e o botão Preferências foram removidos da lista. Suas
opções de confirmação de visualizações e reprodução passaram para Configurações
(antigo Ajustes), junto de aparência, conta/conexão e instalação. O mesmo fluxo de
salvamento mantém a revisão de preferências, o consentimento de reprodução e a
proteção das mensagens já abertas. Falhas são exibidas dentro de Configurações;
controles ficam indisponíveis sem rede ou sem suporte a recibos.
Verificação: lint, tipos e build web aprovados; 20 E2E existentes e um novo cenário
de configurações aprovados. Cobertura inclui persistência após recarga, falha e
recuperação do salvamento, recusa/aceite do aviso de áudio e estado offline.
Capturas móveis nos temas claro/escuro inspecionadas. Testes físicos de envio e
recibos continuam pendentes.

Em 10/12/2026, a verificação inicial e o estado conectado passaram a compartilhar
fonte, largura e espaçamento, evitando mudança de tamanho ao abrir Configurações.
O topo principal mantém somente o ícone de Configurações com nome acessível e
tooltip; Sair foi movido desse topo para Sua conta dentro de Configurações.
Verificação: lint, tipos e build web aprovados. A execução completa aprovou os
21 cenários existentes; o novo cenário detectou uma variação de largura do título,
corrigida com ocupação da largura disponível. Os três cenários de configurações e
conexão foram então aprovados, incluindo comparação exata de dimensões/fonte antes
e depois da resposta nos viewports 390×844 e 1280×900 e saída pela nova localização.
Captura móvel inspecionada; arquivos públicos e service worker conferidos contra o
build final. Testes físicos de envio e recibos permanecem pendentes.

Em 10/12/2026, o status do canal SSE passou a mudar para Conectado no evento de
abertura, sem depender de invalidate ou de uma nova mensagem. Após erro seguido
de reabertura automática, o histórico é revalidado; a abertura inicial aproveita
a consulta já existente, evitando uma segunda revalidação desnecessária.
O teste de regressão controla abertura, erro e reabertura sem emitir mensagens e
confere a remoção de Reconectando e a consulta de recuperação.
Verificação: lint, tipos, build web e 23 E2E aprovados. Arquivos públicos e service
worker conferidos contra o build final; testes físicos de envio/recibos pendentes.

Em 10/12/2026, o aviso fixo Histórico parcial foi substituído pela leitura do
GET /accounts/:id/sync já disponível. O contrato compartilhado HistorySyncState
documenta sua resposta sem alterar a API ou o banco. A interface distingue never,
pending, failed e done, consultando coverage apenas quando a importação termina.
Done/partial exibe Histórico parcial; done/available exibe Histórico importado,
com explicação de que a disponibilidade no WhatsApp não garante o passado completo.
Sem rede exibe Histórico local; falha de consulta ou valores desconhecidos exibem
Histórico não verificado. Data da última conclusão disponível na dica do aviso.
SSE/reconexão revalidam o estado; a paginação local não determina a cobertura.
O botão Atualizar histórico usa o mesmo estado consultado. Testes de envio e
recibos nos aparelhos continuam pendentes.
Verificação: lint, tipos e build web aprovados. Dos 25 cenários E2E, 24 passaram
na execução geral; o mock do cenário restante foi ajustado para distinguir a nova
consulta GET do comando POST de sincronização, e esse cenário passou ao repetir.
Os dois novos cenários cobrem estados/cobertura, atualização após solicitar sync,
offline, falha da consulta, recuperação e descarte de uma cobertura antiga após
nova falha. Captura móvel inspecionada; arquivos públicos e service worker
conferidos contra o build local.

Em 10/12/2026, conexão, cobertura e andamento/erros de sincronização da lista foram
centralizados abaixo de Conversas. Invalidate mantém Conectado, sem usar Atualizado
como indicação de cobertura. Rodapé conserva somente Atualizar; removidos o rótulo
Histórico local e a faixa persistente Sincronização solicitada.
O envio do pedido, a espera por seu estado, a execução e a falha aparecem no topo;
o botão mantém texto Atualizar e usa animação/bloqueio enquanto a operação aguarda.
Consultas iniciadas antes de um novo pedido não sobrescrevem seu estado. Falhas
de atualização da lista também aparecem no topo, sem impedir nova tentativa;
erros da conversa e avisos de recibos/envio preservam seu contexto próprio.
Testes físicos de envio/recibos permanecem pendentes.

Verificação da centralização: lint, tipos e build web aprovados. A execução geral
aprovou 25 cenários; a verificação de aparência foi atualizada para exigir a ausência
da legenda removida. Os nove cenários de aparência, estados do histórico e inbox
passaram na verificação final. Cobertura inclui solicitação/espera/execução, falha
com nova tentativa, ausência de faixa redundante e posição constante do rodapé.
Capturas móveis nos dois temas inspecionadas; arquivos públicos e service worker
conferidos contra o build final.

Em 10/12/2026, a lista perdeu a barra Conversas e passou a começar logo abaixo do
topo principal. O status de conexão/importação foi para o rodapé, e a ação manual
foi movida para Configurações → Histórico com o nome Sincronizar agora. A seção
explica quando usar, mostra o estado da operação e preserva bloqueio/animação,
tratamento de erro, nova tentativa e atualização do status fora do diálogo.
Nova conversa passou a botão circular flutuante de 56 px, preso ao canto inferior
direito da área da lista acima do rodapé. Espaço ao final da rolagem permite
acessar as últimas conversas sem ficarem permanentemente sob o botão. Engrenagem
do topo ampliada para 24 px, mantendo alvo de toque de 44 px e nome acessível.
Testes físicos de envio/recibos continuam pendentes.
Verificação: lint, tipos, build web e 26 E2E aprovados. A verificação adicional de
aparência também passou após incluir posição fixa do botão durante a rolagem e
medição do ícone da engrenagem. Fluxos de sync/falha/offline/nova conversa foram
adaptados à nova localização. Capturas móveis de lista e Configurações inspecionadas
nos dois temas; viewport estreito e desktop verificados. Arquivos públicos e
service worker conferidos contra o build final.

- Web Push por dispositivo, preferências e limpeza de inscrições inválidas.
- Texto, respostas citadas, nova conversa por número, imagens/documentos e gravação de áudio.
- Estados de envio, reconciliação de resultado ambíguo e prevenção de cliques duplicados.
- Consolidar estados de envio com o fluxo de sessões e vinculação entregue nas etapas 2/3.

Aceite: push com tela bloqueada nos dois sistemas; histórico não dispara alertas;
envio testado em conversa individual e grupo sem duplicação por reentrega de evento.

## Etapa 6 — preparação verificável de PostgreSQL

- Implementar adaptador PostgreSQL e particularidades das migrações.
- Rodar os mesmos testes de contrato dos repositórios nos dois bancos antes do piloto ampliado.
- Ensaiar exportação/importação preservando IDs, vínculos, datas e preferências.
- Documentar corte com pausa de gravações, validação e rollback.

Aceite: comportamento equivalente e ensaio de migração aprovado. A troca do banco
de produção ocorrerá depois, quando solicitada ou planejada explicitamente.

## Regra de acompanhamento

Atualizar este plano a cada etapa concluída com evidências e pendências reais.
Não considerar um recurso homologado apenas porque o endpoint existe ou a documentação o descreve.
Preservar como regressão o teste de leitura e áudio sem recibos já realizado.
