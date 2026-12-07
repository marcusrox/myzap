# Etapa 3 — execução local e homologação da sessão exclusiva

Estado: parte local implementada com scheduler e testes simulados. Configuração do
túnel, ativação do provedor e homologação real ainda não realizadas.
Referências: [PRD](PRD.md), [arquitetura](ARCHITECTURE.md),
[etapa 2](ETAPA_2.md), [contratos](ETAPA_2_CONTRATOS.md) e [plano](IMPLEMENTATION.md).

## Objetivo e limites

Executar MyZap na estação de desenvolvimento, criar pela interface uma sessão
exclusiva via API WAHA e avaliar conexão, eventos, texto e áudio. Frontend, backend,
SQLite, worker e cache permanecem locais. Somente o receptor de webhooks fica
acessível externamente, por Cloudflare Tunnel com hostname fixo.

Reutilizar a etapa 2: reserva/correlação, criação com start=false, configuração
automática de webhook/HMAC, início, QR/código, retomada explícita, inbox, fila e mídia.
Não exigir que o administrador crie/configure a sessão no dashboard do WAHA.
O acréscimo de código desta etapa é um scheduler simples e sua configuração/testes;
adaptações do conector só entram se a homologação demonstrar incompatibilidade.

Implantação em servidor, operação contínua, proxy de produção e homologação
Linux/container ficam para trabalho posterior, quando solicitado. Não são
pré-requisitos para usar a estação Windows já validada. Não adicionar Redis,
serviço de scheduler separado, painel operacional ou negociação genérica de capacidades.
Telas de conversa/player móvel seguem na etapa 4; envio e push seguem na etapa 5.

O número do piloto não faz parte de documentação, fixtures, configuração, logs ou
screenshots. QR/código são privados e transitórios; telefone para código é recebido
somente na ação autenticada. O aplicativo oficial continua necessário para autorizar
e manter o vínculo. Sessões e integrações preexistentes não são adotadas nem alteradas.

## Preparação local

- Etapa 2 aprovada: 45 testes Vitest e dois fluxos Playwright locais, com fake.
- Node.js/pnpm e FFmpeg/ffprobe conforme README; migrations 001–004 aplicadas.
- Banco/cache em diretórios locais persistentes, com backup e restauração conferidos.
- Conta Cloudflare e domínio com DNS configurado na Cloudflare; escolher um
  subdomínio exclusivo e fixo para o webhook. Não modificar registros de outros serviços.
- cloudflared instalado na estação e autenticado para criar/executar o túnel.
- Chave WAHA e segredo mestre HMAC protegidos; credenciais do túnel fora do Git.

Usar os comandos existentes do [README](../README.md) para migrations, convite e
pnpm dev. Defaults: interface em http://localhost:5173 e API em http://127.0.0.1:3000.
PUBLIC_ORIGIN continua sendo a origem local exata; NODE_ENV continua development.
Cookies Secure obrigatórios em produção não são exigidos para esse localhost HTTP.
Não habilitar trustProxy global: comandos do navegador permanecem locais e o
webhook autentica por HMAC, sem depender de IP encaminhado ou cookie.

Este fluxo cobre o navegador da estação. Acesso pelo celular e sua origem/cookie
precisam de validação própria na etapa 4; localhost no celular não aponta para o PC.

## Cloudflare Tunnel com endereço fixo

Criar túnel nomeado exclusivo, por exemplo myzap-dev, e associá-lo a hostname fixo.
Exemplo fictício: webhooks-dev.example.com. Não usar Quick Tunnel com endereço
aleatório como fluxo padrão, para evitar atualizar o destino entre dias de teste.

cloudflared estabelece conexão de saída; não abrir porta no roteador nem expor toda
a API. Configurar regra de hostname/caminho para o receptor e regra final 404.
Exemplo de túnel gerenciado localmente, somente com placeholders:

```yaml
tunnel: <TUNNEL_UUID>
credentials-file: C:/Users/SEU_USUARIO/.cloudflared/<TUNNEL_UUID>.json
ingress:
  - hostname: webhooks-dev.example.com
    path: ^/integrations/waha/[A-Za-z0-9_-]+/[0-9a-f-]{36}/events$
    service: http://127.0.0.1:3000
  - service: http_status:404
```

