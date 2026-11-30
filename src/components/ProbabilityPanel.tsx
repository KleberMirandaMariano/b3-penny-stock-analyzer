import React, { useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { AlertTriangle, ChevronDown, Info, Moon, X } from 'lucide-react';
import {
  CartesianGrid,
  ComposedChart,
  Line,
  LineChart,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { cn, fmtBRL, fmtData, fmtNum, fmtPct as fmtPctPp, fmtProb } from '../utils';
import { COR, TOOLTIP_STYLE } from '../tokens';
import { fmtBrl, fmtPct, lerSinal, percentil, NEUTRO } from '../prob';
import { getProbDetalhe, HORIZONTES, type HorizonteKey, type ProbDetalhe } from '../services/probService';

interface Props {
  ticker: string;
  empresa?: string;
  onClose: () => void;
}

// Sinal é saída do modelo: cor "modelo"; alta/baixa ficam só para variações de preço
const SINAL_STYLE = {
  alta: 'bg-modelo-claro text-modelo border-modelo/30',
  baixa: 'bg-modelo-claro text-modelo border-modelo/30',
  neutro: 'bg-fundo text-tinta-2 border-linha',
} as const;

const dataBr = (iso?: string) => fmtData(iso);

/**
 * Painel lateral com a probabilidade de alta em 1, 3 e 6 meses.
 * Os números vêm do cálculo diário feito após o fechamento do pregão.
 */
export function ProbabilityPanel({ ticker, empresa, onClose }: Props) {
  const [data, setData] = useState<ProbDetalhe | null>(null);
  const [loading, setLoading] = useState(true);
  const [hk, setHk] = useState<HorizonteKey>('3m');
  const [todas, setTodas] = useState(false);
  const [metodo, setMetodo] = useState(false);

  useEffect(() => {
    let vivo = true;
    setLoading(true);
    getProbDetalhe(ticker).then((d) => {
      if (vivo) { setData(d); setLoading(false); }
    });
    return () => { vivo = false; };
  }, [ticker]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const meta = data?.horizontes?.[hk];
  const h = data?.ativo?.horizontes?.[hk];
  const val = meta?.validacao;
  const neutro = data?.neutro ?? NEUTRO;
  const sinal = h ? lerSinal(h.p, val, neutro) : null;
  const pct = h ? percentil(h.ranking.posicao, h.ranking.total) : null;

  const historico = useMemo(() => {
    if (!h || !data?.historicoDatas) return [];
    return data.historicoDatas.map((d, i) => ({
      data: d.slice(8, 10) + '/' + d.slice(5, 7),
      p: h.historico[i] != null ? Math.round((h.historico[i] as number) * 1000) / 10 : null,
    }));
  }, [h, data?.historicoDatas]);

  const contribs = h ? (todas ? h.contribs : h.contribs.slice(0, 6)) : [];
  const maxPp = h ? Math.max(1, ...h.contribs.map((c) => Math.abs(c.pp))) : 1;

  return (
    <>
      <div className="fixed inset-0 z-40 bg-tinta/30 backdrop-blur-[2px]" onClick={onClose} />
      <motion.aside
        role="dialog"
        aria-modal="true"
        aria-label={`Probabilidade de alta de ${ticker}`}
        initial={{ x: '100%' }}
        animate={{ x: 0 }}
        exit={{ x: '100%' }}
        transition={{ type: 'spring', damping: 28, stiffness: 220 }}
        className="fixed top-0 right-0 z-50 w-full max-w-2xl h-full bg-fundo shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Cabeçalho */}
        <div className="bg-white border-b border-linha px-5 py-4 flex items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="text-xs font-medium text-tinta-2">Probabilidade de alta · médio e longo prazo</p>
            <div className="flex items-baseline gap-2 mt-0.5">
              <span className="font-mono font-semibold text-lg">{ticker}</span>
              {data?.ativo && <span className="text-sm text-tinta-2">{fmtBrl(data.ativo.preco)}</span>}
            </div>
            {empresa && <p className="text-xs text-tinta-2 truncate">{empresa}</p>}
          </div>
          <button
            onClick={onClose}
            aria-label="Fechar"
            className="p-1.5 rounded-lg hover:bg-fundo transition-colors text-tinta-2 hover:text-tinta"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 md:p-5 space-y-4">
          {loading && (
            <div className="bg-white rounded-lg border border-linha p-8 text-center">
              <div className="w-6 h-6 border-2 border-tinta border-t-transparent rounded-full animate-spin mx-auto" />
              <p className="text-xs text-tinta-2 mt-3">Carregando probabilidades...</p>
            </div>
          )}

          {!loading && (!data?.disponivel || !data.ativo) && (
            <div className="bg-white rounded-lg border border-linha p-5 flex gap-3">
              <AlertTriangle className="w-5 h-5 text-tinta-2 shrink-0" />
              <div className="text-sm text-tinta">
                <p className="font-semibold text-tinta">Sem probabilidade para {ticker}</p>
                <p className="mt-1">{data?.motivo ?? 'Dados indisponíveis.'}</p>
              </div>
            </div>
          )}

          {!loading && data?.disponivel && data.ativo && h && meta && sinal && (
            <>
              {/* Atualização */}
              <div className="flex items-center gap-2 text-xs text-tinta-2">
                <Moon className="w-3.5 h-3.5" />
                <span>
                  Fechamento de {dataBr(data.dataReferencia)} · recalculado {data.proximaAtualizacao ?? 'após o pregão'}
                </span>
              </div>

              {/* Card principal */}
              <section className="bg-white rounded-lg border border-linha p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="font-semibold">Chance de estar acima do preço atual</h3>
                    <p className="text-xs text-tinta-2">Retorno total (inclui proventos) daqui a {meta.pregoes} pregões</p>
                  </div>
                  <div role="tablist" aria-label="Prazo" className="inline-flex bg-fundo rounded-full p-1 gap-0.5">
                    {HORIZONTES.filter((k) => data.ativo?.horizontes?.[k]).map((k) => (
                      <button
                        key={k}
                        role="tab"
                        aria-selected={k === hk}
                        onClick={() => setHk(k)}
                        className={cn(
                          'px-3 py-1.5 rounded-full text-xs font-semibold transition-colors',
                          k === hk ? 'bg-white text-tinta' : 'text-tinta-2 hover:text-tinta'
                        )}
                      >
                        {data.horizontes?.[k]?.rotulo ?? k}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap items-end gap-6 mt-5">
                  <div>
                    <p className="text-xs font-medium text-tinta-2">P(alta)</p>
                    <p className="font-bold text-xl tracking-tight leading-none mt-1">
                      {Math.round(h.p * 100)}<span className="text-lg">%</span>
                    </p>
                  </div>
                  <div>
                    <p className="text-xs font-medium text-tinta-2">P(baixa)</p>
                    <p className="font-bold text-xl tracking-tight leading-none mt-1 text-tinta-2">
                      {100 - Math.round(h.p * 100)}<span className="text-lg">%</span>
                    </p>
                  </div>
                  <div className="space-y-1.5">
                    <span className={cn('inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-full border', SINAL_STYLE[sinal.tipo])}>
                      {sinal.tipo === 'alta' ? '▲' : sinal.tipo === 'baixa' ? '▼' : '●'} {sinal.rotulo}
                    </span>
                    {h.ic && (
                      <p className="text-xs text-tinta-2">
                        Intervalo de 80%: <span className="">{fmtPct(h.ic[0])} – {fmtPct(h.ic[1])}</span>
                      </p>
                    )}
                  </div>
                </div>

                {/* Termômetro */}
                <div className="mt-5" aria-hidden="true">
                  <div className="relative h-3 rounded-full bg-modelo-claro overflow-hidden">
                    <div className="absolute inset-y-0 left-0 bg-modelo" style={{ width: `${h.p * 100}%` }} />
                    <div
                      className="absolute inset-y-0 bg-[repeating-linear-gradient(135deg,transparent_0_4px,rgba(28,38,51,0.18)_4px_6px)]"
                      style={{ left: `${neutro[0] * 100}%`, width: `${(neutro[1] - neutro[0]) * 100}%` }}
                    />
                    {h.ic && (
                      <div
                        className="absolute top-1/2 -translate-y-1/2 h-1 bg-tinta/60 rounded-full"
                        style={{ left: `${h.ic[0] * 100}%`, width: `${Math.max(0.5, (h.ic[1] - h.ic[0]) * 100)}%` }}
                      />
                    )}
                    <div className="absolute -inset-y-0.5 left-1/2 w-0.5 bg-tinta/50" />
                  </div>
                  <div className="flex justify-between text-xs text-tinta-2 mt-1">
                    <span>0% · baixa</span>
                    <span>zona neutra {Math.round(neutro[0] * 100)}–{Math.round(neutro[1] * 100)}%</span>
                    <span>alta · 100%</span>
                  </div>
                </div>

                {sinal.aviso && (
                  <div className="mt-4 flex gap-2 rounded-md bg-fundo border border-linha px-3 py-2 text-xs text-tinta">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-px" />
                    <span>{sinal.aviso}</span>
                  </div>
                )}
                {data.ativo.liquidezBaixa && (
                  <div className="mt-2 flex gap-2 rounded-md bg-fundo border border-linha px-3 py-2 text-xs text-tinta">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-px" />
                    <span>Liquidez baixa: o modelo foi treinado com ações que negociam mais de R$ 200 mil por dia.</span>
                  </div>
                )}

                {/* Números-chave */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-4">
                  <Kv label="Ranking" value={h.ranking.posicao ? `${h.ranking.posicao}º de ${h.ranking.total}` : '—'}
                      sub={pct != null ? `melhor que ${pct}% das ações` : undefined} />
                  <Kv label="Faixa provável (80%)" value={`${fmtBRL(h.faixa80[0])} a ${fmtBRL(h.faixa80[1])}`} />
                  <Kv label={`P(subir > ${Math.round((data.limite ?? 0.1) * 100)}%)`} value={fmtPct(h.pSobe10)}
                      sub={`P(cair > ${Math.round((data.limite ?? 0.1) * 100)}%): ${fmtPct(h.pCai10)}`} />
                  <Kv label="P(superar o CDI)" value={fmtPct(h.pCdi)} sub={`CDI no período: ${fmtPct(h.cdiPeriodo, 1)}`} />
                </div>
              </section>

              {/* Métricas que pesam */}
              <section className="bg-white rounded-lg border border-linha p-5">
                <h3 className="font-semibold">O que está pesando</h3>
                <p className="text-xs text-tinta-2">
                  Pontos percentuais a partir de {fmtPct(meta.base)}, a chance de uma ação típica neste prazo
                </p>
                <div className="mt-4 space-y-2.5">
                  {contribs.map((c) => {
                    const w = (Math.abs(c.pp) / maxPp) * 50;
                    return (
                      <div key={c.id} className="grid grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_48px] gap-3 items-center text-sm">
                        <div className="min-w-0">
                          <p className="leading-snug">{c.nome}</p>
                          <p className="text-xs text-tinta-2">{c.valor}</p>
                        </div>
                        <div className="relative h-2.5">
                          <div className="absolute left-1/2 -top-1 -bottom-1 w-px bg-tinta/10" />
                          <div
                            className={cn('absolute inset-y-0 rounded-sm', c.pp >= 0 ? 'bg-alta' : 'bg-baixa')}
                            style={c.pp >= 0 ? { left: '50%', width: `${w}%` } : { right: '50%', width: `${w}%` }}
                          />
                        </div>
                        <p className={cn('text-right text-xs', c.pp >= 0 ? 'text-alta' : 'text-baixa')}>
                          {fmtNum(c.pp, 1, true)}
                        </p>
                      </div>
                    );
                  })}
                </div>
                <div className="flex items-center justify-between border-t border-linha mt-3 pt-3 text-sm">
                  <button onClick={() => setTodas((v) => !v)} className="text-xs font-semibold text-tinta-2 hover:text-tinta">
                    {todas ? 'Mostrar as principais' : `Mostrar as ${h.contribs.length} métricas`}
                  </button>
                  <span className="font-semibold">
                    {fmtPct(meta.base)} {h.p >= meta.base ? '+' : '−'} {fmtNum(Math.abs((h.p - meta.base) * 100), 1)} = {fmtPct(h.p)}
                  </span>
                </div>
              </section>

              {/* Evolução */}
              <section className="bg-white rounded-lg border border-linha p-5">
                <h3 className="font-semibold">Como a probabilidade mudou</h3>
                <p className="text-xs text-tinta-2">Últimos {historico.length} pregões, um ponto por fechamento</p>
                <div className="h-[180px] mt-3 -ml-4">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={historico} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={COR.linha} />
                      <ReferenceArea y1={neutro[0] * 100} y2={neutro[1] * 100} {...({ fill: COR.fundo } as object)} />
                      <ReferenceLine y={50} stroke={COR.tinta2} strokeDasharray="4 4" />
                      <XAxis dataKey="data" tick={{ fontSize: 12, fill: COR.tinta2 }} axisLine={false} tickLine={false} interval="preserveStartEnd" minTickGap={24} />
                      <YAxis tick={{ fontSize: 12, fill: COR.tinta2 }} axisLine={false} tickLine={false} unit="%" width={44}
                             domain={[(min: number) => Math.min(40, Math.floor(min / 5) * 5), (max: number) => Math.max(60, Math.ceil(max / 5) * 5)]} />
                      <Tooltip formatter={(v: any) => [fmtPctPp(Number(v), 1), 'P(alta)']}
                               contentStyle={TOOLTIP_STYLE} />
                      <Line type="monotone" dataKey="p" stroke={COR.modelo} strokeWidth={2} dot={false} connectNulls />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </section>

              {/* Validação */}
              {val?.disponivel && (
                <section className="bg-white rounded-lg border border-linha p-5">
                  <h3 className="font-semibold">Histórico de acerto do modelo</h3>
                  <p className="text-xs text-tinta-2">
                    Teste fora da amostra, ano a ano ({val.periodo}), prazo de {meta.rotulo}
                  </p>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-4">
                    <Kv label="Melhor que a taxa-base" value={fmtPct(val.skill, 1)} sub={`Brier ${fmtNum(val.brier, 4)}`} />
                    <Kv label="Ordenação (AUC)" value={fmtNum(val.aucRanking)} sub="acaso = 0,50" />
                    <Kv label="Acerto quando alta" value={fmtPct(val.acertoAlta)} sub={`${val.nAlta ?? 0} sinais ≥ 55%`} />
                    <Kv label="Acerto quando baixa" value={fmtPct(val.acertoBaixa)} sub={`${val.nBaixa ?? 0} sinais ≤ 45%`} />
                  </div>

                  {val.bins && val.bins.length > 1 && (
                    <div className="h-[200px] mt-4 -ml-4">
                      <ResponsiveContainer width="100%" height="100%">
                        <ComposedChart margin={{ top: 8, right: 12, left: 0, bottom: 8 }}>
                          <CartesianGrid strokeDasharray="3 3" stroke={COR.linha} />
                          <XAxis type="number" dataKey="prev" domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} unit="%" tick={{ fontSize: 12, fill: COR.tinta2 }}
                                 axisLine={false} tickLine={false} />
                          <YAxis type="number" dataKey="obs" domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} unit="%" tick={{ fontSize: 12, fill: COR.tinta2 }}
                                 axisLine={false} tickLine={false} width={44} />
                          <ReferenceLine segment={[{ x: 0, y: 0 }, { x: 100, y: 100 }]} stroke={COR.tinta2} strokeDasharray="4 4" />
                          <Tooltip
                            formatter={(v: any, name: any) => [fmtPctPp(Number(v), 1), name === 'prev' ? 'Previsto' : 'Observado']}
                            contentStyle={TOOLTIP_STYLE}
                          />
                          <Scatter
                            data={val.bins.map((b) => ({ prev: Math.round(b.prev * 1000) / 10, obs: Math.round(b.obs * 1000) / 10, n: b.n }))}
                            fill={COR.modelo}
                            line={{ stroke: COR.modelo, strokeWidth: 1.5 }}
                          />
                        </ComposedChart>
                      </ResponsiveContainer>
                    </div>
                  )}
                  <p className="text-xs text-tinta-2 -mt-1">Previsto (horizontal) × o que aconteceu (vertical). Na diagonal tracejada, a probabilidade está correta.</p>

                  {val.porAno && val.porAno.length > 0 && (
                    <div className="overflow-x-auto mt-4">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="text-xs text-tinta-2">
                            <th className="text-left font-bold py-2 pr-3">Ano</th>
                            <th className="text-right font-bold py-2 px-3">Ações que subiram</th>
                            <th className="text-right font-bold py-2 px-3">Melhor que a base</th>
                            <th className="text-right font-bold py-2 pl-3">Ordenação</th>
                          </tr>
                        </thead>
                        <tbody>
                          {val.porAno.map((r) => (
                            <tr key={r.ano} className="border-t border-linha">
                              <td className="py-1.5 pr-3">{r.ano}</td>
                              <td className="text-right py-1.5 px-3">{fmtPct(r.taxaAlta)}</td>
                              <td className={cn('text-right py-1.5 px-3', (r.skill ?? 0) > 0 ? 'text-alta' : 'text-baixa')}>
                                {fmtProb(r.skill, 1, true)}
                              </td>
                              <td className={cn('text-right py-1.5 pl-3', (r.aucRanking ?? 0) > 0.5 ? 'text-alta' : 'text-baixa')}>
                                {fmtNum(r.aucRanking)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
              )}

              {/* Método */}
              <section className="bg-white rounded-lg border border-linha">
                <button
                  onClick={() => setMetodo((v) => !v)}
                  aria-expanded={metodo}
                  className="w-full flex items-center justify-between p-5 text-left"
                >
                  <span className="flex items-center gap-2 font-semibold"><Info className="w-4 h-4 text-tinta-2" />Como é calculado</span>
                  <ChevronDown className={cn('w-4 h-4 text-tinta-2 transition-transform', metodo && 'rotate-180')} />
                </button>
                {metodo && (
                  <ul className="px-5 pb-5 -mt-1 space-y-2 text-xs text-tinta list-disc pl-9">
                    <li>Preços diários ajustados por proventos e grupamentos (Yahoo Finance), 10 anos, de {data.universo?.treino ?? '—'} ações da B3 treinadas juntas.</li>
                    <li>12 métricas por ação: retornos de 1, 3 e 12 meses, médias de 200 dias, IFR, volatilidade, volume, liquidez, distância da máxima de 1 ano, força contra o IBOV e tendência do IBOV.</li>
                    <li>Regressão logística por prazo, validada ano a ano só com dados que já existiam na época, e calibrada nesses testes.</li>
                    <li>Faixa de preço e chances de ±10% e de superar o CDI ({fmtPct((data.selic ?? 0) / 100, 2)} a.a.) por aproximação lognormal com a volatilidade de 3 meses.</li>
                    <li>O modelo é melhor em <strong>ordenar</strong> as ações do que em prever a direção do mercado. A posição no ranking costuma ser a leitura mais estável.</li>
                    <li>Só entram ações listadas hoje. Empresas que saíram da bolsa ficam de fora, o que pode deixar o histórico otimista.</li>
                    <li>Recalculado uma vez por dia útil, depois do fechamento. Não é recomendação de investimento.</li>
                  </ul>
                )}
              </section>
            </>
          )}
        </div>
      </motion.aside>
    </>
  );
}

function Kv({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="bg-fundo rounded-md p-3 border border-linha min-w-0">
      <p className="text-xs font-medium text-tinta-2">{label}</p>
      <p className="font-bold text-sm mt-1 break-words">{value}</p>
      {sub && <p className="text-xs text-tinta-2 mt-0.5">{sub}</p>}
    </div>
  );
}

/** Célula da tabela: P(alta) em 3 meses com mini barra; abre o painel. */
export function ProbCell({ p, onOpen }: { p: number | null | undefined; onOpen: () => void }) {
  if (p == null) {
    return <span className="text-tinta-2 text-sm">—</span>;
  }
  const tipo = p >= NEUTRO[1] ? 'alta' : p <= NEUTRO[0] ? 'baixa' : 'neutro';
  return (
    <button
      onClick={(e) => { e.stopPropagation(); onOpen(); }}
      title="Ver probabilidade de alta em 1, 3 e 6 meses"
      className="group inline-flex items-center gap-2 rounded-full px-2 py-1 -mx-2 hover:bg-fundo transition-colors"
    >
      <span className="relative w-12 h-1.5 rounded-full bg-modelo-claro overflow-hidden">
        <span className="absolute inset-y-0 left-0 bg-modelo" style={{ width: `${p * 100}%` }} />
      </span>
      <span className={cn('text-sm', tipo === 'neutro' ? 'text-tinta-2' : 'text-tinta')}>
        {fmtProb(p)}
      </span>
    </button>
  );
}
