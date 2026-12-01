import { useMemo } from 'react';
import {
  usePlotArea, CartesianGrid, ReferenceArea, ReferenceLine, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis,
} from 'recharts';
import { COR } from '../tokens';
import { fmtBRL, fmtBRLCompacto, fmtCompacto, fmtProb, fmtVar } from '../utils';
import { NEUTRO } from '../prob';
import type { LinhaTriagem } from './TabelaTriagem';

/**
 * Corte de liquidez do quadrante "provável e negociável".
 * Escolha de interface, não do modelo: o prob_model.py treina com ações acima
 * de R$ 200 mil/dia; aqui pedimos folga para entrar e sair sem mover o preço.
 */
export const LIQUIDEZ_NEGOCIAVEL = 5_000_000;
/** P(alta) a partir da qual o modelo deixa a zona neutra. */
const P_PROVAVEL = NEUTRO[1];

interface Ponto {
  ticker: string;
  empresa: string;
  preco: number;
  liq: number;
  p: number;
  rank: number | null;
  varDia: number | null;
  noQuadrante: boolean;
}

interface Props {
  linhas: LinhaTriagem[];
  rankTotal: number;
  selecionado: string | null;
  onSelecionar: (ticker: string) => void;
  volumeEmReais: boolean;
  reserva: boolean;
  motivoSemProb?: string;
}

type Lado = 'dir' | 'esq' | 'cima' | 'baixo';
interface Caixa { x0: number; y0: number; x1: number; y1: number }
const cruza = (a: Caixa, b: Caixa) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

/**
 * Rótulos dos tickers com posicionamento guloso (direita, esquerda, acima,
 * abaixo), sem cobrir outros pontos nem rótulos. Quem não cabe fica sem
 * rótulo; o tooltip e a tabela continuam mostrando o ticker.
 */
function RotulosPontos({ pontos, dominioX, dominioY, selecionado }: {
  pontos: Ponto[]; dominioX: [number, number]; dominioY: [number, number]; selecionado: string | null;
}) {
  const area = usePlotArea();
  if (!area) return null;
  const lx0 = Math.log10(dominioX[0]);
  const lx1 = Math.log10(dominioX[1]);
  const px = (v: number) => area.x + ((Math.log10(v) - lx0) / (lx1 - lx0)) * area.width;
  const py = (p: number) => area.y + (1 - (p - dominioY[0]) / (dominioY[1] - dominioY[0])) * area.height;
  const pos = pontos.map((p) => ({ p, cx: px(p.liq), cy: py(p.p) }));
  const ocupado: Caixa[] = pos.map(({ cx, cy }) => ({ x0: cx - 7, y0: cy - 7, x1: cx + 7, y1: cy + 7 }));
  const ordem = [...pos].sort((a, b) =>
    Number(b.p.ticker === selecionado) - Number(a.p.ticker === selecionado) ||
    Number(b.p.noQuadrante) - Number(a.p.noQuadrante) || b.p.p - a.p.p);
  const W = 7.4; // largura média de um caractere Mono 12 px
  const out: { t: string; x: number; y: number; anchor: 'start' | 'end' | 'middle'; forte: boolean }[] = [];
  for (const { p, cx, cy } of ordem) {
    const w = p.ticker.length * W;
    const opcoes: Record<Lado, { caixa: Caixa; x: number; y: number; anchor: 'start' | 'end' | 'middle' }> = {
      dir: { caixa: { x0: cx + 9, y0: cy - 7, x1: cx + 11 + w, y1: cy + 7 }, x: cx + 10, y: cy + 4, anchor: 'start' },
      esq: { caixa: { x0: cx - 11 - w, y0: cy - 7, x1: cx - 9, y1: cy + 7 }, x: cx - 10, y: cy + 4, anchor: 'end' },
      cima: { caixa: { x0: cx - w / 2, y0: cy - 23, x1: cx + w / 2, y1: cy - 9 }, x: cx, y: cy - 12, anchor: 'middle' },
      baixo: { caixa: { x0: cx - w / 2, y0: cy + 9, x1: cx + w / 2, y1: cy + 23 }, x: cx, y: cy + 20, anchor: 'middle' },
    };
    const dentro = (c: Caixa) => c.x0 >= area.x && c.x1 <= area.x + area.width + 24 && c.y0 >= area.y - 8 && c.y1 <= area.y + area.height + 4;
    const proprio = (c: Caixa) => (o: Caixa) => cruza(c, o) && !(o.x0 === cx - 7 && o.y0 === cy - 7);
    const lado = (['dir', 'esq', 'cima', 'baixo'] as Lado[]).find((l) => {
      const c = opcoes[l].caixa;
      return dentro(c) && !ocupado.some(proprio(c));
    });
    if (!lado) continue;
    ocupado.push(opcoes[lado].caixa);
    out.push({ t: p.ticker, x: opcoes[lado].x, y: opcoes[lado].y, anchor: opcoes[lado].anchor, forte: p.ticker === selecionado || p.noQuadrante });
  }
  return (
    <g pointerEvents="none">
      {out.map((r) => (
        <text
          key={r.t} x={r.x} y={r.y} textAnchor={r.anchor} fontSize={12} fontWeight={r.forte ? 600 : 400}
          fill={r.forte ? COR.tinta : COR.tinta2}
          style={{ fontFamily: 'var(--font-mono)', fontVariationSettings: '"MONO" 1' }}
        >
          {r.t}
        </text>
      ))}
    </g>
  );
}

