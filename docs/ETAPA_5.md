# Etapa 5 — envio e notificações

Especificação de produto e implementação revisada em 09/12/2026.
Estado: propostas e limites aprovados; etapa 5A implementada, validada localmente
e habilitada no piloto. Homologação de envios reais nos celulares ainda pendente.
Entregas 5B–5D ainda não implementadas.
Contrato: [ETAPA_5A_CONTRATOS.md](ETAPA_5A_CONTRATOS.md).
Referências: [PRD](PRD.md), [arquitetura](ARCHITECTURE.md),
[plano](IMPLEMENTATION.md) e [etapa 4](ETAPA_4.md).

## Evidências locais da etapa 5A em 09/12/2026

Lint, tipos, build, 114 testes Vitest e 12 testes Playwright aprovados no Windows.
Smoke do JavaScript compilado confirmou migrations, Argon2, sessão, readiness e
FFprobe. Inclui testes de concorrência/idempotência, ordem de envio, citação
revogada/fora da conversa, timeout, cancelamento, logout/expiração, retomada após
reabrir SQLite, lease recuperado, webhook antecipado, limpeza de texto revogado,
resolução de número/aliases e isolamento HTTP. E2E confirma texto multilinha,
resposta em grupo, rascunhos/offline, número sem envio automático e resposta HTTP
perdida recuperada após reload sem outra submissão. Capturas móveis clara/escura,
nova conversa e viewport reduzido inspecionadas; não substituem teclado físico.

Migração 009 preparada e testada em bases temporárias; não aplicada à base do
piloto. Nenhuma mensagem real enviada ou configuração do piloto alterada nesta
implementação. OpenAPI `/-json` da instalação retornou 404; conferência efetiva do
contrato e envio em conversa controlada permanecem pendentes antes da habilitação.
Recibos físicos continuam adiados conforme decisão do usuário.

Atualização posterior em 09/12/2026: conferido o contrato na release correspondente
à instalação 2026.11.1/GOWS/CORE; backup verificado, migration 009 aplicada com
preservação das tabelas anteriores e envio habilitado no `.env` do piloto.
Aplicação reiniciada e disponível para testes do usuário, sem envio real pelo agente.
Preparação e roteiro: [ETAPA_5A_HOMOLOGACAO.md](ETAPA_5A_HOMOLOGACAO.md).

O usuário adiou esses testes físicos em 09/12/2026 para priorizar o visual da
conversa, com referência ao Telegram. Envio real, teclado nos aparelhos e recibos
continuam pendentes. A revisão visual usa dados sintéticos e não equivale a esse aceite.

## Decisões confirmadas pelo usuário

- Começar a etapa 5 mantendo os testes físicos de recibos da etapa 4 pendentes.
  Isso não equivale à aprovação desses testes nem encerra a homologação anterior.
- Notificações devem mostrar nome do contato/grupo e prévia da mensagem.
- Permitir iniciar conversa informando um número ainda ausente do histórico.
- Ordem: texto e respostas citadas; imagens/documentos; gravação de áudio;
  notificações. Validar cada entrega antes da próxima.
- Preservar interface compacta, temas e comportamento existente de recibos.

Em 09/12/2026, o usuário aprovou os comportamentos e limites propostos abaixo e
autorizou implementar a etapa 5A. Os limites ainda precisam respeitar capacidades
efetivamente comprovadas na instalação WAHA; incompatibilidades exigem aviso e
ajuste explícito, sem prometer suporte inexistente.

## Objetivo e limites do escopo

Permitir conversar pelo MyZap na conta exclusiva já vinculada: enviar texto,
responder citando, enviar imagens/documentos, gravar voz e receber alertas em
dispositivos inscritos, inclusive com a PWA fechada ou tela bloqueada quando
suportado e autorizado pelo sistema.

Inclui conversas individuais existentes, novas conversas por número e grupos dos
quais a conta já participa e nos quais pode enviar. Não criar grupos nem convidar
participantes. Acesso ao microfone e a notificações só é solicitado na ação do usuário.

Fora desta etapa: vídeo, envio de reações, edição/exclusão de mensagens enviadas,
encaminhamento, contatos/localização, disparos em massa, agendamento de mensagens,
envio automático offline, importação da agenda, compartilhamento para a PWA pelo
menu do sistema, resposta diretamente na notificação e transcrição de áudio.
PostgreSQL e implantação em servidor continuam separados.

## 5A — texto, respostas e nova conversa

### Compositor

- Barra de escrita fixa na base da conversa, compatível com teclado virtual,
  área segura do iPhone, rolagem do histórico e os dois temas.
