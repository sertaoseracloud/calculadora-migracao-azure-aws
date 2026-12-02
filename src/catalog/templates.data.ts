import type { OperatingSystem, Provider, ServiceId, UsageServiceId } from './catalog.types.js';

/**
 * Modelos de arquitetura: conjuntos de recursos pré-montados para começar o relatório mais rápido.
 * Tudo parte dos padrões do catálogo; aqui só entram os ajustes (quantidades, volumes, opções).
 * Um valor pode ser igual para os dois provedores ou um por provedor (`{ azure, aws }`), e o lado de destino
 * recebe a opção equivalente pelo mapa do catálogo.
 */
export type TemplateValue = number | string | Record<Provider, string | number>;

export interface TemplateItem {
  kind: string;
  name?: string;
  values?: Record<string, TemplateValue>;
}

export type TemplateResource =
  | { service: 'vm'; name: string; count: number; os?: OperatingSystem }
  | { service: 'kubernetes'; name: string; nodes: number; clusters?: number }
  | { service: UsageServiceId; name: string; items: TemplateItem[] };

export interface TemplateDef {
  id: string;
  name: string;
  description: string;
  resources: TemplateResource[];
}

const HA = { azure: 'zone', aws: 'multi' } as const;

export const TEMPLATES: TemplateDef[] = [
  {
    id: 'web-app',
    name: 'App web com banco e cache',
    description: '2 VMs atrás de um load balancer de aplicação, PostgreSQL com HA, Redis, armazenamento de objetos, DNS e logs.',
    resources: [
      { service: 'vm', name: 'Servidores web', count: 2 },
      {
        service: 'database',
        name: 'Dados da aplicação',
        items: [
          { kind: 'postgresql', name: 'banco', values: { ha: HA, storageGb: 256 } },
          { kind: 'redis', name: 'sessões' },
        ],
      },
      { service: 'storage', name: 'Arquivos estáticos', items: [{ kind: 'objects', name: 'uploads', values: { gb: 500 } }] },
      {
        service: 'network',
        name: 'Entrada e saída',
        items: [
          { kind: 'appGateway', name: 'balanceador' },
          { kind: 'egress', name: 'internet', values: { gb: 500 } },
        ],
      },
      {
        service: 'operations',
        name: 'DNS e logs',
        items: [
          { kind: 'dns', name: 'domínios', values: { zones: 2, queriesM: 50 } },
          { kind: 'logs', name: 'aplicação', values: { gb: 50, retentionMonths: 3 } },
        ],
      },
    ],
  },
  {
    id: 'microservices',
    name: 'Microsserviços em Kubernetes',
    description: 'Cluster com 4 nós, registro de imagens, PostgreSQL, filas e eventos, NAT, segredos e logs.',
    resources: [
      { service: 'kubernetes', name: 'Cluster de microsserviços', nodes: 4 },
      { service: 'containers', name: 'Registro de imagens', items: [{ kind: 'registry', name: 'imagens', values: { gb: 100 } }] },
      { service: 'database', name: 'Banco dos serviços', items: [{ kind: 'postgresql', name: 'banco', values: { ha: HA } }] },
      {
        service: 'integration',
        name: 'Mensageria',
        items: [
          { kind: 'queues', name: 'comandos', values: { opsM: 100 } },
          { kind: 'events', name: 'eventos de domínio', values: { eventsM: 20 } },
        ],
      },
      {
        service: 'operations',
        name: 'Rede e operação',
        items: [
          { kind: 'nat', name: 'saída', values: { count: 2, gb: 2000 } },
          { kind: 'secrets', name: 'segredos' },
          { kind: 'logs', name: 'cluster', values: { gb: 200, retentionMonths: 1 } },
        ],
      },
    ],
  },
  {
    id: 'serverless',
    name: 'Serverless orientado a eventos',
    description: 'Funções atrás de um API gateway, fila e eventos, banco NoSQL, armazenamento de objetos e logs.',
    resources: [
      {
        service: 'containers',
        name: 'Funções',
        items: [{ kind: 'functions', name: 'handlers', values: { invocationsM: 50, durationMs: 300, memoryMb: 1024 } }],
      },
      {
        service: 'integration',
        name: 'API e eventos',
        items: [
          { kind: 'apiGateway', name: 'API pública', values: { callsM: 50 } },
          { kind: 'queues', name: 'processamento', values: { opsM: 30 } },
          { kind: 'events', name: 'notificações', values: { eventsM: 10 } },
        ],
      },
      { service: 'database', name: 'Dados', items: [{ kind: 'nosql', name: 'tabela principal', values: { readsM: 200, writesM: 50, gb: 100 } }] },
      { service: 'storage', name: 'Objetos', items: [{ kind: 'objects', name: 'arquivos', values: { gb: 200 } }] },
      { service: 'operations', name: 'Logs', items: [{ kind: 'logs', name: 'funções', values: { gb: 50, retentionMonths: 1 } }] },
    ],
  },
  {
    id: 'data-platform',
    name: 'Plataforma de dados',
    description: 'Data warehouse, ETL diário, data lake de 10 TB e ingestão por streaming.',
    resources: [
      {
        service: 'analytics',
        name: 'Warehouse e ETL',
        items: [
          { kind: 'warehouse', name: 'dw', values: { hours: 400 } },
          { kind: 'etl', name: 'cargas diárias', values: { runs: 60, minutes: 30 } },
        ],
      },
      { service: 'storage', name: 'Data lake', items: [{ kind: 'objects', name: 'lake', values: { gb: 10240, writesM: 5, readsM: 50 } }] },
      { service: 'integration', name: 'Ingestão', items: [{ kind: 'streaming', name: 'eventos', values: { eventsM: 1000 } }] },
    ],
  },
  {
    id: 'windows-sql',
    name: 'Lift-and-shift Windows com SQL Server',
    description: '4 VMs Windows, SQL Server com HA, discos de dados, VPN para o datacenter e firewall gerenciado.',
    resources: [
      { service: 'vm', name: 'Servidores Windows', count: 4, os: 'windows' },
      { service: 'database', name: 'SQL Server', items: [{ kind: 'sqlserver', name: 'ERP', values: { ha: HA, storageGb: 512 } }] },
      { service: 'disk', name: 'Discos de dados', items: [{ kind: 'disk', name: 'dados', values: { sizeGb: 512, count: 4 } }] },
      {
        service: 'operations',
        name: 'Conectividade e segurança',
        items: [
          { kind: 'vpn', name: 'datacenter', values: { connections: 2 } },
          { kind: 'firewall', name: 'borda' },
        ],
      },
    ],
  },
];

/** Serviços usados por um modelo, para a listagem. */
export const templateServices = (t: TemplateDef): ServiceId[] => [...new Set(t.resources.map((r) => r.service))];
