// Probabilidade de alta em 1, 3 e 6 meses (scripts/prob_model.py, calculada
// uma vez por dia após o fechamento do pregão).

const API_BASE = import.meta.env.VITE_API_URL ?? '';

export type HorizonteKey = '1m' | '3m' | '6m';
export const HORIZONTES: HorizonteKey[] = ['1m', '3m', '6m'];

export interface ProbBin { prev: number; obs: number; n: number }

export interface ProbAno {
  ano: number;
  skill: number | null;
  auc: number | null;
  aucRanking: number | null;
  taxaAlta: number;
  n: number;
}

export interface ProbValidacao {
  disponivel: boolean;
  periodo?: string;
  n?: number;
  brier?: number;
  brierBase?: number;
  skill?: number;
  auc?: number | null;
  aucRanking?: number | null;
  taxaAlta?: number;
  acertoAlta?: number | null;
  nAlta?: number;
  acertoBaixa?: number | null;
  nBaixa?: number;
  bins?: ProbBin[];
  porAno?: ProbAno[];
  anosComVantagem?: number;
  anosRankingOk?: number;
  nivelConfiavel: boolean;
  rankingConfiavel: boolean;
}

export interface ProbHorizonteMeta {
  pregoes: number;
  rotulo: string;
  base: number;
  nTreino: number;
  acoesTreino: number;
  validacao: ProbValidacao;
  calibracao: { a: number; b: number } | null;
  pesos: { id: string; nome: string; peso: number }[];
}

export interface ProbContrib { id: string; nome: string; valor: string; pp: number }

export interface ProbHorizonteAtivo {
  p: number;
  ic: [number, number] | null;
  faixa80: [number, number];
  pSobe10: number;
  pCai10: number;
  pCdi: number;
  cdiPeriodo: number;
  ranking: { posicao: number | null; total: number };
  contribs: ProbContrib[];
  historico: (number | null)[];
}

export interface ProbAtivo {
  preco: number;
  liquidezBaixa: boolean;
  horizontes: Partial<Record<HorizonteKey, ProbHorizonteAtivo>>;
}

interface ProbMetaBase {
  disponivel: boolean;
  emAndamento?: boolean;
  motivo?: string;
  versao?: string;
  geradoEm?: string;
  dataReferencia?: string;
  fonte?: string;
  selic?: number;
  neutro?: [number, number];
  limite?: number;
  universo?: { treino: number; exibidos: number };
  proximaAtualizacao?: string;
}

export interface ProbResumo extends ProbMetaBase {
  horizontes?: Partial<Record<HorizonteKey, { rotulo: string; pregoes: number; nivelConfiavel: boolean; rankingConfiavel: boolean }>>;
  resumo?: Record<string, Partial<Record<HorizonteKey, number>>>;
}

export interface ProbDetalhe extends ProbMetaBase {
  ticker?: string;
  historicoDatas?: string[];
  horizontes?: Partial<Record<HorizonteKey, ProbHorizonteMeta>>;
  ativo?: ProbAtivo | null;
}

export async function getProbResumo(): Promise<ProbResumo> {
  try {
    const res = await fetch(`${API_BASE}/api/prob`, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) return { disponivel: false, motivo: `HTTP ${res.status}` };
    return await res.json();
  } catch (err: any) {
    return { disponivel: false, motivo: err?.message ?? 'Falha de rede' };
  }
}

export async function getProbDetalhe(ticker: string): Promise<ProbDetalhe> {
  try {
    const res = await fetch(`${API_BASE}/api/prob/${encodeURIComponent(ticker)}`, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) return { disponivel: false, motivo: `HTTP ${res.status}` };
    return await res.json();
  } catch (err: any) {
    return { disponivel: false, motivo: err?.message ?? 'Falha de rede' };
  }
}