- Campo multilinha, contador próximo do limite e botão Enviar. Proposta inicial:
  até 4.000 caracteres, sem truncamento silencioso; rejeitar somente espaços.
- No celular, Enter insere quebra de linha. No desktop, Ctrl/Cmd+Enter envia;
  Enter também preserva quebra de linha. Composição de caracteres não dispara envio.
- Uma mensagem só é enviada por ação explícita; tocar duas vezes ou repetir a
  requisição não cria outra operação. Duas mensagens intencionalmente iguais são permitidas.
- Antes de o backend aceitar o comando, manter texto e destino para recuperação
  de erro. Depois de aceito, liberar o campo e mostrar a mensagem com estado local.
- Rascunho inicial em memória por conversa durante a sessão aberta. Não prometer
  recuperação depois de recarregar/fechar; limpar no logout e na troca de usuário.
- Sem rede ou vínculo operacional, preservar o rascunho e explicar o bloqueio.
  Não agendar automaticamente um envio para quando a conexão voltar.

### Responder citando

- Ação Responder acessível em cada mensagem elegível, por botão/menu; gestos não
  são a única forma de acesso. Mostrar autor, trecho/tipo e opção de cancelar.
- Enviar a referência externa correta na mesma conta e conversa canônica, mesmo
  se o original estiver em página anterior. Texto e anexos podem carregar a citação.
- Revalidar o original antes do envio. Original revogado/inacessível: informar e
  exigir remover a citação ou escolher outra mensagem; não enviar sem ela silenciosamente.
- Não recuperar mídia de visualização única nem conteúdo revogado para compor citação.

### Iniciar conversa por número

- Botão Nova conversa abre campo com código do país e número. Aceitar colagem com
  espaços/parênteses/hífens, normalizar e mostrar o destino antes do primeiro envio.
- Não adivinhar país ou alterar dígitos para encontrar alguém. Consultar existência
  no WhatsApp quando a instalação oferecer esse recurso; falha de consulta não
  deve ser confundida com confirmação de inexistência.
- Informar número inválido, indisponibilidade ou destinatário sem WhatsApp sem
  criar mensagem enviada fictícia. Consultar um número não dispara mensagem.
- Reutilizar conversa/aliases comprovados caso já exista; não criar duplicata PN/LID
  nem tratar LID como telefone. Resolver o destino no servidor.
- A primeira mensagem exige o mesmo botão Enviar e as mesmas proteções das demais.
  Não adicionar contato à agenda nem criar uma conta WhatsApp.

## Estados de envio e prevenção de duplicatas

| Estado apresentado | Significado e comportamento |
| --- | --- |
| Preparando arquivo | Upload/conversão em andamento; ainda sem envio ao WhatsApp |
| Aguardando envio | Backend aceitou e persistiu o comando; chamada remota ainda não começou |
| Enviando | Tentativa remota iniciada; desabilitar reenviar essa operação |
| Enviada | Provedor confirmou aceitação com identidade correlacionável; entrega ainda pode estar pendente |
| Entregue | Evento/estado remoto comprova entrega; não inferir de HTTP 200 |
| Lida | Informação remota disponível; não equivale a todos os participantes de um grupo terem lido |
| Falhou | Rejeição definitiva ou falha comprovadamente anterior ao envio; oferecer correção/nova tentativa explícita |
| Resultado incerto | Pode ter sido enviada; reconciliar e não reenviar automaticamente |
| Cancelada | Cancelamento confirmado antes de iniciar a tentativa remota |

Regras obrigatórias:

1. Comando com chave única por conta, hash do texto/citação e comparação do destino.
   Repetir a mesma chave retorna a mesma operação; mudar o conteúdo retorna conflito.
   Essa comparação valida repetição da requisição, não identifica mensagens remotas.
2. Persistir comando e tarefa na mesma transação; conservar o mesmo ID se a resposta
   ao navegador se perder. Ao recarregar, consultar o comando antes de qualquer nova tentativa.
3. Marcar início da tentativa duravelmente antes da chamada ao provedor. Reinício,
   lease expirado ou timeout depois disso exigem reconciliação, sem retry cego.
4. Correlacionar resposta, webhook de saída e importação posterior para produzir uma
   única mensagem visual. Aceitar webhook antes da resposta. Atualizações de estado
   não podem regredir por eventos atrasados. Ordenar chamadas por conversa.
5. Não considerar igualdade de texto/horário prova suficiente de envio. Se não houver
   correlação forte, manter Resultado incerto e oferecer consulta/atualização de estado.
   Reenvio intencional exige aviso de possível duplicação e novo comando explícito.
