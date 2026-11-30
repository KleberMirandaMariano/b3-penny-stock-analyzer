import { describe, expect, it } from 'vitest';
import { dataBR, diasUteis, frescorPregao, frescorPreco, haQuanto, parseDataHora, rotuloDados } from './frescor';

// Horário de Brasília → Date
const em = (s: string) => parseDataHora(s) as Date;

describe('parseDataHora', () => {
  it('lê o formato do update_stocks.py em horário de Brasília', () => {
    expect(em('30/11/2026 18:20').toISOString()).toBe('2026-11-30T21:20:00.000Z');
    expect(parseDataHora('lixo')).toBeNull();
    // 21h06 em Brasília já é dia 22 em UTC: a data exibida tem de ser 21
    expect(dataBR(em('21/02/2026 21:06'))).toBe('21/02/2026');
  });
});

describe('diasUteis', () => {
  it('conta só seg–sex, sem incluir o dia inicial', () => {
    expect(diasUteis('2026-11-27', '2026-11-30')).toBe(1); // sex → seg
    expect(diasUteis('2026-11-26', '2026-11-30')).toBe(2);
    expect(diasUteis('2026-11-30', '2026-11-30')).toBe(0);
  });
});

describe('haQuanto', () => {
  it('minutos, horas e dias', () => {
    const agora = em('30/11/2026 18:35');
    expect(haQuanto(em('30/11/2026 18:20'), agora)).toBe('há 15 min');
    expect(haQuanto(em('30/11/2026 15:20'), agora)).toBe('há 3 h');
    expect(haQuanto(em('27/11/2026 18:20'), agora)).toBe('há 3 dias');
  });
});

describe('frescorPreco', () => {
  it('fresco no mesmo dia fora do pregão', () => {
    const f = frescorPreco(em('30/11/2026 18:20'), em('30/11/2026 21:00'));
    expect(f).toMatchObject({ rotulo: 'há 3 h', velho: false });
  });
  it('velho durante o pregão com mais de 90 min', () => {
    expect(frescorPreco(em('30/11/2026 11:00'), em('30/11/2026 13:00')).velho).toBe(true);
    expect(frescorPreco(em('30/11/2026 12:30'), em('30/11/2026 13:00')).velho).toBe(false);
  });
  it('sexta à noite ainda vale na segunda antes do pregão', () => {
    expect(frescorPreco(em('27/11/2026 18:20'), em('30/11/2026 09:00')).velho).toBe(false);
    expect(frescorPreco(em('27/11/2026 18:20'), em('30/11/2026 12:00')).velho).toBe(true);
  });
  it('dados de meses atrás', () => {
    const f = frescorPreco(em('21/02/2026 21:06'), em('30/11/2026 21:00'));
    expect(f).toMatchObject({ rotulo: 'de 21/02/2026', velho: true });
  });
});

describe('frescorPregao', () => {
  it('pregão anterior é o esperado', () => {
    expect(frescorPregao('2026-11-27', em('30/11/2026 21:00'), 'Opções')).toMatchObject({ rotulo: 'pregão de 27/11', velho: false });
  });
  it('dois pregões atrás é velho', () => {
    expect(frescorPregao('2026-11-26', em('30/11/2026 21:00'), 'Opções').velho).toBe(true);
    expect(frescorPregao(undefined, em('30/11/2026 21:00'), 'P(alta)').velho).toBe(true);
  });
});

describe('rotuloDados', () => {
  it('hoje, ontem e data', () => {
    const agora = em('30/11/2026 21:00');
    expect(rotuloDados(em('30/11/2026 18:20'), agora)).toBe('dados de hoje 18:20');
    expect(rotuloDados(em('29/11/2026 18:20'), agora)).toBe('dados de ontem 18:20');
    expect(rotuloDados(em('21/02/2026 21:06'), agora)).toBe('dados de 21/02/2026');
  });
});
