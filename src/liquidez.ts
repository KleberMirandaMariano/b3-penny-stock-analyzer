// Liquidez das opções a partir do COTAHIST da B3: negócios e volume nos
// últimos pregões (até 5) e spread das ofertas no fechamento.
// Regras puras, testadas em liquidez.test.ts.
import type { OptionData } from './utils';

export type NivelLiquidez = 'alta' | 'media' | 'baixa' | 'sem';

export interface LiquidezSerie {
  nivel: NivelLiquidez;
  negociosDia: number;          // média por pregão na janela
  volumeDia: number;            // R$ por pregão na janela
  diasComNegocio: number;
  diasJanela: number;
  spread: number | null;        // (ask − bid) / ponto médio, no fechamento
  custoIdaVolta: number | null; // (ask − bid) / ask: perda ao comprar e vender na hora
  umTick: boolean;              // spread de 1 centavo (o mínimo possível)
}

// Limites (por pregão, média da janela)
export const LIQ = {
  altaNegocios: 10,
  altaVolume: 20_000,
  altaSpread: 0.10,
  muitoAtiva: 50,      // acima disso o spread do fechamento não rebaixa
  mediaNegocios: 2,
  mediaVolume: 2_000,
  spreadAlerta: 0.15,
} as const;

export const NIVEL_LABEL: Record<NivelLiquidez, string> = {
  alta: 'Alta',
  media: 'Média',
  baixa: 'Baixa',
  sem: 'Sem negócios',
};

/** Liquidez de uma série, ou null se os dados de negócios não vieram (fonte antiga/yfinance). */
export function liquidezSerie(o: Pick<OptionData, 'bid' | 'ask' | 'negocios' | 'volumeFin' | 'negocios5d' | 'volume5d' | 'diasComNegocio' | 'diasJanela'>): LiquidezSerie | null {
  const temJanela = o.negocios5d != null && o.diasJanela != null && o.diasJanela > 0;
  if (!temJanela && o.negocios == null) return null;

  const dias = temJanela ? (o.diasJanela as number) : 1;
  const negociosDia = temJanela ? (o.negocios5d as number) / dias : (o.negocios as number);
  const volumeDia = temJanela ? (o.volume5d ?? 0) / dias : (o.volumeFin ?? 0);
  const diasComNegocio = temJanela ? (o.diasComNegocio ?? 0) : (o.negocios ?? 0) > 0 ? 1 : 0;

  const bid = o.bid != null && o.bid > 0 ? o.bid : null;
  const ask = o.ask != null && o.ask > 0 ? o.ask : null;
  const doisLados = bid != null && ask != null && ask >= bid;
  const spread = doisLados ? (ask - bid) / ((ask + bid) / 2) : null;
  const custoIdaVolta = doisLados ? (ask - bid) / ask : null;
  const umTick = doisLados && ask - bid <= 0.0101;
  const spreadOk = umTick || (spread != null && spread <= LIQ.altaSpread);

  let nivel: NivelLiquidez;
  if (diasComNegocio === 0 && negociosDia === 0) nivel = 'sem';
  else if (negociosDia >= LIQ.altaNegocios && volumeDia >= LIQ.altaVolume && (spreadOk || negociosDia >= LIQ.muitoAtiva)) nivel = 'alta';
  else if (negociosDia >= LIQ.mediaNegocios && volumeDia >= LIQ.mediaVolume) nivel = 'media';
  else nivel = 'baixa';

  return { nivel, negociosDia, volumeDia, diasComNegocio, diasJanela: dias, spread, custoIdaVolta, umTick };
}

export interface LiquidezAtivo {
  nivel: NivelLiquidez;
  series: number;
  porNivel: Record<NivelLiquidez, number>;
  volumeDia: number;
  negociosDia: number;
  spreadMediano: number | null;
  diasJanela: number;
}

/** Resumo do mercado de opções de uma ação (todas as séries e vencimentos). */
export function liquidezAtivo(opts: OptionData[]): LiquidezAtivo | null {
  const ls = opts.map(liquidezSerie).filter((l): l is LiquidezSerie => l != null);
  if (ls.length === 0) return null;
  const porNivel: Record<NivelLiquidez, number> = { alta: 0, media: 0, baixa: 0, sem: 0 };
  ls.forEach((l) => { porNivel[l.nivel] += 1; });
  const volumeDia = ls.reduce((a, l) => a + l.volumeDia, 0);
  const negociosDia = ls.reduce((a, l) => a + l.negociosDia, 0);
  // Spread mediano só das séries líquidas: as séries paradas têm livro vazio no fechamento e distorcem
  const liquidas = ls.filter((l) => (l.nivel === 'alta' || l.nivel === 'media') && l.spread != null);
  const spreads = liquidas.map((l) => l.spread as number).sort((a, b) => a - b);
  const spreadMediano = spreads.length ? spreads[Math.floor(spreads.length / 2)] : null;

  let nivel: NivelLiquidez;
  if (porNivel.alta >= 5 && volumeDia >= 500_000) nivel = 'alta';
  else if (porNivel.alta + porNivel.media >= 2 && volumeDia >= 50_000) nivel = 'media';
  else if (negociosDia > 0) nivel = 'baixa';
  else nivel = 'sem';

  return { nivel, series: ls.length, porNivel, volumeDia, negociosDia, spreadMediano, diasJanela: Math.max(...ls.map((l) => l.diasJanela)) };
}

/** R$ compacto: 1.234 → "R$ 1,2 mil"; 2.500.000 → "R$ 2,5 mi". */
export function brlCompacto(v: number): string {
  if (v >= 1e6) return `R$ ${(v / 1e6).toFixed(1).replace('.', ',')} mi`;
  if (v >= 1e3) return `R$ ${(v / 1e3).toFixed(1).replace('.', ',')} mil`;
  return `R$ ${v.toFixed(0)}`;
}