const potencia = (v: number, dir: 'baixo' | 'cima') =>
  10 ** (dir === 'baixo' ? Math.floor(Math.log10(v)) : Math.ceil(Math.log10(v)));

export function MatrizProbLiquidez({
  linhas, rankTotal, selecionado, onSelecionar, volumeEmReais, reserva, motivoSemProb,
}: Props) {
  const { pontos, fora, dominioX, ticksX, dominioY, ticksY } = useMemo(() => {
    const pontos: Ponto[] = [];
    const fora: { ticker: string; motivo: string }[] = [];
    for (const s of linhas) {
      if (s.pAlta3m == null) { fora.push({ ticker: s.ticker, motivo: 'sem P(alta)' }); continue; }
      if (!s.volume || s.volume <= 0) { fora.push({ ticker: s.ticker, motivo: 'sem volume' }); continue; }
      pontos.push({
        ticker: s.ticker, empresa: s.empresa, preco: s.preco, liq: s.volume, p: s.pAlta3m,
        rank: s.rank3m ?? null, varDia: s.varDia,
        noQuadrante: volumeEmReais && s.volume >= LIQUIDEZ_NEGOCIAVEL && s.pAlta3m >= P_PROVAVEL,
      });
    }
    const liqs = pontos.map((p) => p.liq);
    const min = liqs.length ? potencia(Math.min(...liqs), 'baixo') : 1e5;
    const max = liqs.length ? potencia(Math.max(...liqs), 'cima') : 1e9;
    const ticksX: number[] = [];
    for (let t = min; t <= max; t *= 10) ticksX.push(t);
    const ps = pontos.map((p) => p.p);
    // Faixa em múltiplos de 10 p.p. que contém os pontos e a zona neutra
    const yMin = Math.min(0.3, ...ps.map((p) => Math.floor(p * 10) / 10));
    const yMax = Math.max(0.7, ...ps.map((p) => Math.ceil(p * 10) / 10));
    const ticksY: number[] = [];
    for (let t = Math.round(yMin * 20); t <= Math.round(yMax * 20); t += 2) ticksY.push(t / 20);
    return { pontos, fora, dominioX: [min, max] as [number, number], ticksX, dominioY: [yMin, yMax] as [number, number], ticksY };
  }, [linhas, volumeEmReais]);

  const noQuadrante = pontos.filter((p) => p.noQuadrante).sort((a, b) => b.p - a.p);
  const fmtLiq = (v: number) => (volumeEmReais ? fmtBRLCompacto(v) : fmtCompacto(v));
  const corPonto = (v: number | null) =>
    reserva || v == null || v === 0 ? COR.tinta2 : v > 0 ? COR.alta : COR.baixa;

  const resumo = pontos.length
    ? `Matriz com ${pontos.length} ações. ${noQuadrante.length} no quadrante provável e negociável${noQuadrante.length ? `: ${noQuadrante.map((p) => p.ticker).join(', ')}` : ''}. A tabela de triagem abaixo traz os mesmos dados.`
    : 'Matriz vazia.';

  return (
    <section aria-labelledby="titulo-matriz" className="bg-superficie rounded-lg border border-linha p-5 flex flex-col">
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <div>
          <h2 id="titulo-matriz" className="font-semibold text-base">P(alta) em 3 meses × liquidez</h2>
          <p className="text-xs text-tinta-2 mt-0.5">
            Cada ponto é uma ação; a cor é a variação do dia. Clique num ponto para abrir a ação na tabela.
          </p>
        </div>
        {pontos.length > 0 && volumeEmReais && (
          <p className="text-xs text-tinta-2">
            <span className="inline-block w-2.5 h-2.5 align-[-1px] mr-1.5 rounded-sm bg-modelo-claro border border-modelo/40" aria-hidden="true" />
            Provável e negociável: P(alta) ≥ {fmtProb(P_PROVAVEL)} e liquidez ≥ {fmtBRLCompacto(LIQUIDEZ_NEGOCIAVEL)}/dia
          </p>
        )}
      </div>

      {pontos.length === 0 ? (
        <div className="flex-1 min-h-[16rem] grid place-items-center text-center px-6">
          <div className="max-w-sm space-y-1">
            <p className="text-sm font-medium text-tinta">Sem pontos para mostrar</p>
            <p className="text-sm text-tinta-2">
              {motivoSemProb
                ? `A matriz precisa da P(alta): ${motivoSemProb.replace(/\.$/, '')}.`
                : 'Nenhuma ação tem P(alta) e volume ao mesmo tempo.'}{' '}
              A tabela abaixo continua com preço e variações.
            </p>
          </div>
        </div>
      ) : (
        <>
          <p className="sr-only">{resumo}</p>
          <div className="h-[340px] mt-3 -ml-2" aria-hidden="true">
            <ResponsiveContainer width="100%" height="100%">
              <ScatterChart margin={{ top: 12, right: 28, bottom: 24, left: 4 }}>
                <CartesianGrid stroke={COR.linha} strokeDasharray="2 4" />
                {volumeEmReais && (
                  <ReferenceArea
                    x1={LIQUIDEZ_NEGOCIAVEL} x2={dominioX[1]} y1={P_PROVAVEL} y2={dominioY[1]}
                    // Translúcido: o Recharts desenha a área por cima dos rótulos (camada própria).
                    // fill/stroke chegam ao <rect>, mas não estão nos tipos do Recharts 3
                    {...({ fill: COR.modelo, fillOpacity: 0.07, stroke: COR.modelo, strokeOpacity: 0.35 } as object)}
                    ifOverflow="hidden"
                    label={{ value: 'Provável e negociável', position: 'insideTopRight', fill: COR.modelo, fontSize: 12, fontWeight: 500 }}
                  />
                )}
                <ReferenceLine y={0.5} stroke={COR.tinta2} strokeDasharray="4 4" strokeOpacity={0.6} />
                <XAxis
                  type="number" dataKey="liq" scale="log" domain={dominioX} ticks={ticksX} allowDataOverflow
                  tickFormatter={fmtLiq} tick={{ fontSize: 12, fill: COR.tinta2 }} axisLine={{ stroke: COR.linha }} tickLine={false}
                  label={{ value: volumeEmReais ? 'Liquidez (R$/dia, escala log)' : 'Volume (ações/dia, escala log)', position: 'insideBottom', offset: -14, fill: COR.tinta2, fontSize: 12 }}
                />
                <YAxis
                  type="number" dataKey="p" domain={dominioY} ticks={ticksY} allowDataOverflow
                  tickFormatter={(v: number) => fmtProb(v)} tick={{ fontSize: 12, fill: COR.tinta2 }}
                  axisLine={{ stroke: COR.linha }} tickLine={false} width={44}
                />
                <Tooltip
                  cursor={false}
                  isAnimationActive={false}
                  content={({ active, payload }) => {
                    const d = active && payload?.[0]?.payload as Ponto | undefined;
                    if (!d) return null;
                    return (
                      <div className="bg-superficie border border-linha rounded-md px-3 py-2 text-xs space-y-0.5">
                        <p><span className="font-mono font-semibold text-sm">{d.ticker}</span> <span className="text-tinta-2">{d.empresa}</span></p>
                        <p>P(alta) 3m <strong className="font-semibold">{fmtProb(d.p)}</strong>{d.rank ? <span className="text-modelo"> #{d.rank} de {rankTotal}</span> : null}</p>
                        <p>Liquidez {fmtLiq(d.liq)}/dia</p>
                        <p>{fmtBRL(d.preco)}, <span style={{ color: corPonto(d.varDia) }}>{fmtVar(d.varDia)}</span> no dia</p>
                      </div>
                    );
                  }}
                />
                <Scatter
                  data={pontos}
                  isAnimationActive={false}
                  onClick={(e: any) => e?.payload?.ticker && onSelecionar(e.payload.ticker)}
                  shape={(props: any) => {
                    const { cx, cy, payload } = props as { cx: number; cy: number; payload: Ponto };
                    if (cx == null || cy == null) return <g />;
                    const sel = payload.ticker === selecionado;
                    return (
                      <g style={{ cursor: 'pointer' }}>
                        {sel && <circle cx={cx} cy={cy} r={11} fill="none" stroke={COR.modelo} strokeWidth={2.5} />}
                        <circle cx={cx} cy={cy} r={6} fill={corPonto(payload.varDia)} stroke={COR.superficie} strokeWidth={1.5} />
                      </g>
                    );
                  }}
                />
                <RotulosPontos pontos={pontos} dominioX={dominioX} dominioY={dominioY} selecionado={selecionado} />
              </ScatterChart>
            </ResponsiveContainer>
          </div>
          {fora.length > 0 && (
            <p className="text-xs text-tinta-2 mt-1">
              Fora da matriz: {fora.map((f) => `${f.ticker} (${f.motivo})`).join(', ')}.
            </p>
          )}
        </>
      )}
    </section>
  );
}
