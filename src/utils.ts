import { type ClassValue, clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export interface OptionData {
  ticker: string;
  tipo: 'CALL' | 'PUT';
  strike: number | null;
  preco: number | null;
  vencimento: string;
  // Campos ao vivo (yfinance, ~15 min delay)
  bid?: number | null;
  ask?: number | null;
  volume?: number | null;
  openInterest?: number | null;
  impliedVolatility?: number | null;
  // Liquidez (COTAHIST da B3): negócios e volume em R$ no último pregão e na janela de até 5 pregões
  negocios?: number | null;
  volumeFin?: number | null;
  negocios5d?: number | null;
  volume5d?: number | null;
  diasComNegocio?: number | null;
  diasJanela?: number | null;
}

export interface StockData {
  ticker: string;
  empresa: string;
  preco: number;
  setor: string;
  dy: number | null;
  pl: number | null;
  pvp: number | null;
  var1a: number | null;
  var5a: number | null;
  upsideGraham: number | null;
  varDia: number | null;
  varSemana: number | null;
  volume: number | null;
  ultimaAtualizacao: string;
  opcoes?: OptionData[];
  // Probabilidade de alta em 3 meses (prob_model.py, calculada após o pregão)
  pAlta3m?: number | null;
}

// ---------------------------------------------------------------------------
// Formatação pt-BR (única fonte para tudo que aparece na tela)
// Intl usa espaço não separável; trocamos por espaço comum para manter os
// textos comparáveis em testes. Use `whitespace-nowrap` nas células.
// O sinal de menos vira o caractere tipográfico "−" (U+2212).
// ---------------------------------------------------------------------------
export const SEM_DADO = '—';

type Num = number | null | undefined;
const ok = (v: Num): v is number => v != null && Number.isFinite(v);
const limpa = (s: string) => s.replace(/[  ]/g, ' ').replace(/-/g, '−');

const cache = new Map<string, Intl.NumberFormat>();
function nf(opts: Intl.NumberFormatOptions): Intl.NumberFormat {
  const k = JSON.stringify(opts);
  let f = cache.get(k);
  if (!f) { f = new Intl.NumberFormat('pt-BR', opts); cache.set(k, f); }
  return f;
}

/** R$ 3,94 */
export function fmtBRL(v: Num, casas = 2): string {
  if (!ok(v)) return SEM_DADO;
  return limpa(nf({ style: 'currency', currency: 'BRL', minimumFractionDigits: casas, maximumFractionDigits: casas }).format(v));
}

/** 1.234,56 · `sinal` mostra "+" em positivos */
export function fmtNum(v: Num, casas = 2, sinal = false): string {
  if (!ok(v)) return SEM_DADO;
  return limpa(nf({ minimumFractionDigits: casas, maximumFractionDigits: casas, signDisplay: sinal ? 'exceptZero' : 'auto' }).format(v));
}

/** Inteiro com milhar: 12.345 */
export function fmtInt(v: Num): string {
  return fmtNum(v == null ? v : Math.round(v), 0);
}

/**
 * Percentual a partir de PONTOS percentuais (3.39 → "3,39%").
 * `sinal`: mostra "+" em positivos (variações).
 */
export function fmtPct(v: Num, casas = 2, sinal = false): string {
  if (!ok(v)) return SEM_DADO;
  return limpa(nf({
    style: 'percent', minimumFractionDigits: casas, maximumFractionDigits: casas,
    signDisplay: sinal ? 'exceptZero' : 'auto',
  }).format(v / 100));
}

/** Variação com sinal: +3,39% / −1,20% */
export const fmtVar = (v: Num, casas = 2) => fmtPct(v, casas, true);

/** Percentual a partir de FRAÇÃO (0.57 → "57%"). */
export function fmtProb(v: Num, casas = 0, sinal = false): string {
  return fmtPct(ok(v) ? v * 100 : v, casas, sinal);
}

/** Compacto: 12,3 mil · 2,5 mi · 1,1 bi */
export function fmtCompacto(v: Num): string {
  if (!ok(v)) return SEM_DADO;
  return limpa(nf({ notation: 'compact', minimumFractionDigits: 0, maximumFractionDigits: 1 }).format(v));
}

/** R$ compacto: R$ 1,2 mil · R$ 2,5 mi */
export function fmtBRLCompacto(v: Num): string {
  if (!ok(v)) return SEM_DADO;
  return limpa(nf({ style: 'currency', currency: 'BRL', notation: 'compact', minimumFractionDigits: 0, maximumFractionDigits: 1 }).format(v));
}

/** "2026-11-27" (ou ISO completo) → "27/11/2026"; `curta` → "27/11". */
export function fmtData(iso: string | null | undefined, curta = false): string {
  if (!iso) return SEM_DADO;
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return SEM_DADO;
  return d.toLocaleDateString('pt-BR', curta
    ? { day: '2-digit', month: '2-digit', timeZone: 'UTC' }
    : { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' });
}

// Remove TODOS os pontos de milhar ("90.473.100" → 90473100); antes só o primeiro saía
export function parseCurrency(val: string): number {
  if (!val) return 0;
  return parseFloat(val.replace('R$', '').replace(/\./g, '').replace(',', '.').trim());
}

export function parsePercentage(val: string): number | null {
  if (!val || val === '') return null;
  return parseFloat(val.replace('%', '').replace('+', '').replace(',', '.').trim());
}

export function parseNumber(val: string): number | null {
  if (!val || val === '') return null;
  return parseFloat(val.replace(/\./g, '').replace(',', '.').trim());
}
