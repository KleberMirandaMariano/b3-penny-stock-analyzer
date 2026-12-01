import { AlertTriangle, RefreshCw } from 'lucide-react';
import { cn } from '../utils';
import type { Frescor } from '../frescor';

export interface ItemConfianca {
  nome: string;
  frescor: Frescor;
}

/**
 * Faixa de confiança: a idade de cada dado que aparece na tela.
 * Dado velho ou de reserva ganha o âmbar, e só ele.
 */
export function FaixaConfianca({ itens }: { itens: ItemConfianca[] }) {
  return (
    <ul aria-label="Idade dos dados" className="flex flex-wrap items-stretch gap-x-4 gap-y-1 text-sm">
      {itens.map(({ nome, frescor }, i) => (
        <li
          key={nome}
          title={frescor.titulo}
          className={cn(
            'flex items-center gap-2',
            i > 0 && 'sm:pl-4 sm:border-l sm:border-linha',
          )}
        >
          <span
            aria-hidden="true"
            className={cn('w-2 h-2 rounded-full shrink-0', frescor.velho ? 'bg-alerta' : 'bg-tinta-2')}
          />
          <span className="text-tinta-2">{nome}</span>
          <span className={cn('font-medium', frescor.velho ? 'text-alerta-texto' : 'text-tinta')}>
            {frescor.rotulo}
            {frescor.velho && <span className="sr-only"> (desatualizado)</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Faixa âmbar de largura total quando a API está fora e a tela usa o CSV embutido. */
export function AvisoReserva({ data, onTentar, tentando }: { data: string; onTentar: () => void; tentando: boolean }) {
  return (
    <div role="alert" className="bg-alerta-claro border-b-2 border-alerta">
      <div className="max-w-7xl mx-auto px-4 md:px-8 py-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <AlertTriangle className="w-5 h-5 text-alerta shrink-0" aria-hidden="true" />
        <p className="flex-1 min-w-[16rem] text-sm text-tinta">
          <strong className="font-semibold">Servidor fora do ar: mostrando dados de {data}.</strong>{' '}
          <span className="text-tinta-2">Os números estão acinzentados e sem cor de alta ou baixa até o servidor voltar.</span>
        </p>
        <button
          type="button"
          onClick={onTentar}
          disabled={tentando}
          className="inline-flex items-center gap-2 h-9 px-3 rounded-md border border-alerta text-sm font-medium text-alerta-texto bg-superficie hover:bg-alerta-claro disabled:opacity-70"
        >
          <RefreshCw className={cn('w-4 h-4', tentando && 'animate-spin')} aria-hidden="true" />
          {tentando ? 'Conectando…' : 'Tentar de novo'}
        </button>
      </div>
    </div>
  );
}
