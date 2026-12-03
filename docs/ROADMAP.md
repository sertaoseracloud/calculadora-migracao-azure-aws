# Roadmap de serviços

Serviços que podem entrar na calculadora, com a equivalência Azure ⇄ AWS, de onde vem o preço oficial e o esforço
estimado. A ordem segue dois critérios: **quanto o serviço pesa numa migração típica** e **quão direto é o modelo de
preço** (serviços cobrados por hora/GB entram antes dos cobrados por requisição ou capacidade abstrata).

Todos os serviços listados têm preço nas APIs que o projeto já usa — Azure Retail Prices API (`serviceName`) e
AWS Price List Bulk API (código do serviço) — verificado em 02/12/2026.

**Esforço:** P = reaproveita o que existe (dias) · M = novo modelo de cálculo (1–2 semanas) · G = modelo complexo ou
com várias dimensões de cobrança (2+ semanas).

## Já disponível

| Serviço | Azure | AWS |
|---|---|---|
| Kubernetes gerenciado | AKS | EKS |
| Máquinas virtuais (Linux e Windows) | Azure Virtual Machines | EC2 |
| Discos avulsos | Managed Disks | EBS |
| Armazenamento de objetos | Blob Storage | S3 |
| Arquivos compartilhados | Azure Files | EFS |
| Load balancer de aplicação | Application Gateway Standard v2 | ALB |
| Saída de dados para a internet | Bandwidth | Data Transfer Out |
| PostgreSQL | Azure Database for PostgreSQL Flexible Server | RDS for PostgreSQL |
| MySQL | Azure Database for MySQL Flexible Server | RDS for MySQL |
| Cache Redis | Azure Cache for Redis (Standard/Premium) | ElastiCache for Redis |
| SQL Server | Azure SQL Database (vCore) | RDS for SQL Server |
| NoSQL | Cosmos DB (API NoSQL) | DynamoDB |
| MongoDB compatível | Azure DocumentDB (vCore) | Amazon DocumentDB |
| Containers sem cluster | Container Apps (consumo) | ECS no Fargate |
| Registro de imagens | Container Registry | ECR |
| Funções | Azure Functions (Flex Consumption) | Lambda |
| Hospedagem de apps | App Service (Linux) | App Runner |
| Filas | Service Bus Standard | SQS |
| Eventos (pub/sub) | Event Grid | EventBridge |
| Streaming | Event Hubs Standard | Kinesis Data Streams |
| Notificações (fan-out) | Event Grid | SNS Standard |
| Broker de mensagens | Service Bus Premium | Amazon MQ for RabbitMQ |
| Kafka gerenciado | Event Hubs Premium | MSK provisionado |
| API gateway | API Management | API Gateway |
| NAT | NAT Gateway | NAT Gateway |
| VPN site-to-site ✅ | VPN Gateway | Site-to-Site VPN |
| Backup de VMs | Azure Backup | AWS Backup (snapshots do EBS) |
| Link dedicado | ExpressRoute (Standard) | Direct Connect |
| Firewall gerenciado | Azure Firewall Standard | Network Firewall |
| DNS público | Azure DNS | Route 53 |
| CDN | Azure Front Door (Standard/Premium) | CloudFront |
| Segredos | Key Vault | Secrets Manager |
| Logs | Log Analytics | CloudWatch Logs |
| Data warehouse | Synapse dedicated SQL pool | Redshift RA3 |
| Data warehouse serverless | Synapse serverless SQL pool | Redshift Serverless |
| ETL / orquestração | Data Factory | Glue |

## Fase 1 — Armazenamento e rede básica ✅ entregue

O que quase toda migração tem além de compute. Implementada com um modelo genérico de **itens de uso**
(campos, opções equivalentes e preço por faixa descritos no catálogo), que as próximas fases reaproveitam.

| Serviço | Azure (`serviceName`) | AWS (código) | Como é cobrado | Esforço |
|---|---|---|---|---|
| Discos avulsos | Managed Disks (`Storage`) | EBS (`AmazonEC2`) | Faixa mensal (Azure) × GB-mês (AWS) — os preços já são coletados | P |
| Armazenamento de objetos | Blob Storage (`Storage`) | S3 (`AmazonS3`) | GB-mês por camada (Hot/Cool/Archive ⇄ Standard/IA/Glacier) + requisições | M |
| Arquivos compartilhados | Azure Files (`Storage`) | EFS (`AmazonEFS`) | GB-mês por camada | M |
| Load balancer de aplicação | Application Gateway (`Application Gateway`) | ALB (`AWSELB`) | Hora + unidades de capacidade (CU ⇄ LCU) | M |
| Saída de dados (egress) | `Bandwidth` | `AWSDataTransfer` | GB por faixa de volume | M |

