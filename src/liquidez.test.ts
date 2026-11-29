import { describe, expect, it } from 'vitest';
import { brlCompacto, liquidezAtivo, liquidezSerie } from './liquidez';
import type { OptionData } from './utils';

const serie = (over: Partial<OptionData> = {}): OptionData => ({
  ticker: 'TESTA100', tipo: 'CALL', strike: 1, preco: 0.2, vencimento: '2026-12-18',
  bid: 0.19, ask: 0.2, negocios: 20, volumeFin: 30_000,
  negocios5d: 100, volume5d: 150_000, diasComNegocio: 5, diasJanela: 5,
  ...over,
});

describe('liquidezSerie', () => {
  it('sem dados de negócios devolve null', () => {
    expect(liquidezSerie(serie({ negocios: undefined, negocios5d: undefined, diasJanela: undefined }))).toBeNull();
  });

  it('usa a média da janela de pregões', () => {
    const l = liquidezSerie(serie())!;
    expect(l.negociosDia).toBe(20);
    expect(l.volumeDia).toBe(30_000);
    expect(l.nivel).toBe('alta');
  });

  it('spread largo rebaixa uma série ativa, mas não uma muito ativa', () => {
    expect(liquidezSerie(serie({ bid: 0.1, ask: 0.2 }))!.nivel).toBe('media');
    expect(liquidezSerie(serie({ bid: 0.01, ask: 0.35, negocios5d: 1000 }))!.nivel).toBe('alta');
  });

  it('spread de 1 centavo conta como justo mesmo em prêmio baixo', () => {
    const l = liquidezSerie(serie({ bid: 0.03, ask: 0.04 }))!;
    expect(l.umTick).toBe(true);
    expect(l.nivel).toBe('alta');
  });

  it('classifica média, baixa e sem negócios', () => {
    expect(liquidezSerie(serie({ negocios5d: 15, volume5d: 20_000 }))!.nivel).toBe('media');
    expect(liquidezSerie(serie({ negocios5d: 3, volume5d: 300, diasComNegocio: 2 }))!.nivel).toBe('baixa');
    expect(liquidezSerie(serie({ negocios5d: 0, volume5d: 0, diasComNegocio: 0 }))!.nivel).toBe('sem');
  });

  it('calcula spread e custo de ida e volta', () => {
    const l = liquidezSerie(serie({ bid: 0.18, ask: 0.2 }))!;
    expect(l.spread).toBeCloseTo(0.02 / 0.19, 6);
    expect(l.custoIdaVolta).toBeCloseTo(0.1, 6);
    expect(liquidezSerie(serie({ bid: null }))!.spread).toBeNull();
  });

  it('sem janela usa o dia', () => {
    const l = liquidezSerie(serie({ negocios5d: undefined, diasJanela: undefined, negocios: 3, volumeFin: 5000 }))!;
    expect(l.negociosDia).toBe(3);
    expect(l.nivel).toBe('media');
  });
});

describe('liquidezAtivo', () => {
  it('resume as séries', () => {
    const opts = [
      ...Array.from({ length: 5 }, () => serie({ volume5d: 600_000 })),
      serie({ negocios5d: 2, volume5d: 100, diasComNegocio: 1 }),
    ];
    const r = liquidezAtivo(opts)!;
    expect(r.series).toBe(6);
    expect(r.porNivel.alta).toBe(5);
    expect(r.porNivel.baixa).toBe(1);
    expect(r.nivel).toBe('alta');
  });

  it('null sem dados', () => {
    expect(liquidezAtivo([serie({ negocios: undefined, negocios5d: undefined, diasJanela: undefined })])).toBeNull();
  });
});

describe('brlCompacto', () => {
  it('formata', () => {
    expect(brlCompacto(2_500_000)).toBe('R$ 2,5 mi');
    expect(brlCompacto(1234)).toBe('R$ 1,2 mil');
    expect(brlCompacto(500)).toBe('R$ 500');
  });
});
