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
import { cn } from '../utils';
import { fmtBrl, fmtPct, lerSinal, percentil, NEUTRO } from '../prob';
import { getProbDetalhe, HORIZONTES, type HorizonteKey, type ProbDetalhe } from '../services/probService';

interface Props {
  ticker: string;
  empresa?: string;
  onClose: () => void;
}

const SINAL_STYLE = {
  alta: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  baixa: 'bg-rose-50 text-rose-700 border-rose-200',
  neutro: 'bg-[#F5F5F4] text-[#141414]/60 border-[#141414]/10',
} as const;

const dataBr = (iso?: string) =>
  iso ? new Date(`${iso.slice(0, 10)}T12:00:00Z`).toLocaleDateString('pt-BR', { timeZone: 'UTC' }) : '—';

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
      <div className="fixed inset-0 z-40 bg-black/20 backdrop-blur-[2px]" onClick={onClose} />
      <motion.aside
        role="dialog"
        aria-modal="true"
        aria-label={`Probabilidade de alta de ${ticker}`}
        initial={{ x: '100%' }}
        animate={{ x: 0 }}
        exit={{ x: '100%' }}
        transition={{ type: 'spring', damping: 28, stiffness: 220 }}
        className="fixed top-0 right-0 z-50 w-full max-w-2xl h-full bg-[#F5F5F4] shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Cabeçalho */}
        <div className="bg-white border-b border-[#141414]/5 px-5 py-4 flex items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="text-[10px] uppercase font-bold tracking-widest text-[#141414]/40">Probabilidade de alta · médio e longo prazo</p>
            <div className="flex items-baseline gap-2 mt-0.5">
              <span className="font-mono font-bold text-xl">{ticker}</span>
              {data?.ativo && <span className="font-mono text-sm text-[#141414]/60">{fmtBrl(data.ativo.preco)}</span>}
            </div>
            {empresa && <p className="text-xs text-[#141414]/50 truncate">{empresa}</p>}
          </div>
          <button
            onClick={onClose}
            aria-label="Fechar"
            className="p-1.5 rounded-lg hover:bg-[#F5F5F4] transition-colors text-[#141414]/40 hover:text-[#141414]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 md:p-5 space-y-4">
          {loading && (
            <div className="bg-white rounded-2xl border border-[#141414]/5 p-8 text-center">
              <div className="w-6 h-6 border-2 border-[#141414] border-t-transparent rounded-full animate-spin mx-auto" />
              <p className="text-xs text-[#141414]/50 mt-3">Carregando probabilidades...</p>
            </div>
          )}

          {!loading && (!data?.disponivel || !data.ativo) && (
            <div className="bg-white rounded-2xl border border-amber-200 p-5 flex gap-3">
              <AlertTriangle className="w-5 h-5 text-amber-500 shrink-0" />
              <div className="text-sm text-[#141414]/70">
                <p className="font-semibold text-[#141414]">Sem probabilidade para {ticker}</p>
                <p className="mt-1">{data?.motivo ?? 'Dados indisponíveis.'}</p>
              </div>
            </div>
          )}

          {!loading && data?.disponivel && data.ativo && h && meta && sinal && (
            <>
              {/* Atualização */}
              <div className="flex items-center gap-2 text-[11px] text-[#141414]/50">
                <Moon className="w-3.5 h-3.5" />
                <span>
                  Fechamento de {dataBr(data.dataReferencia)} · recalculado {data.proximaAtualizacao ?? 'após o pregão'}
                </span>
              </div>

              {/* Card principal */}
              <section className="bg-white rounded-2xl border border-[#141414]/5 shadow-sm p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="font-semibold">Chance de estar acima do preço atual</h3>
                    <p className="text-xs text-[#141414]/40">Retorno total (inclui proventos) daqui a {meta.pregoes} pregões</p>
                  </div>
                  <div role="tablist" aria-label="Prazo" className="inline-flex bg-[#F5F5F4] rounded-full p-1 gap-0.5">
                    {HORIZONTES.filter((k) => data.ativo?.horizontes?.[k]).map((k) => (
                      <button
                        key={k}
                        role="tab"
                        aria-selected={k === hk}
                        onClick={() => setHk(k)}
                        className={cn(
                          'px-3 py-1.5 rounded-full text-xs font-semibold transition-colors',
                          k === hk ? 'bg-white text-[#141414] shadow-sm' : 'text-[#141414]/50 hover:text-[#141414]'
                        )}
                      >
                        {data.horizontes?.[k]?.rotulo ?? k}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap items-end gap-6 mt-5">
                  <div>
                    <p className="text-[10px] uppercase font-bold tracking-widest text-[#141414]/40">P(alta)</p>
                    <p className="font-bold text-5xl tracking-tight leading-none mt-1">
                      {Math.round(h.p * 100)}<span className="text-xl">%</span>
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] uppercase font-bold tracking-widest text-[#141414]/40">P(baixa)</p>
                    <p className="font-bold text-5xl tracking-tight leading-none mt-1 text-[#141414]/30">
                      {100 - Math.round(h.p * 100)}<span className="text-xl">%</span>
                    </p>
                  </div>
                  <div className="space-y-1.5">
                    <span className={cn('inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-full border', SINAL_STYLE[sinal.tipo])}>
                      {sinal.tipo === 'alta' ? '▲' : sinal.tipo === 'baixa' ? '▼' : '●'} {sinal.rotulo}
                    </span>
                    {h.ic && (
                      <p className="text-[11px] text-[#141414]/50">
                        Intervalo de 80%: <span className="font-mono">{fmtPct(h.ic[0])} – {fmtPct(h.ic[1])}</span>
                      </p>
                    )}
                  </div>
                </div>

                {/* Termômetro */}
                <div className="mt-5" aria-hidden="true">
                  <div className="relative h-3 rounded-full bg-rose-100 overflow-hidden">
                    <div className="absolute inset-y-0 left-0 bg-emerald-600 transition-all duration-500" style={{ width: `${h.p * 100}%` }} />
                    <div
                      className="absolute inset-y-0 bg-[repeating-linear-gradient(135deg,transparent_0_4px,rgba(20,20,20,0.15)_4px_6px)]"
                      style={{ left: `${neutro[0] * 100}%`, width: `${(neutro[1] - neutro[0]) * 100}%` }}
                    />
                    {h.ic && (
                      <div
                        className="absolute top-1/2 -translate-y-1/2 h-1 bg-[#141414]/60 rounded-full"
                        style={{ left: `${h.ic[0] * 100}%`, width: `${Math.max(0.5, (h.ic[1] - h.ic[0]) * 100)}%` }}
                      />
                    )}
                    <div className="absolute -inset-y-0.5 left-1/2 w-0.5 bg-[#141414]/50" />
                  </div>
                  <div className="flex justify-between text-[10px] text-[#141414]/40 mt-1">
                    <span>0% · baixa</span>
                    <span>zona neutra {Math.round(neutro[0] * 100)}–{Math.round(neutro[1] * 100)}%</span>
                    <span>alta · 100%</span>
                  </div>
                </div>

                {sinal.aviso && (
                  <div className="mt-4 flex gap-2 rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-800">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-px" />
                    <span>{sinal.aviso}</span>
                  </div>
                )}
                {data.ativo.liquidezBaixa && (
                  <div className="mt-2 flex gap-2 rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-800">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-px" />
                    <span>Liquidez baixa: o modelo foi treinado com ações que negociam mais de R$ 200 mil por dia.</span>
                  </div>
                )}

                {/* Números-chave */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-4">
                  <Kv label="Ranking" value={h.ranking.posicao ? `${h.ranking.posicao}º de ${h.ranking.total}` : '—'}
                      sub={pct != null ? `melhor que ${pct}% das ações` : undefined} />
                  <Kv label="Faixa provável (80%)" value={`${fmtBrl(h.faixa80[0])} – ${h.faixa80[1].toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`} />
                  <Kv label={`P(subir > ${Math.round((data.limite ?? 0.1) * 100)}%)`} value={fmtPct(h.pSobe10)}
                      sub={`P(cair > ${Math.round((data.limite ?? 0.1) * 100)}%): ${fmtPct(h.pCai10)}`} />
                  <Kv label="P(superar o CDI)" value={fmtPct(h.pCdi)} sub={`CDI no período: ${fmtPct(h.cdiPeriodo, 1)}`} />
                </div>
              </section>

              {/* Métricas que pesam */}
              <section className="bg-white rounded-2xl border border-[#141414]/5 shadow-sm p-5">
                <h3 className="font-semibold">O que está pesando</h3>
                <p className="text-xs text-[#141414]/40">
                  Pontos percentuais a partir de {fmtPct(meta.base)}, a chance de uma ação típica neste prazo
                </p>
                <div className="mt-4 space-y-2.5">
                  {contribs.map((c) => {
                    const w = (Math.abs(c.pp) / maxPp) * 50;
                    return (
                      <div key={c.id} className="grid grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_48px] gap-3 items-center text-sm">
                        <div className="min-w-0">
                          <p className="leading-snug">{c.nome}</p>
                          <p className="text-[11px] text-[#141414]/40 font-mono">{c.valor}</p>
                        </div>
                        <div className="relative h-2.5">
                          <div className="absolute left-1/2 -top-1 -bottom-1 w-px bg-[#141414]/10" />
                          <div
                            className={cn('absolute inset-y-0 rounded-sm', c.pp >= 0 ? 'bg-emerald-600' : 'bg-rose-600')}
                            style={c.pp >= 0 ? { left: '50%', width: `${w}%` } : { right: '50%', width: `${w}%` }}
                          />
                        </div>
                        <p className={cn('text-right font-mono text-xs', c.pp >= 0 ? 'text-emerald-700' : 'text-rose-700')}>
                          {c.pp >= 0 ? '+' : '−'}{Math.abs(c.pp).toFixed(1).replace('.', ',')}
                        </p>
                      </div>
                    );
                  })}
                </div>
                <div className="flex items-center justify-between border-t border-[#141414]/5 mt-3 pt-3 text-sm">
                  <button onClick={() => setTodas((v) => !v)} className="text-xs font-semibold text-[#141414]/50 hover:text-[#141414]">
                    {todas ? 'Mostrar as principais' : `Mostrar as ${h.contribs.length} métricas`}
                  </button>
                  <span className="font-semibold">
                    {fmtPct(meta.base)} {h.p >= meta.base ? '+' : '−'} {Math.abs((h.p - meta.base) * 100).toFixed(1).replace('.', ',')} = {fmtPct(h.p)}
                  </span>
                </div>
              </section>

              {/* Evolução */}
              <section className="bg-white rounded-2xl border border-[#141414]/5 shadow-sm p-5">
                <h3 className="font-semibold">Como a probabilidade mudou</h3>
                <p className="text-xs text-[#141414]/40">Últimos {historico.length} pregões, um ponto por fechamento</p>
                <div className="h-[180px] mt-3 -ml-4">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={historico} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#14141410" />
                      <ReferenceArea y1={neutro[0] * 100} y2={neutro[1] * 100} {...({ fill: '#14141408' } as object)} />
                      <ReferenceLine y={50} stroke="#14141455" strokeDasharray="4 4" />
                      <XAxis dataKey="data" tick={{ fontSize: 10 }} axisLine={false} tickLine={false} interval="preserveStartEnd" minTickGap={24} />
                      <YAxis tick={{ fontSize: 10 }} axisLine={false} tickLine={false} unit="%" width={44}
                             domain={[(min: number) => Math.min(40, Math.floor(min / 5) * 5), (max: number) => Math.max(60, Math.ceil(max / 5) * 5)]} />
                      <Tooltip formatter={(v: any) => [`${String(v).replace('.', ',')}%`, 'P(alta)']}
                               contentStyle={{ borderRadius: 12, border: 'none', boxShadow: '0 10px 15px -3px rgb(0 0 0 / 0.1)', fontSize: 12 }} />
                      <Line type="monotone" dataKey="p" stroke="#047857" strokeWidth={2} dot={false} connectNulls />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </section>

              {/* Validação */}
              {val?.disponivel && (
                <section className="bg-white rounded-2xl border border-[#141414]/5 shadow-sm p-5">
                  <h3 className="font-semibold">Histórico de acerto do modelo</h3>
                  <p className="text-xs text-[#141414]/40">
                    Teste fora da amostra, ano a ano ({val.periodo}), prazo de {meta.rotulo}
                  </p>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-4">
                    <Kv label="Melhor que a taxa-base" value={fmtPct(val.skill, 1)} sub={`Brier ${val.brier?.toFixed(4).replace('.', ',')}`} />
                    <Kv label="Ordenação (AUC)" value={val.aucRanking?.toFixed(2).replace('.', ',') ?? '—'} sub="acaso = 0,50" />
                    <Kv label="Acerto quando alta" value={fmtPct(val.acertoAlta)} sub={`${val.nAlta ?? 0} sinais ≥ 55%`} />
                    <Kv label="Acerto quando baixa" value={fmtPct(val.acertoBaixa)} sub={`${val.nBaixa ?? 0} sinais ≤ 45%`} />
                  </div>

                  {val.bins && val.bins.length > 1 && (
                    <div className="h-[200px] mt-4 -ml-4">
                      <ResponsiveContainer width="100%" height="100%">
                        <ComposedChart margin={{ top: 8, right: 12, left: 0, bottom: 8 }}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#14141410" />
                          <XAxis type="number" dataKey="prev" domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} unit="%" tick={{ fontSize: 10 }}
                                 axisLine={false} tickLine={false} />
                          <YAxis type="number" dataKey="obs" domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} unit="%" tick={{ fontSize: 10 }}
                                 axisLine={false} tickLine={false} width={44} />
                          <ReferenceLine segment={[{ x: 0, y: 0 }, { x: 100, y: 100 }]} stroke="#14141455" strokeDasharray="4 4" />
                          <Tooltip
                            formatter={(v: any, name: any) => [`${String(v).replace('.', ',')}%`, name === 'prev' ? 'Previsto' : 'Observado']}
                            contentStyle={{ borderRadius: 12, border: 'none', boxShadow: '0 10px 15px -3px rgb(0 0 0 / 0.1)', fontSize: 12 }}
                          />
                          <Scatter
                            data={val.bins.map((b) => ({ prev: Math.round(b.prev * 1000) / 10, obs: Math.round(b.obs * 1000) / 10, n: b.n }))}
                            fill="#047857"
                            line={{ stroke: '#047857', strokeWidth: 1.5 }}
                          />
                        </ComposedChart>
                      </ResponsiveContainer>
                    </div>
                  )}
                  <p className="text-[11px] text-[#141414]/40 -mt-1">Previsto (horizontal) × o que aconteceu (vertical). Na diagonal tracejada, a probabilidade está correta.</p>

                  {val.porAno && val.porAno.length > 0 && (
                    <div className="overflow-x-auto mt-4">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="text-[10px] uppercase tracking-widest text-[#141414]/40">
                            <th className="text-left font-bold py-2 pr-3">Ano</th>
                            <th className="text-right font-bold py-2 px-3">Ações que subiram</th>
                            <th className="text-right font-bold py-2 px-3">Melhor que a base</th>
                            <th className="text-right font-bold py-2 pl-3">Ordenação</th>
                          </tr>
                        </thead>
                        <tbody>
                          {val.porAno.map((r) => (
                            <tr key={r.ano} className="border-t border-[#141414]/5 font-mono">
                              <td className="py-1.5 pr-3">{r.ano}</td>
                              <td className="text-right py-1.5 px-3">{fmtPct(r.taxaAlta)}</td>
                              <td className={cn('text-right py-1.5 px-3', (r.skill ?? 0) > 0 ? 'text-emerald-700' : 'text-rose-700')}>
                                {r.skill != null ? `${r.skill > 0 ? '+' : '−'}${Math.abs(r.skill * 100).toFixed(1).replace('.', ',')}%` : '—'}
                              </td>
                              <td className={cn('text-right py-1.5 pl-3', (r.aucRanking ?? 0) > 0.5 ? 'text-emerald-700' : 'text-rose-700')}>
                                {r.aucRanking?.toFixed(2).replace('.', ',') ?? '—'}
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
              <section className="bg-white rounded-2xl border border-[#141414]/5 shadow-sm">
                <button
                  onClick={() => setMetodo((v) => !v)}
                  aria-expanded={metodo}
                  className="w-full flex items-center justify-between p-5 text-left"
                >
                  <span className="flex items-center gap-2 font-semibold"><Info className="w-4 h-4 text-[#141414]/40" />Como é calculado</span>
                  <ChevronDown className={cn('w-4 h-4 text-[#141414]/40 transition-transform', metodo && 'rotate-180')} />
                </button>
                {metodo && (
                  <ul className="px-5 pb-5 -mt-1 space-y-2 text-xs text-[#141414]/70 list-disc pl-9">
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
    <div className="bg-[#FBFBFA] rounded-xl p-3 border border-[#141414]/5 min-w-0">
      <p className="text-[9px] uppercase font-bold tracking-widest text-[#141414]/40">{label}</p>
      <p className="font-mono font-bold text-sm mt-1 break-words">{value}</p>
      {sub && <p className="text-[10px] text-[#141414]/40 mt-0.5">{sub}</p>}
    </div>
  );
}

/** Célula da tabela: P(alta) em 3 meses com mini barra; abre o painel. */
export function ProbCell({ p, onOpen }: { p: number | null | undefined; onOpen: () => void }) {
  if (p == null) {
    return <span className="text-[#141414]/30 font-mono text-sm">—</span>;
  }
  const tipo = p >= NEUTRO[1] ? 'alta' : p <= NEUTRO[0] ? 'baixa' : 'neutro';
  return (
    <button
      onClick={(e) => { e.stopPropagation(); onOpen(); }}
      title="Ver probabilidade de alta em 1, 3 e 6 meses"
      className="group inline-flex items-center gap-2 rounded-full px-2 py-1 -mx-2 hover:bg-[#F5F5F4] transition-colors"
    >
      <span className="relative w-12 h-1.5 rounded-full bg-rose-100 overflow-hidden">
        <span className="absolute inset-y-0 left-0 bg-emerald-600" style={{ width: `${p * 100}%` }} />
      </span>
      <span className={cn('font-mono text-sm',
        tipo === 'alta' ? 'text-emerald-700' : tipo === 'baixa' ? 'text-rose-700' : 'text-[#141414]/60')}>
        {Math.round(p * 100)}%
      </span>
    </button>
  );
}