> **Egress** entrou como item do serviço Rede. A franquia de 100 GB/mês da AWS é por conta e não consta da API
> de preços, por isso não é aplicada.

## Fase 2 — Bancos de dados gerenciados ✅ entregue

O maior custo depois de compute na maioria dos ambientes. **Entregues:** PostgreSQL, MySQL, SQL Server, Cosmos DB ⇄
DynamoDB, MongoDB compatível (Azure DocumentDB ⇄ Amazon DocumentDB) e cache Redis, como itens do serviço "Bancos de
dados" (mesmo modelo de itens de uso da Fase 1).

> **DocumentDB:** na Retail Prices API, os tiers M30–M200 do Azure DocumentDB batem com o medidor `Worker Node`
> (M30 = 2 vCores = US$ 0,28575/h em eastus); os tiers burstable M10/M20/M25 usam B1MS/B2S/B2MS. A documentação
> confirma a cobrança por shard (tier + GB provisionado), sem I/O nem backup à parte. O medidor `Coordinator Node`
> não entra. Do lado AWS, só o DocumentDB baseado em instância (elastic clusters e serverless ficam de fora).

> Aurora não entrou: o equivalente direto do Flexible Server é o RDS. A cobrança de I/O do Aurora Standard
> depende do volume de operações, que a calculadora ainda não pede.

| Serviço | Azure | AWS | Como é cobrado | Esforço |
|---|---|---|---|---|
| PostgreSQL ✅ | Azure Database for PostgreSQL Flexible Server | RDS for PostgreSQL / Aurora (`AmazonRDS`) | vCore/instância-hora + GB-mês + backup | M |
| MySQL ✅ | Azure Database for MySQL Flexible Server | RDS for MySQL / Aurora (`AmazonRDS`) | Idem | P (após PostgreSQL) |
| SQL Server ✅ | Azure SQL Database / SQL Managed Instance | RDS for SQL Server (`AmazonRDS`) | vCore-hora com licença + GB-mês; vários modelos (DTU, vCore, serverless) | G |
| Cache ✅ | Azure Cache for Redis (`Redis Cache`) | ElastiCache (`AmazonElastiCache`) | Nó-hora por tamanho | P |
| NoSQL ✅ | Cosmos DB (`Azure Cosmos DB`) | DynamoDB (`AmazonDynamoDB`) | RU/s ⇄ RCU/WCU ou sob demanda — não há equivalência direta de unidade | G |
| MongoDB compatível ✅ | Azure DocumentDB (antigo Cosmos DB for MongoDB vCore) | DocumentDB (`AmazonDocDB`) | Nó/instância-hora + GB (+ I/O na AWS padrão) | M |

## Fase 3 — Containers e serverless ✅ entregue

Itens do serviço "Containers e serverless". Container Instances e Elastic Beanstalk ficaram de fora: o par
Container Apps ⇄ Fargate cobre containers sem cluster, e App Service ⇄ App Runner cobre hospedagem de apps.
O App Runner não está disponível em sa-east-1 nem em ca-central-1.

| Serviço | Azure | AWS | Como é cobrado | Esforço |
|---|---|---|---|---|
| Containers sem cluster | Container Apps / Container Instances | ECS com Fargate (`AmazonECS`) | vCPU-s e GB-s | M |
| Registro de imagens | Container Registry | ECR (`AmazonECR`) | Camada por dia (Azure) × GB-mês (AWS) | P |
| Funções | Azure Functions (`Functions`) | Lambda (`AWSLambda`) | Execuções + GB-s, com franquia gratuita | M |
| Hospedagem de apps | App Service (`Azure App Service`) | App Runner (`AWSAppRunner`) / Elastic Beanstalk (preço de EC2) | Plano-hora ⇄ vCPU/GB-hora | M |

## Fase 4 — Integração e mensageria ✅ entregue