6. Cancelar somente enquanto não houve início remoto, com verificação transacional.
   Não prometer desfazer envio nem cancelar uma mensagem já aceita pelo WhatsApp.
7. Logout bloqueia novas solicitações e cancela comandos ainda não iniciados.
   Tentativas em andamento podem concluir; ao entrar novamente, mostrar seu resultado.
8. Receber estado de leitura de uma mensagem própria não altera as preferências de
   recibos do MyZap. Escrever, enviar, gravar e abrir push não enviam recibos por si.
   A visibilidade posterior da conversa segue as preferências existentes.

## 5B — imagens e documentos

- Um arquivo por envio nesta primeira entrega; selecionar, pré-visualizar, remover
  e confirmar. Várias imagens podem ser enviadas em operações separadas; composição
  de álbum não faz parte do primeiro escopo.
- Imagens: JPEG, PNG e WebP como foto, com legenda opcional. Documento: PDF, TXT,
  CSV, DOCX, XLSX, PPTX e ZIP na allowlist inicial; preservar nome sanitizado e tamanho.
- Proposta: 10 MiB por imagem e 20 MiB por documento; limite de legenda de 1.000
  caracteres. Sempre prevalece o menor limite comprovado entre MyZap e provedor.
  Exibir limite antes do upload; validar bytes/formato no servidor, não só extensão.
- Fotos HEIC/HEIF do iPhone precisam de teste específico. Se o seletor não fornecer
  formato aceito, converter somente com suporte comprovado e indicar a conversão;
  caso contrário, explicar como escolher JPEG. Não prometer compatibilidade automática.
- Não aceitar URL externa arbitrária para o servidor buscar como anexo. Upload
  autenticado vinculado à conta/usuário; outro usuário não pode reutilizar seu ID.
- Upload e envio são operações distintas: completar upload não envia o arquivo.
  Mostrar preparação, erro e recuperação sem duplicar o comando.
- Rota autenticada para arquivo privado; não gerar URL pública permanente nem expor
  credenciais WAHA. Se o provedor exigir URL, especificar transporte seguro antes
  de habilitar essa capacidade; preferir bytes/base64 quando suportado e dentro do limite.
- Proposta de retenção: upload não enviado expira em 24 h; comandos ativos ou incertos
  conservam sua mídia, sob quota, por até sete dias. Expirar sem apagar silenciosamente:
  manter estado, informar que será preciso selecionar novamente e impedir retry sem bytes.
  Mídia enviada segue política privada de cache; histórico não depende de arquivo temporário.
- Documentos não executam conteúdo nem são apresentados inline por MIME arbitrário.
  Não declarar varredura antimalware se ela não existir.

## 5C — gravar e enviar áudio

- Botão de microfone inicia solicitação de permissão; mostrar gravando e duração.
  Proposta de interação: tocar para iniciar, tocar para parar, ouvir a prévia,
  descartar ou enviar explicitamente. Não exigir segurar o botão nem enviar ao soltá-lo.
- Proposta inicial: até cinco minutos e 10 MiB de origem. Interromper no limite com
  aviso e permitir revisar; não enviar automaticamente.
- Negativa de permissão, microfone indisponível ou gravação vazia: erro compreensível,
  conversa preservada e instrução para tentar novamente.
- Selecionar formato de captura por capacidade do navegador; validar e converter
  no backend para voz compatível com o provedor. Não pressupor o mesmo codec no
  iPhone e Android nem considerar MIME declarado suficiente para aceitar bytes.
- Ao bloquear a tela, ocultar o aplicativo, sair da conversa ou receber interrupção,
  interromper/encerrar a captura com segurança e nunca enviar automaticamente.
  Conservar prévia se os dados forem válidos e explicar quando não houver recuperação.
- Liberar microfone, tracks, buffers e object URLs ao parar/descartar/logout.
  Prévia local não envia confirmação de reprodução de mensagem recebida.
- Aceite exige o destinatário ouvir o áudio no WhatsApp oficial e vê-lo como voz,
  além de reprodução local no MyZap, nos dois sistemas.

## 5D — notificações Web Push

### Ativação e apresentação

- Seção Notificações em Configurações: suporte, estado da permissão, Ativar neste aparelho,
  desativar e enviar notificação de teste explicitamente identificada.
- Inscrição por instalação/navegador, com proprietário e sessão autenticada definidos
  pelo servidor. Não confundir inscrição com preferência de tema ou recibos.
- Pedir permissão apenas ao tocar em Ativar. Se negada, mostrar orientação para
  ajustes do navegador/sistema, sem repetir prompts automaticamente.
