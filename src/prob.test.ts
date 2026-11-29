import { describe, expect, it } from 'vitest';
import { lerSinal, percentil } from './prob';
import type { ProbValidacao } from './services/probService';

const val = (over: Partial<ProbValidacao> = {}): ProbValidacao => ({
  disponivel: true,
  acertoAlta: 0.58,
  acertoBaixa: 0.61,
  nivelConfiavel: true,
  rankingConfiavel: true,
  ...over,
});

describe('lerSinal', () => {
  it('classifica pela zona neutra de 45–55%', () => {
    expect(lerSinal(0.57, val()).tipo).toBe('alta');
    expect(lerSinal(0.43, val()).tipo).toBe('baixa');
    expect(lerSinal(0.5, val()).tipo).toBe('neutro');
    expect(lerSinal(0.55, val()).tipo).toBe('alta');
    expect(lerSinal(0.45, val()).tipo).toBe('baixa');
  });

  it('diferencia viés leve de viés forte', () => {
    expect(lerSinal(0.57, val()).rotulo).toBe('Viés leve de alta');
    expect(lerSinal(0.62, val()).rotulo).toBe('Viés de alta');
    expect(lerSinal(0.35, val()).rotulo).toBe('Viés de baixa');
  });

  it('avisa quando sinais de alta não se confirmaram no teste', () => {
    const s = lerSinal(0.6, val({ acertoAlta: 0.4 }));
    expect(s.tipo).toBe('alta');
    expect(s.aviso).toContain('40%');
  });

  it('avisa quando o nível não é confiável', () => {
    expect(lerSinal(0.6, val({ nivelConfiavel: false })).aviso).toContain('ranking');
  });

  it('não avisa sem validação disponível nem em leitura neutra confiável', () => {
    expect(lerSinal(0.6, null).aviso).toBeNull();
    expect(lerSinal(0.5, val()).aviso).toBeNull();
  });
});

describe('percentil', () => {
  it('converte posição em percentil', () => {
    expect(percentil(1, 101)).toBe(100);
    expect(percentil(101, 101)).toBe(0);
    expect(percentil(51, 101)).toBe(50);
    expect(percentil(null, 10)).toBeNull();
  });
});
