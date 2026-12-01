// Alertas da coluna "Hoje". Regras puras, testadas em alertas.test.ts.
import { fmtBRL, fmtVar } from './utils';
import type { ItemConfianca } from './components/Confianca';

export type TipoAlerta = 'velho' | 'grupamento' | 'salto' | 'sem-negocio';

export interface Alerta {
  tipo: TipoAlerta;
  ticker?: string;
  texto: string;
}

interface Acao {
  ticker: string;
  preco: number;
  varDia: number | null;
}

/** Variação de um dia que costuma indicar grupamento/desdobramento, não mercado. */
export const SALTO_PCT = 40;
/** Abaixo disso por 30 pregões seguidos, a B3 cobra grupamento das ações. */
export const PISO_B3 = 1;

const ORDEM: Record<TipoAlerta, number> = { velho: 0, salto: 1, grupamento: 2, 'sem-negocio': 3 };

export function alertasDoDia(acoes: Acao[], confianca: ItemConfianca[], reserva = false): Alerta[] {
  const out: Alerta[] = [];
  if (reserva) {
    // A faixa âmbar do topo já explica; aqui basta um lembrete
    out.push({ tipo: 'velho', texto: 'Servidor fora do ar: preço, opções e P(alta) vêm da fonte de reserva.' });
  } else {
    for (const { nome, frescor } of confianca) {
      if (frescor.velho) out.push({ tipo: 'velho', texto: `${nome}: dado desatualizado (${frescor.rotulo}). Confira antes de agir.` });
    }
  }
  for (const a of acoes) {
    if (a.varDia != null && Math.abs(a.varDia) >= SALTO_PCT) {
      out.push({ tipo: 'salto', ticker: a.ticker, texto: `${fmtVar(a.varDia)} no dia: confira se houve grupamento ou desdobramento antes de ler como movimento de mercado.` });
    }
    if (a.preco > 0 && a.preco < PISO_B3) {
      out.push({ tipo: 'grupamento', ticker: a.ticker, texto: `cota a ${fmtBRL(a.preco)}. Abaixo de R$ 1,00 por 30 pregões seguidos, a B3 cobra grupamento.` });
    }
    if (a.varDia == null) {
      out.push({ tipo: 'sem-negocio', ticker: a.ticker, texto: 'sem variação no último pregão: pode não ter havido negócio.' });
    }
  }
  return out.sort((x, y) => ORDEM[x.tipo] - ORDEM[y.tipo]);
}

/** Maiores altas e baixas do dia (só quem tem variação). */
export function destaquesDoDia<T extends Acao>(acoes: T[], n = 3): { altas: T[]; baixas: T[] } {
  const com = acoes.filter((a) => a.varDia != null && a.varDia !== 0);
  return {
    altas: com.filter((a) => (a.varDia as number) > 0).sort((a, b) => (b.varDia as number) - (a.varDia as number)).slice(0, n),
    baixas: com.filter((a) => (a.varDia as number) < 0).sort((a, b) => (a.varDia as number) - (b.varDia as number)).slice(0, n),
  };
}
