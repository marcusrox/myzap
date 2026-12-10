# MyZap

Cliente web mobile first para uma conta adicional de WhatsApp. A etapa 1 entrega a
base local: autenticação por convite, contas isoladas, persistência SQLite e migrations.
A etapa 2 implementa sessões exclusivas pela API, webhook assinado, tarefas duráveis,
histórico local e mídia autenticada. Integração real permanece desabilitada por padrão;
a etapa 3 inclui scheduler simples, homologado localmente com WAHA e túnel HTTPS
fixo em 07/12/2026. Evidências e limites estão em docs/ETAPA_3.md. Implantação em servidor
fica para depois. A etapa 4 entrega conversas, áudio, SSE e PWA em homologação
móvel. Notificações e envio permanecem na etapa 5.

## Nomes de contatos comerciais

Para conversas diretas, o MyZap também lê o nome comercial em
`_data.Info.VerifiedName.Details.verifiedName` das mensagens recebidas pelo GOWS,
mesmo quando `name` e `pushname` estão vazios na consulta de contato. O nome salvo
na agenda tem prioridade sobre esse nome comercial, que tem prioridade sobre o
nome de perfil. Mensagens enviadas e participantes de grupos não renomeiam a
conversa com esse campo.

## Arquivo permanente de mídias

Originais baixados ficam em `data/media/<id-da-conta-whatsapp>/<id-do-arquivo>.<extensão>`,
sem prazo de validade e sem exclusão para liberar espaço. Mensagens apagadas no
WhatsApp mantêm os originais já guardados, identificados como **Mídia preservada**;
arquivos que não foram baixados antes da exclusão não são recuperados. Conteúdos
de visualização única continuam fora do arquivo.

Em Configurações → Mídias e armazenamento, cada usuário controla o download
automático de conversas individuais (ativado inicialmente) e de grupos (desativado).
A fila persistente inclui mídias antigas conhecidas pelo MyZap. Desativar cancela
downloads pendentes da categoria; transferências em andamento terminam e arquivos
guardados permanecem. Falhas temporárias têm novas tentativas com intervalo crescente;
mídias indisponíveis ou acima do limite podem ser tentadas novamente pela interface.
Não é possível garantir recuperação do que o WhatsApp/WAHA não disponibilizar mais.

`MEDIA_MAX_BYTES` limita cada original (padrão: 25 MiB). O espaço total dos originais
é limitado pelo disco: quando ele enche, o MyZap informa o problema e mantém a fila
pendente, preservando os arquivos existentes. `MEDIA_CACHE_MAX_BYTES` (250 MiB) e
`MEDIA_CACHE_TTL_HOURS` (168 horas) agora se aplicam apenas a miniaturas e conversões.
O arquivamento não envia confirmações de leitura ou reprodução.

A manutenção verifica arquivos referenciados ausentes para nova tentativa de
download e remove somente arquivos sem referência com mais de 24 horas de idade,
registrando cada remoção. Não segue diretórios simbólicos nem apaga arquivos com
nomes fora do formato gerenciado pelo MyZap.

Atualize com a API parada, fazendo primeiro um backup completo:

```powershell
pnpm exec tsx apps/api/src/cli.ts backup-all --db ./data/myzap.sqlite --destination ./backups/before-media-archive
pnpm db:migrate --db ./data/myzap.sqlite
pnpm exec tsx apps/api/src/cli.ts migrate-media --db ./data/myzap.sqlite
```

A migration `011_media_archive` cria preferências e fila e remove a validade dos
originais existentes. `migrate-media` transfere os arquivos antigos para as pastas
por conta; é retomável, preserva os identificadores e recusa arquivos conflitantes.
A API também conclui essa migração antes de iniciar os workers.

Os nomes usam UUID com extensão definida por uma lista de tipos MIME, como `.jpg`,
`.png`, `.webp`, `.ogg`, `.mp3` e `.pdf`. Parâmetros como `codecs=opus` não alteram
a extensão `.ogg`. Tipos sem correspondência recebem `.bin`, sem mudar os bytes.
Miniaturas e conversões também recebem extensões. As rotas continuam usando o ID
da mídia; o nome físico permanece uma referência interna no banco.

