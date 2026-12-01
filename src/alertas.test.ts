import { describe, expect, it } from 'vitest';
import { alertasDoDia, destaquesDoDia } from './alertas';

const acoes = [
  { ticker: 'RAIZ4', preco: 0.58, varDia: -4.32 },
  { ticker: 'CVCB3', preco: 2.31, varDia: 0.49 },
  { ticker: 'XPTO3', preco: 12.4, varDia: 912.5 },
  { ticker: 'BMGB4', preco: 3.95, varDia: null },
  { ticker: 'CSAN3', preco: 6.37, varDia: 4.1 },
  { ticker: 'QUAL3', preco: 2.61, varDia: -3.36 },
];

describe('alertasDoDia', () => {
  it('dado velho primeiro, depois salto, grupamento e sem negócio', () => {
    const conf = [
      { nome: 'Preço', frescor: { rotulo: 'há 3 h', velho: false, titulo: '' } },
      { nome: 'P(alta)', frescor: { rotulo: 'indisponível', velho: true, titulo: 'Sem cálculo.' } },
    ];
    const a = alertasDoDia(acoes, conf);
    expect(a.map((x) => [x.tipo, x.ticker])).toEqual([
      ['velho', undefined],
      ['salto', 'XPTO3'],
      ['grupamento', 'RAIZ4'],
      ['sem-negocio', 'BMGB4'],
    ]);
    expect(a[0].texto).toBe('P(alta): dado desatualizado (indisponível). Confira antes de agir.');
    expect(a[2].texto).toContain('R$ 0,58');
  });
});

describe('alertasDoDia no modo de reserva', () => {
  it('troca os avisos de dado velho por um só', () => {
    const conf = [{ nome: 'Preço', frescor: { rotulo: 'de 21/02/2026', velho: true, titulo: '' } }];
    const velhos = alertasDoDia(acoes, conf, true).filter((x) => x.tipo === 'velho');
    expect(velhos).toHaveLength(1);
    expect(velhos[0].texto).toContain('fonte de reserva');
  });
});

describe('destaquesDoDia', () => {
  it('ordena altas e baixas e ignora quem não tem variação', () => {
    const { altas, baixas } = destaquesDoDia(acoes, 2);
    expect(altas.map((a) => a.ticker)).toEqual(['XPTO3', 'CSAN3']);
    expect(baixas.map((a) => a.ticker)).toEqual(['RAIZ4', 'QUAL3']);
  });
});
