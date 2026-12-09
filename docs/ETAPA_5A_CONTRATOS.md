# Etapa 5A — contratos de texto e nova conversa

Revisado em 09/12/2026. Escopo aprovado: [ETAPA_5.md](ETAPA_5.md).
Este contrato não habilita envio real nem representa homologação do provedor.
Piloto habilitado posteriormente por solicitação explícita do usuário em 09/12/2026:
[preparação e roteiro](ETAPA_5A_HOMOLOGACAO.md). Testes reais ainda pendentes.

## Configuração e persistência

- `WAHA_SEND_ENABLED=false` por padrão, independente de provisionamento e recibos.
  `true` exige `WAHA_ENABLED=true`. A UI consulta a capacidade da instalação;
  o backend também exige conta gerenciada e sessão operacional com metadados de
  criação correspondentes. Não reconfigurar/reiniciar sessão para enviar.
- Migration `009_outbound`: comandos com chave única por conta, ordenação de
  criação persistente, referência de citação, sessão autenticada de origem,
  estado/tentativa, ID remoto e mensagem resultante; invalidação SSE por triggers.
  Conversas abertas explicitamente podem aparecer sem mensagem, diferentemente
  de placeholders criados por recibos. Preservar migrations 001–008.
- Comando e job são gravados atomicamente. Um worker existente processa `send-text`;
  chamadas são ordenadas por conversa. Nenhuma fila de envio offline no navegador.
- Hash imutável do texto/citação e comparação da conversa canônica validam repetições.
  Revogar uma mensagem enviada apaga também o texto do comando associado; preservar
  o hash permite reconhecer a solicitação original sem restaurar conteúdo revogado.
- Texto e rascunho não são colocados em localStorage, sessionStorage, service worker
  ou logs. Rascunhos vivem em memória durante a sessão; sessionStorage conserva
  apenas a chave opaca da solicitação cuja resposta ainda não foi confirmada.
  Logout remove essas chaves e cancela comandos ainda não iniciados daquela sessão.
- Sessão expirada/revogada cancela o comando antes do início remoto. Uma tentativa
  já iniciada pode concluir, inclusive depois do logout. Reset de senha revoga
  sessões, impedindo novos inícios dessas solicitações.

## Rotas autenticadas

Todas são privadas/no-store e autorizam a conta antes de devolver seus dados.
POST exige a origem configurada e application/json. IDs de conta/conversa/comando
são internos, não nomes de sessão, telefones ou endpoints escolhidos pelo cliente.

| Método e rota relativa a `/api/accounts/:accountId` | Contrato |
| --- | --- |
| GET `/send-capabilities` | `{text, newConversation, maxTextLength:4000}`; flags de configuração, não prova de homologação |
| POST `/new-conversation` | `{phoneNumber}` → `{conversation}`; consulta número e abre/reutiliza conversa, sem enviar |
| POST `/conversations/:conversationId/send-text` | `{requestKey, text, replyTo?}` → comando público, HTTP 202 |
| GET `/conversations/:conversationId/send-commands` | `{items}` com até 100 comandos recentes; estados antigos continuam consultáveis por ID/chave |
| GET `/send-commands/by-key/:requestKey` | Recupera aceitação após resposta HTTP perdida |
| GET `/send-commands/:commandId` | Consulta estado; confirma associação com mensagem local quando há ID remoto comprovado |
| POST `/send-commands/:commandId/cancel` | `{}`; cancela somente queued, idempotente se já cancelado |
| POST `/send-commands/:commandId/reconcile` | `{}`; verifica ID conhecido e solicita sync se incerto, sem reenvio |

Texto: de 1 a 4.000 unidades UTF-16, igual ao contador/maxLength do campo; somente
espaços não é válido, quebras e espaços intencionais são preservados. `requestKey`
é UUID gerado antes do POST. `replyTo` é ID interno de mensagem ou null.
Limite do body dessa rota: 24 KiB para texto multibyte e envelope; demais rotas
mantêm limite global existente. Propostas de anexos não são habilitadas aqui.

Mesmo requestKey/conteúdo/destino/citação retorna o comando existente, inclusive
se a capacidade ou a sessão WAHA mudou depois de aceito. Reutilizar a chave com
outro conteúdo retorna `SEND_KEY_CONFLICT` (409). Um envio intencional igual usa
nova chave. Limites: 30 novas solicitações de envio/minuto por usuário; dez
consultas de número/minuto por usuário. Reconsultar chave não cria comando.

