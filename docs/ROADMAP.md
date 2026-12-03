# Cobertura e próximos passos

Todos os serviços abaixo têm preço nas APIs que o projeto usa: Azure Retail Prices API (`serviceName`) e AWS Price
List Bulk API (código do serviço). Conferido em 02/12/2026.

## Serviços cobertos

| Serviço | Azure (`serviceName`) | AWS (código) | Como é cobrado |
|---|---|---|---|
| Kubernetes gerenciado | AKS | EKS (`AmazonEKS`) | Control plane-hora + nós (preço de VM) |
| Máquinas virtuais | Virtual Machines | EC2 (`AmazonEC2`) | Instância-hora, Linux ou Windows |
| Discos | Managed Disks (`Storage`) | EBS (`AmazonEC2`) | Faixa mensal (Azure) ⇄ GB-mês (AWS) |
| Objetos | Blob Storage (`Storage`) | S3 (`AmazonS3`) | GB-mês por camada + requisições |
| Arquivos | Azure Files (`Storage`) | EFS (`AmazonEFS`) | GB-mês por camada |
| Load balancer de aplicação | Application Gateway | ALB (`AWSELB`) | Hora + CU ⇄ LCU |
| Saída de dados | `Bandwidth` | `AWSDataTransfer` | GB por faixa |
| CDN | Front Door Standard/Premium (`Azure Front Door`) | CloudFront (`AmazonCloudFront`) | Taxa base (Azure) + GB entregue + requisições, por geografia |
| PostgreSQL / MySQL | Flexible Server | RDS (`AmazonRDS`) | Instância-hora + GB-mês + backup além da franquia |
| SQL Server | Azure SQL Database (vCore) | RDS for SQL Server (`AmazonRDS`) | vCore-hora com licença + GB-mês |
| Cache | Azure Cache for Redis (`Redis Cache`) | ElastiCache (`AmazonElastiCache`) | Cache ⇄ nó-hora |
| NoSQL | Cosmos DB (`Azure Cosmos DB`) | DynamoDB (`AmazonDynamoDB`) | RU ⇄ RRU/WRU, serverless ou provisionado |
| MongoDB compatível | Azure DocumentDB | Amazon DocumentDB (`AmazonDocDB`) | Nó-hora + GB (+ I/O no DocumentDB padrão) |
| Containers sem cluster | Container Apps | ECS no Fargate (`AmazonECS`) | vCPU e GB por tempo ativo |
| Registro de imagens | Container Registry | ECR (`AmazonECR`) | Camada por dia ⇄ GB-mês |
| Funções | Functions Flex Consumption | Lambda (`AWSLambda`) | Execuções + GB-s |
| Hospedagem de apps | App Service (Linux) | App Runner (`AWSAppRunner`) | Plano-hora ⇄ vCPU/GB-hora |
| Filas | Service Bus Standard | SQS (`AWSQueueService`) | Operações por faixa |
| Eventos e notificações | Event Grid | EventBridge (`AWSEvents`), SNS (`AmazonSNS`) | Operações ⇄ eventos, publicações e entregas |
| Streaming | Event Hubs Standard | Kinesis (`AmazonKinesis`) | Throughput unit ⇄ shard + eventos |
| Broker de mensagens | Service Bus Premium | Amazon MQ for RabbitMQ (`AmazonMQ`) | Unidade-hora ⇄ broker-hora |
| Kafka | Event Hubs Premium | MSK provisionado (`AmazonMSK`) | Unidade de processamento-hora ⇄ broker-hora + GB |
| API gateway | API Management | API Gateway (`AmazonApiGateway`) | Unidade-hora ou chamada ⇄ chamada |
| NAT | NAT Gateway (região Global) | NAT Gateway (`AmazonEC2`) | Hora + GB processado |
| VPN site-to-site | VPN Gateway | Site-to-Site VPN (`AmazonVPC`) | Gateway-hora ⇄ conexão-hora |
| Link dedicado | ExpressRoute Standard | Direct Connect (`AWSDirectConnect`) | Circuito mensal ⇄ porta-hora + GB |
| Firewall | Azure Firewall Standard | Network Firewall (`AWSNetworkFirewall`) | Hora + GB processado |
| DNS | Azure DNS | Route 53 (`AmazonRoute53`) | Zona-mês + consultas |
| Segredos | Key Vault | Secrets Manager (`AWSSecretsManager`) | Operações ⇄ segredo-mês + requisições |
| Logs | Log Analytics | CloudWatch Logs (`AmazonCloudWatch`) | GB ingerido + retenção |
| Backup de VMs | Azure Backup (`Backup`) | AWS Backup (snapshots do EBS) | Instância protegida + GB ⇄ GB de snapshot |
| Data warehouse | Synapse dedicated SQL pool | Redshift RA3 (`AmazonRedshift`) | DWU-hora ⇄ nó-hora |
| Data warehouse serverless | Synapse serverless SQL pool | Redshift Serverless (`AmazonRedshift`) | TB lido ⇄ RPU-hora |
| ETL | Data Factory (`Azure Data Factory v2`) | Glue (`AWSGlue`) | DIU/vCore-hora + execuções ⇄ DPU-hora |

