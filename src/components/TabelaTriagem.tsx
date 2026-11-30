import React, { useLayoutEffect, useRef } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { cn, fmtBRL, fmtBRLCompacto, fmtCompacto, fmtNum, fmtProb, fmtVar, SEM_DADO, type StockData } from '../utils';

export type ChaveOrdem = keyof StockData;
export interface Ordem { key: ChaveOrdem; direction: 'asc' | 'desc' }

export interface LinhaTriagem extends StockData {
  /** Posição no ranking de P(alta) 3m entre todas as ações calculadas (1 = maior). */
  rank3m?: number | null;
}

interface Props {
  linhas: LinhaTriagem[];
  rankTotal: number;
  ordem: Ordem | null;
  onOrdenar: (key: ChaveOrdem) => void;
  selecionado: string | null;
  expandidos: Set<string>;
  onAbrir: (ticker: string) => void;
  onAbrirProb: (ticker: string) => void;
  /** Volume em R$ (COTAHIST) ou em ações (yfinance / CSV de reserva) */
  volumeEmReais: boolean;
  /** Modo de reserva: números acinzentados, sem cor de alta/baixa */
  reserva: boolean;
  /** Motivo de P(alta) ausente quando o cálculo inteiro está indisponível */
  motivoSemProb?: string;
  /** Linhas extras abaixo de uma ação expandida (opções; vira drawer na fase 4) */
  renderExpandido?: (s: LinhaTriagem, colunas: number) => React.ReactNode;
}

type Alinhamento = 'esq' | 'dir';
interface Coluna {
  key: ChaveOrdem;
  rotulo: string;
  titulo?: string;
  alinha: Alinhamento;
  /** Primeira ordenação ao clicar: números começam do maior */
  primeira: 'asc' | 'desc';
  largura?: string;
}

const COLUNAS: Coluna[] = [
  { key: 'ticker', rotulo: 'Ticker', alinha: 'esq', primeira: 'asc' },
  { key: 'empresa', rotulo: 'Empresa', alinha: 'esq', primeira: 'asc' },
  { key: 'pAlta3m', rotulo: 'P(alta) 3m', titulo: 'Probabilidade de alta em 3 meses e posição no ranking do modelo', alinha: 'dir', primeira: 'desc', largura: 'w-[140px]' },
  { key: 'preco', rotulo: 'Preço', alinha: 'dir', primeira: 'desc' },
  { key: 'varDia', rotulo: 'Dia', titulo: 'Variação no dia', alinha: 'dir', primeira: 'desc' },
  { key: 'volume', rotulo: 'Liquidez/dia', titulo: 'Volume negociado no último pregão', alinha: 'dir', primeira: 'desc' },
  { key: 'varSemana', rotulo: 'Semana', titulo: 'Variação em 5 pregões', alinha: 'dir', primeira: 'desc' },
  { key: 'var1a', rotulo: '12 meses', titulo: 'Variação em 12 meses', alinha: 'dir', primeira: 'desc' },
  { key: 'pl', rotulo: 'P/L', alinha: 'dir', primeira: 'asc' },
  { key: 'pvp', rotulo: 'P/VP', alinha: 'dir', primeira: 'asc' },
  { key: 'upsideGraham', rotulo: 'Upside', titulo: 'Upside até o preço justo de Graham (√(22,5 × LPA × VPA))', alinha: 'dir', primeira: 'desc' },
  { key: 'setor', rotulo: 'Setor', alinha: 'esq', primeira: 'asc' },
];

export const PRIMEIRA_ORDEM: Record<string, 'asc' | 'desc'> = Object.fromEntries(COLUNAS.map((c) => [c.key, c.primeira]));
export const ROTULO_COLUNA: Record<string, string> = Object.fromEntries(COLUNAS.map((c) => [c.key, c.rotulo]));

