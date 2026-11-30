import { ArrowUpRight, LayoutDashboard, Radar } from 'lucide-react';

// Dashboard Streamlit do financial-analysis-framework, servido pelo Traefik em
// analisekmm.tech/faf/ atrás do mesmo login Google deste site. O link abre a
// página do Monitor de Mercado; o menu lateral do Streamlit leva às demais.
const FAF_URL = import.meta.env.VITE_FAF_URL || '/faf/Monitor_de_Mercado';

const LISTAS = ['Índices e macro', 'ETFs da carteira', 'B3 abaixo de R$ 10', 'Destaques B3', 'Destaques EUA', 'Metais'];
const PAGINAS = ['Opções', 'Backtesting', 'Previsões', 'Walk-Forward', 'Screening', 'On-Chain'];

export function FafDashboardCard() {
  return (
    <a
      href={FAF_URL}
      target="_blank"
      rel="noopener noreferrer"
      className="group flex flex-col h-full bg-white p-4 md:p-6 rounded-lg border border-linha hover:border-tinta-2 transition-colors"
    >
      <div className="flex items-center justify-between mb-6">
        <div>
          <h3 className="font-semibold text-lg">Financial Analysis Framework</h3>
          <p className="text-xs text-tinta-2">Dashboard quant com cotações atualizadas</p>
        </div>
        <LayoutDashboard className="w-4 h-4 text-tinta-2" />
      </div>

      <div className="flex-1 min-h-[250px] w-full flex flex-col justify-between gap-4">
        <div className="space-y-4">
          <div className="flex items-center gap-3">
            <div className="p-3 bg-fundo rounded-md group-hover:bg-tinta group-hover:text-white transition-colors">
              <Radar className="w-5 h-5" />
            </div>
            <div>
              <p className="font-bold">Monitor de Mercado</p>
              <p className="text-xs text-tinta-2">Atualizado a cada 15 min durante o pregão</p>
            </div>
          </div>

          <div>
            <p className="text-xs font-medium text-tinta-2 mb-2">Watchlists</p>
            <div className="flex flex-wrap gap-1.5">
              {LISTAS.map((l) => (
                <span key={l} className="text-xs px-2 py-1 rounded-full bg-fundo text-tinta">{l}</span>
              ))}
            </div>
          </div>

          <div className="hidden md:block">
            <p className="text-xs font-medium text-tinta-2 mb-2">Outras páginas</p>
            <div className="flex flex-wrap gap-1.5">
              {PAGINAS.map((p) => (
                <span key={p} className="text-xs px-2 py-1 rounded-full border border-linha text-tinta-2">{p}</span>
              ))}
            </div>
          </div>
        </div>

        <span className="inline-flex items-center justify-center gap-2 w-full rounded-full bg-tinta text-white font-semibold py-3 group-hover:bg-tinta/85 transition-colors">
          Abrir dashboard
          <ArrowUpRight className="w-4 h-4" />
        </span>
      </div>
    </a>
  );
}
