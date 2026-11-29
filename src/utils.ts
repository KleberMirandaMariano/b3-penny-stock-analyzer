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

export function parseCurrency(val: string): number {
  if (!val) return 0;
  return parseFloat(val.replace('R$', '').replace('.', '').replace(',', '.').trim());
}

export function parsePercentage(val: string): number | null {
  if (!val || val === '') return null;
  return parseFloat(val.replace('%', '').replace('+', '').replace(',', '.').trim());
}

export function parseNumber(val: string): number | null {
  if (!val || val === '') return null;
  return parseFloat(val.replace('.', '').replace(',', '.').trim());
}
