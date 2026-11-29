export type Estado = 'NORMAL' | 'ATENCAO' | 'CRITICO' | 'SEM_CONEXAO';
export type NomeSensor = 'fumaca' | 'gas_natural' | 'gas_glp';
export type CorIonic = 'success' | 'warning' | 'danger' | 'medium';

export interface SensorStatus {
  adc_raw: number;
  limiar: number;
  estado: Estado;
}

export type SensoresStatus = Record<NomeSensor, SensorStatus>;

export interface Dispositivo {
  device_id: string;
  nome: string;
  overall_state: Estado;
  conectado: boolean;
  simulado: boolean;
  teste: boolean;
  ultima_leitura_em: string | null;
  sensores: SensoresStatus | null;
  rede?: string | null;
  rssi?: number | null;
}

export interface Status {
  overall_state: Estado;
  conectado: boolean;
  limiares: Record<NomeSensor, number>;
  devices: Dispositivo[];
  simulado: boolean;
  ultima_leitura_em: string | null;
  sensores: SensoresStatus | null;
}

export interface Evento {
  sequencia: number;
  em: string;
  de: Estado | null;
  para: Estado;
  simulado: boolean;
  sensores: SensoresStatus | null;
  device_id?: string;
  nome?: string;
  teste?: boolean;
}

export interface Usuario { id: number; nome: string; email: string; admin?: boolean; }
export interface UsuarioAdmin extends Usuario { admin: boolean; criado_em: string; }
export interface Sessao { token: string; expira_em: string; usuario: Usuario; }
export type ModoCadastro = 'aberto' | 'convite' | 'fechado';

export interface InfoEstado {
  rotulo: string;
  curto: string;
  descricao: string;
  cor: CorIonic;
  icone: string; // Material Symbols
}

export const ESTADOS: Record<Estado, InfoEstado> = {
  NORMAL: {
    rotulo: 'Tudo normal', curto: 'Normal', cor: 'success', icone: 'verified_user',
    descricao: 'Leituras abaixo de 80% do limite. Ambiente seguro.',
  },
  ATENCAO: {
    rotulo: 'Atenção', curto: 'Atenção', cor: 'warning', icone: 'error',
    descricao: 'A partir de 80% do limite. Indica aumento incomum de gás ou fumaça.',
  },
  CRITICO: {
    rotulo: 'Gás detectado!', curto: 'Crítico', cor: 'danger', icone: 'warning',
    descricao: 'Acima do limite. Pisca o LED vermelho do sensor e abre a tela de emergência.',
  },
  SEM_CONEXAO: {
    rotulo: 'Sem conexão', curto: 'Offline', cor: 'medium', icone: 'wifi_off',
    descricao: 'Nenhuma leitura recente do dispositivo. O alarme local do ESP32 continua ativo.',
  },
};

export const SENSORES: Record<NomeSensor, { nome: string; sigla: string; icone: string }> = {
  fumaca: { nome: 'Fumaça', sigla: 'MQ-2', icone: 'detector_smoke' },
  gas_natural: { nome: 'Gás natural', sigla: 'MQ-5', icone: 'air' },
  gas_glp: { nome: 'GLP', sigla: 'MQ-6', icone: 'propane_tank' },
};

export const ORDEM_SENSORES: NomeSensor[] = ['fumaca', 'gas_natural', 'gas_glp'];
const PESO: Record<Estado, number> = { SEM_CONEXAO: -1, NORMAL: 0, ATENCAO: 1, CRITICO: 2 };

export function infoEstado(estado: Estado): InfoEstado {
  return ESTADOS[estado] ?? ESTADOS.SEM_CONEXAO;
}

export function pesoEstado(estado: Estado): number { return PESO[estado] ?? -1; }

/** Sensor mais perto (ou mais acima) do limite. */
export function piorSensor(sensores: SensoresStatus | null | undefined): { nome: NomeSensor; s: SensorStatus; pct: number } | null {
  if (!sensores) return null;
  let melhor: { nome: NomeSensor; s: SensorStatus; pct: number } | null = null;
  for (const nome of ORDEM_SENSORES) {
    const s = sensores[nome];
    if (!s) continue;
    const pct = s.limiar > 0 ? s.adc_raw / s.limiar : 0;
    if (!melhor || pct > melhor.pct) melhor = { nome, s, pct };
  }
  return melhor;
}

/** "há 3 s", "há 4 min", "há 2 h", "há 3 dias". */
export function tempoRelativo(iso: string | null | undefined, agora: number): string {
  if (!iso) return '';
  const s = Math.max(0, Math.round((agora - Date.parse(iso)) / 1000));
  if (s < 60) return `há ${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `há ${m} min`;
  const h = Math.floor(m / 60);
  if (h < 24) return `há ${h} h`;
  const d = Math.floor(h / 24);
  return `há ${d} ${d === 1 ? 'dia' : 'dias'}`;
}

export function qualidadeSinal(rssi: number | null | undefined): { rotulo: string; icone: string } {
  if (rssi === null || rssi === undefined) return { rotulo: 'Sinal desconhecido', icone: 'wifi' };
  if (rssi > -60) return { rotulo: 'Sinal forte', icone: 'wifi' };
  if (rssi > -72) return { rotulo: 'Sinal bom', icone: 'wifi_2_bar' };
  return { rotulo: 'Sinal fraco', icone: 'wifi_1_bar' };
}

export interface Leitura {
  recebido_em: string;
  simulado: boolean;
  fumaca: number;
  gas_natural: number;
  gas_glp: number;
}

export interface Saude {
  status: string;
  versao: string;
  uptime_s: number;
  leituras_recebidas: number;
  idade_ultima_leitura_s?: number | null;
  token_obrigatorio: boolean;
  login_obrigatorio?: boolean;
  cadastro?: ModoCadastro;
  armazenamento: { gravando: boolean; erro: string | null; tipo?: string };
}
