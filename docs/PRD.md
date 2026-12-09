# MyZap — requisitos do produto

Revisado em 2026-12-09. Etapa 3 homologada localmente; etapa 4 implementada,
com fotos/zoom, áudio com avanço/retrocesso, histórico, retorno do segundo plano,
recuperação da rede e logout confirmados no iPhone e Galaxy S21. Testes físicos
de recibos continuam pendentes, adiados pelo usuário para iniciar a etapa 5.
Especificação aprovada: [etapa 5](ETAPA_5.md). Texto, respostas e nova conversa
implementados e validados localmente, agora habilitados no piloto; homologação de
envios reais nos celulares pendente. [Roteiro](ETAPA_5A_HOMOLOGACAO.md).
Reprodução com recibo inclui leitura daquele áudio, mediante aviso aprovado.
Detalhes: [etapa 4](ETAPA_4.md). Decisões abertas estão explícitas.

## Objetivo e público

Oferecer um cliente web mobile first para acessar uma conta adicional de WhatsApp
em Android e iPhone. Público inicial: pequeno grupo de pessoas conhecidas.
Cada usuário conecta sua própria conta e tem acesso a todas as conversas dela.
O aplicativo oficial permanece como dispositivo principal para vinculação e manutenção.
Cada conta utiliza uma sessão WAHA exclusiva, criada e gerenciada pelo MyZap.
Não importar ou assumir o controle de sessões preexistentes como fluxo inicial.

## Escopo inicial

- Login individual e isolamento entre usuários e contas.
- Criação de sessão exclusiva, vinculação por QR e alternativa por código quando suportada, estado e recuperação de vínculo expirado.
- Listagem paginada de conversas individuais e grupos, mensagens e remetentes de grupo.
- Recepção e envio de texto, imagens e documentos; respostas citando mensagens.
- Iniciar conversa individual por número informado, sem importar agenda.
- Reprodução de áudios recebidos desde a primeira versão utilizável.
- Gravação e envio de áudio no MVP, condicionados ao teste em Android e iPhone.
- Atualizações em tempo real e notificações com a PWA fechada.
- Histórico disponível na integração, sem promessa de importação completa.
- Preferências separadas para confirmação de leitura e de reprodução.
- Ação explícita para marcar mensagens como lidas.

Distribuição por etapa: conversas, áudio, atualização em primeiro plano e instalação
da PWA entram na etapa 4; envio, gravação e Web Push na etapa 5. O escopo de recibos
na etapa 4 foi confirmado pelo usuário. Cache offline inicial guarda somente
a interface; consulta de histórico depende de acesso ao backend.

## Comportamento de leitura

Abrir conversa atualiza somente a posição de leitura local por padrão.
Reproduzir áudio não envia confirmação de reprodução por padrão.
Ativar uma preferência autoriza confirmações futuras; não confirma retroativamente
todo o histórico. Ao voltar ao aplicativo, não confirmar automaticamente mensagens
apenas carregadas em segundo plano.

O produto distingue visualização local, leitura informada ao WhatsApp e reprodução
informada ao WhatsApp. Outros dispositivos e integrações podem enviar confirmações
independentemente dessas preferências. Não prometer invisibilidade global.

## Restrições e operação

- Usar WAHA existente; webhook desde o início para entrada de eventos.
- Preservar todas as sessões e integrações preexistentes; nosso webhook nasce na nova sessão, sem adicionar destinos nas antigas.
- Piloto com outra conta WhatsApp. Seu número não deve constar em documentação, exemplos, fixtures, screenshots de evidência ou logs.
- SQLite inicialmente, com persistência abstraída para PostgreSQL.
- Credenciais do WAHA somente no servidor; não expor em páginas, URLs ou logs.
- Notificações dependem de permissão e suporte do sistema. No iPhone, orientar instalação na tela inicial.
- Mostrar estados de conexão, sincronização e falhas sem prometer entrega instantânea.
- Não apresentar mensagens antigas importadas como novas notificações.

## Fora do MVP

Chamadas de voz/vídeo, status, canais, administração avançada de grupos,
compartilhamento de conta entre usuários, várias contas por usuário na interface,
busca global avançada e envio offline automático.
Importação de sessões existentes, substituição automática de sessões e remoção/reinício
indiscriminado no WAHA também ficam fora deste fluxo inicial.

## Fluxo de conexão da conta

1. Usuário autenticado seleciona Conectar WhatsApp; o backend reserva a conta e um nome de sessão opaco, sem telefone.
2. Com webhook acessível por HTTPS e provisionamento habilitado, criar a sessão com nosso destino, assinatura e configuração própria; na etapa 3, receptor local via túnel fixo.
3. Apresentar QR renovável e, quando disponível, código de vinculação; ambos são privados e não ficam em logs/cache persistente da interface.
4. Usuário autoriza a conexão pelo aplicativo oficial. Código pode facilitar o uso no mesmo celular; QR continua disponível como alternativa.
5. Ao confirmar estado operacional, iniciar sincronização limitada do histórico disponível.
6. Em vínculo expirado, oferecer nova tentativa controlada na mesma sessão gerenciada, sem criar outra por clique.