Também disponíveis: reservas de 1 e 3 anos (VMs, nós, PostgreSQL, MySQL e Redis), savings plans de compute de 1 e
3 anos, 12 pares de regiões, importação da exportação de custos (Azure Cost Management e AWS CUR), modelos de
arquitetura e histórico de preços.

## Decisões de modelagem

- **DocumentDB:** na Azure, os tiers M30–M200 correspondem ao medidor `Worker Node` e os burstable M10/M20/M25 aos
  medidores B1MS/B2S/B2MS; o `Coordinator Node` não entra. Na AWS, só o DocumentDB baseado em instância.
- **Aurora:** fora. O equivalente direto do Flexible Server é o RDS, e o I/O do Aurora Standard exigiria um campo de
  volume de operações.
- **Mensageria e Kafka:** o Service Bus não fala os protocolos do RabbitMQ, e as unidades Premium do Event Hubs não
  têm equivalência publicada com brokers do MSK. O par padrão (1 unidade ⇄ m7g.large, dobrando a cada dobra) é uma
  aproximação para o usuário ajustar.
- **Link dedicado:** a calculadora supõe o peering na mesma geografia da região. A zona do ExpressRoute vem da tabela
  de locais da Microsoft; no Direct Connect vale o preço mais comum entre os locais da região.
- **Backup:** só VMs. A API da Azure publica apenas a unidade de 500 GB; a meia unidade até 50 GB vem da página de
  preços. Os bancos gerenciados já incluem uma franquia de backup.
- **Data warehouse:** sem equivalência oficial entre DWU e nós; o par sugerido é o cluster com memória total ≥ à do
  nível de DWU. No serverless, os modelos não se convertem e o usuário informa os dois volumes.

## Fora do escopo por enquanto

- SQL Server reservado: a reserva da Azure cobre só o compute e a licença é cobrada à parte.
- ExpressRoute Premium, Local e Direct, Global Reach e custos do parceiro de conectividade.
- Container Instances, Elastic Beanstalk, KMS e métricas do CloudWatch.
- Bancos, load balancers e demais serviços na importação de custos (aparecem como custo não mapeado).

## Como adicionar um serviço

1. `src/catalog/catalog.data.ts`: especificações e equivalências (a maioria dos serviços é um item de uso).
2. `src/pricing/azure-pricing.client.ts` e `src/pricing/aws-pricing.client.ts`: coleta pelo `serviceName` / código
   do serviço; chaves novas em `src/pricing/pricing.types.ts`.
3. `src/calculator/calculator.service.ts`: linhas de custo.
4. Testes: unitário do cálculo e e2e da API.

Itens de uso não precisam de mudança no frontend nem no schema: o formulário e a validação saem do catálogo.