Para atualizar arquivos sem extensão, com a API parada, execute `backup-all` para
um destino novo e depois `migrate-media`, conforme os comandos acima. Não há nova
migration de esquema para extensões: o comando atualiza `media_assets.cache_key`
preservando IDs, mensagens, retenção e relacionamentos. Cada arquivo é copiado sem
sobrescrever destinos, conferido por SHA-256 e registrado no banco antes da remoção
do arquivo antigo. Se houver falha antes do registro, o arquivo original permanece;
a execução seguinte retoma a operação e recusa destinos com conteúdo diferente.

## Avatares de contatos e grupos

A lista de conversas e o cabeçalho exibem as fotos disponíveis na sessão WAHA.
Sem foto ou em caso de falha, permanecem a inicial do contato e o ícone do grupo.
As imagens são carregadas sob demanda por uma rota autenticada do MyZap; URLs
externas e a chave WAHA não são entregues ao navegador.

A migration `010_avatars` cria o cache persistente no SQLite. Execute
`pnpm db:migrate --db ./data/myzap.sqlite` com a API parada antes de iniciar a versão atualizada.
Fotos ficam em cache por 24 horas, ausência de foto por uma hora e falhas por
cinco minutos. O cache guarda até 128 entradas no total, com até 512 KiB por
imagem (JPEG, PNG ou WebP), removendo entradas antigas quando necessário.
As consultas não forçam atualização do cache do WAHA e há no máximo duas buscas
simultâneas. O navegador mantém a política `no-store` das rotas privadas.

## Requisitos

- Node.js 24 LTS e pnpm 11.25.0 (fixado em packageManager).
- Windows para desenvolvimento local ou Linux para container.
- Não é necessário configurar nem acessar o WAHA para esta etapa.
- FFmpeg no PATH da API para miniaturas de imagens e conversão de áudio; ffprobe também é necessário nos testes de mídia.

```powershell
pnpm install --frozen-lockfile
pnpm db:migrate --db ./data/myzap.sqlite
pnpm admin:invite --db ./data/myzap.sqlite --email voce@example.com
pnpm dev
```

Abra o link exibido pelo comando de convite. Ele expira em 24 horas e permite um
cadastro. Depois entre com o email do convite e sua senha. A interface estará em
http://localhost:5173, com proxy para a API local na porta 3000.
O banco padrão é `data/myzap.sqlite`; não contém a conta piloto automaticamente.

Se FFmpeg/ffprobe e cloudflared estiverem instalados de forma portátil em
`data/tools`, execute `. .\scripts\local-env.ps1` no PowerShell antes dos comandos
para adicioná-los ao PATH apenas desse terminal. Essa pasta é ignorada pelo Git.
Quando a porta 5173 estiver ocupada, ajuste `PUBLIC_ORIGIN` no `.env` para
`http://localhost:5174` e inicie em terminais separados:

```powershell
# API compilada: execute pnpm build antes de iniciar.
node apps/api/dist/server.js
# Interface:
pnpm --filter @myzap/web dev --port 5174
```

Pare a API antes de recompilar durante a homologação. Em Windows, interromper o
watcher pode deixar um lock pendente; siga a conferência de PID abaixo.

Execute comandos de migration e administração com a API parada. Um lock de arquivo
evita dois processos administrativos ou APIs alterando o banco ao mesmo tempo.
Backup pode ser feito com a API ativa. Em encerramento normal o lock é removido.
Após queda abrupta, confira o PID no arquivo `<banco>.lockfile` e confirme que o
processo terminou antes de remover somente esse lock; nunca apague o banco para desbloquear.

## Envio de texto — etapa 5A

Implementação local de texto, respostas citadas e nova conversa por número. O envio
fica desabilitado por padrão com `WAHA_SEND_ENABLED=false`, independente das opções
de provisionamento e recibos. Antes de habilitar no piloto, conferir o contrato da
instalação WAHA e homologar com uma conversa controlada. Detalhes de estados,
limites e rotas em [docs/ETAPA_5A_CONTRATOS.md](docs/ETAPA_5A_CONTRATOS.md).

A versão exige a migration 009; seguir o procedimento existente de backup e
migration com API parada antes de atualizar uma base do piloto. Os testes usam
base temporária e gateway simulado; não habilitam nem enviam mensagens reais.

Quando habilitado, escreva até 4.000 unidades UTF-16 (emojis podem contar como duas),
use Enter para quebrar linha ou Ctrl/Cmd+Enter para enviar. Responder prepara uma
citação removível. Nova conversa consulta um número internacional com + e código
do país, sem enviar mensagem automaticamente. Rascunhos por conversa duram enquanto
a sessão da interface estiver aberta; não são salvos para depois de recarregar.

