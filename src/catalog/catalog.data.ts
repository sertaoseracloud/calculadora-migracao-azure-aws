import type { Catalog, DiskDef, InstanceDef, OptionDef } from './catalog.types.js';

/**
 * Especificações e equivalências (SEM preços — eles vêm das APIs oficiais, ver PricingModule).
 * Para adicionar um serviço, inclua uma chave em `services` e ensine os clients de preço a buscá-lo.
 */

const AZURE_INSTANCES: InstanceDef[] = [
  { id: 'Standard_B2s', vcpu: 2, mem: 4, cat: 'burstable', arch: 'x86' },
  { id: 'Standard_B4ms', vcpu: 4, mem: 16, cat: 'burstable', arch: 'x86' },
  { id: 'Standard_D2s_v5', vcpu: 2, mem: 8, cat: 'general', arch: 'x86' },
  { id: 'Standard_D4s_v5', vcpu: 4, mem: 16, cat: 'general', arch: 'x86' },
  { id: 'Standard_D8s_v5', vcpu: 8, mem: 32, cat: 'general', arch: 'x86' },
  { id: 'Standard_D16s_v5', vcpu: 16, mem: 64, cat: 'general', arch: 'x86' },
  { id: 'Standard_D32s_v5', vcpu: 32, mem: 128, cat: 'general', arch: 'x86' },
  { id: 'Standard_D4ps_v5', vcpu: 4, mem: 16, cat: 'general', arch: 'arm' },
  { id: 'Standard_D8ps_v5', vcpu: 8, mem: 32, cat: 'general', arch: 'arm' },
  { id: 'Standard_E2s_v5', vcpu: 2, mem: 16, cat: 'memory', arch: 'x86' },
  { id: 'Standard_E4s_v5', vcpu: 4, mem: 32, cat: 'memory', arch: 'x86' },
  { id: 'Standard_E8s_v5', vcpu: 8, mem: 64, cat: 'memory', arch: 'x86' },
  { id: 'Standard_E16s_v5', vcpu: 16, mem: 128, cat: 'memory', arch: 'x86' },
  { id: 'Standard_F2s_v2', vcpu: 2, mem: 4, cat: 'compute', arch: 'x86' },
  { id: 'Standard_F4s_v2', vcpu: 4, mem: 8, cat: 'compute', arch: 'x86' },
  { id: 'Standard_F8s_v2', vcpu: 8, mem: 16, cat: 'compute', arch: 'x86' },
  { id: 'Standard_F16s_v2', vcpu: 16, mem: 32, cat: 'compute', arch: 'x86' },
];

// Discos Azure são cobrados por faixa de tamanho (P10, E10...), não por GB.
const AZURE_DISKS: DiskDef[] = [
  { id: 'premium_ssd', name: 'Premium SSD (Managed Disk)', prefix: 'P', product: 'Premium SSD Managed Disks', map: 'gp3' },
  { id: 'standard_ssd', name: 'Standard SSD (Managed Disk)', prefix: 'E', product: 'Standard SSD Managed Disks', map: 'gp3' },
];

const AWS_INSTANCES: InstanceDef[] = [
  { id: 't3.medium', vcpu: 2, mem: 4, cat: 'burstable', arch: 'x86' },
  { id: 't3.xlarge', vcpu: 4, mem: 16, cat: 'burstable', arch: 'x86' },
  { id: 'm6i.large', vcpu: 2, mem: 8, cat: 'general', arch: 'x86' },
  { id: 'm6i.xlarge', vcpu: 4, mem: 16, cat: 'general', arch: 'x86' },
  { id: 'm6i.2xlarge', vcpu: 8, mem: 32, cat: 'general', arch: 'x86' },
  { id: 'm6i.4xlarge', vcpu: 16, mem: 64, cat: 'general', arch: 'x86' },
  { id: 'm6i.8xlarge', vcpu: 32, mem: 128, cat: 'general', arch: 'x86' },
  { id: 'm6g.xlarge', vcpu: 4, mem: 16, cat: 'general', arch: 'arm' },
  { id: 'm6g.2xlarge', vcpu: 8, mem: 32, cat: 'general', arch: 'arm' },
  { id: 'r6i.large', vcpu: 2, mem: 16, cat: 'memory', arch: 'x86' },
  { id: 'r6i.xlarge', vcpu: 4, mem: 32, cat: 'memory', arch: 'x86' },
  { id: 'r6i.2xlarge', vcpu: 8, mem: 64, cat: 'memory', arch: 'x86' },
  { id: 'r6i.4xlarge', vcpu: 16, mem: 128, cat: 'memory', arch: 'x86' },
  { id: 'c6i.large', vcpu: 2, mem: 4, cat: 'compute', arch: 'x86' },
  { id: 'c6i.xlarge', vcpu: 4, mem: 8, cat: 'compute', arch: 'x86' },
  { id: 'c6i.2xlarge', vcpu: 8, mem: 16, cat: 'compute', arch: 'x86' },
  { id: 'c6i.4xlarge', vcpu: 16, mem: 32, cat: 'compute', arch: 'x86' },
];