Criação de sessão não cria conta/número no WhatsApp. Uma conta por usuário permanece
o limite inicial. A interface distingue sessão reservada, criação em andamento,
aguardando vínculo, conectada, vínculo necessário e erro. Falha ambígua requer
reconciliação, sem criação automática com outro nome. Configuração pertence ao MyZap,
mas recursos e disponibilidade do servidor WAHA continuam compartilhados.

## Critérios de aceite

1. Um usuário não consegue consultar contas, mídias ou eventos de outro, mesmo alterando IDs nas requisições.
2. Conversas e histórico carregam por páginas estáveis; reconexão não duplica mensagens.
3. Mensagens de grupo identificam o participante quando a integração fornece essa informação.
4. Texto e áudio recebidos podem ser consultados e reproduzidos sem enviar recibos quando as preferências estão desligadas.
5. Confirmações explícitas são enviadas somente à conta/conversa/mensagens autorizadas.
6. Áudio recebido funciona em Android e iPhone; incompatibilidade de formato aciona alternativa suportada.
7. Mensagens recebidas geram notificações com PWA fechada nos aparelhos homologados e com permissão concedida.
8. Reentrega de webhook não duplica mensagens nem tarefas de notificação.
9. Sessões e webhooks preexistentes permanecem sem alterações; nosso destino existe somente na sessão criada pelo MyZap.
10. Reiniciar o backend mantém contas, preferências, histórico local e tarefas pendentes.
11. Os contratos de persistência têm o mesmo comportamento em SQLite e PostgreSQL.
12. Falha ambígua no envio não causa reenvio automático com risco de duplicação.
13. Solicitações repetidas de conexão criam no máximo uma conta/operação/sessão ativa por usuário; timeout não cria sessão duplicada.
14. QR, código e controle da sessão são acessíveis somente ao proprietário autenticado; um usuário não consegue indicar nome de sessão de terceiros.
15. Eventos iniciais são aceitos após reserva local e autenticação do webhook, mesmo antes da resposta da criação remota.
16. A criação real ocorre somente com receptor HTTPS pronto, inclusive local via túnel, sem usar ou modificar as sessões anteriores.

## Evidências anteriores e novo piloto

- As evidências abaixo vieram de uma sessão preexistente usada anteriormente apenas em consultas autorizadas. Ela não será a conta do novo piloto nem será adotada pelo MyZap.
- WAHA 2026.11.1, engine GOWS, edição CORE, sessão WORKING.
- Consultas retornaram 19 conversas, incluindo uma conversa de grupo com mensagem.
- Endpoint específico de grupos retornou lista vazia: investigar antes de prometer descoberta completa.
- Texto e áudio recebidos acessíveis por GET; áudio OGG/Opus decodificado com sucesso.
- Usuário confirmou no remetente ausência de leitura e reprodução após os testes.
- Configuração permaneceu igual; havia um webhook existente.
- Essas evidências anteriores não homologavam envio, push, vinculação de nova conta
  ou reprodução em navegador móvel.
- Novo piloto: sessão exclusiva do MyZap vinculada a outra conta, cujo número não é registrado nestes documentos.
- A etapa 3 posteriormente homologou criação/vinculação de uma sessão exclusiva,
  webhook/HMAC, texto/áudio no serviço de mídia, ausência de recibos confirmada pelo
  remetente, scheduler e recuperação. Sessão anterior preservada. Evidências em
  [ETAPA_3.md](ETAPA_3.md); player/instalação em aparelhos reais permanecem na etapa 4.

## Decisões e pendências

- Hostname fixo do webhook definido e validado na etapa 3. Origem da aplicação
  móvel aprovada e configurada: https://myzap-dev.idevs.com.br na estação.
- Recibos opcionais/ação explícita mantidos na etapa 4. Regra aprovada: confirmar
  reprodução também confirma leitura daquele áudio, com aviso explícito, mesmo
  se a preferência geral de leitura estiver desligada. Ver [etapa 4](ETAPA_4.md).
- Implantação em servidor adiada até solicitação do usuário; definir destino nessa ocasião.
- Interface futura de administração e recuperação autônoma de acesso.
  Base inicial definida em ETAPA_1.md: convite e recuperação administrativa por CLI local.
- Retenção de mensagens, cache de mídias e backups.
- Confirmado em 09/12/2026: notificações com nome e prévia da mensagem, nova
  conversa por número e implementação de texto/respostas, anexos, voz e push nessa
  ordem. Propostas e limites complementares aprovados pelo usuário; detalhes em
  [ETAPA_5.md](ETAPA_5.md) e contratos de texto em [ETAPA_5A_CONTRATOS.md](ETAPA_5A_CONTRATOS.md).
- Versões mínimas de Android/iOS e aparelhos de homologação.

Alterações de escopo devem ser refletidas neste documento antes de entrar no plano.