Solicitações pendentes podem ser canceladas antes de iniciar a tentativa. Resultado
incerto exige verificar o histórico; não há reenvio automático. Preparar nova
tentativa ainda exige tocar em Enviar e avisa do risco de duplicação quando aplicável.
Anexos, gravação de voz e notificações continuam nas próximas entregas da etapa 5.

## Aparência e configurações

A interface mantém o topo e a lista de conversas compactos no celular. O botão
**Configurações** reúne aparência, confirmações de leitura/reprodução, conexão do
WhatsApp e instruções de instalação. A lista de conversas não tem mais um painel
ou botão separado de Preferências. Alterações de recibos mantêm a autorização
explícita para reprodução e não confirmam retroativamente mensagens já abertas.
O acesso a Configurações no topo usa apenas o ícone, com nome acessível e dica ao
passar o mouse. **Sair** fica na seção **Sua conta** de Configurações. O status
inicial de verificação ocupa o mesmo espaço do status de WhatsApp conectado.
Na lista, o canal de atualizações exibe **Conectado** ao abrir ou reconectar,
sem esperar novas mensagens, e revalida os dados após restabelecer a conexão.
O aviso do histórico consulta o estado de sincronização do servidor: ainda não
sincronizado, sincronizando, falha, parcial ou importado. **Histórico importado**
indica a conclusão da importação disponível, sem garantir todas as mensagens
antigas do WhatsApp. Sem rede, mostra **Histórico local**; se a consulta falhar,
mostra **Histórico não verificado** e mantém as conversas disponíveis. A dica do
aviso informa a última importação concluída quando essa data estiver disponível.
Conexão, cobertura, solicitação e falhas de sincronização ficam no rodapé da lista.
Sem a barra de título Conversas, a lista aproveita o espaço logo abaixo do topo.
**Nova conversa** fica em um botão redondo flutuante no canto inferior direito da
lista, acima do status; o fim da lista pode ser rolado para fora da área do botão.
O ícone de Configurações tem 24 px. Em **Configurações → Histórico**, a ação
**Sincronizar agora** permite recuperar lacunas ou tentar novamente após uma falha,
com estado visível no próprio diálogo, animação e bloqueio durante a operação.

Dentro da conversa, mensagens antigas são carregadas automaticamente ao se
aproximar do topo, mantendo a mensagem em leitura na mesma posição. A conversa
abre nas mensagens mais recentes. Em caso de falha, o histórico já aberto é
preservado e aparece **Tentar novamente**; trocar de conversa cancela a busca.

A lista busca a próxima página automaticamente quando a rolagem se aproxima do
fim, com um indicador discreto durante a busca. Conversas repetidas são ignoradas
e a posição visível é preservada durante as atualizações. Em caso de falha, a
lista permanece disponível e oferece **Tentar novamente**, sem repetir buscas
automaticamente. **Sincronizar agora**, em Configurações, continua separado dessa paginação.

Os temas **Claro** e **Escuro** são salvos por usuário neste navegador. Sem escolha
salva, a interface usa o tema do sistema ao entrar. Ao sair, volta ao tema do sistema;
a escolha do usuário fica disponível para o próximo login.

Na conversa, a apresentação compacta reúne horário e ícones de entrega junto ao
texto, aproxima mensagens consecutivas do mesmo remetente e separa os dias com
marcadores discretos. No celular, um único cabeçalho mostra a conversa; **Configurações**,
**Sair** e a ação explícita de leitura ficam no menu **Opções da conversa** (⋮).
O ícone de resposta fica ao lado do balão, visível ao toque e ao passar o mouse
no computador. O campo **Mensagem** cresce conforme a digitação, com envio por ícone.

## Imagens nas conversas

As imagens JPEG, PNG, WebP e GIF têm uma prévia no chat, carregada conforme entra
na tela. O servidor gera um JPEG de até 560 px por lado, sem ampliar imagens
pequenas, e reutiliza o cache autenticado. A prévia aparece com até 280 px de
largura. GIFs usam o primeiro quadro na prévia.

