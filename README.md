# Calculadora de Migração Azure ⇄ AWS (NestJS)

Estima o custo mensal de um ambiente na Azure e na AWS, nos dois sentidos da migração, com preços das APIs
oficiais. Backend em NestJS 12; o frontend é estático e servido pelo próprio Nest.

| Serviço | Azure | AWS |
|---|---|---|
| Kubernetes | AKS | EKS |
| Máquinas virtuais | Azure VM | EC2 |
| Discos | Managed Disks | EBS |
| Armazenamento | Blob Storage, Azure Files | S3, EFS |
| Rede | Application Gateway, Front Door, saída de dados | ALB, CloudFront, Data Transfer Out |
| Bancos de dados | PostgreSQL/MySQL Flexible Server, Azure SQL Database, Cosmos DB, Azure DocumentDB, Azure Cache for Redis | RDS, RDS for SQL Server, DynamoDB, Amazon DocumentDB, ElastiCache |
| Containers e serverless | Container Apps, Container Registry, Functions, App Service | Fargate, ECR, Lambda, App Runner |
| Integração e mensageria | Service Bus, Event Grid, Event Hubs, API Management | SQS, EventBridge, SNS, Kinesis, Amazon MQ, MSK, API Gateway |
| Rede, segurança e operação | NAT Gateway, VPN Gateway, ExpressRoute, Azure Backup, Azure Firewall, Azure DNS, Key Vault, Log Analytics | NAT Gateway, Site-to-Site VPN, Direct Connect, AWS Backup, Network Firewall, Route 53, Secrets Manager, CloudWatch Logs |
| Dados e analytics | Synapse (dedicated e serverless), Data Factory | Redshift, Redshift Serverless, Glue |

## Como rodar

Requer Node.js 22+.

```powershell
npm install
```

```powershell
npm run build
```

```powershell
npm run start:prod
```

Abra http://localhost:3000. Durante o desenvolvimento use `npm run start:dev` (com recarga automática).

### Site estático (GitHub Pages)

Publicado em https://sertaoseracloud.github.io/calculadora-migracao-azure-aws/ pelo workflow
`.github/workflows/pages.yml`, a cada push no `main` e depois da atualização diária de preços.

`npm run build:pages` monta o site em `site/`: o frontend de `public/`, os preços de `data/` e
`js/static-api.js`, que roda os mesmos serviços do backend no navegador (`src/browser/static-api.ts`, empacotado
com o Vite). Diferenças em relação ao servidor:

- O relatório fica no `localStorage` do navegador.
- Os preços são os da última publicação; não há o botão **Atualizar agora**.
- A importação de custos é lida no próprio navegador.

## Funcionalidades

- Direção da migração: Azure → AWS ou AWS → Azure (o botão inverte e espelha a configuração).
- **12 pares de regiões**: East US ⇄ us-east-1, East US 2 ⇄ us-east-2, West US 2 ⇄ us-west-2, Canada Central ⇄
  ca-central-1, Brazil South ⇄ sa-east-1, West Europe ⇄ eu-west-1, UK South ⇄ eu-west-2, Germany West Central ⇄
  eu-central-1, Central India ⇄ ap-south-1, Southeast Asia ⇄ ap-southeast-1, Japan East ⇄ ap-northeast-1 e
  Australia East ⇄ ap-southeast-2. Para incluir outro par, basta adicioná-lo em `regions` no catálogo.
- **Recurso equivalente**: região par, camada do control plane e instância de cada node pool são sugeridas
  (mesma arquitetura, ≥ vCPU, ≥ memória, mesma família; desempate pelo menor preço) e podem ser trocadas manualmente.
- Kubernetes: control plane, nós (por node pool), disco de SO e load balancer.
- Máquinas virtuais: grupos de VMs com sistema operacional (Linux ou Windows com licença incluída) e disco de SO.
- Bancos de dados: instância equivalente (mesma vCPU e memória), alta disponibilidade (HA ⇄ Multi-AZ),
  armazenamento e backup além da franquia; SQL Server com edição e licença incluída; NoSQL pelo volume de
  leituras/escritas (serverless/on-demand ou provisionado); MongoDB compatível por tier ⇄ instância, armazenamento
  e I/O; cache Redis pelo tamanho de memória.