Comando público: `id`, `requestKey`, `conversationId`, `text`, `replyTo`, `status`,
`lastError`, `messageId`, `createdAt`. Nunca devolver hash da sessão autenticada,
credencial ou estrutura interna do provedor.

## Máquina de estados

`queued → sending → sent | failed | unknown`.
`queued → cancelled | failed`; cancelamento/falha podem ocorrer antes do POST remoto.

- `queued`: aceita e persistida, cancelável transacionalmente.
- `sending`: início da tentativa persistido antes da chamada remota.
- `sent`: resposta válida/correlacionada; mensagem confirmada aparece no histórico.
  Estados entregue/lida vêm do fluxo remoto de ACK já existente, sem inferir entrega
  da resposta HTTP. ACKs atrasados não regridem estados.
- `failed`: erro anterior ao POST ou rejeição definitiva. Recuperar texto é ação
  explícita; não tentar de novo automaticamente.
- `unknown`: timeout, 5xx, resposta sem ID utilizável ou interrupção após início.
  Lease recuperado não repete envio. Se houver ID remoto, reconciliar por essa
  identidade; sem ele, não inferir confirmação por texto/horário.
- `cancelled`: comando não iniciado cancelado explicitamente ou por logout/expiração.

Histórico e fila são apresentados separadamente: operações incertas são solicitações
de resultado desconhecido, não novas mensagens confirmadas. Preparar novo envio
incerto exige aviso de possível duplicação. O texto recuperado ainda exige Enviar.

Resposta, webhook antecipado e sync usam a mesma identidade externa e aliases
comprovados. Não projetar resposta de outra conversa nem sobrescrever mensagem
recebida que por erro compartilhe ID. A confirmação tardia de um worker não pode
ser regredida por outro worker recuperando lease expirado.

Citação é validada na solicitação e novamente antes do início: mesma conta e
conversa canônica, disponível e não revogada. Excluir reações/comentários e conteúdo
não suportado. Enviar alias remoto serializado quando conhecido; fallback com
direção/conversa/participante preservados, sem buscar conteúdo revogado.

Erros específicos: `QUOTE_UNAVAILABLE` 409; `SEND_KEY_CONFLICT` 409;
`SEND_ALREADY_STARTED` 409; `PHONE_NOT_REGISTERED` 422. Demais erros seguem os
contratos existentes de autenticação, isolamento, sessão, capacidade e rate limit.

## Adaptador WAHA e nova conversa

- Allowlist de escrita: somente `POST /api/sendText` com session gerada no servidor,
  chatId validado, text e reply_to quando presente. Link preview automático desligado.
  Nenhum sendSeen, presença ou recibo é chamado pelo pipeline de envio.
- Consulta: `GET /api/contacts/check-exists?phone=...&session=...`, sem modificar agenda.
  Remover apenas formatação do número informado; exigir + e código do país.
  `numberExists=false` é diferente de erro/timeout da consulta.
- Usar chatId e PN/LID fornecidos pelo provedor como evidência de aliases. O número
  digitado sozinho não é prova de que corresponde a outro JID; não inserir/remover
  dígitos automaticamente. Não criar conversa em resposta negativa/consulta inválida.
- Chave WAHA somente no backend, redirects proibidos, timeout e corpo remoto limitado.
  Rejeições HTTP explícitas são failed; timeout, 408/5xx e respostas 2xx sem ID válido
  são unknown. Após qualquer possível aceitação, nenhuma retentativa automática.
- Consulta somente leitura ao OpenAPI da instalação em `/-json` retornou 404 em
  09/12/2026. Conferência posterior: versão instalada 2026.11.1/GOWS/CORE, controladores,
  DTOs e implementação GOWS da tag correspondente compatíveis com o adaptador.
  Migration aplicada e flag do piloto habilitada por solicitação do usuário;
  confirmação ponta a ponta de texto/citação/número ainda depende da homologação
  controlada. Não houve envio real pelo agente nesta preparação.

## Interface e testes físicos restantes

Compositor multilinha com Enter para nova linha e Ctrl/Cmd+Enter para enviar,
inclusive respeito à composição de caracteres. Rascunhos por conversa em memória;
foco e teclado não devem impedir leitura e envio nos dois temas. Estado offline
preserva texto, desabilita Enviar e não cria solicitação ao reconectar.

A etapa 5A precisa de homologação no iPhone e Galaxy S21: teclado virtual, texto
individual/grupo, resposta citada recebida corretamente e nova conversa por número.
Testes físicos de recibos da etapa 4 continuam adiados por decisão do usuário.