Itens do serviço "Integração e mensageria": filas, eventos, streaming, notificações (Event Grid ⇄ SNS), broker
gerenciado (Service Bus Premium ⇄ Amazon MQ for RabbitMQ), Kafka gerenciado (Event Hubs Premium ⇄ MSK provisionado) e
API gateway.

> **Mensageria gerenciada e Kafka:** o Service Bus não fala os protocolos do RabbitMQ/ActiveMQ e as unidades Premium
> do Event Hubs não têm equivalência publicada com os brokers do MSK, então o par padrão de capacidade (1 unidade ⇄
> instância m7g.large, dobrando a cada dobra) é uma aproximação que o usuário ajusta. O MSK entra com 3 brokers por
> cluster e 3 réplicas dos dados retidos; o Amazon MQ, só com RabbitMQ (instância única ou cluster de 3 nós).

Cobrança por volume (mensagens, eventos, chamadas). Exige que o usuário informe o volume mensal esperado.

| Serviço | Azure | AWS | Como é cobrado | Esforço |
|---|---|---|---|---|
| Filas | Service Bus | SQS (`AWSQueueService`) | Operações / milhão de requisições | M |
| Pub/sub e eventos ✅ | Event Grid | EventBridge (`AWSEvents`) / SNS (`AmazonSNS`) | Operações / eventos publicados | M |
| Streaming ✅ | Event Hubs | Kinesis (`AmazonKinesis`) / MSK (`AmazonMSK`) | Unidades de throughput ⇄ shards ou brokers | G |
| API gateway | API Management | API Gateway (`AmazonApiGateway`) | Unidade-hora por camada ⇄ por chamada | M |
| Mensageria gerenciada ✅ | Service Bus Premium | Amazon MQ (`AmazonMQ`) | Unidade de mensageria-hora ⇄ broker-hora | M |

## Fase 5 — Rede, segurança e operação ✅ entregue

**Entregues:** NAT, VPN site-to-site, link dedicado, backup de VMs, firewall gerenciado, DNS, segredos e logs, no serviço "Rede,
segurança e operação". O preço do NAT Gateway da Azure apareceu na Retail Prices API (região "Global"). **CDN** (Front
Door Standard/Premium ⇄ CloudFront) no serviço "Rede", com o preço pela geografia de entrega escolhida no item (zona
do Front Door / região de preço do CloudFront).

> **Link dedicado:** o local de peering não segue os pares de região, então a calculadora supõe o peering na mesma
> geografia da região: a zona do ExpressRoute vem da tabela de locais da Microsoft (Zona 1: América do Norte e
> Europa; 2: Ásia-Pacífico; 3: Brasil), e no Direct Connect vale o preço mais comum entre os locais da região
> (porta) e a saída para os locais da própria região. Ficam de fora ExpressRoute Premium, Local e Direct, Global
> Reach, e os custos do parceiro de conectividade.

> **Backup:** entrou o backup de VMs, o caso mais comum. A Azure cobra a instância protegida pela faixa de tamanho
> dos dados (a API publica só a unidade de 500 GB; até 50 GB vale meia unidade, pela página de preços) mais o
> armazenamento do cofre; o AWS Backup de EC2 é cobrado como snapshot do EBS (preço do CSV do EC2), sem taxa por
> recurso. Backup de bancos, arquivos e blobs ficam de fora: cada provedor já inclui uma franquia de backup nos
> bancos gerenciados da calculadora.

Custos "escondidos" que costumam surpreender depois da migração.

| Serviço | Azure | AWS | Como é cobrado | Esforço |
|---|---|---|---|---|
| NAT ✅ | NAT Gateway (`NAT Gateway`, região Global) | NAT Gateway (`AmazonEC2`) | Hora + GB processado | M |
| VPN site-to-site ✅ | VPN Gateway | Site-to-Site VPN (`AmazonVPC`) | Gateway-hora por SKU + conexão-hora | P |
| Link dedicado ✅ | ExpressRoute | Direct Connect (`AWSDirectConnect`) | Porta-hora + GB (depende do plano) | M |
| Firewall gerenciado ✅ | Azure Firewall | Network Firewall (`AWSNetworkFirewall`) | Hora + GB processado | P |
| CDN ✅ | Front Door Standard/Premium (`Azure Front Door`) | CloudFront (`AmazonCloudFront`) | Taxa base (Azure) + GB entregue + requisições + borda→origem, por geografia de entrega | M |
| DNS ✅ | Azure DNS (`Azure DNS`) | Route 53 (`AmazonRoute53`) | Zona-mês + milhões de consultas | P |
| Segredos e chaves ✅ | Key Vault | KMS (`awskms`) / Secrets Manager (`AWSSecretsManager`) | Chave/segredo-mês + operações | P |
| Logs e métricas ✅ | Azure Monitor / Log Analytics | CloudWatch (`AmazonCloudWatch`) | GB ingerido + retenção | M |
| Backup ✅ | Azure Backup (`Backup`) | AWS Backup (snapshots do EBS no `AmazonEC2`) | Instância protegida + GB armazenado | M |

