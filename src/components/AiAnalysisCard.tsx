import React from 'react';
import { CheckCircle2, AlertTriangle, Eye, Star } from 'lucide-react';
import { cn, fmtBRL, fmtNum, fmtProb } from '../utils';
import type { AnalyzeResult, ChainRow } from '../services/stockService';

// Cores e rótulos por veredito
const VEREDITO_STYLE: Record<string, { bg: string; text: string; ring: string; label: string }> = {
  // Veredito é saída do modelo: mesma cor para todos; o rótulo diferencia
  COMPRAR: { bg: 'bg-modelo', text: 'text-modelo', ring: 'border-modelo/30 bg-modelo-claro', label: 'Comprar' },
  VENDER: { bg: 'bg-modelo', text: 'text-modelo', ring: 'border-modelo/30 bg-modelo-claro', label: 'Vender' },
  EVITAR: { bg: 'bg-modelo', text: 'text-modelo', ring: 'border-modelo/30 bg-modelo-claro', label: 'Evitar' },
  AGUARDAR: { bg: 'bg-modelo', text: 'text-modelo', ring: 'border-modelo/30 bg-modelo-claro', label: 'Aguardar' },
};

const CONFIANCA_NIVEL = { BAIXA: 1, MEDIA: 2, ALTA: 3 } as const;
const CONFIANCA_LABEL = { BAIXA: 'baixa', MEDIA: 'média', ALTA: 'alta' } as const;

const brl = (v: number | null | undefined) => fmtBRL(v);
const pct = (v: number | null | undefined, dec = 0) => fmtProb(v, dec);

interface Props {
  result: AnalyzeResult;
  chain: ChainRow[];
  stockTicker: string;
  stockPrice: number;
  daysToExpiry: number | null;
}

