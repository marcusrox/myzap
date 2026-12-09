# Etapa 5A — piloto habilitado e roteiro de homologação

Atualizado em 09/12/2026. Estado: envio de texto habilitado no piloto; testes de
envio real e de teclado nos aparelhos ainda pendentes. Recibos físicos continuam
adiados. Referências: [escopo](ETAPA_5.md), [contratos](ETAPA_5A_CONTRATOS.md).

Decisão posterior em 09/12/2026: o usuário manteve todos os testes físicos de envio
abaixo pendentes para priorizar a aparência da tela de conversa, com referência
ao Telegram. Nenhum desses cenários deve ser considerado aprovado pela revisão visual.

## Revisão visual da conversa em 09/12/2026

Tela compactada com referência visual fornecida pelo usuário: cabeçalho único no
celular, menu de ações, identificação por avatar/iniciais, balões menores, horário
na última linha quando há espaço, status por ícones acessíveis e ícone lateral de
resposta. Mensagens consecutivas do mesmo remetente têm espaçamento reduzido;
datas aparecem em separadores discretos. No tema escuro, mensagens de saída usam
violeta, mantendo contraste com as recebidas. Campo de uma linha cresce com o texto.

Verificações: lint, tipos e build web aprovados; 13 E2E aprovados com provedor fake.
Capturas de conversa individual/grupo, temas claro/escuro, 320/390 px, viewport
reduzido e desktop inspecionadas. O cenário sintético de densidade confirmou ao
menos dez mensagens inteiras visíveis em 390 × 844, além de verificar ações,
estado de entrega acessível, menu/teclado e expansão/retração do compositor.
Interface, JS, CSS e service worker públicos correspondem ao build novo (HTTP 200).
Testes físicos de envio, teclado e recibos continuam pendentes por escolha do usuário.

## Preparação executada

- Instalação consultada por GET: WAHA 2026.11.1, GOWS, CORE.
- Documentação HTTP da instalação indisponível (404). Conferidos os controladores,
  DTOs e implementação GOWS da release pública `2026.11.1`: texto usa POST
  `/api/sendText`, com session/chatId/text, reply_to opcional e linkPreview=false;
  consulta de número usa GET `/api/contacts/check-exists`, retornando numberExists,
  chatId e pn. GOWS retorna ID serializado de saída. Essa revisão por versão não
  substitui a confirmação ponta a ponta do binário instalado com mensagem real.
- Somente a API local identificada por processo, porta 3000 e lock foi parada.
  Túnel e sessões do WAHA não foram alterados.
- Backup SQLite verificado: `backups/before-stage5a-009-20261209-0c2205f9.sqlite`.
  Cópia privada da configuração anterior no mesmo diretório, com sufixo `.env`;
  nunca versionar ou compartilhar essa cópia.
- Migration `009_outbound` aplicada. Integridade SQLite OK, sem erro de chave
  estrangeira. Hashes de todas as 19 tabelas anteriores permaneceram iguais antes
  e depois, normalizando apenas a nova coluna default de conversas. Preservados
  uma conta vinculada, 973 mensagens, 114 conversas, três sessões de acesso e preferências.
- Alterado somente `WAHA_SEND_ENABLED=true` no `.env` local; outras configurações
  preservadas. O default distribuído em `.env.example` continua false.
- Build aprovado e API compilada reiniciada em segundo plano. FFmpeg/ffprobe
  portáteis continuam no PATH do processo.
- Readiness local 200/ok; interface e assets novos públicos 200; rota pública de
  autenticação sem cookie retornou 401 esperado. `/health/ready` público não é
  exposto pelo túnel (404); não houve alteração para expô-lo.
- Sessão própria: WORKING e metadados de conta/operação de criação correspondentes.
  Verificação final encontrou zero comandos de envio e zero comandos de recibos.
  Nenhum texto, recibo ou comando de ciclo de vida foi enviado ao WAHA pelo agente.

Evidências privadas locais: `data/stage5a-contract-review.json`,
`data/stage5a-before-009.json`, `data/stage5a-after-009.json`,
`data/stage5a-live-check.json` e `data/stage5a-backup-paths.json`.
Logs da API em `data/stage5a-pilot-api.log` e `data/stage5a-pilot-api-error.log`.
Esses arquivos operacionais ficam fora do Git.

## Fontes da conferência de contrato