Ao tocar na prévia, o visualizador carrega o original. Use os botões de zoom
(até 4×), toque duplo ou as teclas `+`, `-` e `0`; role para explorar a imagem
ampliada. Feche com o botão × ou Escape para voltar à conversa. Falhas de
carregamento permitem tentar novamente. A geração e a consulta de miniaturas
respeitam as permissões e os limites do cache de derivados. Originais já guardados
continuam acessíveis após exclusão da mensagem no WhatsApp.

Citações de fotos exibem uma miniatura que também abre o visualizador, mesmo
quando o original está fora da página de mensagens carregada. Originais apagados
não expõem legenda nem mídia na citação. Cabeçalhos de álbuns são identificados
com sua contagem de fotos e vídeos; os anexos continuam em suas próprias mensagens.
O comando `repair-message-kinds` também reclassifica cabeçalhos de álbuns antigos
a partir dos eventos locais, sem recriar mensagens.

## Configuração

Consulte [.env.example](.env.example). Se já existir um .env, preserve-o e acrescente
somente as opções necessárias. O backend lê o .env da raiz mesmo quando iniciado em
outro diretório; variáveis do processo prevalecem. As opções possuem defaults de
desenvolvimento e a integração WAHA permanece desabilitada por padrão.

Nunca coloque segredos em variáveis VITE_. O frontend não lê o arquivo de configuração
do backend. Em produção, PUBLIC_ORIGIN deve ser uma origem HTTPS exata, sem caminho
ou barra final. NODE_ENV=production ativa cookies Secure e prefixo __Host-.

Defaults: sessão de 7 dias, convite de 24 horas e limite de 10 tentativas por minuto.
Login limita por origem de rede e identificador; cadastro limita por origem de rede.
O limitador é em memória para uma única instância e reinicia com o processo.
trustProxy permanece desligado: a configuração específica do proxy será definida no deploy.

## Migrations Kysely

```powershell
pnpm db:migrate --db ./data/myzap.sqlite
```

Migrations ficam em `apps/api/src/persistence/migrations`. O registro em `database.ts`
é explícito, usado tanto no desenvolvimento quanto no JavaScript compilado.
Kysely mantém a lista aplicada e o lock de migration em tabelas próprias.
Repetir db:migrate aplica somente migrations pendentes.

Para evoluir o banco:

1. Crie o próximo arquivo ordenado, por exemplo `009_nome_da_mudanca.ts`, com up e down.
2. Importe-o e acrescente-o ao registro de migrations em database.ts.
3. Não altere uma migration que já foi aplicada nem importe modelos atuais nela.
4. Acrescente teste de atualização de um banco da versão anterior, incluindo dados existentes.
5. Teste falhas/rollback e faça backup antes de aplicar em um banco importante.

A API não executa migrations: /health/ready retorna 503 e rotas /api ficam
indisponíveis se o histórico aplicado não corresponder ao código. /health/live
continua respondendo. Falhas de migration impedem o startup pelo Compose.
Não há comando de downgrade destrutivo exposto; um rollback operacional usa backup
verificado e versão de aplicação compatível, com o serviço parado.

Os serviços usam repositórios e unidade de trabalho sem tipos SQL. IDs são strings,
datas são ISO UTC canônicas e booleans são convertidos no adaptador SQLite.
PostgreSQL ainda não está implementado; os contratos reutilizáveis serão executados
nesse banco na etapa 6. A troca exige migração de dados, não somente uma variável.

Migrations atuais: 001_initial, 002_session_lifecycle, 003_inbox_jobs,
004_message_store, 005_pwa, 006_media_variants, 007_conversation_identity e
008_participant_names.
Registros anteriores permanecem external; a evolução não adota
sessões WAHA existentes. Nosso dialeto SQLite habilita DDL transacional para essas
migrations, testado com falha após criação de tabela. Não adicionar VACUUM ou PRAGMA
de foreign_keys dentro delas: esse contrato exige DDL transacional.

## Etapa 2: sessões, webhook e histórico

O usuário solicita conexão pela interface; o backend reserva um nome myzap_<uuid>,
cria a sessão pela API com start=false e já configura webhook, HMAC, metadados e
tentativas de entrega. Só depois inicia. QR/código são transitórios e privados.
Cliques repetidos, timeout e conflito de criação são reconciliados sem criar outro
nome. Somente sessão gerenciada e correlacionada pode ser iniciada/reiniciada;
não há operações de adoção, logout ou exclusão remota neste fluxo.