- Containers e serverless: réplicas com vCPU e memória, registro de imagens, funções (execuções, duração e memória)
  e planos de App Service com a configuração equivalente do App Runner.
- Integração e mensageria: volume mensal de operações, eventos e chamadas, com a capacidade (throughput units /
  shards, unidades do API Management, unidades Premium ⇄ brokers) quando o serviço cobra por ela.
- Rede, segurança e operação: NAT gateway, VPN site-to-site, link dedicado, backup de VMs, firewall gerenciado, DNS público,
  segredos e logs.
- Dados e analytics: data warehouse (capacidade, horas ligado e GB armazenados) e ETL (execuções, duração e
  capacidade por execução em cada provedor).
- Discos, armazenamento e rede: itens de uso (tipo de disco, camada de armazenamento, GB, milhões de operações,
  unidades de capacidade, GB de saída) com a opção equivalente sugerida no destino e cálculo por faixa de volume.
- **Modelo de preço** por lado para VMs e nós de Kubernetes: sob demanda, **reserva oficial de 1 ou 3 anos** (Azure
  Reservations ⇄ AWS Reserved Instances Standard, sem pagamento antecipado) ou **savings plan de 1 ou 3 anos** (Azure
  savings plan for compute ⇄ AWS Compute Savings Plans, sem pagamento antecipado), mais um desconto adicional (%) para
  acordos negociados.
- **Reserva de bancos** por item (PostgreSQL, MySQL e Redis): sob demanda ou reserva de 1 ou 3 anos em cada lado.
- Moeda USD ou BRL (câmbio configurável).
- **Modelos de arquitetura**: conjuntos prontos (app web com banco e cache, microsserviços em Kubernetes, serverless
  orientado a eventos, plataforma de dados, lift-and-shift Windows com SQL Server) adicionados ao relatório num clique,
  na direção e região escolhidas; cada recurso continua editável. Definidos em `src/catalog/templates.data.ts`.