Instalação/autenticação, criação, associação DNS e execução seguem os
[procedimentos Cloudflare](https://developers.cloudflare.com/tunnel/get-started/).
Conferir as [regras de ingress](https://developers.cloudflare.com/tunnel/features/locally-managed-tunnels/configuration-file/).
Guardar configuração e credenciais do túnel fora do repositório. Executá-lo em
terminal separado durante os testes; serviço Windows é opcional. Não colocar login
interativo, desafio de navegador ou cache diante da rota de webhook.

Exemplo de configuração MyZap para aplicação futura, preservando o .env existente:

```dotenv
PUBLIC_ORIGIN=http://localhost:5173
WAHA_WEBHOOK_PUBLIC_BASE_URL=https://webhooks-dev.example.com
WAHA_ENABLED=false
WAHA_PROVISIONING_ENABLED=false
WAHA_PAIRING_CODE_ENABLED=false
```

A base é somente a origem HTTPS, sem caminho ou barra final. O MyZap monta e
registra automaticamente na nova sessão:

```text
https://webhooks-dev.example.com/integrations/waha/<providerId>/<accountId>/events
```

providerId vem da configuração; accountId é UUID interno, sem telefone. O túnel
preserva caminho, corpo e headers HMAC. Frontend, /api, /health e arquivos locais
não são publicados por esse hostname. HTTPS termina na Cloudflare; o salto do
conector para a API é loopback HTTP. O túnel não substitui a assinatura HMAC.

O hostname continua igual ao reiniciar túnel/backend. Com estação/túnel desligados,
o destino fica indisponível; não há recepção contínua nem garantia de recuperar
todos os eventos depois. Manter o hostname durante o piloto: mudar a variável local
não atualiza o webhook de sessão já criada. Atualização de destino remoto não está
implementada e fica fora desta etapa; se necessária, especificar ação explícita
restrita à sessão gerenciada, sem recriar a conta nem alterar sessões anteriores.

## Scheduler simples de reconciliação

As opções abaixo são suportadas; o .env real não é alterado automaticamente:

| Opção | Regra |
| --- | --- |
| SYNC_SCHEDULER_ENABLED | boolean estrito, false por padrão; independente do provisionamento |
| SYNC_SCHEDULER_INTERVAL_SECONDS | inteiro de 60 a 3600, default 300 segundos |

Um timer no processo da API, somente com scheduler e WAHA_ENABLED ativos. Primeira
rodada após um intervalo. Não persistir próximo horário nem executar rodadas
acumuladas depois de ficar offline. Jobs existentes continuam na fila durável.

Cada rodada percorre sequencialmente contas myzap do provedor configurado, sem
operação de conexão ativa e em connected, awaiting_link ou relink_required. Também
acompanha provisioning quando o estado remoto já observado é STARTING: uma
inicialização transitória não deve impedir futuras consultas após o fim do job de
controle. Reserva sem observação remota e operação de conexão ativa ficam excluídas.
Consultar estado com GET/correlação pelo serviço existente; somente após consulta
bem-sucedida e confirmação connected, solicitar sync pelo mesmo enfileiramento.
Conta external, colisão ou reserva pendente não dispara controle remoto. Falha de
uma conta não impede as outras. Nunca criar, iniciar ou reiniciar sessão pelo timer.

Não sobrepor rodadas; ignorar disparo enquanto outra estiver ativa. Reutilizar slot
ativo de sync para deduplicar trabalho manual/automático, preservando progresso,
status e último erro do job reaproveitado. Inicializar esses campos somente na
criação de um job novo. Manter worker único,
concorrência máxima dois no gateway, orçamento de 60 chamadas/5 minutos por fatia
e retries existentes da fila. Falha de consulta aguarda próxima rodada, sem retries
extras no scheduler. Provisionamento false permite consultas/sync; WAHA_ENABLED=false
impede acesso remoto. Encerramento cancela timer e usa shutdown limitado existente.

Manter janela atual: até 50 conversas e 50 mensagens por conversa, com cobertura
parcial explícita. Não ampliar paginação remota nesta etapa. Rodadas repetidas não
garantem recuperar mensagens fora dessa janela nem conteúdo indisponível no WAHA.
Não apagar dados locais ausentes de uma rodada. Consultas não enviam recibo/presença.

## Ativação e homologação controlada

1. Iniciar MyZap com integração/provisionamento/scheduler desligados. Validar login,
   saúde e histórico locais. Iniciar túnel e conferir 404 fora do receptor. Não
   interpretar 503 de integração desligada como prova de HMAC.
2. Verificar capacidade da instalação sem consultar mensagens antigas: criação
   adicional, start=false/start, metadados, HMAC-SHA512, QR e contrato dos cinco eventos
   fixos da etapa 2. Código é opcional e fica desligado até comprovação de suporte.
   Falta de capacidade essencial bloqueia ativação; não remover sessões para abrir
   vaga, mudar engine ou ajustar configuração global do WAHA.
3. Capturar configuração administrativa das sessões anteriores para comparação,
   sem ler mensagens. Resumo público só contém igualdade/diferenças sanitizadas;
   cópia sensível, se necessária, é temporária e protegida fora do Git/logs.
4. Configurar segredos/base do receptor e habilitar integração/provisionamento,
   mantendo scheduler desligado. Usuário aciona Conectar WhatsApp. Backend reserva
   e cria sessão exclusiva com HMAC, eventos e correlação antes de iniciar.
   Timeout reconcilia mesmo nome; colisão desconhecida interrompe o fluxo.
5. Vincular por QR; código só se suportado. Confirmar WORKING/correlação; desafio
   exibido não comprova conexão. Renovação/resume seguem etapa 2, com restart apenas
   por ação explícita em sessão própria FAILED. Não usar logout/delete.
6. Com reserva válida e integração ativa, confirmar assinatura inválida com 401 sem
   gravação. Confirmar evento real válido atravessando HTTPS/túnel e persistido/
   processado. Nunca desabilitar HMAC para depurar entrega.
7. Receber texto/áudio de teste de outro dispositivo na conta nova, sem abrir no
   oficial; consultar API/mídia MyZap e confirmar no remetente ausência de leitura/
   reprodução. Relatório sem telefone, conteúdo ou desafio.
8. Habilitar scheduler e conferir rodadas sem duplicação. Testar reinício apenas do
   MyZap e interrupção do túnel, preservando hostname. Falhas REST são simuladas por
   transporte fake nos testes; não alterar/reiniciar o WAHA compartilhado para
   provocar falha. Reentrega controlada só usa evento da sessão nova.
9. Comparar configurações anteriores, excluindo status/timestamps voláteis. Não
   disparar testes pelas contas antigas. Não deve haver escrita dirigida a elas.

## Operação e recuperação locais

Usar logs sanitizados e endpoints existentes de saúde, conexão e sync. Registrar
resumo de rodada com contagens, IDs internos e códigos de erro; sem conteúdo,
telefone, URLs de mídia, desafios, segredos ou configuração de terceiros. Sem painel
novo. Falhas terminais ficam registradas; sync manual/resume existentes permitem
nova tentativa quando apropriado. Colisão exige diagnóstico, sem editar vínculos no
SQLite para adotar sessão remota.

Desligar scheduler suspende rodadas; desligar provisionamento bloqueia escritas de
controle; desligar integração suspende acesso ao provedor. Flags não desfazem chamadas
já realizadas. Preservar banco/reserva para reconciliar resultados ambíguos.

Antes de dados reais, ensaiar backup/restore sintéticos pelos comandos existentes.
Fazer backup antes de mudanças locais relevantes e guardar segredo HMAC/credenciais
separadamente. Não restaurar automaticamente backup anterior à criação remota: ele
pode perder reserva/correlação. Nesse caso, manter integração/provisionamento
desligados até recuperar banco compatível; não recriar conta, gerar outro master ou
alterar/excluir sessão para contornar erro. Cache é reconstruível quando disponível
no provedor. Retenção automática de mensagens/backups e operação contínua de backup
ficam para a implantação futura.

## Testes e critérios de aceite

A parte local está em apps/api/src/integration/scheduler.ts, ligada ao ciclo de vida
da API. O serviço consulta o provedor diretamente antes de agendar, sem reutilizar
como sucesso uma observação antiga do polling da interface. A seleção/rechecagem de
contas fica atrás de IntegrationStore, sem SQL no scheduler. Não foi necessária
migration nova; agenda não é persistida. .env.example contém defaults desabilitados.
Testes em apps/api/test/scheduler.test.ts usam bancos temporários, provedor fake e
relógio controlado; configuração/início/fim da API também são verificados localmente.
O teste de reinício encerra a API, fecha SQLite, reabre o mesmo arquivo e inicia
nova API/worker/timer com outro fake. Confere tarefa persistida e retomada, além de
ausência de rodadas acumuladas. Regressões cobrem STARTING após conexão/criação e
preservação de checkpoints/diagnósticos em jobs pending e running reutilizados.
Os passos com Cloudflare/WAHA acima continuam sendo roteiro futuro de homologação.

Cobertura implementada com fake/relógio controlado: intervalo/primeira rodada, flags,
contas elegíveis/isolamento, não sobreposição, dedupe com sync manual, falha de uma
conta sem bloquear outras, observação antes de sync, reinício sem rodadas acumuladas
e encerramento. Preservar regressões da etapa 2 e ausência de recibos. Não usar
chaves reais nem carregar o .env real nas suítes.
Sem tabela de agenda nova. Só adicionar migration incremental se surgir necessidade
de persistência demonstrada, preservando 001–004 e abstração SQLite/PostgreSQL.

Aceite da etapa completa:

- MyZap executa na estação com persistência e interface local autenticada.
- Hostname HTTPS fixo publica só receptor; demais rotas retornam 404 no túnel.
- Usuário cria/vincula sessão exclusiva pela interface/API, sem configuração manual
  de sessão no WAHA; repetições/timeouts não duplicam conta ou sessão.
- HMAC usa bytes originais; eventos iniciais e reentregas são duráveis.
- Texto/áudio da conta nova acessíveis sem recibos, confirmados pelo remetente.
- Scheduler/recuperação respeitam janela declarada, sem controle automático de
  sessão; login/histórico continuam disponíveis com provedor offline.
- Sessões/integrações anteriores iguais, sem escrita dirigida a elas.
- Lint, typecheck, build e testes simulados passam; resultado real de cada critério
  é registrado separadamente com evidência sanitizada, sem prometer recuperação total.

Esta especificação não cria túnel, altera DNS/.env, habilita flags ou chama WAHA.
Implantação em servidor permanece adiada até solicitação do usuário.
