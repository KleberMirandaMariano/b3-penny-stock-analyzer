// Regras de leitura da probabilidade de alta (puras, testadas em prob.test.ts).
import type { ProbValidacao } from './services/probService';

export const NEUTRO: [number, number] = [0.45, 0.55];

export type SinalTipo = 'alta' | 'baixa' | 'neutro';

export interface Sinal {
  tipo: SinalTipo;
  rotulo: string;
  /** Aviso quando o teste fora da amostra não sustenta esta leitura. */
  aviso: string | null;
}

const pctTxt = (x: number) => `${Math.round(x * 100)}%`;

/**
 * Classifica a probabilidade em alta / baixa / neutro e diz se o histórico
 * de validação apoia esse tipo de sinal.
 */
export function lerSinal(p: number, val?: ProbValidacao | null, neutro: [number, number] = NEUTRO): Sinal {
  const tipo: SinalTipo = p >= neutro[1] ? 'alta' : p <= neutro[0] ? 'baixa' : 'neutro';
  const forte = Math.abs(p - 0.5) >= 0.1;
  const rotulo =
    tipo === 'alta' ? (forte ? 'Viés de alta' : 'Viés leve de alta')
    : tipo === 'baixa' ? (forte ? 'Viés de baixa' : 'Viés leve de baixa')
    : 'Neutro, sem vantagem';

  let aviso: string | null = null;
  if (val?.disponivel) {
    if (tipo === 'alta' && val.acertoAlta != null && val.acertoAlta < 0.5) {
      aviso = `Neste prazo, quando o modelo apontou alta, a ação subiu só ${pctTxt(val.acertoAlta)} das vezes no teste. Trate como neutro.`;
    } else if (tipo === 'baixa' && val.acertoBaixa != null && val.acertoBaixa < 0.5) {
      aviso = `Neste prazo, quando o modelo apontou baixa, a ação caiu só ${pctTxt(val.acertoBaixa)} das vezes no teste. Trate como neutro.`;
    } else if (!val.nivelConfiavel) {
      aviso = 'Neste prazo o nível da probabilidade não superou a taxa-base na maioria dos anos. Use a posição no ranking.';
    }
  }
  return { tipo, rotulo, aviso };
}

/** Percentil (0–100) a partir da posição no ranking: 1º de 100 → 100. */
export function percentil(posicao: number | null, total: number): number | null {
  if (posicao == null || total <= 1) return null;
  return Math.round((1 - (posicao - 1) / (total - 1)) * 100);
}

export const fmtPct = (x: number | null | undefined, dec = 0) =>
  x == null ? '—' : `${(x * 100).toFixed(dec).replace('.', ',')}%`;

export const fmtBrl = (x: number | null | undefined) =>
  x == null ? '—' : `R$ ${x.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