- [Controlador de envio na release](https://github.com/devlikeapro/waha/blob/2026.11.1/src/api/chatting.controller.ts).
- [DTOs de texto e consulta de número](https://github.com/devlikeapro/waha/blob/2026.11.1/src/structures/chatting.dto.ts).
- [Controlador de contatos](https://github.com/devlikeapro/waha/blob/2026.11.1/src/api/contacts.controller.ts).
- [Implementação GOWS de envio, resposta e consulta](https://github.com/devlikeapro/waha/blob/2026.11.1/src/core/engines/gows/session.gows.core.ts).

## Roteiro em cada aparelho

Usar o iPhone e o Galaxy S21, um de cada vez. O destinatário deve ser outra conta
de WhatsApp, por exemplo a de Pablo no aplicativo oficial. Os dois MyZap podem
estar conectados à mesma conta piloto; não confundir essa conta com o destinatário.
Não alterar as preferências de recibos para este roteiro.

1. Abrir a PWA em https://myzap-dev.idevs.com.br. Se aparecer atualização, tocar
   **Atualizar agora**. Se a tela antiga persistir, fechar e reabrir; confirmar o
   campo **Mensagem**, botão com ícone de envio e **Nova conversa** na lista.
2. Texto individual: abrir a conversa de teste, escrever `Teste 5A — iPhone` ou
   `Teste 5A — S21`, e tocar Enviar uma vez. Destinatário confirma recebimento
   único e texto correto. Conferir estados enviados sem confundir aceitação com
   entrega/leitura. Uma segunda mensagem pode ter duas linhas; Enter deve quebrar linha.
3. Citação: pedir uma mensagem nova ao destinatário. Tocar no ícone **Responder** ao lado dessa
   mensagem, conferir a prévia, digitar resposta e enviar. No WhatsApp oficial,
   confirmar que a resposta está ligada ao original correto. Preparar outra citação
   e usar o × para cancelar antes de enviar; não deve sobrar citação inadvertida.
4. Número: voltar à lista, tocar **Nova conversa**, informar número completo com +
   e código do país e **Abrir conversa**. Só abrir não deve enviar nada. Usar o
   número do contato de teste existente para conferir reutilização sem duplicar
   conversa. Se houver outro número de teste fora da lista, conferir também a nova
   conversa vazia e enviar sua primeira mensagem explicitamente.
5. Grupo de teste em que a conta pode escrever: enviar texto e uma resposta
   citada. Outro participante confere recebimento único e citação correta.
6. Teclado/rascunho: conferir campo e Enviar com teclado aberto, texto multilinha,
   alternância entre conversas e volta ao rascunho. Recarregar/fechar a PWA não
   precisa preservar rascunho não enviado.
7. Offline: escrever sem enviar, ativar modo avião e conferir Enviar desabilitado.
   Voltar à rede: o texto deve permanecer e não ser enviado sozinho. Tocar Enviar
   explicitamente e confirmar uma entrega.
8. Resultado incerto, se ocorrer: tocar **Verificar resultado** e conferir a conversa
   do destinatário. Essa ação não reenvia. **Preparar novo envio** cria outra
   tentativa intencional e pode duplicar uma mensagem já recebida; exige novo Enviar.
   Anotar horário e erro para análise antes de repetir tentativas.

Não é necessário provocar timeout, desligar o backend ou testar recibos agora.
Anexos, gravação e notificações ainda não integram esta entrega.

## Registro de resultados

| Cenário | iPhone | Galaxy S21 |
| --- | --- | --- |
| Versão atualizada/compositor | Pendente | Pendente |
| Texto individual e multilinha | Pendente | Pendente |
| Resposta citada/cancelamento de citação | Pendente | Pendente |
| Número existente reutilizado | Pendente | Pendente |
| Número novo, quando disponível | Pendente | Pendente |
| Texto e resposta em grupo | Pendente | Pendente |
| Teclado e rascunho entre conversas | Pendente | Pendente |
| Offline sem envio automático | Pendente | Pendente |
| Recebimento sem duplicações | Pendente | Pendente |

Registrar OK ou comportamento observado, aparelho/modelo/versão do sistema e horário
aproximado. Não registrar números, conteúdo privado ou nome de sessão em evidências
compartilhadas. A etapa 5A só será declarada homologada após resultados reais.

## Retorno operacional se for necessário

Para suspender novos envios, parar a API própria e alterar apenas
`WAHA_SEND_ENABLED=false`, depois reiniciar. Comandos já iniciados podem concluir;
inspecionar pendências antes de reabilitar. Desabilitar envio não exige restaurar
o banco nem recriar a sessão WAHA. O backup anterior é ponto de recuperação para
problema de banco, não deve sobrescrever dados novos sem planejamento explícito.
