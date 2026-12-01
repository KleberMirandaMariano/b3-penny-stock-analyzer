import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { cn, fmtBRL, fmtBRLCompacto, fmtCompacto, fmtNum, fmtProb, fmtVar } from '../utils';
import { SemDado, setorFrase, type ChaveOrdem, type LinhaTriagem, type Ordem } from './TabelaTriagem';

/** Ordenações oferecidas no celular (no lugar dos cabeçalhos da tabela). */
const ORDENS: { key: ChaveOrdem; rotulo: string }[] = [
  { key: 'pAlta3m', rotulo: 'Ranking do modelo' },
  { key: 'varDia', rotulo: 'Variação do dia' },
  { key: 'volume', rotulo: 'Liquidez' },
  { key: 'varSemana', rotulo: 'Variação na semana' },
  { key: 'preco', rotulo: 'Preço' },
  { key: 'ticker', rotulo: 'Ticker' },
];

interface Props {
  linhas: LinhaTriagem[];
  rankTotal: number;
  ordem: Ordem | null;
  onOrdenarPor: (key: ChaveOrdem) => void;
  selecionado: string | null;
  onAbrirOpcoes: (ticker: string) => void;
  onAbrirProb: (ticker: string) => void;
  volumeEmReais: boolean;
  reserva: boolean;
  motivoSemProb?: string;
}

/**
 * Triagem no celular: ticker, preço, variação do dia e P(alta) com ranking.
 * Tocar mostra o resto e os atalhos para opções e para o detalhe da P(alta).
 */
export function ListaTriagem({
  linhas, rankTotal, ordem, onOrdenarPor, selecionado, onAbrirOpcoes, onAbrirProb,
  volumeEmReais, reserva, motivoSemProb,
}: Props) {
  const [aberto, setAberto] = useState<string | null>(null);
  const corVar = (v: number | null) => (reserva || !v ? 'text-tinta-2' : v > 0 ? 'text-alta' : 'text-baixa');
  const num = reserva ? 'text-tinta-2' : 'text-tinta';

  return (
    <div>
      <div className="px-4 py-3 border-b border-linha flex items-center gap-3">
        <label htmlFor="ordem-lista" className="text-xs font-medium text-tinta-2 shrink-0">Ordenar por</label>
        <select
          id="ordem-lista"
          value={ordem?.key ?? 'pAlta3m'}
          onChange={(e) => onOrdenarPor(e.target.value as ChaveOrdem)}
          className="flex-1 min-w-0 h-10 px-2 bg-superficie border border-linha rounded-md text-sm"
        >
          {ORDENS.map((o) => <option key={o.key} value={o.key}>{o.rotulo}</option>)}
        </select>
      </div>

      <ul>
        {linhas.map((s) => {
          const exp = aberto === s.ticker;
          const sel = selecionado === s.ticker;
          const setor = setorFrase(s.setor);
          const id = `lista-${s.ticker}`;
          return (
            <li key={s.ticker} className={cn('border-b border-linha', sel && 'bg-modelo-claro shadow-[inset_3px_0_0_var(--color-modelo)]')}>
              <button
                type="button"
                data-ticker={s.ticker}
                aria-expanded={exp}
                aria-controls={id}
                onClick={() => setAberto(exp ? null : s.ticker)}
                className="w-full min-h-14 px-4 py-2 grid grid-cols-[minmax(0,1fr)_auto_auto_1rem] items-center gap-x-3 text-left"
              >
                <span className="min-w-0">
                  <span className="block font-mono font-semibold text-sm">{s.ticker}</span>
                  <span className="block text-xs text-tinta-2 truncate">{s.empresa}</span>
                </span>
                <span className="text-right">
                  <span className={cn('block text-sm', num)}>{fmtBRL(s.preco)}</span>
                  <span className={cn('block text-xs', corVar(s.varDia))}>{s.varDia == null ? <SemDado motivo="sem negócio no último pregão" /> : fmtVar(s.varDia)}</span>
                </span>
                <span className="text-right w-16">
                  {s.pAlta3m == null ? (
                    <SemDado motivo={motivoSemProb ?? 'ação fora do modelo de probabilidade'} />
                  ) : (
                    <>
                      <span className={cn('block text-sm', num)}>{fmtProb(s.pAlta3m)}</span>
                      <span className={cn('block text-xs font-medium', reserva ? 'text-tinta-2' : 'text-modelo')}>
                        {s.rank3m ? `#${s.rank3m} de ${rankTotal}` : ''}
                      </span>
                    </>
                  )}
                </span>
                <ChevronDown className={cn('w-4 h-4 text-tinta-2 transition-transform', exp && 'rotate-180')} aria-hidden="true" />
              </button>

              {exp && (
                <div id={id} className="px-4 pb-4 space-y-3">
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
                    {([
                      ['Liquidez/dia', s.volume == null ? null : volumeEmReais ? fmtBRLCompacto(s.volume) : `${fmtCompacto(s.volume)} ações`, 'volume não informado pela fonte'],
                      ['Semana', s.varSemana == null ? null : fmtVar(s.varSemana), 'sem histórico de 5 pregões', s.varSemana],
                      ['12 meses', s.var1a == null ? null : fmtVar(s.var1a), reserva ? 'a fonte de reserva não traz esse dado' : 'sem histórico de 12 meses', s.var1a],
                      ['P/L', s.pl == null ? null : fmtNum(s.pl), 'lucro não informado pela fonte'],
                      ['P/VP', s.pvp == null ? null : fmtNum(s.pvp), 'patrimônio não informado pela fonte'],
                      ['Upside Graham', s.upsideGraham == null ? null : fmtVar(s.upsideGraham, 0), s.pl != null && s.pl <= 0 ? 'sem lucro positivo' : 'sem dados para o cálculo de Graham', s.upsideGraham],
                      ['Setor', setor, 'setor não informado pela fonte'],
                    ] as [string, string | null, string, number | null | undefined][]).map(([rot, val, motivo, varia]) => (
                      <div key={rot} className="min-w-0">
                        <dt className="text-xs text-tinta-2">{rot}</dt>
                        <dd className={cn('truncate', varia !== undefined ? corVar(varia ?? null) : num)}>
                          {val ?? <SemDado motivo={motivo} />}
                        </dd>
                      </div>
                    ))}
                  </dl>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => onAbrirOpcoes(s.ticker)}
                      className="h-10 px-4 rounded-md bg-tinta text-white text-sm font-medium"
                    >
                      Ver opções
                    </button>
                    {s.pAlta3m != null && (
                      <button
                        type="button"
                        onClick={() => onAbrirProb(s.ticker)}
                        className="h-10 px-4 rounded-md border border-modelo/40 text-modelo text-sm font-medium bg-superficie"
                      >
                        P(alta) em 1, 3 e 6 meses
                      </button>
                    )}
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