- Conteúdo escolhido: nome do contato/grupo e prévia curta. Em grupo, incluir nome
  do participante quando conhecido. Limitar prévia a 120 caracteres; remover marcação
  e controles. Mídia mostra Foto, Áudio ou Documento, sem anexar bytes ao push.
- Oferecer modo discreto sem conteúdo como alternativa. Dispositivo recém-inscrito
  recebe avisos apenas a partir da ativação; não enviar histórico acumulado.
- Tocar no alerta abre/foca a conversa correta. Sem sessão válida, pedir login antes
  de acessar conteúdo. Destino deve ser interno à aplicação e autorizado no servidor.

### O que deve gerar alerta

- Somente mensagem nova recebida, autenticada e persistida após ativação, em conversa
  individual/grupo elegível. Proposta inicial: texto, imagem, áudio e documento.
- Excluir mensagens próprias, importação/sync, edições, revogações, recibos, reações,
  comentários anexados e eventos de sessão. Álbuns não geram alerta adicional ao anexo.
- Registrar origem e elegibilidade na transação de persistência; não deduzir novidade
  apenas pelo horário de ingestão. Eventos repetidos não recriam o trabalho lógico.
- Proposta de frescor: mensagem/evento comprovadamente de até cinco minutos, sem data
  futura inválida. Sem data confiável, atualizar histórico sem push. Ao retomar uma
  estação parada, não disparar uma enxurrada de mensagens antigas.
- Mensagem já vista localmente em qualquer dispositivo não gera novo trabalho pendente.
  Em conversa visível, confirmar visibilidade real antes de suprimir; aba aberta não
  significa mensagem vista. Revalidar visto/revogado/preferência antes de despachar.
- Agrupar alertas por conversa quando suportado, atualizando aviso existente. O sistema
  pode limitar som/vibração; não prometer um som por mensagem nem alertas instantâneos.

### Entrega, privacidade e ciclo de vida

- Tarefa durável por mensagem e inscrição; chaves únicas, tentativas limitadas e validade
  curta. Respeitar respostas do serviço push e remover inscrições definitivamente inválidas.
  Resposta aceita pelo serviço não prova exibição nem leitura no aparelho.
- Web Push pode sofrer reentrega ou resultado incerto: deduplicar também no service worker
  e usar identidade/tag estável. Não prometer entrega exatamente uma vez.
- Proposta de transporte: push contém IDs opacos e metadados mínimos; o service worker
  obtém nome/prévia por consulta autenticada, sem cache privado. Sem autorização, mensagem
  revogada ou indisponibilidade dessa consulta, mostrar aviso genérico sem conteúdo.
  Validar este fluxo no iPhone e Android antes de fixar o contrato definitivo.
- Desativar/logout invalida a inscrição daquele contexto no servidor, cancela tarefas
  pendentes e tenta remover inscrição e alertas locais. Não desativar os outros aparelhos.
  Expiração/revogação da sessão também impede novos despachos autorizados.
- Ao trocar usuário, exigir nova vinculação autenticada da inscrição. Nunca entregar
  prévias do usuário anterior ao novo; considerar abas concorrentes e logout offline.
- Logout offline pode impedir aviso imediato ao backend: registrar revogação pendente,
  processar ao reconectar e impedir obtenção local de prévia privada. Avisos genéricos
  já em trânsito podem aparecer; notificações exibidas anteriormente não podem ter
  sua exposição desfeita. Testar e documentar esse limite.
- Backend, worker, WAHA e conectividade da estação precisam funcionar para produzir
  novos alertas. PWA fechada não implica backend desligado. Hospedagem contínua continua
  fora desta etapa, conforme decisão anterior de adiar implantação.

## Implementação e contratos a detalhar antes de codificar cada entrega

1. Conferir versão/edição/engine e OpenAPI efetivos do WAHA, com consulta de capacidades
   sem envio de teste automático. Documentação pública não comprova instalação local.
2. Gateway de envio separado dos gateways existentes, allowlist por tipo de comando,
   configuração de envio e push desligada nos defaults distribuídos. Validar proprietário,
   conta gerenciada, sessão e metadados de criação antes de qualquer chamada remota.
3. Não aceitar sessionId, nome de sessão, endpoint ou credencial escolhidos pelo cliente.
   Validar destinatário, citações e anexos no servidor. Sem criar/reiniciar sessões
   automaticamente por falha de envio e sem modificar sessões preexistentes.