## Fase 6 — Dados e analytics ✅ entregue

Itens do serviço "Dados e analytics". O par Synapse ⇄ Redshift é sugerido pela memória total, porque não há
equivalência oficial entre DWU e nós; Synapse serverless ⇄ Redshift Serverless entra como item
à parte: um cobra por TB lido e o outro por RPU-hora enquanto há consultas, então o usuário informa os dois volumes.

Modelos mais heterogêneos; entram por último.

| Serviço | Azure | AWS | Como é cobrado | Esforço |
|---|---|---|---|---|
| Data warehouse ✅ | Synapse Analytics (`Azure Synapse Analytics`) | Redshift (`AmazonRedshift`) | DWU-hora ⇄ nó-hora ou RPU | G |
| ETL / orquestração ✅ | Data Factory (`Azure Data Factory v2`) | Glue (`AWSGlue`) | Execuções de atividade ⇄ DPU-hora | G |

## Melhorias transversais

Valem para todos os serviços e podem ser intercaladas com as fases acima.

| Melhoria | Por quê | Esforço |
|---|---|---|
| Preços reservados reais (1 e 3 anos) ✅ | Entregue para VMs e nós de Kubernetes (Azure Reservations ⇄ EC2 Reserved Instances Standard, sem pagamento antecipado), para bancos (PostgreSQL, MySQL e Redis: Azure Reservations ⇄ RDS/ElastiCache Reserved Instances) e savings plans de compute de 1 e 3 anos para VMs e nós (Azure savings plan for compute ⇄ AWS Compute Savings Plans); o % digitado virou desconto adicional. SQL Server reservado fica de fora (licença cobrada à parte na Azure) | M |
| Mais regiões ✅ | Entregue: 12 pares (América do Norte, Brasil, Europa, Índia, Sudeste Asiático, Japão e Austrália), todos com preços reais. Outros pares só exigem incluí-los no catálogo (a coleta cresce ~1 min por região) | P |
| Importar o ambiente atual ✅ | Entregue: exportação de custos detalhados da Azure ou CUR/CUR 2.0 da AWS (CSV ou CSV.gz) vira VMs, Kubernetes, discos, armazenamento e saída de dados, com prévia do que foi reconhecido e do custo não mapeado. Bancos, load balancers e demais serviços ficam como não mapeados por enquanto | G |
| Modelos de arquitetura ✅ | Entregue: 5 modelos (app web com banco e cache, microsserviços em Kubernetes, serverless, plataforma de dados, lift-and-shift Windows com SQL Server) adicionados ao relatório num clique, nas duas direções | P |
| Histórico de preços ✅ | Entregue: cada coleta grava as mudanças de preço em `data/price-history.json` (preenchido com as coletas já commitadas); seção de histórico com filtros e variação do relatório desde 7/30/90 dias ou 1 ano | M |

## Como adicionar um serviço

O caminho já existe no código (ver também a seção correspondente no [README](../README.md)):

1. **Catálogo** — `src/catalog/catalog.data.ts`: especificações e equivalências.
2. **Coleta de preços** — `src/pricing/azure-pricing.client.ts` e `src/pricing/aws-pricing.client.ts`: buscar o
   `serviceName` / código do serviço indicado nas tabelas acima.
3. **Schema e cálculo** — `src/calculator/resource.schema.ts` (novo tipo na união por `service`) e
   `src/calculator/calculator.service.ts` (linhas de custo).
4. **Interface** — `public/js/app.js` e `public/index.html`: campos do novo serviço.
5. **Testes** — unitário do cálculo e e2e da API.