- **Importar o ambiente atual**: envie a exportação de custos detalhados da Azure (Cost Management, EA/MCA) ou o
  Cost and Usage Report da AWS (CUR legado ou CUR 2.0), em CSV ou CSV.gz. A calculadora monta os recursos
  equivalentes e mostra uma prévia (custo mensal da exportação, quanto foi reconhecido e o que ficou de fora) antes
  de adicionar ao relatório. Detalhes em [Importação do ambiente atual](#importação-do-ambiente-atual).
- **Histórico de preços**: cada coleta grava em `data/price-history.json` só os preços que mudaram. A seção
  "Histórico de preços" lista as mudanças (filtro por provedor, região e período) e o relatório mostra quanto os
  totais variaram só por preço desde a coleta de referência (7, 30, 90 dias ou 1 ano).
- **Relatório** salvo no servidor (`data/reports.json`) com totais mensais e anuais; exportação **CSV** (Excel pt-BR),
  **JSON** (reimportável) e página **Imprimir / PDF**.

## Preços: APIs oficiais, atualizados diariamente

| Provedor | API | Autenticação |
|---|---|---|
| Azure | [Azure Retail Prices API](https://learn.microsoft.com/rest/api/cost-management/retail-prices/azure-retail-prices) | não precisa |
| AWS | [AWS Price List Bulk API](https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/using-ppslong.html) | não precisa |

Os preços ficam em `data/prices.json`. A atualização acontece de três formas:

1. **Cron no NestJS** (`@nestjs/schedule`): todo dia às 07:30 (`America/Sao_Paulo`) enquanto o servidor estiver rodando —
   ignora a coleta se os preços tiverem menos de 12 h (a tarefa do Windows das 07:00 já cuidou). Na inicialização, se
   os preços tiverem mais de 24 h (ou não existirem), atualiza em segundo plano. O servidor também recarrega
   `data/prices.json` quando outro processo o atualiza (verificação a cada minuto).
2. **Agendador de Tarefas do Windows**: roda o CLI `dist/cli/update-prices.js` (mesmo serviço, sem subir o servidor),
   útil quando o servidor não fica ligado o tempo todo:
   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts\register-daily-task.ps1 -Time 07:00
   ```
3. **GitHub Actions** (`.github/workflows/update-prices.yml`): diariamente, com commit de `data/prices.json` e
   `data/price-history.json`.

Manual: `npm run update-prices` (após o build) ou o botão **Atualizar agora** na página.
A coleta leva cerca de 16 minutos para as 24 regiões (o EC2 da AWS vem em CSV de ~200–300 MB por região, processado
em streaming).

**Histórico**: a cada coleta, os preços novos são comparados com os anteriores e as mudanças vão para
`data/price-history.json` (coletas sem mudança também entram, para mostrar que o preço foi conferido). Com o
snapshot atual e esse log, os preços de qualquer coleta passada são reconstruídos desfazendo as mudanças posteriores.
Só contam mudanças de valores que existiam nas duas coletas (preços novos do catálogo não são variação), regiões
mantidas por falha na coleta são ignoradas e o log guarda as últimas 730 coletas.

O que é coletado:

- **AKS**: `Standard Uptime SLA` (Standard), `Standard Long Term Support` (Premium); Free = 0.
- **EKS**: `AmazonEKS-Hours:perCluster`; Extended support = perCluster + `extendedSupport` (cobrado adicionalmente).
- **VMs/EC2**: sob demanda, Linux e Windows (licença incluída), tenancy compartilhada (exclui Spot, Low Priority,
  BYOL, SQL pré-instalado e Local Zones). Instâncias ARM não têm preço de Windows.
- **Reservas de VMs/EC2 (1 e 3 anos)**: Azure Reservations (preço total do período ÷ horas; a reserva cobre só o
  compute, então no Windows soma-se a diferença de licença do sob demanda) ⇄ EC2 Reserved Instances Standard sem
  pagamento antecipado (preço por hora publicado), Linux e Windows.
- **Savings plans de VMs/EC2 (1 e 3 anos)**: Azure savings plan for compute (preço por hora da API, versão
  `2023-01-01-preview`; no Windows soma-se a licença, como na reserva) ⇄ AWS Compute Savings Plans sem pagamento
  antecipado (arquivo regional de ~450 MB lido em streaming), Linux e Windows com licença incluída.
- **Reservas de bancos (1 e 3 anos)**: Flexible Server da Azure por vCore (só General Purpose e Memory Optimized; o
  Burstable não tem reserva) e Redis Premium por nó (2 nós por cache; o Standard não tem reserva) ⇄ RDS e ElastiCache
  Reserved Instances Standard sem pagamento antecipado — ou parcial com a entrada amortizada quando o prazo não é
  vendido sem entrada (RDS de 3 anos). HA/Multi-AZ dobra a reserva como dobra o sob demanda. Tamanho sem reserva
  publicada usa o sob demanda e a linha avisa. SQL Server fica de fora (a reserva da Azure cobre só o compute e a
  licença é cobrada à parte).
- **Discos**: Azure por faixa (P/E, LRS — menor faixa ≥ tamanho); AWS gp3/gp2 por GB-mês (exclui multi-AZ).
- **Load balancer**: Azure Standard LB (regras incluídas); AWS NLB (por hora).
- **Armazenamento**: Blob (LRS) Hot/Cool/Archive ⇄ S3 Standard/Standard-IA/Glacier Deep Archive (GB-mês por faixa,
  escritas e leituras); Azure Files Hot/Cool ⇄ EFS Standard/IA.
- **Rede**: Application Gateway Standard v2 (fixo + capacity unit) ⇄ ALB (hora + LCU); saída para a internet pelo
  roteamento padrão da Azure ⇄ Data Transfer Out da AWS, por faixa de volume.
- **CDN**: Azure Front Door Standard/Premium (taxa base por perfil; dados entregues por faixa, requisições e dados
  da borda para a origem, por zona de entrega) ⇄ Amazon CloudFront (dados entregues por faixa, requisições HTTPS e
  dados para a origem, por região de preço). O preço segue a geografia de entrega escolhida no item (América do
  Norte, Europa, América do Sul, Ásia-Pacífico, Japão, Austrália, Índia, Oriente Médio e África), não a região do
  recurso. A franquia gratuita do CloudFront (por conta) e regras/WAF extras do Front Door não são aplicadas. Na
  importação do ambiente atual, linhas do Front Door e do CloudFront viram itens de CDN.
- **Bancos de dados**: PostgreSQL e MySQL Flexible Server (Burstable B*, General Purpose Ddsv5 e Memory Optimized
  Edsv5; preço por instância ou por vCore × vCores), armazenamento SSD e backup LRS ⇄ RDS Single-AZ, gp3 e backup
  além da franquia. HA com redundância de zona e Multi-AZ mantêm uma standby igual, então dobram instância e
  armazenamento. Azure Cache for Redis Standard/Premium (preço do cache, já com a réplica) ⇄ ElastiCache Redis
  (2 nós por cache: primário + réplica).
- **SQL Server**: Azure SQL Database vCore Gen5 (General Purpose / Business Critical; compute + licença por vCore,
  adicional de redundância de zona no General Purpose) ⇄ RDS for SQL Server com licença incluída (Standard /
  Enterprise; preços Single-AZ e Multi-AZ publicados, já que o Multi-AZ não é exatamente o dobro). A AWS não
  oferece Enterprise em instâncias de 2 vCPU; essa combinação aparece como sem preço.
- **NoSQL**: Cosmos DB API NoSQL (serverless por milhão de RU; provisionado por 100 RU/s-hora, mínimo de 400 RU/s)
  ⇄ DynamoDB Standard (on-demand por milhão de RRU/WRU; provisionado por RCU/WCU-hora). Supõe itens de até 1 KB:
  leitura = 1 RU / 0,5 RRU (leitura eventual), escrita = 5 RU / 1 WRU. No provisionado, a capacidade é a média por
  segundo × o fator de pico informado. As franquias gratuitas por conta do DynamoDB não são aplicadas.
- **MongoDB compatível**: Azure DocumentDB, antigo Cosmos DB for MongoDB vCore (nó-hora pelo tier M10–M200, com
  medidor burstable até o M25 e "Worker Node" do M30 em diante; GB provisionado por nó; I/O e backup incluídos) ⇄
  Amazon DocumentDB baseado em instância (db.t4g/db.r6g; armazenamento do cluster compartilhado pelas réplicas;
  I/O por milhão no modo padrão ou sem cobrança no I/O-Optimized, que tem instância e GB mais caros). Equivalência
  por vCPU, um shard por cluster; HA conta 2 nós nos dois lados.
- **Containers e serverless**:
  - Container Apps (consumo: vCPU-segundo e GiB-segundo ativos, convertidos para hora) ⇄ ECS no Fargate (Linux x86,
    vCPU-hora e GB-hora). Não inclui as requisições do Container Apps nem o armazenamento temporário do Fargate.
  - Container Registry (unidade por dia de cada camada; GB além do incluído — 10/100/500 GB) ⇄ ECR (GB-mês).
  - Functions Flex Consumption (execuções e GB-s sob demanda; a memória é arredondada para 512/2048/4096 MB) ⇄
    Lambda x86 (requisições e GB-s com faixas de volume).
  - App Service Linux (Basic, Standard e Premium v3, por instância) ⇄ App Runner (vCPU-hora + GB-hora, com a
    instância ativa o tempo todo). O App Runner não existe em sa-east-1 nem em ca-central-1: a linha aparece como indisponível.
  - As franquias gratuitas mensais por assinatura/conta (Container Apps, Functions, Lambda) não são aplicadas.
- **Integração e mensageria**:
  - Service Bus Standard (taxa base por namespace-hora; operações por faixa, com 13 milhões incluídos) ⇄ SQS Standard
    (requisições por faixa).
  - Event Grid (operações de tópicos) ⇄ EventBridge (eventos personalizados de até 64 KB).
  - Event Hubs Standard (throughput unit-hora + eventos ingeridos) ⇄ Kinesis Data Streams provisionado (shard-hora +
    PUT payload units de 25 KB; um evento de até 25 KB = 1 unidade). 1 TU e 1 shard aceitam a mesma entrada.
  - Notificações (fan-out): Event Grid (cada publicação e cada entrega a um assinante contam como operação) ⇄ SNS
    Standard (publicações por milhão; entregas HTTP/S por milhão; entregas para SQS e Lambda sem custo).
  - Broker gerenciado: Service Bus Premium (unidade de mensageria-hora, armazenamento incluído) ⇄ Amazon MQ for
    RabbitMQ (instância única ou cluster de 3 nós, broker-hora + GB-mês por nó). O Service Bus não fala AMQP 0-9-1
    como o RabbitMQ; o par padrão (1 unidade ⇄ mq.m7g.large, dobrando a cada dobra de unidades) é uma aproximação.
  - Kafka gerenciado: Event Hubs Premium (unidade de processamento-hora, 1 TB incluído por unidade e retenção além
    disso por GB-mês) ⇄ MSK provisionado (3 brokers kafka.m7g por cluster, um por zona, + GB-mês do volume gp2 com 3
    réplicas dos dados retidos). Sem equivalência oficial: 1 unidade ⇄ kafka.m7g.large, dobrando a cada dobra.
  - API Management Consumption (por chamada) ou Standard v2 (unidade-hora, 50 milhões de chamadas incluídos) ⇄
    API Gateway REST ou HTTP API (por faixa de volume).
  - As faixas gratuitas da assinatura (Event Grid, APIM Consumption) e da conta (SQS, SNS) não são aplicadas; o volume
    incluído na taxa base (Service Bus, APIM Standard v2) é.
- **Rede, segurança e operação**:
  - NAT Gateway (hora + GB processado) nos dois provedores; o da Azure tem preço global.
  - VPN Gateway VpnGw1–3 (hora do gateway; 10 conexões site-to-site incluídas, as demais por conexão-hora) ⇄
    Site-to-Site VPN (conexão-hora; o virtual private gateway não é cobrado).
  - Link dedicado: ExpressRoute Standard (circuito mensal por velocidade de 50 Mbps a 10 Gbps, dados medidos ou
    ilimitados, preço pela zona do local de peering; saída por GB no plano medido; gateway ErGw1AZ–3AZ por hora) ⇄
    Direct Connect (conexão hospedada por velocidade ou porta dedicada de 1/10 Gbps, por hora; saída por GB para os
    locais da região; gateway sem custo). O circuito do ExpressRoute já tem o par redundante, então cada circuito
    vira 2 conexões no Direct Connect. Supõe o peering na mesma geografia da região e usa o preço mais comum entre os
    locais do Direct Connect da região; custos do parceiro de conectividade e cross-connect não entram.
  - Backup de VMs: Azure Backup (instância protegida por VM pela faixa de tamanho dos dados — até 50 GB conta meia
    instância, acima disso uma a cada 500 GB — mais o armazenamento do cofre Standard LRS ou GRS) ⇄ AWS Backup de
    EC2, que é cobrado como snapshot do EBS (camada padrão ou de arquivamento, sem taxa por recurso). O armazenamento
    de backup por VM é a soma dos pontos de recuperação retidos; cópia entre regiões e restauração não entram.
  - Azure Firewall Standard (implantação-hora + GB) ⇄ Network Firewall (endpoint-hora por zona + GB). As unidades de
    capacidade do Azure Firewall não entram.
  - Azure DNS ⇄ Route 53: zonas hospedadas e consultas, por faixa de volume.
  - Key Vault Standard (operações; sem cobrança por segredo) ⇄ Secrets Manager (segredo-mês + requisições).
  - Log Analytics (ingestão; retenção além dos 31 dias incluídos) ⇄ CloudWatch Logs Standard (ingestão; todo o volume
    guardado). O volume guardado é a ingestão mensal × os meses de retenção. Os 5 GB gratuitos do Log Analytics não
    são aplicados.
- **Dados e analytics**:
  - Synapse dedicated SQL pool (preço por hora de cada nível DW100c–DW2000c; armazenamento por TB, convertido para
    GB) ⇄ Redshift RA3 provisionado (nó-hora × nós; Redshift Managed Storage por GB). Não há equivalência oficial entre
    DWU e nós: o par sugerido é o cluster com memória total ≥ à do nível de DWU. Os dois podem ser pausados, então
    só as horas ligadas entram.
  - Synapse serverless SQL pool (por TB de dados lidos; dados no Data Lake, cobrados como Blob Hot) ⇄ Redshift
    Serverless (RPU-hora da capacidade base enquanto há consultas; Redshift Managed Storage por GB). Os modelos não se
    convertem: informe os TB lidos (Azure) e a capacidade base e as horas com consultas ativas (AWS).
  - Data Factory (atividade de cópia por DIU-hora ou data flow General Purpose por vCore-hora, + orquestração por mil
    execuções de atividade) ⇄ Glue ETL ou Flex (DPU-hora; gatilhos e workflows não são cobrados). A capacidade por
    execução é informada por lado (1 DPU = 4 vCPU: 8 vCores ⇄ 2 DPUs).

Não incluídos: dados processados do LB do Kubernetes, recuperação de dados de camadas frias, snapshots avulsos e
impostos. Descontos negociados só entram pelo campo de desconto adicional. A franquia de 100 GB/mês de saída da AWS é por conta e não aparece na API de preços, então
não é aplicada.

### Variáveis de ambiente

| Variável | Padrão | Descrição |
|---|---|---|
| `PORT` | `3000` | Porta HTTP |
| `DATA_DIR` | `./data` | Onde ficam `prices.json` e `reports.json` |
| `PRICES_CRON` | `30 7 * * *` | Expressão cron da atualização diária |
| `PRICES_TZ` | `America/Sao_Paulo` | Fuso do cron |
| `PRICES_REFRESH_ON_BOOT` | `true` | `false` desativa a atualização ao iniciar |
| `ADMIN_TOKEN` | — | Se definido, `POST /api/prices/refresh` exige o header `x-admin-token` |

## Importação do ambiente atual

Como exportar:

- **Azure**: Cost Management → Exportações → "Custos detalhados" (custo real ou amortizado) em CSV; ou
  Cost analysis → Download → "Usage details". Colunas usadas: `MeterCategory`, `MeterSubCategory`, `MeterName`,
  `Quantity`, `UnitOfMeasure`, `CostInBillingCurrency`, `ResourceLocation`, `ResourceId`, `AdditionalInfo`, `Date`,
  `ChargeType` (nomes EA ou MCA, sem diferença de maiúsculas).
- **AWS**: Billing → Data Exports (CUR 2.0) ou Cost and Usage Reports (legado), formato CSV (Parquet não é lido).
  Colunas usadas: `line_item_product_code`/`lineItem/ProductCode`, tipo de uso, quantidade, custo não mesclado,
  tipo da linha, recurso, datas, `product_instance_type`, `product_region_code` e as tags `eks:cluster-name` e
  `eks:nodegroup-name` (para separar os nós do EKS).

O que vira recurso (por região, quantidades convertidas para um mês de 730 h):

| Uso na exportação | Recurso na calculadora |
|---|---|
| Horas de VM (Azure Virtual Machines / EC2 BoxUsage), com SO | VMs, agrupadas por instância e SO; VMs que rodaram parte do período ficam com menos horas |
| VM scale sets `aks-*` (Azure) / EC2 com tag do EKS | Kubernetes: node pools com a média de nós; camada do AKS (Uptime SLA / LTS) ou EKS (extended support) |
| Managed Disks P/E/S (Azure) / EBS `VolumeUsage` | Discos, por tipo e tamanho (o disco das VMs e node pools fica em 0 GB para não contar duas vezes) |
| Blob Hot/Cool/Cold/Archive, Files / S3 `TimedStorage`, requisições Tier1/Tier2, EFS | Armazenamento de objetos (GB, gravações e leituras) e de arquivos |
| `Data Transfer Out` / `DataTransfer-Out-Bytes` | Saída de dados para a internet |

- Instâncias fora do catálogo são aproximadas pela instância do catálogo da mesma categoria e arquitetura com
  vCPU e memória suficientes (ex.: `Standard_E8as_v5` → `Standard_E8s_v5`, `m5.xlarge` → `m6i.xlarge`).
- Regiões fora do catálogo são estimadas na região do catálogo com mais custo na exportação.
- O resto (bancos de dados, load balancers, compras de reserva, impostos, créditos…) aparece como **custo não
  mapeado** por categoria, para ser adicionado à mão se fizer sentido.
- Os recursos usam preços de lista sob demanda: descontos, reservas e Savings Plans da fatura não entram.
- A prévia não grava nada; "Adicionar ao relatório" usa `POST /api/reports/import`. Limite de 300 MB por arquivo.

## API

| Método | Rota | Descrição |
|---|---|---|
| GET | `/api/catalog` | Serviços, regiões, instâncias, discos e equivalências |
| GET | `/api/prices` | Preços normalizados (USD) por provedor/região |
| GET | `/api/prices/status` | Data da coleta, avisos, próxima execução do cron |
| GET | `/api/prices/history?days=30&provider=&region=&limit=` | Mudanças de preço no período (mais novas primeiro) |
| POST | `/api/prices/refresh` | Dispara a coleta (202) |
| POST | `/api/calculator/calculate` | Comparativo mensal de um recurso |
| GET | `/api/calculator/default?from=azure&service=vm` | Configuração inicial (`kubernetes`, `vm`, `disk`, `storage`, `network`, `database`, `containers`, `integration`, `operations`, `analytics`) |
| POST | `/api/calculator/swap` | Inverte origem ⇄ destino |
| GET | `/api/calculator/suggest?service=&from=&instance=&targetRegion=&os=` | Instância equivalente |
| GET | `/api/calculator/item?service=storage&kind=files&from=azure` | Item de uso com valores padrão |
| GET | `/api/calculator/templates` | Modelos de arquitetura disponíveis |
| POST | `/api/reports/templates/:id` | Adiciona um modelo ao relatório (`{ from, region? }`) |
| GET/POST | `/api/reports/resources` | Lista / adiciona recurso ao relatório |
| PUT/DELETE | `/api/reports/resources/:id` | Edita / remove |
| POST | `/api/reports/resources/:id/duplicate` | Duplica |
| DELETE | `/api/reports/resources` | Limpa o relatório |
| POST | `/api/reports/import` | Importa JSON exportado |
| POST | `/api/reports/cost-import` | Prévia do ambiente atual a partir da exportação de custos (corpo `text/csv` ou `application/gzip`) |
| GET | `/api/reports/summary` | Totais do relatório |
| GET | `/api/reports/variation?days=30` | Variação dos totais só por preço desde a coleta de referência |
| GET | `/api/reports/export.csv?currency=BRL&rate=5.5` | CSV |
| GET | `/api/reports/export.json` | JSON |
| GET | `/api/reports/print?currency=USD` | HTML para imprimir / PDF |

Os corpos são validados com Zod (`StandardSchemaValidationPipe`); entradas inválidas retornam 400.

## Testes

```powershell
npm test
```

Unitários do cálculo (`src/**/*.spec.ts`) e e2e da API (`test/*.e2e-spec.ts`), com Vitest.

## Estrutura

```
src/
  main.ts                    bootstrap (validação global, porta)
  app.module.ts              Schedule + ServeStatic + módulos
  catalog/                   especificações e equivalências (sem preços)
  pricing/                   clients Azure/AWS, PriceStore, histórico, PricingService, cron diário, /api/prices
  calculator/                CalculatorService (cálculo, sugestões), schemas Zod, /api/calculator
  importer/                  leitura da exportação de custos (Azure Cost Management / AWS CUR)
  reports/                   repositório em arquivo, exportação CSV/JSON/HTML, /api/reports
  cli/update-prices.ts       coleta sem servidor (Agendador de Tarefas / CI)
  browser/                   API no navegador para o site estático (GitHub Pages)
public/                      frontend (HTML/CSS/JS) que consome a API
data/prices.json             preços coletados
data/price-history.json      mudanças de preço entre coletas
scripts/register-daily-task.ps1
```

## Adicionando novos serviços

Os próximos serviços planejados, com equivalências e fontes de preço, estão em [docs/ROADMAP.md](docs/ROADMAP.md).

1. `src/catalog/catalog.data.ts`: nova entrada em `services` com especificações e mapeamentos.
2. `src/pricing/*-pricing.client.ts`: coleta dos preços do serviço nas duas APIs.
3. `src/calculator/calculator.service.ts`: linhas de custo do serviço em `calculate`.