/** Card visual da análise IA: veredito, números-chave, strikes e listas curtas. */
export function AiAnalysisCard({ result, chain, stockTicker, stockPrice, daysToExpiry }: Props) {
  const a = result.estruturada;

  // Modelo antigo / resposta fora do formato: mostra o texto simples
  if (!a) {
    return <p className="text-xs text-tinta leading-relaxed whitespace-pre-wrap">{result.analise}</p>;
  }

  const style = VEREDITO_STYLE[a.veredito] ?? VEREDITO_STYLE.AGUARDAR;
  const focus = chain.find((r) => r.focus) ?? chain[0];

  // Prêmio x valor justo (Black-Scholes): usa o Ask; sem Ask, o último negócio
  const premio = focus?.ask ?? focus?.ultimo ?? null;
  const premioFonte = focus?.ask != null ? 'Ask' : 'Último';
  const desvio = premio != null && focus?.bsTeorico ? premio / focus.bsTeorico - 1 : null;
  const precoLabel = desvio == null
    ? 'sem referência'
    : Math.abs(desvio) < 0.05 ? 'no preço justo' : desvio > 0 ? `${pct(desvio)} caro` : `${pct(-desvio)} barato`;

  const melhor = a.melhorStrike?.toUpperCase().replace('★', '').trim() ?? null;
  const strikes = [...chain].sort((x, y) => (x.strike ?? 0) - (y.strike ?? 0)).slice(0, 8);

  return (
    <div className="space-y-3">
      {/* Veredito */}
      <div className={cn('rounded-md border p-3', style.ring)}>
        <div className="flex items-center justify-between gap-2">
          <span className={cn('px-2.5 py-1 rounded-full text-xs font-semibold text-white', style.bg)}>
            {style.label}
          </span>
          <div className="flex items-center gap-1.5" title={`Confiança ${CONFIANCA_LABEL[a.confianca]}`}>
            <span className="text-xs font-medium text-tinta-2">Confiança</span>
            {[1, 2, 3].map((n) => (
              <span
                key={n}
                className={cn('w-2 h-2 rounded-full', n <= CONFIANCA_NIVEL[a.confianca] ? style.bg : 'bg-tinta/10')}
              />
            ))}
          </div>
        </div>
        {a.manchete && <p className={cn('mt-2 text-sm font-semibold leading-snug', style.text)}>{a.manchete}</p>}
      </div>

      {/* Números-chave (calculados no site, não pela IA) */}
      <div className="grid grid-cols-2 gap-2">
        <Metric label={stockTicker} value={brl(stockPrice)} />
        <Metric label="Strike" value={brl(focus?.strike)} hint={daysToExpiry != null ? `${daysToExpiry} dias` : undefined} />
        <Metric label="P(exercício)" value={pct(focus?.pExercicio)} />
        <Metric
          label={`${premioFonte} vs justo`}
          value={brl(premio)}
          hint={precoLabel}
          tone={desvio == null ? 'neutral' : Math.abs(desvio) < 0.05 ? 'neutral' : desvio > 0 ? 'bad' : 'good'}
        />
      </div>

      {/* Strikes: barra = P(exercício) */}
      {strikes.length > 1 && (
        <div className="rounded-md border border-linha bg-white p-3 space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-tinta-2">Strikes · P(exercício)</span>
            {melhor && (
              <span className="flex items-center gap-1 text-xs font-medium text-modelo">
                <Star className="w-3 h-3 fill-modelo text-modelo" /> melhor relação
              </span>
            )}
          </div>
          {strikes.map((r) => {
            const isBest = melhor != null && r.ticker.toUpperCase() === melhor;
            return (
              <div key={r.ticker} className={cn('flex items-center gap-2 text-xs', r.focus && 'font-bold')}>
                <span className="w-12 text-tinta">{fmtNum(r.strike)}</span>
                <div className="flex-1 h-2.5 rounded-full bg-fundo overflow-hidden">
                  <div
                    className={cn('h-full rounded-full', r.focus ? 'bg-modelo' : isBest ? 'bg-modelo/50' : 'bg-tinta/20')}
                    style={{ width: `${Math.max(2, Math.min(100, (r.pExercicio ?? 0) * 100))}%` }}
                  />
                </div>
                <span className="w-9 text-right text-tinta-2">{pct(r.pExercicio)}</span>
                <span className="w-4">{isBest && <Star className="w-3 h-3 fill-modelo text-modelo" />}</span>
              </div>
            );
          })}
          <p className="text-xs text-tinta-2">Azul = opção selecionada; azul-claro = melhor relação.</p>
        </div>
      )}
      {a.melhorStrike && a.motivoStrike && (
        <p className="text-xs text-tinta-2 leading-snug">
          <span className="font-semibold text-modelo">★ {a.melhorStrike}:</span> {a.motivoStrike}
        </p>
      )}

      {/* Listas curtas */}
      <ListBlock icon={<CheckCircle2 className="w-3.5 h-3.5 text-alta" />} title="A favor" items={a.aFavor} />
      <ListBlock icon={<AlertTriangle className="w-3.5 h-3.5 text-baixa" />} title="Contra" items={a.contra} />
      <ListBlock icon={<Eye className="w-3.5 h-3.5 text-tinta-2" />} title="Monitorar" items={a.monitorar} />

      {a.resumo && <p className="text-xs text-tinta-2 leading-relaxed border-t border-modelo/30 pt-2">{a.resumo}</p>}

      {result.modelo && (
        <p className="text-xs text-tinta-2 truncate" title={result.modelo}>IA: {result.modelo}</p>
      )}
    </div>
  );
}

function Metric({ label, value, hint, tone = 'neutral' }: {
  label: string; value: string; hint?: string; tone?: 'good' | 'bad' | 'neutral';
}) {
  return (
    <div className="rounded-lg bg-white border border-linha px-2.5 py-2">
      <div className="text-xs font-medium text-tinta-2 truncate">{label}</div>
      <div className="text-sm font-bold text-tinta">{value}</div>
      {hint && (
        <div className={cn('text-xs', tone === 'good' ? 'text-alta' : tone === 'bad' ? 'text-baixa' : 'text-tinta-2')}>
          {hint}
        </div>
      )}
    </div>
  );
}

function ListBlock({ icon, title, items }: { icon: React.ReactNode; title: string; items: string[] }) {
  if (items.length === 0) return null;
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-1.5 text-xs font-medium text-tinta-2">
        {icon} {title}
      </div>
      <ul className="space-y-1">
        {items.map((it, i) => (
          <li key={i} className="text-xs text-tinta/75 leading-snug pl-5 relative">
            <span className="absolute left-1.5 top-[7px] w-1 h-1 rounded-full bg-tinta/30" />
            {it}
          </li>
        ))}
      </ul>
    </div>
  );
}