WAHA_ENABLED e WAHA_PROVISIONING_ENABLED ficam false por padrão. Não altere o .env
existente para rodar testes; a chave anterior não habilita integração. A aplicação
normal não possui modo fake selecionável por ambiente ou pelo navegador. Os testes
injetam o provedor simulado, e o E2E tem servidor próprio e banco temporário.
Para criação real, cumpra os pré-requisitos da etapa 3 e disponibilize somente o
receptor local por Cloudflare Tunnel com hostname fixo. A configuração e a
homologação do piloto local foram realizadas; integração e scheduler continuam
desabilitados por padrão na configuração distribuída.

SYNC_SCHEDULER_ENABLED=true habilita o timer somente se WAHA_ENABLED=true.
SYNC_SCHEDULER_INTERVAL_SECONDS aceita 60 a 3600, com default 300. A primeira rodada
ocorre após um intervalo; não há rodadas acumuladas após reinício. Só contas
gerenciadas elegíveis passam por GET de estado e sync confirmado como conectado;
o timer não cria/inicia/reinicia sessões. Tarefas manuais e automáticas compartilham
deduplicação, worker e limites existentes. O .env real continua preservado; consulte
[a etapa 3](docs/ETAPA_3.md) antes de habilitar integração real.

WAHA_PAIRING_CODE_ENABLED também é false por padrão: habilitar somente após verificar
suporte na instalação. QR continua sendo o fluxo inicial. Não colocar número de
telefone em configuração, nome de sessão ou documentação. Pairing-code recebe o
telefone apenas em body autenticado transitório, sem persistir em jobs/logs.

O receptor é POST /integrations/waha/:providerId/:accountId/events, separado de
cookies/Origin do navegador. Exige HMAC-SHA512 sobre bytes originais e confere sessão
reservada. Eventos e tarefas são persistidos atomicamente antes de 200. Worker
único usa leases renováveis, dedupe e retries limitados, preservando projeções e
checkpoints após falhas. Eventos de criação/edição/exclusão/recibos são normalizados;
receber recibos não envia confirmações novas.

Listas paginadas são lidas do banco local. POST /api/accounts/:id/sync agenda sync
limitado e repetível; etapas posteriores habilitam scheduler automático. API de
mídia exige proprietário, suporta HEAD/Range e bloqueia downloads de origens não
autorizadas e redirects. Originais são permanentes; quota e TTL se aplicam aos
derivados. Nenhum endpoint de leitura envia read/played.

HMAC por sessão é derivado de WAHA_WEBHOOK_HMAC_MASTER_KEY (32 bytes em 64 hex) com
contexto v1 estável. Guarde esse segredo separadamente do banco e restaure ambos;
não gerar outro master silenciosamente, pois os webhooks existentes deixariam de
autenticar. O .env.example contém somente placeholders e flags desabilitadas.

## Administração local

```powershell
pnpm admin:invite --db ./data/myzap.sqlite --email pessoa@example.com
pnpm admin:reset-password --db ./data/myzap.sqlite --email pessoa@example.com
```

Convites usam tokens aleatórios de 32 bytes; somente o hash fica no banco. O link
com token é exibido uma vez no terminal. Um novo convite para o mesmo email invalida
os anteriores pendentes. O token vai no fragmento da URL e a interface o remove
antes das consultas. Não compartilhe links em logs públicos.

Redefinição pede senha e confirmação com entrada oculta em terminal interativo;
não aceita senha em argumento e revoga todas as sessões do usuário. Não existe
cadastro aberto, senha padrão ou endpoint administrativo remoto.

## Backup e restauração

```powershell
pnpm db:backup --db ./data/myzap.sqlite --destination ./backups/myzap-01.sqlite
# Com a API parada, restaure para um caminho novo:
pnpm db:restore --source ./backups/myzap-01.sqlite --destination ./data/restored.sqlite
```

Backup usa a API do SQLite, compatível com WAL. Destinos existentes não são
sobrescritos. Restauração valida integridade e chaves estrangeiras, preserva a origem
e exige destino novo. Depois altere DATABASE_PATH para o arquivo restaurado,
confira migrations e reinicie. Isso também mantém o arquivo anterior disponível
para reversão. Mensagens, tarefas e referências de mídia estão no banco. Arquivos
do arquivo de mídia não entram no backup SQLite. Para preservar os originais,
use `backup-all` com a API parada: ele copia banco e mídias, verifica cada cópia por
SHA-256 e gera `manifest.json` somente ao concluir. Destino existente é recusado;
sem manifesto, o backup está incompleto. Arquivos referenciados ausentes interrompem
o backup para que a perda seja investigada.

