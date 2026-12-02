import type { Catalog } from './catalog.types.js';

/**
 * Especificações e equivalências (SEM preços).
 * Os preços vêm das APIs oficiais (ver PricingModule).
 * Para adicionar um serviço, inclua uma chave em `services` e ensine os clients de preço a buscá-lo.
 */
export const CATALOG: Catalog = {
  meta: {
    hoursPerMonth: 730,
    note:
      'Preços de lista sob demanda (Linux), obtidos das APIs oficiais da Azure e da AWS. Não incluem tráfego de saída, dados processados/LCU de load balancer, regras extras, impostos nem descontos negociados.',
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

  services: {
    kubernetes: {
      id: 'kubernetes',
      label: 'Kubernetes gerenciado',
      azure: {
        name: 'AKS',
        fullName: 'Azure Kubernetes Service',
        tiers: [
          { id: 'free', name: 'Free (sem SLA)' },
          { id: 'standard', name: 'Standard (SLA)' },
          { id: 'premium', name: 'Premium (LTS)' },
        ],
        instances: [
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
        ],
        // Discos Azure são cobrados por faixa de tamanho (P10, E10...), não por GB.
        disks: [
          { id: 'premium_ssd', name: 'Premium SSD (Managed Disk)', prefix: 'P', product: 'Premium SSD Managed Disks', map: 'gp3' },
          { id: 'standard_ssd', name: 'Standard SSD (Managed Disk)', prefix: 'E', product: 'Standard SSD Managed Disks', map: 'gp3' },
        ],
        diskSizes: { 1: 4, 2: 8, 3: 16, 4: 32, 6: 64, 10: 128, 15: 256, 20: 512, 30: 1024, 40: 2048, 50: 4096, 60: 8192, 70: 16384, 80: 32767 },
        loadBalancer: { name: 'Standard Load Balancer' },
      },
      aws: {
        name: 'EKS',
        fullName: 'Amazon Elastic Kubernetes Service',
        tiers: [
          { id: 'standard', name: 'Standard support' },
          { id: 'extended', name: 'Extended support' },
        ],
        instances: [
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
        ],
        disks: [
          { id: 'gp3', name: 'EBS gp3', map: 'premium_ssd' },
          { id: 'gp2', name: 'EBS gp2', map: 'premium_ssd' },
        ],
        loadBalancer: { name: 'Network Load Balancer' },
      },
      tierMap: { free: 'standard', standard: 'standard', premium: 'extended', extended: 'premium' },
    },
  },
};