const AWS_DISKS: DiskDef[] = [
  { id: 'gp3', name: 'EBS gp3', map: 'premium_ssd' },
  { id: 'gp2', name: 'EBS gp2', map: 'premium_ssd' },
];

const asOptions = (disks: DiskDef[]): OptionDef[] => disks.map((d) => ({ id: d.id, name: d.name }));
const DISK_MAP = Object.fromEntries([...AZURE_DISKS, ...AWS_DISKS].map((d) => [d.id, d.map]));

export const CATALOG: Catalog = {
  meta: {
    hoursPerMonth: 730,
    note:
      'Preços de lista sob demanda, obtidos das APIs oficiais da Azure e da AWS. A saída de dados só entra quando informada no serviço Rede (a franquia de 100 GB/mês da AWS é por conta e não consta da API de preços). Não incluem dados processados de load balancer, recuperação de dados de camadas frias, snapshots, impostos nem descontos negociados.',
  },

  providers: {
    azure: { id: 'azure', name: 'Microsoft Azure', short: 'Azure' },
    aws: { id: 'aws', name: 'Amazon Web Services', short: 'AWS' },
  },

  regions: {
    azure: [
      { id: 'eastus', name: 'East US', pair: 'us-east-1' },
      { id: 'eastus2', name: 'East US 2', pair: 'us-east-2' },
      { id: 'brazilsouth', name: 'Brazil South (São Paulo)', pair: 'sa-east-1' },
      { id: 'westeurope', name: 'West Europe', pair: 'eu-west-1' },
    ],
    aws: [
      { id: 'us-east-1', name: 'US East (N. Virginia)', pair: 'eastus' },
      { id: 'us-east-2', name: 'US East (Ohio)', pair: 'eastus2' },
      { id: 'sa-east-1', name: 'South America (São Paulo)', pair: 'brazilsouth' },
      { id: 'eu-west-1', name: 'Europe (Ireland)', pair: 'westeurope' },
    ],
  },

  azureDiskSizes: { 1: 4, 2: 8, 3: 16, 4: 32, 6: 64, 10: 128, 15: 256, 20: 512, 30: 1024, 40: 2048, 50: 4096, 60: 8192, 70: 16384, 80: 32767 },

  services: {
    kubernetes: {
      id: 'kubernetes',
      kind: 'compute',
      label: 'Kubernetes (AKS ⇄ EKS)',
      azure: {
        name: 'AKS',
        fullName: 'Azure Kubernetes Service',
        tiers: [
          { id: 'free', name: 'Free (sem SLA)' },
          { id: 'standard', name: 'Standard (SLA)' },
          { id: 'premium', name: 'Premium (LTS)' },
        ],
        instances: AZURE_INSTANCES,
        disks: AZURE_DISKS,
        loadBalancer: { name: 'Standard Load Balancer' },
      },
      aws: {
        name: 'EKS',
        fullName: 'Amazon Elastic Kubernetes Service',
        tiers: [
          { id: 'standard', name: 'Standard support' },
          { id: 'extended', name: 'Extended support' },
        ],
        instances: AWS_INSTANCES,
        disks: AWS_DISKS,
        loadBalancer: { name: 'Network Load Balancer' },
      },
      tierMap: { free: 'standard', standard: 'standard', premium: 'extended', extended: 'premium' },
    },

    vm: {
      id: 'vm',
      kind: 'compute',
      label: 'Máquinas virtuais (Azure VM ⇄ EC2)',
      azure: { name: 'Azure VM', fullName: 'Azure Virtual Machines', instances: AZURE_INSTANCES, disks: AZURE_DISKS },
      aws: { name: 'EC2', fullName: 'Amazon Elastic Compute Cloud', instances: AWS_INSTANCES, disks: AWS_DISKS },
      operatingSystems: ['linux', 'windows'],
    },

    disk: {
      id: 'disk',
      kind: 'usage',
      label: 'Discos gerenciados (Managed Disks ⇄ EBS)',
      azure: { name: 'Managed Disks' },
      aws: { name: 'EBS' },
      items: [
        {
          id: 'disk',
          label: 'Discos de dados',
          product: { azure: 'Managed Disks', aws: 'EBS' },
          fields: [
            {
              key: 'diskType',
              label: 'Tipo de disco',
              type: 'option',
              sides: 'both',
              default: { azure: 'premium_ssd', aws: 'gp3' },
              options: { azure: asOptions(AZURE_DISKS), aws: asOptions(AWS_DISKS) },
              map: DISK_MAP,
            },
            { key: 'sizeGb', label: 'Tamanho', unit: 'GB', type: 'number', sides: 'shared', default: 256, max: 65536 },
            { key: 'count', label: 'Quantidade', type: 'number', sides: 'shared', default: 1, max: 10000 },
          ],
        },
      ],
    },

    storage: {
      id: 'storage',
      kind: 'usage',
      label: 'Armazenamento (Blob/Files ⇄ S3/EFS)',
      azure: { name: 'Azure Storage' },
      aws: { name: 'S3 / EFS' },
      items: [
        {
          id: 'objects',
          label: 'Objetos',
          product: { azure: 'Blob Storage', aws: 'S3' },
          fields: [
            {
              key: 'tier',
              label: 'Camada',
              type: 'option',
              sides: 'both',
              default: { azure: 'hot', aws: 'standard' },
              options: {
                azure: [
                  { id: 'hot', name: 'Hot' },
                  { id: 'cool', name: 'Cool' },
                  { id: 'archive', name: 'Archive' },
                ],
                aws: [
                  { id: 'standard', name: 'S3 Standard' },
                  { id: 'standard_ia', name: 'S3 Standard-IA' },
                  { id: 'deep_archive', name: 'S3 Glacier Deep Archive' },
                ],
              },
              map: { hot: 'standard', cool: 'standard_ia', archive: 'deep_archive', standard: 'hot', standard_ia: 'cool', deep_archive: 'archive' },
            },
            { key: 'gb', label: 'Armazenado', unit: 'GB', type: 'number', sides: 'shared', default: 1024 },
            { key: 'writesM', label: 'Escritas', unit: 'milhões/mês', type: 'number', sides: 'shared', default: 1 },
            { key: 'readsM', label: 'Leituras', unit: 'milhões/mês', type: 'number', sides: 'shared', default: 10 },
          ],
        },
        {
          id: 'files',
          label: 'Arquivos compartilhados',
          product: { azure: 'Azure Files', aws: 'EFS' },
          fields: [
            {
              key: 'tier',
              label: 'Camada',
              type: 'option',
              sides: 'both',
              default: { azure: 'hot', aws: 'standard' },
              options: {
                azure: [
                  { id: 'hot', name: 'Hot (pay-as-you-go)' },
                  { id: 'cool', name: 'Cool (pay-as-you-go)' },
                ],
                aws: [
                  { id: 'standard', name: 'EFS Standard' },
                  { id: 'ia', name: 'EFS Infrequent Access' },
                ],
              },
              map: { hot: 'standard', cool: 'ia', standard: 'hot', ia: 'cool' },
            },
            { key: 'gb', label: 'Armazenado', unit: 'GB', type: 'number', sides: 'shared', default: 500 },
          ],
        },
      ],
    },

    network: {
      id: 'network',
      kind: 'usage',
      label: 'Rede (Application Gateway e saída de dados)',
      azure: { name: 'Azure Networking' },
      aws: { name: 'AWS Networking' },
      items: [
        {
          id: 'appGateway',
          label: 'Load balancer de aplicação',
          product: { azure: 'Application Gateway Standard v2', aws: 'Application Load Balancer' },
          fields: [
            { key: 'count', label: 'Quantidade', type: 'number', sides: 'shared', default: 1, max: 1000 },
            { key: 'hours', label: 'Horas/mês', type: 'number', sides: 'shared', default: 730, max: 730 },
            // Capacity unit (Azure) e LCU (AWS) medem coisas diferentes: um valor por lado
            { key: 'units', label: 'Unidades de capacidade (CU / LCU)', unit: 'média/hora', type: 'number', sides: 'both', default: 2 },
          ],
        },
        {
          id: 'egress',
          label: 'Saída de dados para a internet',
          product: { azure: 'Bandwidth (rede Microsoft)', aws: 'Data Transfer Out' },
          fields: [{ key: 'gb', label: 'Volume', unit: 'GB/mês', type: 'number', sides: 'shared', default: 1000 }],
        },
      ],
    },
  },
};
