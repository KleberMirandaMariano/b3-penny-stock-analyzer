import { ArrowUpRight } from 'lucide-react';

// Dashboard Streamlit do financial-analysis-framework, servido pelo Traefik em
// analisekmm.tech/faf/ atrás do mesmo login Google deste site. O link abre a
// página do Monitor de Mercado; o menu lateral do Streamlit leva às demais.
const FAF_URL = import.meta.env.VITE_FAF_URL || '/faf/Monitor_de_Mercado';

const PAGINAS = ['Monitor de mercado', 'Opções', 'Backtesting', 'Previsões', 'Walk-forward', 'Screening', 'On-chain'];

/** Versão compacta: um link com o que há do outro lado. */
export function FafDashboardCard() {
  return (
    <a
      href={FAF_URL}
      target="_blank"
      rel="noopener noreferrer"
      className="group block bg-superficie rounded-lg border border-linha px-5 py-4 hover:border-tinta-2"
    >
      <span className="flex items-center justify-between gap-3">
        <span className="font-semibold text-sm">Financial Analysis Framework</span>
        <span className="inline-flex items-center gap-1 text-sm font-medium text-tinta group-hover:underline">
          Abrir
          <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
          <span className="sr-only">(abre em nova aba)</span>
        </span>
      </span>
      <span className="block text-xs text-tinta-2 mt-1">
        {PAGINAS.join(', ')}. Cotações a cada 15 min no pregão.
      </span>
    </a>
  );
}