/** "CONSUMO NÃO CÍCLICO" / "Consumo Não Cíclico" → "Consumo não cíclico" */
export function setorFrase(s: string | null | undefined): string | null {
  if (!s || s === 'N/A') return null;
  const t = s.trim().toLowerCase();
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** "—" com o motivo no tooltip e para leitores de tela. */
export function SemDado({ motivo }: { motivo: string }) {
  return (
    <span title={motivo} aria-label={`sem dado: ${motivo}`} className="text-tinta-2 cursor-help">
      {SEM_DADO}
    </span>
  );
}

function corVar(v: number | null | undefined, reserva: boolean) {
  if (reserva || v == null || v === 0) return 'text-tinta-2';
  return v > 0 ? 'text-alta' : 'text-baixa';
}

/** Barra de P(alta) + percentual + #ranking, tudo na cor do modelo. */
function CelulaProb({
  s, total, reserva, motivo, onAbrir,
}: { s: LinhaTriagem; total: number; reserva: boolean; motivo: string; onAbrir: () => void }) {
  const p = s.pAlta3m;
  if (p == null) return <SemDado motivo={motivo} />;
  const rank = s.rank3m;
  return (
    <button
      type="button"
      onClick={(e) => { e.stopPropagation(); onAbrir(); }}
      onKeyDown={(e) => e.stopPropagation()}
      title={`P(alta) em 3 meses: ${fmtProb(p, 1)}${rank ? `. ${rank}º de ${total} ações calculadas` : ''}. Abre o detalhe de 1, 3 e 6 meses.`}
      className="inline-flex items-center justify-end gap-2 h-8 -my-1 px-1.5 -mx-1.5 rounded-sm hover:bg-modelo-claro"
    >
      <span className="relative w-12 h-1.5 rounded-full bg-modelo-claro overflow-hidden" aria-hidden="true">
        <span className={cn('absolute inset-y-0 left-0', reserva ? 'bg-tinta-2' : 'bg-modelo')} style={{ width: `${p * 100}%` }} />
      </span>
      <span className={cn('w-9 text-right', reserva ? 'text-tinta-2' : 'text-tinta')}>{fmtProb(p)}</span>
      <span className={cn('w-8 text-left text-xs font-medium', reserva ? 'text-tinta-2' : 'text-modelo')}>
        {rank ? `#${rank}` : ''}
      </span>
    </button>
  );
}

export function TabelaTriagem({
  linhas, rankTotal, ordem, onOrdenar, selecionado, expandidos, onAbrir, onAbrirProb,
  volumeEmReais, reserva, motivoSemProb, renderExpandido,
}: Props) {
  // Reordenação: anima só a troca de posição (FLIP), não a entrada das linhas
  const corpo = useRef<HTMLTableSectionElement>(null);
  const posicoes = useRef<Map<string, number>>(new Map());
  const chaveOrdem = linhas.map((l) => l.ticker).join(',');
  useLayoutEffect(() => {
    const tb = corpo.current;
    if (!tb) return;
    const reduz = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const novas = new Map<string, number>();
    tb.querySelectorAll<HTMLTableRowElement>('tr[data-ticker]').forEach((tr) => {
      const t = tr.dataset.ticker as string;
      const top = tr.offsetTop;
      novas.set(t, top);
      const antes = posicoes.current.get(t);
      if (!reduz && antes != null && antes !== top && typeof tr.animate === 'function') {
        tr.animate([{ transform: `translateY(${antes - top}px)` }, { transform: 'none' }], {
          duration: 240, easing: 'cubic-bezier(0.2, 0.7, 0.2, 1)',
        });
      }
    });
    posicoes.current = novas;
  }, [chaveOrdem]);

  const nCol = COLUNAS.length;
  const motivoProb = motivoSemProb ?? 'ação fora do modelo de probabilidade';
  const num = reserva ? 'text-tinta-2' : 'text-tinta';

  const motivos = (s: LinhaTriagem) => ({
    varDia: 'sem negócio no último pregão',
    volume: 'volume não informado pela fonte',
    varSemana: 'sem histórico de 5 pregões',
    var1a: reserva ? 'a fonte de reserva não traz esse dado' : 'sem histórico de 12 meses',
    pl: 'lucro não informado pela fonte',
    pvp: 'patrimônio não informado pela fonte',
    upsideGraham: s.pl != null && s.pl <= 0 ? 'sem lucro positivo' : 'sem dados para o cálculo de Graham',
  });

  const celulaVar = (v: number | null, motivo: string, casas = 2) =>
    v == null ? <SemDado motivo={motivo} /> : <span className={corVar(v, reserva)}>{fmtVar(v, casas)}</span>;

  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="border-b border-linha">
            {COLUNAS.map((c, i) => {
              const ativa = ordem?.key === c.key;
              const sort = ativa ? (ordem!.direction === 'asc' ? 'ascending' : 'descending') : 'none';
              const Seta = ativa ? (ordem!.direction === 'asc' ? ArrowUp : ArrowDown) : null;
              return (
                <th
                  key={c.key}
                  scope="col"
                  aria-sort={sort}
                  className={cn(
                    'h-10 px-2.5 font-medium text-tinta-2 whitespace-nowrap',
                    c.alinha === 'dir' ? 'text-right' : 'text-left',
                    i === 0 && 'pl-5 sticky left-0 z-10 bg-superficie',
                    i === nCol - 1 && 'pr-5',
                    c.largura,
                  )}
                >
                  <button
                    type="button"
                    onClick={() => onOrdenar(c.key)}
                    title={c.titulo ? `${c.titulo}. Clique para ordenar.` : 'Clique para ordenar.'}
                    className={cn(
                      'inline-flex items-center h-6 gap-1 rounded-sm hover:text-tinta',
                      c.alinha === 'dir' && 'flex-row-reverse',
                      ativa && 'text-tinta',
                    )}
                  >
                    {c.rotulo}
                    <span className="w-3.5 inline-flex justify-center" aria-hidden="true">
                      {Seta && <Seta className="w-3.5 h-3.5" />}
                    </span>
                  </button>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody ref={corpo}>
          {linhas.map((s) => {
            const sel = selecionado === s.ticker;
            const aberto = expandidos.has(s.ticker);
            const m = motivos(s);
            const setor = setorFrase(s.setor);
            return (
              <React.Fragment key={s.ticker}>
                <tr
                  data-ticker={s.ticker}
                  tabIndex={0}
                  aria-expanded={aberto}
                  aria-label={`${s.ticker}, ${s.empresa}. Enter abre as opções.`}
                  onClick={() => onAbrir(s.ticker)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onAbrir(s.ticker); }
                  }}
                  className={cn(
                    'group h-10 border-b border-linha cursor-pointer whitespace-nowrap',
                    'focus-visible:outline-offset-[-2px]',
                    sel ? 'bg-modelo-claro' : 'hover:bg-fundo',
                  )}
                >
                  <td
                    className={cn(
                      'pl-5 pr-2.5 sticky left-0 z-[1] font-mono font-semibold text-tinta',
                      sel ? 'bg-modelo-claro shadow-[inset_3px_0_0_var(--color-modelo)]' : 'bg-superficie group-hover:bg-fundo',
                    )}
                  >
                    {s.ticker}
                  </td>
                  <td className="px-2.5 max-w-[10.5rem] truncate text-tinta" title={s.empresa}>{s.empresa}</td>
                  <td className="px-2.5 text-right">
                    <CelulaProb s={s} total={rankTotal} reserva={reserva} motivo={motivoProb} onAbrir={() => onAbrirProb(s.ticker)} />
                  </td>
                  <td className={cn('px-2.5 text-right', num)}>{fmtBRL(s.preco)}</td>
                  <td className="px-2.5 text-right">{celulaVar(s.varDia, m.varDia)}</td>
                  <td className={cn('px-2.5 text-right', num)}>
                    {s.volume == null ? <SemDado motivo={m.volume} /> : (
                      <span title={volumeEmReais ? 'Volume financeiro (R$) no último pregão' : 'Quantidade de ações negociadas: a fonte atual não traz o volume em R$'}>
                        {volumeEmReais ? fmtBRLCompacto(s.volume) : `${fmtCompacto(s.volume)} ações`}
                      </span>
                    )}
                  </td>
                  <td className="px-2.5 text-right">{celulaVar(s.varSemana, m.varSemana)}</td>
                  <td className="px-2.5 text-right">{celulaVar(s.var1a, m.var1a)}</td>
                  <td className={cn('px-2.5 text-right', num)}>{s.pl == null ? <SemDado motivo={m.pl} /> : fmtNum(s.pl)}</td>
                  <td className={cn('px-2.5 text-right', num)}>{s.pvp == null ? <SemDado motivo={m.pvp} /> : fmtNum(s.pvp)}</td>
                  <td className="px-2.5 text-right">{celulaVar(s.upsideGraham, m.upsideGraham, 0)}</td>
                  <td className="pl-2.5 pr-5 max-w-[9rem] truncate text-tinta-2" title={setor ?? undefined}>
                    {setor ?? <SemDado motivo="setor não informado pela fonte" />}
                  </td>
                </tr>
                {aberto && renderExpandido?.(s, nCol)}
              </React.Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