Para restaurar um backup completo, pare a API, use `db:restore` sobre o
`myzap.sqlite` do pacote para um banco novo e copie a pasta `media` do pacote para
uma pasta nova. Configure `DATABASE_PATH` e `MEDIA_DIRECTORY` para esses destinos;
confira migrations antes de iniciar. Mantenha o pacote e os caminhos anteriores
até verificar a restauração. Preserve também o segredo mestre HMAC, fora do banco.

## Verificação

```powershell
pnpm lint
pnpm typecheck
pnpm build
pnpm test
pnpm exec playwright install chromium
pnpm test:e2e
```

Testes usam arquivos temporários e bloqueiam conexões externas inesperadas. Nunca
executam os scripts de diagnóstico WAHA. O teste web inicia um servidor em
127.0.0.1:4179 com banco e convite sintéticos; build do frontend é pré-requisito.
O setup/teardown do Playwright controla o servidor diretamente e aguarda fechar
aplicação e SQLite antes de remover o diretório temporário, inclusive após falhas.
Execute `pnpm test` e `pnpm test:e2e` em sequência: ambos verificam a porta E2E.
Não modifique os testes para usar seu .env ou a sessão real.

O CI em `.github/workflows/ci.yml` prepara verificações em Windows e Linux, mais
build/smoke do container. A configuração só executará quando houver repositório
GitHub e execução do workflow; sua existência não representa um resultado aprovado.

## Container

```powershell
docker compose build
docker compose up
```

Compose sobe somente MyZap e um volume local, com integração WAHA desabilitada por padrão. O
container usa usuário não root, aplica migrations antes do processo e expõe a porta
somente no localhost do host. Defina PUBLIC_ORIGIN para seu domínio real antes de
uso público e configure um proxy HTTPS na etapa de deploy.
O valor de exemplo `.invalid` não é um domínio de produção funcional.

O .env é excluído do contexto Docker; Compose passa somente as opções listadas no
arquivo de serviço. Para convites no volume do Compose, pare o serviço e execute:

```powershell
docker compose stop app
docker compose run --rm app node apps/api/dist/cli.js invite --db /app/data/myzap.sqlite --email pessoa@example.com
docker compose up -d app
```

## Especificações

O piloto da etapa 4 está em https://myzap-dev.idevs.com.br, servido pela estação
via túnel. Exige novo login com o mesmo email/senha em relação ao localhost.
Confirmações continuam desligadas por padrão; ativar reprodução avisa que também
confirma a leitura daquele áudio. Instalação e áudio precisam de homologação nos
aparelhos reais. A máquina e o conector precisam permanecer ligados.

Para esse piloto, o `.env` local usa `NODE_ENV=production` e `PUBLIC_ORIGIN` HTTPS;
não publique o servidor Vite. Após build/migrations, a API compilada também serve
a interface. `WAHA_RECEIPTS_ENABLED` disponibiliza os comandos, sem ativar as
preferências do usuário. Alterar o hostname da interface não altera o webhook da
sessão WAHA. Consulte a especificação antes de mudar cookies/túnel/banco.

- [PRD](docs/PRD.md)
- [Arquitetura](docs/ARCHITECTURE.md)
- [Plano](docs/IMPLEMENTATION.md)
- [Etapa 1](docs/ETAPA_1.md)
- [Etapa 2 — implementada e verificada localmente](docs/ETAPA_2.md)
- [Etapa 2 — contratos e decisões de implementação](docs/ETAPA_2_CONTRATOS.md)
- [Etapa 3 — homologação local, scheduler e recuperação](docs/ETAPA_3.md)
- [Etapa 4 — PWA implementada e homologação móvel pendente](docs/ETAPA_4.md)

Os scripts `scripts/Test-Waha.ps1` e `scripts/validate_waha.py` são diagnósticos
anteriores e separados da aplicação; não são executados no startup, build ou testes.
Esses diagnósticos não definem a conta do novo piloto. O fluxo planejado cria uma
sessão exclusiva do MyZap para outra conta; não usar os scripts antigos como etapa
automática de vinculação. O número do novo piloto não é documentado no projeto.
