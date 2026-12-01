import { describe, expect, it } from 'vitest';
import { parseCurrency, parseNumber, fmtBRL, fmtBRLCompacto, fmtCompacto, fmtData, fmtNum, fmtPct, fmtProb, fmtVar, SEM_DADO } from './utils';

describe('formatação pt-BR', () => {
  it('preço em reais', () => {
    expect(fmtBRL(3.94)).toBe('R$ 3,94');
    expect(fmtBRL(1234.5)).toBe('R$ 1.234,50');
    expect(fmtBRL(null)).toBe(SEM_DADO);
  });
  it('variação com sinal e menos tipográfico', () => {
    expect(fmtVar(3.39)).toBe('+3,39%');
    expect(fmtVar(-1.2)).toBe('−1,20%');
    expect(fmtVar(0)).toBe('0,00%');
    expect(fmtPct(12.345, 1)).toBe('12,3%');
  });
  it('probabilidade a partir de fração', () => {
    expect(fmtProb(0.574)).toBe('57%');
    expect(fmtProb(0.574, 1)).toBe('57,4%');
  });
  it('números e compactos', () => {
    expect(fmtNum(17.834)).toBe('17,83');
    expect(fmtNum(-0.22)).toBe('−0,22');
    expect(fmtCompacto(34_198_500)).toBe('34,2 mi');
    expect(fmtBRLCompacto(1_900_000_000)).toBe('R$ 1,9 bi');
    expect(fmtNum(Number.NaN)).toBe(SEM_DADO);
  });
  it('datas', () => {
    expect(fmtData('2026-11-27')).toBe('27/11/2026');
    expect(fmtData('2026-11-27T19:12:00-03:00', true)).toBe('27/11');
    expect(fmtData('')).toBe(SEM_DADO);
  });
});

describe('parse do CSV de reserva', () => {
  it('remove todos os pontos de milhar', () => {
    expect(parseNumber('90.473.100')).toBe(90473100);
    expect(parseNumber('75,00')).toBe(75);
    expect(parseCurrency('R$ 1.234,56')).toBe(1234.56);
  });
});
