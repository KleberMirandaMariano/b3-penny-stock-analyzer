import { AlertTriangle, Info } from 'lucide-react';
import { cn, fmtBRL, fmtVar } from '../utils';
import type { Alerta } from '../alertas';
import type { LinhaTriagem } from './TabelaTriagem';

interface Props {
  altas: LinhaTriagem[];
  baixas: LinhaTriagem[];
  alertas: Alerta[];
  /** "pregão de 27/11" ou "dados de 21/02/2026" */
  referencia: string;
  reserva: boolean;
  onSelecionar: (ticker: string) => void;
  /** "largo": altas, baixas e alertas lado a lado (quando a matriz está vazia) */
  layout?: 'coluna' | 'largo';
}

/** Coluna "Hoje": o que mexeu no dia e o que pede cuidado antes de agir. */
export function Hoje({ altas, baixas, alertas, referencia, reserva, onSelecionar, layout = 'coluna' }: Props) {
  const maxAbs = Math.max(1, ...[...altas, ...baixas].map((s) => Math.abs(s.varDia ?? 0)));

  const Lista = ({ titulo, itens, vazio }: { titulo: string; itens: LinhaTriagem[]; vazio: string }) => (
    <div>
      <h3 className="text-xs font-medium text-tinta-2 mb-1">{titulo}</h3>
      {itens.length === 0 ? (
        <p className="text-sm text-tinta-2 py-1">{vazio}</p>
      ) : (
        <ul>
          {itens.map((s) => {
            const v = s.varDia ?? 0;
            const cor = reserva ? 'text-tinta-2' : v > 0 ? 'text-alta' : 'text-baixa';
            const barra = reserva ? 'bg-tinta-2/40' : v > 0 ? 'bg-alta' : 'bg-baixa';
            return (
              <li key={s.ticker}>
                <button
                  type="button"
                  onClick={() => onSelecionar(s.ticker)}
                  className="w-full h-8 grid grid-cols-[4rem_minmax(2rem,1fr)_auto_3.75rem] items-center gap-2 px-1 -mx-1 rounded-sm text-sm hover:bg-fundo text-left"
                >
                  <span className="font-mono font-semibold">{s.ticker}</span>
                  <span className="h-1.5 rounded-full bg-fundo overflow-hidden" aria-hidden="true">
                    <span className={cn('block h-full rounded-full', barra)} style={{ width: `${(Math.abs(v) / maxAbs) * 100}%` }} />
                  </span>
                  <span className="text-right text-tinta-2 whitespace-nowrap">{fmtBRL(s.preco)}</span>
                  <span className={cn('text-right font-medium whitespace-nowrap', cor)}>{fmtVar(v)}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );

  return (
    <section aria-labelledby="titulo-hoje" className="bg-superficie rounded-lg border border-linha p-5 space-y-4 h-full">
      <div>
        <h2 id="titulo-hoje" className="font-semibold text-base">Hoje</h2>
        <p className="text-xs text-tinta-2 mt-0.5">Carteira monitorada, {referencia}</p>
      </div>

      <div className={cn(layout === 'largo' ? 'grid gap-x-8 gap-y-4 md:grid-cols-2' : 'space-y-4')}>
      <Lista titulo="Maiores altas" itens={altas} vazio="Nenhuma ação da carteira subiu." />
      <Lista titulo="Maiores baixas" itens={baixas} vazio="Nenhuma ação da carteira caiu." />

      <div className={cn(layout === 'largo' && 'md:col-span-2')}>
        <h3 className="text-xs font-medium text-tinta-2 mb-1.5">Alertas</h3>
        {alertas.length === 0 ? (
          <p className="text-sm text-tinta-2">Nada a conferir: dados em dia e sem variação atípica.</p>
        ) : (
          <ul className={cn(layout === 'largo' ? 'grid gap-x-8 gap-y-1.5 md:grid-cols-2' : 'space-y-1.5')}>
            {alertas.map((a, i) => {
              const velho = a.tipo === 'velho';
              const Icone = velho ? AlertTriangle : Info;
              const conteudo = (
                <>
                  <Icone className={cn('w-4 h-4 shrink-0 mt-0.5', velho ? 'text-alerta' : 'text-tinta-2')} aria-hidden="true" />
                  <span className={cn('text-sm', velho ? 'text-alerta-texto' : 'text-tinta')}>
                    {a.ticker && <span className="font-mono font-semibold">{a.ticker} </span>}
                    {a.texto}
                  </span>
                </>
              );
              return (
                <li key={`${a.tipo}-${a.ticker ?? i}`}>
                  {a.ticker ? (
                    <button type="button" onClick={() => onSelecionar(a.ticker!)} className="w-full flex gap-2 text-left rounded-sm px-1 -mx-1 py-0.5 hover:bg-fundo">
                      {conteudo}
                    </button>
                  ) : (
                    <div className={cn('flex gap-2 rounded-sm px-1 -mx-1 py-0.5', velho && 'bg-alerta-claro')}>{conteudo}</div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
      </div>
    </section>
  );
}