4. Migrations incrementais para comandos/tentativas, uploads, inscrições e entregas push;
   reusar fila durável, leases e SSE. Não reescrever migrations aplicadas nem acrescentar
   Redis/broker. Constraints e transações para idempotência, isolamento e concorrência.
5. Rotas de capacidades, nova conversa, upload, solicitar/consultar/cancelar envio,
   preferências/inscrição/teste de push e consulta privada de prévia. Contratos públicos
   com IDs internos; registrar schemas, erros, limites e transições em documento de
   contratos antes da implementação. Não congelar nomes de endpoints nesta proposta.
6. Autenticação/Origin, limites por usuário/conta, tamanhos de request e quotas de disco;
   criptografia/transporte do Web Push, segredo VAPID estável e backup separado.
   Logs sem texto, telefone, arquivo, endpoint de inscrição, chaves ou cookies.
7. Leitura remota, estados do envio e leitura local permanecem conceitos separados.
   Pendências físicas de recibos da etapa 4 seguem visíveis e não bloqueiam trabalho
   simulado da etapa 5, conforme escolha do usuário.

## Critérios de aceite e evidências

| Entrega | Evidência necessária |
| --- | --- |
| Texto e citação | Enviar em conversa individual e grupo; destinatário confirma texto e original citado; teclado não encobre compositor nos dois celulares |
| Nova conversa | Número válido inicia/reutiliza conversa; inválido falha sem envio; consultar não envia; aliases não duplicam histórico |
| Estados e duplicatas | Duplo clique, resposta perdida, webhook antes da resposta, reentrega e reinício não causam nova tentativa remota ambígua nem duas mensagens visuais |
| Falhas | Offline preserva rascunho; rejeição explica problema; timeout incerto não reenvia; cancelamento compete corretamente com início do worker |
| Imagens/documentos | Prévia/legenda e arquivo recebidos no WhatsApp oficial; limites/tipos e acesso cruzado rejeitados; mídia privada e recuperação de upload |
| Voz | Permissão, negativa, gravação/prévia/descarte, interrupção, conversão e recebimento como voz nos dois sistemas |
| Push | Permissão concedida/negada, PWA fechada e tela bloqueada no iPhone e Android; nome/prévia e abertura da conversa corretos |
| Exclusões de push | Histórico importado, próprias, antigas, vistas e eventos repetidos não criam novos alertas indevidos |
| Logout e privacidade | Desativação, sessão expirada, troca de usuário, abas e logout offline não expõem nova prévia de outra conta |
| Regressão | Conversas, histórico, áudio, fotos, temas e fluxo de vínculo continuam funcionando; recibos não são acionados pelo pipeline de envio/push |

Automatizar falhas e concorrência com gateway fake, relógio controlado, reinício
real da persistência e respostas remotas ambíguas. E2E cobre fluxos de interface;
emulação não comprova microfone, push em segundo plano ou teclado de aparelhos reais.
Rodar lint, tipos, build, testes de serviços e E2E pertinentes a cada entrega.
Registrar resultados reais e limitações; não declarar toda a etapa aprovada pela
existência de endpoints. Homologação de envio real usa conversa controlada e somente
a sessão própria do piloto, preservando outras sessões e integrações.

## Referências técnicas consultadas em 09/12/2026

- [WAHA: envio de mensagens](https://waha.devlike.pro/docs/how-to/send-messages/):
  texto, reply_to, imagens, arquivos e voz. Conferir versão e suporte reais.
- [WebKit: Web Push em iOS/iPadOS](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/):
  suporte em apps adicionados à tela inicial desde 16.4 e permissão após interação.
- [MDN: Push API](https://developer.mozilla.org/en-US/docs/Web/API/Push_API):
  push, inscrições e execução pelo service worker.
- [MDN: MediaRecorder.isTypeSupported](https://developer.mozilla.org/en-US/docs/Web/API/MediaRecorder/isTypeSupported_static):
  detectar formato; resultado positivo não elimina falhas de recursos na captura.

## Aprovação das propostas e validações técnicas restantes

- Aprovados: limites de texto, legenda, formatos, arquivos e voz descritos acima.
- Aprovados: um anexo por envio e gravação por toque com prévia.
- Aprovados: todas as mensagens elegíveis de grupos inicialmente, exclusão de
  reações/comentários, frescor de cinco minutos e agrupamento por conversa.
- Avaliar silenciamento por conversa, horário silencioso e badges como extensão;
  ainda não incluídos como requisitos desta primeira implementação.
- Conferir capacidades WAHA, captura/HEIC dos celulares e transporte da prévia privada;
  bloquear apenas a capacidade afetada quando faltar suporte, sem downgrade silencioso.
