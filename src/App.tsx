import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { getStocks, getOptions, getOptionsLive, getOptionsQuant, analyzeOption, triggerUpdate, getUpdateStatus, getMe, type StocksResponse, type LiveOptionData, type ChainRow, type AnalyzeResult, type OptionsQuant, type QuantSerie } from './services/stockService';
import { AiAnalysisCard } from './components/AiAnalysisCard';
import { FafDashboardCard } from './components/FafDashboardCard';
import { MatrizProbLiquidez } from './components/MatrizProbLiquidez';
import { Hoje } from './components/Hoje';
import { alertasDoDia, destaquesDoDia } from './alertas';
import { ProbabilityPanel } from './components/ProbabilityPanel';
import { ListaTriagem } from './components/ListaTriagem';
import { TabelaTriagem, PRIMEIRA_ORDEM, ROTULO_COLUNA, type ChaveOrdem, type LinhaTriagem } from './components/TabelaTriagem';
import { FaixaConfianca, AvisoReserva, type ItemConfianca } from './components/Confianca';
import { parseDataHora, dataBR, frescorPreco, frescorPregao, rotuloDados, type Frescor } from './frescor';
import { getProbResumo, type ProbResumo } from './services/probService';
import { liquidezSerie, liquidezAtivo, brlCompacto, NIVEL_LABEL, LIQ, type LiquidezSerie, type LiquidezAtivo, type NivelLiquidez } from './liquidez';
import { GuideTip, RegimeGuide, VolGuide, MonteCarloGuide, FaixaGuide, MatrizGuide, ColVIGuide, ColDeltaGuide, ColJustoGuide, ColEdgeGuide, ColPExercGuide, type GuideCtx, type ColCtx } from './components/QuantGuides';
import { cn, fmtBRL, fmtNum, fmtInt, fmtPct, fmtVar, fmtProb, fmtData, SEM_DADO, type OptionData } from './utils';
import { COR, TOOLTIP_STYLE } from './tokens';
import { calcIV, calcGreeks, bsPrice, normCDF } from './blackScholes';
import { bayesianUpdate, bayesianSensitivity } from './bayesian';
import {
  TrendingUp,
  TrendingDown,
  BarChart3,
  Search,
  DollarSign,
  Layers,
  RefreshCw,
  AlertTriangle,
  ChevronLeft,
  X,
  Calendar,
  Target,
  Percent,
  SlidersHorizontal,
  Droplets,
  Filter,
} from 'lucide-react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Cell,
} from 'recharts';
import { motion, AnimatePresence } from 'motion/react';

// Tickers fixos exibidos sempre na tela inicial (em ordem)
const FIXED_TICKERS = [
  'RAIZ4', 'QUAL3', 'CVCB3', 'PCAR3', 'COGN3', 'LWSA3', 'VAMO3', 'ANIM3', 'BEEF3', 'BMGB4',
  'CMIN3', 'GMAT3', 'CSAN3', 'POMO4', 'USIM5', 'PETR4', 'VALE3', 'ITUB4', 'BBAS3', 'BBDC4',
];

/** Erros de rede ("HTTP 500", "Failed to fetch") viram frase; motivos do servidor passam como vieram. */
function motivoProbLegivel(m?: string): string {
  if (!m) return 'probabilidade ainda não calculada';
  if (/^HTTP \d|fetch|network|timeout|abort/i.test(m)) return 'o servidor não respondeu ao pedido da probabilidade';
  return m.replace(/\.$/, '');
}

// ---------------------------------------------------------------------------
// App
// ---------------------------------------------------------------------------
export default function App() {
  const [me, setMe] = useState<{ email: string | null; logoutUrl: string | null } | null>(null);
  useEffect(() => { getMe().then(setMe); }, []);
  const [response, setResponse] = useState<StocksResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [updateMsg, setUpdateMsg] = useState<string | null>(null);

  const [searchTerm, setSearchTerm] = useState('');
  // Padrão: ranking do modelo (P(alta) 3m, do maior para o menor)
  const [sortConfig, setSortConfig] = useState<{ key: ChaveOrdem; direction: 'asc' | 'desc' } | null>(
    { key: 'pAlta3m', direction: 'desc' }
  );
  const [selectedTicker, setSelectedTicker] = useState<string | null>(null);
  // Ticker com o drawer de opções aberto
  const [drawerTicker, setDrawerTicker] = useState<string | null>(null);
  const [optionsCache, setOptionsCache] = useState<Record<string, OptionData[]>>({});
  const [loadingOptions, setLoadingOptions] = useState<string | null>(null);
  const [probResumo, setProbResumo] = useState<ProbResumo | null>(null);
  const [probTicker, setProbTicker] = useState<string | null>(null);

  const abrirOpcoes = async (ticker: string) => {
    setSelectedTicker(ticker);
    setDrawerTicker(ticker);
    // Busca opções ao abrir (se ainda não tem no cache)
    if (!optionsCache[ticker]) {
      setLoadingOptions(ticker);
      const opcoes = await getOptions(ticker);
      setOptionsCache((prev) => ({ ...prev, [ticker]: opcoes }));
      setLoadingOptions(null);
    }
  };

  // ---- carregamento inicial ------------------------------------------------
  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    // Avisa após 5s que o servidor pode estar iniciando (cold start Render)
    const wakeupTimer = setTimeout(() => {
      setError('Servidor iniciando, aguarde...');
    }, 5000);
    try {
      const res = await getStocks();
      clearTimeout(wakeupTimer);
      setError(null);
      setResponse(res);
      
      const newCache: Record<string, OptionData[]> = {};
      res.stocks.forEach(s => {
        if (s.opcoes && s.opcoes.length > 0) {
          newCache[s.ticker] = s.opcoes;
        }
      });
      setOptionsCache(prev => ({ ...prev, ...newCache }));

      if (!selectedTicker) {
        const first = FIXED_TICKERS.find(t => res.stocks.some(s => s.ticker === t));
        if (first) setSelectedTicker(first);
      }
    } catch (err: any) {
      clearTimeout(wakeupTimer);
      setError(err?.message ?? 'Erro desconhecido ao carregar dados.');
    } finally {
      setLoading(false);
    }
  }, [selectedTicker]);

  useEffect(() => { loadData(); }, []);

  // ---- probabilidade de alta (calculada uma vez por dia, após o pregão) -----
  useEffect(() => {
    let vivo = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const carregar = async () => {
      const r = await getProbResumo();
      if (!vivo) return;
      setProbResumo(r);
      // Enquanto o cálculo roda, confere de novo a cada 30 s
      if (r.emAndamento) timer = setTimeout(carregar, 30_000);
    };
    carregar();
    return () => { vivo = false; if (timer) clearTimeout(timer); };
  }, []);

  // ---- atualização via API -------------------------------------------------
  const handleRefresh = async () => {
    if (refreshing) return;
    
    const targetTicker = searchTerm.trim() ? searchTerm.trim().toUpperCase() : undefined;
    
    setRefreshing(true);
    setUpdateMsg(targetTicker ? `Atualizando ${targetTicker}…` : 'Atualizando todos os dados…');
    const { ok, mensagem } = await triggerUpdate(targetTicker);
    setUpdateMsg(ok ? 'Atualização iniciada. A tabela recarrega quando terminar.' : `Não foi possível atualizar: ${mensagem ?? 'servidor sem resposta'}. Tente de novo em alguns minutos.`);

    if (ok) {
      // Poll /api/status a cada 3s até updateInProgress=false (máx 90s)
      const maxWait = 90_000;
      const interval = 3_000;
      const start = Date.now();

      const poll = async () => {
        const { updateInProgress } = await getUpdateStatus();
        if (!updateInProgress || Date.now() - start >= maxWait) {
          await loadData();
          if (targetTicker) {
            abrirOpcoes(targetTicker);
          }
          setRefreshing(false);
          setUpdateMsg(null);
        } else {
          setTimeout(poll, interval);
        }
      };

      setTimeout(poll, interval);
    } else {
      setRefreshing(false);
      setTimeout(() => setUpdateMsg(null), 4000);
    }
  };

  const rawStocks = response?.stocks ?? [];
  // Ranking de P(alta) 3m entre todas as ações que o modelo calculou (1 = maior)
  const ranking = useMemo(() => {
    const lista = Object.entries(probResumo?.resumo ?? {})
      .map(([t, h]) => [t, h?.['3m']] as const)
      .filter((e): e is readonly [string, number] => e[1] != null)
      .sort((a, b) => b[1] - a[1]);
    return { mapa: new Map(lista.map(([t], i) => [t, i + 1])), total: lista.length };
  }, [probResumo]);
  const allStocks = useMemo<LinhaTriagem[]>(
    () => rawStocks.map((s) => ({
      ...s,
      pAlta3m: probResumo?.resumo?.[s.ticker]?.['3m'] ?? null,
      rank3m: ranking.mapa.get(s.ticker) ?? null,
    })),
    [rawStocks, probResumo, ranking]
  );
  const isLive = response?.isLive ?? false;
  const reserva = response != null && !isLive;
  const fonte = response?.fonte ?? '';
  const lastUpdate = response?.lastUpdate ?? allStocks[0]?.ultimaAtualizacao ?? '';
  // `volume` vem do COTAHIST em R$ (volume financeiro) quando o servidor tem o
  // arquivo da B3; sem ele, o update_stocks.py usa o volume do yfinance, que é
  // em QUANTIDADE de ações, e o CSV de reserva também. A unidade varia com a fonte.
  const volumeEmReais = isLive && /cotahist/i.test(fonte);

  // Idade dos dados (relógio atualizado a cada minuto)
  const [agora, setAgora] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setAgora(new Date()), 60_000);
    return () => clearInterval(t);
  }, []);
  const atualizadoEm = useMemo(() => parseDataHora(lastUpdate), [lastUpdate]);
  const frescorP = useMemo(() => {
    const f = frescorPreco(atualizadoEm, agora);
    return reserva ? { ...f, velho: true, titulo: `Fonte de reserva (CSV embutido): ${f.titulo}` } : f;
  }, [atualizadoEm, agora, reserva]);
  const itensConfianca = useMemo<ItemConfianca[]>(() => {
    const opcoes: Frescor = reserva
      ? { rotulo: 'fonte de reserva', velho: true, titulo: 'Sem servidor, as opções mostradas são exemplos fixos do código.' }
      : frescorPregao(response?.dataReferencia, agora, 'Opções (COTAHIST da B3)');
    const prob: Frescor = probResumo?.emAndamento && !probResumo.disponivel
      ? { rotulo: 'calculando…', velho: false, titulo: probResumo.motivo ?? 'Cálculo em andamento.' }
      : probResumo?.disponivel
        ? frescorPregao(probResumo.dataReferencia, agora, 'P(alta)')
        : { rotulo: 'indisponível', velho: true, titulo: reserva ? 'Sem servidor, não há probabilidade.' : `P(alta): ${motivoProbLegivel(probResumo?.motivo)}.` };
    return [
      { nome: 'Preço', frescor: frescorP },
      { nome: 'Opções', frescor: opcoes },
      { nome: 'P(alta)', frescor: prob },
    ];
  }, [reserva, response?.dataReferencia, probResumo, agora, frescorP]);

  // Mantém apenas os tickers fixos, na ordem definida
  const displayStocks = useMemo(() =>
    FIXED_TICKERS
      .map(t => allStocks.find(s => s.ticker === t))
      .filter((s): s is LinhaTriagem => s !== undefined),
    [allStocks]
  );

  const isSearching = searchTerm.trim().length > 0;

  // ---- filtro + ordenação --------------------------------------------------
  const filteredStocks = useMemo(() => {
    const termo = searchTerm.trim().toLowerCase();
    const source = isSearching ? allStocks : displayStocks;
    let stocks = source.filter(
      (s) =>
        s.ticker.toLowerCase().includes(termo) ||
        s.empresa.toLowerCase().includes(termo) ||
        s.setor.toLowerCase().includes(termo)
    );

    if (sortConfig) {
      const { key, direction } = sortConfig;
      const vazio = (v: unknown) => v == null || v === '' || v === 'N/A';
      stocks = [...stocks].sort((a, b) => {
        const aVal = a[key];
        const bVal = b[key];
        // Sem dado vai sempre para o fim, nas duas direções
        if (vazio(aVal) && vazio(bVal)) return 0;
        if (vazio(aVal)) return 1;
        if (vazio(bVal)) return -1;
        const c = typeof aVal === 'string' && typeof bVal === 'string'
          ? aVal.localeCompare(bVal, 'pt-BR')
          : (aVal as number) - (bVal as number);
        return direction === 'asc' ? c : -c;
      });
    }
    return stocks;
  }, [allStocks, displayStocks, isSearching, searchTerm, sortConfig]);

  // ---- coluna "Hoje" -------------------------------------------------------
  const destaques = useMemo(() => destaquesDoDia(displayStocks), [displayStocks]);
  const matrizVazia = !displayStocks.some((s) => s.pAlta3m != null && (s.volume ?? 0) > 0);
  const alertas = useMemo(() => alertasDoDia(displayStocks, itensConfianca, reserva), [displayStocks, itensConfianca, reserva]);

  // Primeiro clique: números do maior para o menor, textos de A a Z
  const handleSort = (key: ChaveOrdem) => {
    setSortConfig((prev) =>
      prev?.key === key
        ? { key, direction: prev.direction === 'asc' ? 'desc' : 'asc' }
        : { key, direction: PRIMEIRA_ORDEM[key] ?? 'asc' }
    );
  };

  /** Linha (tabela) ou item (lista do celular) visível de um ticker. */
  const elementoDaLinha = (ticker: string) =>
    Array.from(document.querySelectorAll<HTMLElement>(`[data-ticker="${ticker}"]`)).find((e) => e.offsetParent !== null) ?? null;

  // Clique no gráfico ou na coluna "Hoje" = clicar na linha: a tabela rola
  // até ela (fica atrás do drawer) e o drawer de opções abre
  const irParaLinha = (ticker: string) => {
    setSearchTerm('');
    requestAnimationFrame(() => {
      const el = elementoDaLinha(ticker);
      const reduz = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      el?.scrollIntoView({ block: 'center', behavior: reduz ? 'auto' : 'smooth' });
    });
    abrirOpcoes(ticker);
  };

  // Ao fechar o drawer, o foco volta para a linha que o abriu
  const fecharOpcoes = () => {
    const t = drawerTicker;
    setDrawerTicker(null);
    if (t) requestAnimationFrame(() => elementoDaLinha(t)?.focus({ preventScroll: true }));
  };

  const motivoSemProb = reserva
    ? 'o servidor está fora do ar'
    : probResumo && !probResumo.disponivel ? motivoProbLegivel(probResumo.motivo) : undefined;

  const ordemTexto = sortConfig
    ? `ordenadas por ${ROTULO_COLUNA[sortConfig.key] ?? sortConfig.key}, ${sortConfig.direction === 'desc' ? 'do maior para o menor' : 'do menor para o maior'}`
    : 'na ordem da carteira';

  // ---- estados de carregamento / erro --------------------------------------
  if (loading && !response) {
    return (
      <div className="min-h-screen bg-fundo flex items-center justify-center" role="status">
        <div className="text-center space-y-4">
          <div className="w-8 h-8 border-2 border-tinta border-t-transparent rounded-full animate-spin mx-auto" aria-hidden="true" />
          <p className="text-sm text-tinta-2">{error ?? 'Carregando dados da B3…'}</p>
        </div>
      </div>
    );
  }

  if (error && allStocks.length === 0) {
    return (
      <div className="min-h-screen bg-fundo flex items-center justify-center p-8">
        <div className="bg-superficie rounded-lg border border-linha p-8 max-w-md text-center space-y-4">
          <AlertTriangle className="w-8 h-8 text-tinta-2 mx-auto" aria-hidden="true" />
          <h2 className="font-semibold text-lg">Não foi possível carregar os dados</h2>
          <p className="text-sm text-tinta-2">{error}</p>
          <button
            onClick={loadData}
            className="h-10 px-5 bg-tinta text-white rounded-md text-sm font-medium hover:bg-tinta/90"
          >
            Tentar de novo
          </button>
        </div>
      </div>
    );
  }

  const tabela = (
    <>
      <div className="hidden sm:block">
        <TabelaTriagem
          linhas={filteredStocks}
          rankTotal={ranking.total}
          ordem={sortConfig}
          onOrdenar={handleSort}
          selecionado={selectedTicker}
          aberto={drawerTicker}
          onAbrir={abrirOpcoes}
          onAbrirProb={setProbTicker}
          volumeEmReais={volumeEmReais}
          reserva={reserva}
          motivoSemProb={motivoSemProb}
        />
      </div>
      <div className="sm:hidden">
        <ListaTriagem
          linhas={filteredStocks}
          rankTotal={ranking.total}
          ordem={sortConfig}
          onOrdenarPor={(key) => setSortConfig({ key, direction: PRIMEIRA_ORDEM[key] ?? 'asc' })}
          selecionado={selectedTicker}
          onAbrirOpcoes={abrirOpcoes}
          onAbrirProb={setProbTicker}
          volumeEmReais={volumeEmReais}
          reserva={reserva}
          motivoSemProb={motivoSemProb}
        />
      </div>
    </>
  );
  const acaoDrawer = drawerTicker ? allStocks.find((s) => s.ticker === drawerTicker) ?? null : null;

  // ---- render principal ----------------------------------------------------
  return (
    <div className="min-h-screen bg-fundo text-tinta">
      {reserva && (
        <AvisoReserva
          data={dataBR(atualizadoEm) ?? (lastUpdate || 'data desconhecida')}
          onTentar={loadData}
          tentando={loading}
        />
      )}

      <div className="max-w-7xl mx-auto px-4 md:px-8 pb-12">
        {/* Cabeçalho: busca, atualização e idade dos dados */}
        <header className="border-b border-linha">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-3 py-4">
            <h1 className="text-lg font-semibold mr-2">Stock Radar BR</h1>

            <div className="relative w-full sm:w-72 order-last sm:order-none">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-tinta-2" aria-hidden="true" />
              <input
                type="search"
                aria-label="Buscar ticker ou empresa"
                placeholder="Buscar ticker ou empresa"
                className="w-full h-10 pl-9 pr-9 bg-superficie border border-linha rounded-md text-sm placeholder:text-tinta-2 focus-visible:border-modelo"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
              />
              {isSearching && (
                <button
                  type="button"
                  aria-label="Limpar busca"
                  onClick={() => setSearchTerm('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded-sm text-tinta-2 hover:text-tinta"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={handleRefresh}
              disabled={refreshing}
              title={searchTerm.trim() ? `Baixar de novo os dados de ${searchTerm.toUpperCase()}` : 'Baixar de novo os dados de todas as ações'}
              className="inline-flex items-center gap-2 h-10 px-4 rounded-md text-sm font-medium bg-tinta text-white hover:bg-tinta/90 disabled:cursor-not-allowed disabled:bg-tinta/80"
            >
              <RefreshCw className={cn('w-4 h-4', refreshing && 'animate-spin')} aria-hidden="true" />
              {refreshing ? 'Atualizando…' : 'Atualizar dados'}
            </button>

            <p
              className={cn('ml-auto flex items-center gap-2 text-sm', frescorP.velho ? 'text-alerta-texto' : 'text-tinta-2')}
              title={frescorP.titulo}
            >
              <span aria-hidden="true" className={cn('w-2 h-2 rounded-full', frescorP.velho ? 'bg-alerta' : 'bg-tinta')} />
              {rotuloDados(atualizadoEm, agora)}
              {reserva && ' (reserva)'}
            </p>

            {me?.email && (
              <div className="flex items-center gap-2 pl-4 border-l border-linha">
                <span className="hidden md:inline text-xs text-tinta-2 max-w-[160px] truncate" title={me.email}>{me.email}</span>
                <a
                  href={me.logoutUrl ?? '/_oauth/logout'}
                  className="text-xs font-medium text-tinta-2 hover:text-tinta border border-linha rounded-md px-3 py-1.5"
                >
                  Sair
                </a>
              </div>
            )}
          </div>

          <div className="pb-3">
            <FaixaConfianca itens={itensConfianca} />
          </div>
        </header>

        {updateMsg && (
          <p role="status" className="mt-4 bg-superficie border border-linha rounded-md px-4 py-2.5 text-sm text-tinta">
            {updateMsg}
          </p>
        )}

        <div className="flex flex-col gap-6 mt-6">
        {isSearching ? (
          <section aria-labelledby="titulo-tabela" className="bg-superficie rounded-lg border border-linha overflow-hidden">
            <div className="px-5 py-4 border-b border-linha">
              <h2 id="titulo-tabela" className="font-semibold text-base">Resultados para “{searchTerm.trim()}”</h2>
              <p className="text-xs text-tinta-2 mt-0.5">
                {filteredStocks.length === 0
                  ? 'Nenhuma ação encontrada. Confira o ticker ou use “Atualizar dados” para buscá-la na B3.'
                  : `${filteredStocks.length} ${filteredStocks.length === 1 ? 'ação' : 'ações'}, ${ordemTexto}`}
              </p>
            </div>
            {filteredStocks.length > 0 && tabela}
          </section>
        ) : (
          <>
            {/* Matriz P(alta) × liquidez e coluna "Hoje".
                Sem pontos na matriz (ex.: modo de reserva), "Hoje" ocupa a
                largura principal e o aviso da matriz vai para a lateral. */}
            {(() => {
              const matriz = (
                <MatrizProbLiquidez
                  linhas={displayStocks}
                  rankTotal={ranking.total}
                  selecionado={selectedTicker}
                  onSelecionar={irParaLinha}
                  volumeEmReais={volumeEmReais}
                  reserva={reserva}
                  motivoSemProb={motivoSemProb}
                />
              );
              const hoje = (largo: boolean) => (
                <Hoje
                  altas={destaques.altas}
                  baixas={destaques.baixas}
                  alertas={alertas}
                  referencia={reserva ? `dados de ${dataBR(atualizadoEm) ?? lastUpdate}` : itensConfianca[1].frescor.rotulo}
                  reserva={reserva}
                  onSelecionar={irParaLinha}
                  layout={largo ? 'largo' : 'coluna'}
                />
              );
              return matrizVazia ? (
                <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
                  <div className="xl:col-span-2">{hoje(true)}</div>
                  <div className="flex flex-col gap-4">
                    {matriz}
                    <FafDashboardCard />
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
                  <div className="xl:col-span-2 order-2 sm:order-none">{matriz}</div>
                  <div className="flex flex-col gap-4">
                    <div className="flex-1">{hoje(false)}</div>
                    <FafDashboardCard />
                  </div>
                </div>
              );
            })()}

            {/* Tabela de triagem (no celular vem antes da matriz) */}
            <section aria-labelledby="titulo-tabela" className="bg-superficie rounded-lg border border-linha overflow-hidden order-first sm:order-none">
              <div className="px-5 py-4 border-b border-linha flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
                <div>
                  <h2 id="titulo-tabela" className="font-semibold text-base">Triagem</h2>
                  <p className="text-xs text-tinta-2 mt-0.5">{filteredStocks.length} ações, {ordemTexto}</p>
                </div>
                <p className="text-xs text-tinta-2 max-w-md">
                  O modelo é melhor em ordenar as ações do que em acertar o nível da probabilidade: compare pelo <span className="text-modelo font-medium">#ranking</span>.
                </p>
              </div>
              {tabela}
            </section>
          </>
        )}
        </div>

        {/* Opções da ação (drawer) */}
        <AnimatePresence>
          {acaoDrawer && (
            <DrawerOpcoes
              key={acaoDrawer.ticker}
              acao={acaoDrawer}
              rankTotal={ranking.total}
              reserva={reserva}
              opts={optionsCache[acaoDrawer.ticker]}
              isLoading={loadingOptions === acaoDrawer.ticker || !optionsCache[acaoDrawer.ticker]}
              onClose={fecharOpcoes}
              onAbrirProb={setProbTicker}
            />
          )}
        </AnimatePresence>

        {/* Probabilidade de alta (painel lateral) */}
        <AnimatePresence>
          {probTicker && (
            <ProbabilityPanel
              ticker={probTicker}
              empresa={allStocks.find((s) => s.ticker === probTicker)?.empresa}
              onClose={() => setProbTicker(null)}
            />
          )}
        </AnimatePresence>

        <footer className="pt-10 text-center space-y-1">
          <p className="text-xs text-tinta-2">
            Fonte: {fonte || 'desconhecida'}. Não representa recomendação de investimento.
          </p>
        </footer>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// Moneyness helpers (alinhado com padrão da main)
// ---------------------------------------------------------------------------
function getMoneyness(strike: number | null, currentPrice: number, tipo: 'CALL' | 'PUT'): 'ITM' | 'ATM' | 'OTM' {
  if (strike === null) return 'OTM';
  const diff = Math.abs(strike - currentPrice) / currentPrice;
  if (diff <= 0.02) return 'ATM';
  if (tipo === 'CALL') return strike < currentPrice ? 'ITM' : 'OTM';
  return strike > currentPrice ? 'ITM' : 'OTM';
}

function MoneynessBadge({ moneyness }: { moneyness: 'ITM' | 'ATM' | 'OTM' }) {
  const styles = {
    ITM: 'bg-tinta text-white border-tinta',
    ATM: 'bg-white text-tinta border-tinta',
    OTM: 'bg-white text-tinta-2 border-linha',
  };
  return (
    <span translate="no" className={`inline-block px-1.5 rounded-sm border text-xs font-medium ${styles[moneyness]}`}>
      {moneyness}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Option Detail Modal
// ---------------------------------------------------------------------------
function OptionDetailModal({
  opt,
  stockPrice,
  stockTicker,
  serieChain,
  onClose,
}: {
  opt: OptionData;
  stockPrice: number;
  stockTicker: string;
  /** Séries do mesmo tipo e vencimento (COTAHIST), para liquidez e para a análise IA */
  serieChain?: OptionData[];
  onClose: () => void;
}) {
  const liq = liquidezSerie(opt);
  const status = getMoneyness(opt.strike, stockPrice, opt.tipo);
  const daysToExpiry = opt.vencimento
    ? Math.max(0, Math.ceil((new Date(opt.vencimento + 'T12:00:00Z').getTime() - Date.now()) / 86400000))
    : null;
  const intrinsic = opt.strike != null
    ? Math.max(0, opt.tipo === 'CALL' ? stockPrice - opt.strike : opt.strike - stockPrice)
    : null;
  const timeValue = opt.preco != null && intrinsic != null ? Math.max(0, opt.preco - intrinsic) : null;
  const moneynessPct = opt.strike ? ((stockPrice - opt.strike) / opt.strike) * 100 : null;

  // Esc fecha só este painel (o drawer de opções embaixo continua aberto)
  const fecharRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    fecharRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); onClose(); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  // Dados ao vivo (bid/ask via yfinance)
  const [liveData, setLiveData] = useState<LiveOptionData | null>(null);
  const [liveChain, setLiveChain] = useState<LiveOptionData[]>([]);
  const [liveLoading, setLiveLoading] = useState(true);
  const [liveAviso, setLiveAviso] = useState<string | null>(null);

  useEffect(() => {
    setLiveLoading(true);
    setLiveData(null);
    setLiveChain([]);
    getOptionsLive(stockTicker).then(({ opcoes, aviso }) => {
      // Cadeia: todas as opções do mesmo tipo e vencimento, ordenadas por strike
      const chain = opcoes
        .filter((o) => o.tipo === opt.tipo && o.vencimento === opt.vencimento)
        .sort((a, b) => (a.strike ?? 0) - (b.strike ?? 0));
      setLiveChain(chain);
      // Tenta casar por strike + tipo + vencimento (yfinance usa formato diferente de ticker)
      const match = chain.find((o) => o.strike === opt.strike) ?? null;
      setLiveData(match);
      setLiveAviso(aviso ?? (opcoes.length === 0 ? 'Dados ao vivo indisponíveis no Yahoo Finance para este ticker.' : null));
      setLiveLoading(false);
    });
  }, [opt.tipo, opt.strike, opt.vencimento, stockTicker]);

  // Análise IA
  const [aiAnalysis, setAiAnalysis] = useState<AnalyzeResult | null>(null);
  const [aiChain, setAiChain] = useState<ChainRow[]>([]);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  // Histórico da estratégia (Bayesian) — vitórias/derrotas reais, persistidos por ticker
  const bayesKey = `bayes:${stockTicker}`;
  const [wins, setWins] = useState(0);
  const [losses, setLosses] = useState(0);
  useEffect(() => {
    try {
      const raw = localStorage.getItem(bayesKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        setWins(Number(parsed.wins) || 0);
        setLosses(Number(parsed.losses) || 0);
      } else {
        setWins(0);
        setLosses(0);
      }
    } catch {
      setWins(0);
      setLosses(0);
    }
  }, [bayesKey]);
  const saveHistory = (w: number, l: number) => {
    setWins(w);
    setLosses(l);
    try {
      localStorage.setItem(bayesKey, JSON.stringify({ wins: w, losses: l }));
    } catch { /* ignora indisponibilidade de localStorage */ }
  };
  // Prior Beta(1,1) (uniforme) — só envia Bayesian real se houver histórico informado.
  // Inclui análise de sensibilidade à correlação entre trades (ρ = 0 / 0,3 / 0,5).
  const bayesian = (wins > 0 || losses > 0)
    ? (() => { const s = bayesianUpdate(wins, losses, 1, 1); return {
        wins: s.wins, losses: s.losses,
        priorAlpha: s.priorAlpha, priorBeta: s.priorBeta,
        posteriorAlpha: s.posteriorAlpha, posteriorBeta: s.posteriorBeta,
        winRateMap: s.winRateMap, probOver50: s.probOver50,
        sensitivity: bayesianSensitivity(wins, losses, [0, 0.3, 0.5], 1, 1),
      }; })()
    : null;

  // Black-Scholes calculations (usa IV do yfinance se disponível, senão calcula)
  const SELIC = 0.1375; // taxa livre de risco Brasil
  const T = daysToExpiry != null ? daysToExpiry / 365 : 0;
  const ivYf = liveData?.impliedVolatility ?? null;
  const ivBs = opt.preco != null && opt.strike != null
    ? calcIV(opt.tipo, stockPrice, opt.strike, T, SELIC, opt.preco)
    : null;
  const iv = ivYf ?? ivBs;
  const greeks = iv != null && opt.strike != null
    ? calcGreeks(opt.tipo, stockPrice, opt.strike, T, SELIC, iv)
    : null;

  // Probabilidade de exercício (risco-neutro): N(d2) para CALL, N(-d2) para PUT
  const pExercicio = (K: number, sigma: number): number | null => {
    if (T <= 0 || sigma <= 0 || stockPrice <= 0 || K <= 0) return null;
    const d2 = (Math.log(stockPrice / K) + (SELIC - 0.5 * sigma * sigma) * T) / (sigma * Math.sqrt(T));
    return opt.tipo === 'CALL' ? normCDF(d2) : normCDF(-d2);
  };

  // Monta a cadeia (todos os strikes) com BS teórico e P(exercício) calculados aqui.
  // Usa os dados ao vivo quando há cadeia; caso contrário, cai para a opção única.
  const buildAnalysisChain = (): ChainRow[] => {
    const cotahistChain = (serieChain ?? []).map((o) => ({
      ticker: o.ticker, tipo: o.tipo, strike: o.strike, preco: o.preco, bid: o.bid ?? null, ask: o.ask ?? null,
      volume: null, openInterest: null, impliedVolatility: null, vencimento: o.vencimento,
    }));
    const fonte = liveChain.length > 0
      ? liveChain
      : cotahistChain.length > 0
        ? cotahistChain
        : [{ ticker: opt.ticker, tipo: opt.tipo, strike: opt.strike, preco: opt.preco, bid: liveData?.bid ?? opt.bid ?? null, ask: liveData?.ask ?? opt.ask ?? null, volume: liveData?.volume ?? null, openInterest: liveData?.openInterest ?? null, impliedVolatility: ivYf, vencimento: opt.vencimento }];
    // Liquidez por strike (COTAHIST), também quando a cadeia vem do yfinance
    const liqPorStrike = new Map<string, LiquidezSerie | null>();
    for (const o of [...(serieChain ?? []), opt]) liqPorStrike.set(o.strike?.toFixed(2) ?? '', liquidezSerie(o));
    return fonte.map((o) => {
      const lq = liqPorStrike.get(o.strike?.toFixed(2) ?? '') ?? null;
      const K = o.strike;
      const ivRow = K != null
        ? (o.impliedVolatility ?? (o.preco != null ? calcIV(opt.tipo, stockPrice, K, T, SELIC, o.preco) : null))
        : null;
      const greeksRow = ivRow != null && K != null ? calcGreeks(opt.tipo, stockPrice, K, T, SELIC, ivRow) : null;
      return {
        ticker: o.ticker,
        strike: K,
        ultimo: o.preco,
        bid: o.bid,
        ask: o.ask,
        volume: o.volume,
        openInterest: o.openInterest,
        iv: ivRow,
        delta: greeksRow?.delta ?? null,
        bsTeorico: ivRow != null && K != null ? bsPrice(opt.tipo, stockPrice, K, T, SELIC, ivRow) : null,
        pExercicio: ivRow != null && K != null ? pExercicio(K, ivRow) : null,
        focus: o.strike === opt.strike,
        liquidez: lq ? NIVEL_LABEL[lq.nivel] : null,
        negociosDia: lq ? Math.round(lq.negociosDia * 10) / 10 : null,
        volumeDia: lq ? Math.round(lq.volumeDia) : null,
        spread: lq?.spread ?? null,
      };
    });
  };

  return (
    <>
      <div className="fixed inset-0 z-40 bg-tinta/30" onClick={onClose} />
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-label={`Opção ${opt.ticker}`}
        initial={{ x: '100%' }}
        animate={{ x: 0 }}
        exit={{ x: '100%' }}
        transition={{ type: 'tween', duration: 0.24, ease: [0.2, 0.7, 0.2, 1] }}
        className="fixed top-0 right-0 z-50 w-full max-w-sm h-full bg-white border-l border-linha flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="border-b border-linha p-5 flex items-start justify-between">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2.5">
              <span className="font-mono font-semibold text-lg">{opt.ticker}</span>
              <MoneynessBadge moneyness={status} />
            </div>
            <div className="flex items-center gap-2">
              {opt.tipo === 'CALL' ? (
                <TrendingUp className="w-3.5 h-3.5 text-tinta-2" />
              ) : (
                <TrendingDown className="w-3.5 h-3.5 text-tinta-2" />
              )}
              <span className={`text-xs font-semibold text-tinta`}>
                {opt.tipo}, {opt.tipo === 'CALL' ? 'direito de compra' : 'direito de venda'}
              </span>
              <span className="font-mono text-xs text-tinta-2">({stockTicker})</span>
            </div>
          </div>
          <button
            ref={fecharRef}
            onClick={onClose}
            aria-label={`Fechar ${opt.ticker}`}
            className="p-1.5 rounded-md hover:bg-fundo text-tinta-2 hover:text-tinta"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Key metrics */}
          <div className="grid grid-cols-2 gap-3">
            <div className="bg-fundo rounded-md p-4 border border-linha">
              <div className="text-xs font-medium text-tinta-2 mb-1.5 flex items-center gap-1">
                <DollarSign className="w-3 h-3" /> Prêmio
              </div>
              <div className={`font-bold text-xl text-tinta`}>
                {fmtBRL(opt.preco)}
              </div>
            </div>
            <div className="bg-fundo rounded-md p-4 border border-linha">
              <div className="text-xs font-medium text-tinta-2 mb-1.5 flex items-center gap-1">
                <Target className="w-3 h-3" /> Strike
              </div>
              <div className="font-bold text-xl">{fmtBRL(opt.strike)}</div>
            </div>
          </div>

          {/* Situação */}
          <div className="bg-fundo rounded-md p-4 border border-linha space-y-3">
            <div className="text-xs font-medium text-tinta-2">Situação no mercado</div>
            <div className="flex items-center justify-between">
              <span className="text-sm text-tinta-2">Preço do ativo ({stockTicker})</span>
              <span className="font-bold text-sm">{fmtBRL(stockPrice)}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-sm text-tinta-2">Status</span>
              <div className="flex items-center gap-2">
                <MoneynessBadge moneyness={status} />
                <span className="text-xs text-tinta-2">
                  {status === 'ITM' ? '(no dinheiro)' : status === 'ATM' ? '(na batida)' : '(fora do dinheiro)'}
                </span>
              </div>
            </div>
            {moneynessPct !== null && (
              <div className="flex items-center justify-between">
                <span className="text-sm text-tinta-2 flex items-center gap-1">
                  <Percent className="w-3 h-3" /> Distância do strike
                </span>
                <span className={`text-sm font-bold ${moneynessPct > 0 ? 'text-alta' : moneynessPct < 0 ? 'text-baixa' : 'text-tinta-2'}`}>
                  {fmtVar(moneynessPct)}
                </span>
              </div>
            )}
          </div>

          {/* Liquidez */}
          {liq && <LiquidezDetalhe liq={liq} />}

          {/* Decomposição do prêmio */}
          {opt.preco != null && intrinsic !== null && timeValue !== null && (
            <div className="bg-fundo rounded-md p-4 border border-linha space-y-3">
              <div className="text-xs font-medium text-tinta-2">Decomposição do prêmio</div>
              <div className="flex items-center justify-between">
                <span className="text-sm text-tinta-2">Valor intrínseco</span>
                <span className="text-sm font-bold text-tinta">{fmtBRL(intrinsic)}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-sm text-tinta-2">Valor do tempo</span>
                <span className="text-sm font-bold text-tinta">{fmtBRL(timeValue)}</span>
              </div>
              {opt.preco > 0 && (
                <div className="space-y-1.5">
                  <div className="h-1.5 bg-fundo rounded-full overflow-hidden flex">
                    <div
                      className="h-full bg-tinta"
                      style={{ width: `${Math.min(100, (intrinsic / opt.preco) * 100)}%` }}
                    />
                    <div
                      className="h-full bg-tinta/30"
                      style={{ width: `${Math.min(100, (timeValue / opt.preco) * 100)}%` }}
                    />
                  </div>
                  <div className="flex justify-between text-xs text-tinta-2">
                    <span className="text-tinta">■ Intrínseco {fmtProb(intrinsic / opt.preco)}</span>
                    <span className="text-tinta-2">■ Tempo {fmtProb(timeValue / opt.preco)}</span>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Vencimento */}
          <div className="bg-fundo rounded-md p-4 border border-linha space-y-3">
            <div className="text-xs font-medium text-tinta-2 flex items-center gap-1">
              <Calendar className="w-3 h-3" /> Vencimento
            </div>
            <div className="flex items-center justify-between">
              <span className="text-sm text-tinta-2">Data de vencimento</span>
              <span className="text-sm font-bold">
                {fmtData(opt.vencimento)}
              </span>
            </div>
            {daysToExpiry !== null && (
              <div className="flex items-center justify-between">
                <span className="text-sm text-tinta-2">Dias até vencimento</span>
                <span className={`text-sm font-bold text-tinta`}>
                  {daysToExpiry} dias
                </span>
              </div>
            )}
          </div>

          {/* Gregas */}
          {greeks && iv != null ? (
            <div className="bg-fundo rounded-md p-4 border border-linha space-y-3">
              <div className="flex items-center justify-between">
                <div className="text-xs font-medium text-tinta-2">Gregas (Black-Scholes)</div>
                <span className="text-xs text-tinta-2">VI {fmtProb(iv, 1)}</span>
              </div>
              <div className="grid grid-cols-2 gap-x-4 gap-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs text-tinta-2">Δ Delta</span>
                  <span className={`text-xs font-bold text-tinta`}>
                    {fmtNum(greeks.delta, 4)}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-xs text-tinta-2">Γ Gamma</span>
                  <span className="text-xs font-medium text-tinta">
                    {fmtNum(greeks.gamma, 4)}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-xs text-tinta-2">Θ Theta/dia</span>
                  <span className="text-xs font-semibold text-tinta">
                    {fmtNum(greeks.theta, 4)}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-xs text-tinta-2">V Vega/1%</span>
                  <span className="text-xs font-medium text-tinta">
                    {fmtNum(greeks.vega, 4)}
                  </span>
                </div>
              </div>
              <div className="pt-1 border-t border-linha">
                <div className="text-xs text-tinta-2 leading-relaxed">
                  Calculadas com Black-Scholes · Selic {fmtProb(SELIC, 2)} · Baseado no último preço de fechamento
                </div>
              </div>
            </div>
          ) : T > 0 && opt.preco != null ? (
            <div className="bg-fundo rounded-md p-4 border border-linha">
              <div className="text-xs font-medium text-tinta-2 mb-2">Gregas</div>
              <p className="text-xs text-tinta-2">Não foi possível calcular a volatilidade implícita para esta opção.</p>
            </div>
          ) : null}

          {/* Bid / Ask ao vivo */}
          <div className={`rounded-md p-4 border space-y-3 bg-fundo border-linha`}>
            <div className="flex items-center justify-between">
              <div className={`text-xs font-medium text-tinta-2`}>
                Ofertas (Yahoo Finance)
              </div>
              {liveLoading ? (
                <RefreshCw className="w-3 h-3 animate-spin text-tinta-2" />
              ) : liveData ? (
                <span className="text-xs text-tinta-2">atraso de ~15 min</span>
              ) : null}
            </div>

            {liveLoading ? (
              <div className="flex items-center gap-2 py-2 text-tinta-2">
                <RefreshCw className="w-3 h-3 animate-spin" />
                <span className="text-xs">Buscando ofertas ao vivo…</span>
              </div>
            ) : liveData ? (
              <>
                <div className="flex items-center gap-3">
                  <div className="flex-1 text-center bg-white rounded-lg p-3 border border-linha">
                    <div className="text-xs text-tinta-2 font-medium mb-1">Bid</div>
                    <div className="text-base font-bold text-tinta">
                      {fmtBRL(liveData.bid)}
                    </div>
                  </div>
                  <div className="flex-1 text-center bg-white rounded-lg p-3 border border-linha">
                    <div className="text-xs text-tinta-2 font-medium mb-1">Ask</div>
                    <div className="text-base font-bold text-tinta">
                      {fmtBRL(liveData.ask)}
                    </div>
                  </div>
                  <div className="flex-1 text-center bg-white rounded-lg p-3 border border-linha">
                    <div className="text-xs text-tinta-2 font-medium mb-1">Último</div>
                    <div className={`text-base font-bold text-tinta`}>
                      {fmtBRL(liveData.preco ?? opt.preco)}
                    </div>
                  </div>
                </div>
                {(liveData.bid != null && liveData.ask != null) && (
                  <div className="flex items-center justify-between text-xs text-tinta-2">
                    <span>Spread</span>
                    <span className="font-bold">
                      {fmtBRL(liveData.ask - liveData.bid)}
                      {' '}
                      ({liveData.bid > 0 ? fmtProb((liveData.ask - liveData.bid) / liveData.bid, 1) : SEM_DADO})
                    </span>
                  </div>
                )}
                {(liveData.volume != null || liveData.openInterest != null) && (
                  <div className="grid grid-cols-2 gap-2 pt-1 border-t border-linha">
                    {liveData.volume != null && (
                      <div className="flex items-center justify-between">
                        <span className="text-xs text-tinta-2">Volume</span>
                        <span className="text-xs font-semibold">{fmtInt(liveData.volume)}</span>
                      </div>
                    )}
                    {liveData.openInterest != null && (
                      <div className="flex items-center justify-between">
                        <span className="text-xs text-tinta-2">Open Interest</span>
                        <span className="text-xs font-semibold">{fmtInt(liveData.openInterest)}</span>
                      </div>
                    )}
                  </div>
                )}
              </>
            ) : (
              <>
                <p className="text-xs text-alerta-texto leading-relaxed">
                  {liveAviso ?? 'Yahoo Finance não possui dados ao vivo para este contrato. O COTAHIST B3 registra apenas o preço de fechamento.'}
                </p>
                <div className="flex items-center gap-3">
                  <div className="flex-1 text-center bg-white rounded-lg p-2 border border-linha">
                    <div className="text-xs text-tinta-2 font-medium">Bid</div>
                    <div className="text-sm text-tinta-2">{SEM_DADO}</div>
                  </div>
                  <div className="flex-1 text-center bg-white rounded-lg p-2 border border-linha">
                    <div className="text-xs text-tinta-2 font-medium">Ask</div>
                    <div className="text-sm text-tinta-2">{SEM_DADO}</div>
                  </div>
                  <div className="flex-1 text-center bg-white rounded-lg p-2 border border-linha">
                    <div className="text-xs text-tinta-2 font-medium">Último</div>
                    <div className={`text-sm font-bold text-tinta`}>
                      {fmtBRL(opt.preco)}
                    </div>
                  </div>
                </div>
              </>
            )}
          </div>
          {/* Análise IA */}
          <div className="bg-modelo-claro rounded-md p-4 border border-modelo/30 space-y-3">
            <div className="flex items-center justify-between">
              <div className="text-xs font-medium text-modelo flex items-center gap-1.5">
                Análise por IA
              </div>
              {!aiAnalysis && !aiLoading && (
                <button
                  onClick={() => {
                    setAiLoading(true);
                    setAiError(null);
                    const chainSnapshot = buildAnalysisChain();
                    setAiChain(chainSnapshot);
                    analyzeOption({
                      opt: { ticker: opt.ticker, tipo: opt.tipo, strike: opt.strike, preco: opt.preco },
                      stockPrice,
                      stockTicker,
                      greeks,
                      iv,
                      daysToExpiry,
                      vencimento: opt.vencimento,
                      liveData: liveData ? { bid: liveData.bid, ask: liveData.ask, volume: liveData.volume, openInterest: liveData.openInterest } : null,
                      chain: chainSnapshot,
                      bayesian,
                    }).then((res) => {
                      if ('analise' in res) setAiAnalysis(res);
                      else setAiError(res.error);
                      setAiLoading(false);
                    }).catch(() => {
                      setAiError('Não foi possível conectar ao servidor.');
                      setAiLoading(false);
                    });
                  }}
                  className="text-xs font-semibold text-modelo bg-white border border-modelo/30 rounded-lg px-2.5 py-1 hover:bg-modelo-claro transition-colors"
                >
                  Analisar
                </button>
              )}
              {aiAnalysis && (
                <button
                  onClick={() => setAiAnalysis(null)}
                  className="text-xs text-modelo hover:underline"
                >
                  Limpar
                </button>
              )}
            </div>
            {!aiAnalysis && !aiLoading && (
              <div className="rounded-md bg-white border border-modelo/30 p-2.5 space-y-1.5">
                <div className="text-xs font-medium text-modelo">
                  Histórico da estratégia ({stockTicker})
                </div>
                <div className="flex items-center gap-3">
                  <label className="flex items-center gap-1.5 text-xs text-tinta-2">
                    Vitórias
                    <input
                      type="number" min={0} value={wins}
                      onChange={(e) => saveHistory(Math.max(0, Math.floor(Number(e.target.value) || 0)), losses)}
                      className="w-14 px-1.5 py-0.5 rounded border border-modelo/30 bg-white text-xs text-tinta"
                    />
                  </label>
                  <label className="flex items-center gap-1.5 text-xs text-tinta-2">
                    Derrotas
                    <input
                      type="number" min={0} value={losses}
                      onChange={(e) => saveHistory(wins, Math.max(0, Math.floor(Number(e.target.value) || 0)))}
                      className="w-14 px-1.5 py-0.5 rounded border border-modelo/30 bg-white text-xs text-tinta"
                    />
                  </label>
                </div>
                <p className="text-xs text-modelo leading-snug">
                  {bayesian
                    ? `Bayesian usará dados reais (${wins}W/${losses}L). Win rate MAP ${fmtProb(bayesian.winRateMap, 1)}.`
                    : 'Informe o histórico para a seção Bayesian usar dados reais; vazio = estimativa.'}
                </p>
                {bayesian?.sensitivity && (
                  <div className="pt-1 border-t border-modelo/30 space-y-1">
                    <div className="text-xs font-medium text-modelo">
                      P(acerto &gt; 50%) por correlação (ρ)
                    </div>
                    <div className="flex gap-1.5">
                      {bayesian.sensitivity.map((sc) => (
                        <div key={sc.rho} className="flex-1 rounded bg-modelo-claro border border-modelo/30 px-1.5 py-1 text-center">
                          <div className="text-xs text-modelo">
                            ρ = {fmtNum(sc.rho, 1)}{sc.rho === 0 ? ' (indep.)' : ''}
                          </div>
                          <div className="text-xs font-medium text-modelo">
                            {fmtProb(sc.probOver50)}
                          </div>
                          <div className="text-xs text-modelo">n_ef {fmtNum(sc.nEff, 1)}</div>
                        </div>
                      ))}
                    </div>
                    <p className="text-xs text-tinta-2 leading-snug">
                      ⚠️ Assume trades independentes. Trades no mesmo ticker/regime são correlacionados (ρ&gt;0) → confiança real menor. Win rate ≠ edge: acerto alto não implica expectância positiva.
                    </p>
                  </div>
                )}
              </div>
            )}
            {aiLoading && (
              <div className="flex items-center gap-2 py-2 text-modelo">
                <RefreshCw className="w-3 h-3 animate-spin" />
                <span className="text-xs">Gerando análise…</span>
              </div>
            )}
            {aiError && (
              <p className="text-xs text-baixa">{aiError}</p>
            )}
            {aiAnalysis && (
              <AiAnalysisCard
                result={aiAnalysis}
                chain={aiChain}
                stockTicker={stockTicker}
                stockPrice={stockPrice}
                daysToExpiry={daysToExpiry}
              />
            )}
            {!aiAnalysis && !aiLoading && !aiError && (
              <p className="text-xs text-modelo">Clique em "Analisar" para gerar uma análise com IA desta opção.</p>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="border-t border-linha p-4">
          <p className="text-xs text-tinta-2 text-center">
            Não representa recomendação de investimento
          </p>
        </div>
      </motion.div>
    </>
  );
}

// ---------------------------------------------------------------------------
// Camada quant (financial-analysis-framework)
// ---------------------------------------------------------------------------

function QuantCard({ label, children }: { label: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="bg-white border border-tinta/[0.07] rounded-md px-4 py-4 flex flex-col gap-1.5">
      <span className="text-xs font-medium text-tinta-2">{label}</span>
      {children}
    </div>
  );
}

function QuantStrip({
  quant,
  loading,
  venc,
  spot,
}: {
  quant: OptionsQuant | null;
  loading: boolean;
  venc: string;
  spot: number;
}) {
  if (loading) {
    return (
      <div className="flex items-center gap-2 text-xs text-tinta-2" role="status">
        <RefreshCw className="w-3.5 h-3.5 animate-spin" />
        {quant?.preparando
          ? quant.motivo
          : 'Calculando leitura quant (financial-analysis-framework)… o primeiro acesso do dia leva alguns segundos.'}
      </div>
    );
  }
  if (!quant) return null;
  if (!quant.disponivel) {
    return <div className="text-xs text-tinta-2">Leitura quant indisponível: {quant.motivo}</div>;
  }
  const v = quant.vencimentos?.[venc];
  const vencBr = venc ? fmtData(venc) : '';
  const vol = quant.vol;
  // Compara a implícita com a vol PREVISTA (se houver); senão, com a realizada 30d
  const gapRef =
    v?.ivAtm == null
      ? null
      : v.volPrev != null
        ? { gap: v.ivAtm - v.volPrev, base: 'prevista' }
        : quant.rv30 != null
          ? { gap: v.ivAtm - quant.rv30, base: 'realizada 30d' }
          : null;
  // posição do spot dentro da faixa p5–p95
  const span = v?.p5 != null && v?.p95 != null ? v.p95 - v.p5 : null;
  const spotPos = span ? Math.min(100, Math.max(0, ((spot - (v!.p5 as number)) / span) * 100)) : null;

  // Leitura atual para os guias de decisão (destacam a linha que vale agora)
  const pAlta = quant.regime
    ? (quant.regime.rotulo === 'Alta' ? quant.regime.prob : 1 - quant.regime.prob) * 100
    : null;
  const ivDec = v?.ivAtm != null ? v.ivAtm / 100 : null;
  const ivHalf = ivDec != null && v?.pregoes ? 1.645 * ivDec * Math.sqrt(v.pregoes / 252) : null;
  const guide: GuideCtx = {
    pAlta,
    razaoPrev: v?.ivAtm != null && v?.volPrev ? v.ivAtm / v.volPrev : null,
    razaoRv30: v?.ivAtm != null && (quant.vol?.rv30 ?? quant.rv30) ? v.ivAtm / ((quant.vol?.rv30 ?? quant.rv30) as number) : null,
    evento: !!quant.vol?.evento,
    probAlta: v?.probAlta ?? null,
    mcLargura: span && spot ? (span / 2 / spot) * 100 : null,
    ivLargura: ivHalf != null ? (Math.exp(ivHalf) - 1) * 100 : null,
    ivP5: ivHalf != null ? spot * Math.exp(-ivHalf) : null,
    ivP95: ivHalf != null ? spot * Math.exp(ivHalf) : null,
    mcP5: v?.p5 ?? null,
    mcP95: v?.p95 ?? null,
    spotPos,
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <BarChart3 className="w-4 h-4 text-modelo" />
        <h4 className="text-xs font-medium text-modelo">
          <GuideTip label="Leitura quant do ativo · até o vencimento" title="Combinando os cards: matriz Regime × Volatilidade">
            <MatrizGuide ctx={guide} />
          </GuideTip>
        </h4>
        <span className="text-xs text-tinta-2 basis-full sm:basis-auto sm:ml-auto">
          COTAHIST {quant.dataReferencia ? fmtData(quant.dataReferencia) : ''} · Selic {fmtPct(quant.selic)} · faf v{quant.faf}
        </span>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        <QuantCard label={<GuideTip label="Regime bayesiano" title="Regime bayesiano: como usar"><RegimeGuide ctx={guide} /></GuideTip>}>
          {quant.regime ? (
            <>
              <span className={cn('text-xl font-bold', quant.regime.rotulo === 'Alta' ? 'text-alta' : 'text-baixa')}>
                {quant.regime.rotulo}
              </span>
              <span className="text-xs text-tinta">
                P(regime de {quant.regime.rotulo.toLowerCase()}) = {fmtProb(quant.regime.prob)}
              </span>
              <span className="text-xs text-tinta-2">Mistura gaussiana, 2 regimes, {quant.regime.pregoes} pregões</span>
            </>
          ) : (
            <span className="text-sm text-tinta-2">Não calculado</span>
          )}
        </QuantCard>
        <QuantCard label={<GuideTip label="Volatilidade" title="Volatilidade: comprar ou vender opções?"><VolGuide ctx={guide} /></GuideTip>}>
          <div className="flex items-baseline gap-2">
            <span className="text-xl font-bold">{fmtPct(v?.ivAtm, 1)}</span>
            <span className="text-xs text-tinta">implícita ATM</span>
          </div>
          {v?.volPrev != null && (
            <span className="text-xs text-tinta" title="Previsão de volatilidade média até o vencimento; é a vol usada no preço justo e no Monte Carlo">
              Prevista ({vol?.metodoPrev ?? 'GARCH'}): <strong className="whitespace-nowrap">{fmtPct(v.volPrev, 1)}</strong>
            </span>
          )}
          <span className="text-xs text-tinta flex flex-wrap gap-x-2">
            <span>Realizada</span>
            <span className="whitespace-nowrap">10d {fmtPct(vol?.rv10, 1)}</span>
            <span className="whitespace-nowrap">30d {fmtPct(vol?.rv30 ?? quant.rv30, 1)}</span>
            <span className="whitespace-nowrap">60d {fmtPct(vol?.rv60, 1)}</span>
          </span>
          {vol?.rvRobusta30 != null && (
            <span className="text-xs text-tinta" title="Realizada de 30 dias com os retornos limitados a ±3 desvios robustos (MAD)">
              Robusta 30d: {fmtPct(vol.rvRobusta30, 1)}
            </span>
          )}
          {vol?.evento && vol.maiorMov && (
            <span className="text-xs font-semibold text-tinta">
              Realizada 30d inflada por evento: {fmtData(vol.maiorMov.data, true)} {fmtVar(vol.maiorMov.pct, 1)}
            </span>
          )}
          {gapRef != null && (
            <span className="text-xs font-semibold text-tinta">
              Implícita {fmtNum(Math.abs(gapRef.gap), 1)} p.p. {gapRef.gap < 0 ? 'abaixo' : 'acima'} da {gapRef.base}
            </span>
          )}
        </QuantCard>
        <QuantCard label={<GuideTip label={`Monte Carlo · ${v?.pregoes ?? '—'} pregões`} title="Monte Carlo: como usar" align="right"><MonteCarloGuide ctx={guide} /></GuideTip>}>
          <div className="flex items-baseline gap-2">
            <span className="text-xl font-bold">{fmtPct(v?.probAlta, 0)}</span>
            <span className="text-xs text-tinta">P(alta) até {vencBr}</span>
          </div>
          <span className="text-xs text-tinta">
            Faixa de 90%: {fmtBRL(v?.p5)} a {fmtBRL(v?.p95)}
          </span>
          <span className="text-xs text-tinta-2">
            {fmtInt(quant.simulacoes ?? 0)} trajetórias, deriva bayesiana
            {v?.volPrev != null ? `, vol prevista ${fmtPct(v.volPrev, 1)}` : ''}
          </span>
        </QuantCard>
        <QuantCard label={<GuideTip label="Faixa de preço até o vencimento" title="Faixa de preço: strikes, stops e alvos" align="right"><FaixaGuide ctx={guide} /></GuideTip>}>
          <div className="relative h-2.5 bg-fundo rounded-full mt-3">
            <div className="absolute inset-y-0 left-[5%] right-[5%] bg-modelo/40 rounded-full" />
            {spotPos != null && (
              <div className="absolute -top-1 w-0.5 h-[18px] bg-tinta" style={{ left: `${5 + spotPos * 0.9}%` }} />
            )}
          </div>
          <div className="flex justify-between text-xs text-tinta">
            <span>{fmtNum(v?.p5)}</span>
            <span className="font-bold text-tinta">spot {fmtNum(spot)}</span>
            <span>{fmtNum(v?.p95)}</span>
          </div>
        </QuantCard>
      </div>
    </div>
  );
}

function QuantHeaderCells({ ctx }: { ctx: ColCtx }) {
  const th = 'px-3 py-2 font-bold text-modelo text-right bg-modelo-claro whitespace-nowrap';
  return (
    <>
      <th className={cn(th, 'border-l border-modelo/20')}>
        <GuideTip label="VI" title="VI: volatilidade implícita da série"><ColVIGuide ctx={ctx} /></GuideTip>
      </th>
      <th className={th}>
        <GuideTip label="Δ" title="Δ (delta)"><ColDeltaGuide /></GuideTip>
      </th>
      <th className={th}>
        <GuideTip label="Justo" title="Justo: preço do modelo"><ColJustoGuide ctx={ctx} /></GuideTip>
      </th>
      <th className={th}>
        <GuideTip label="Mercado × justo" title="Mercado × justo" align="right"><ColEdgeGuide /></GuideTip>
      </th>
      <th className={th}>
        <GuideTip label="P(exerc.)" title="P(exerc.): probabilidade de exercício" align="right"><ColPExercGuide /></GuideTip>
      </th>
    </>
  );
}

function QuantCells({ q, loading }: { q: QuantSerie | undefined; loading: boolean }) {
  const td = 'px-3 py-2 text-right bg-modelo-claro whitespace-nowrap';
  if (!q) {
    const empty = loading ? '…' : '—';
    return (
      <>
        <td className={cn(td, 'border-l border-modelo/20 text-tinta-2')}>{empty}</td>
        <td className={cn(td, 'text-tinta-2')}>{empty}</td>
        <td className={cn(td, 'text-tinta-2')}>{empty}</td>
        <td className={cn(td, 'text-tinta-2')}>{empty}</td>
        <td className={cn(td, 'text-tinta-2')}>{empty}</td>
      </>
    );
  }
  const below = q.edgePct != null && q.edgePct < 0;
  return (
    <>
      <td className={cn(td, 'border-l border-modelo/20')}>{fmtPct(q.iv, 1)}</td>
      <td className={td}>{fmtNum(q.delta, 2, true)}</td>
      <td className={td}>{fmtBRL(q.justo)}</td>
      <td className={td}>
        {q.edgePct != null ? (
          <span
            className={cn(
              'text-xs font-bold px-1.5 py-0.5 rounded-md',
              below ? 'bg-alta-claro text-alta' : 'bg-baixa-claro text-baixa'
            )}
          >
            {fmtVar(q.edgePct, 0)} {below ? 'abaixo' : 'acima'}
          </span>
        ) : (
          '—'
        )}
      </td>
      <td className={td}>
        <div className="flex items-center justify-end gap-2">
          <div className="w-10 h-1.5 bg-fundo rounded-full overflow-hidden">
            <div className="h-full bg-modelo rounded-full" style={{ width: `${q.pExerc ?? 0}%` }} />
          </div>
          <span className="min-w-[32px]">{fmtPct(q.pExerc, 0)}</span>
        </div>
      </td>
    </>
  );
}

/**
 * Drawer de opções: abre ao clicar na linha (ou no ponto da matriz).
 * Esc ou o fundo fecham; o foco vai para o botão de fechar ao abrir e volta
 * para a linha ao fechar (App.fecharOpcoes).
 */
function DrawerOpcoes({
  acao, rankTotal, reserva, opts, isLoading, onClose, onAbrirProb,
}: {
  key?: string;
  acao: LinhaTriagem;
  rankTotal: number;
  reserva: boolean;
  opts: OptionData[] | undefined;
  isLoading: boolean;
  onClose: () => void;
  onAbrirProb: (ticker: string) => void;
}) {
  const fechar = useRef<HTMLButtonElement>(null);
  const painel = useRef<HTMLElement>(null);
  const tituloId = `drawer-${acao.ticker}`;

  useEffect(() => {
    fechar.current?.focus();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // Se há outro painel por cima (detalhe da série, P(alta)), ele fecha primeiro
      const dialogos = document.querySelectorAll('[role="dialog"]');
      if (dialogos[dialogos.length - 1] === painel.current) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = overflow; };
  }, [onClose]);

  const v = acao.varDia;
  const corVar = reserva || !v ? 'text-tinta-2' : v > 0 ? 'text-alta' : 'text-baixa';

  return (
    <>
      <motion.div
        className="fixed inset-0 z-30 bg-tinta/30"
        onClick={onClose}
        initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
        transition={{ duration: 0.18 }}
        aria-hidden="true"
      />
      <motion.aside
        ref={painel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={tituloId}
        initial={{ x: '100%' }} animate={{ x: 0 }} exit={{ x: '100%' }}
        transition={{ type: 'tween', duration: 0.24, ease: [0.2, 0.7, 0.2, 1] }}
        className="fixed inset-y-0 right-0 z-[35] w-full sm:w-[min(64rem,94vw)] bg-fundo border-l border-linha flex flex-col"
      >
        <header className="bg-superficie border-b border-linha px-5 py-4 flex items-start gap-4">
          <div className="min-w-0 flex-1">
            <h2 id={tituloId} className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span className="font-mono font-semibold text-lg">{acao.ticker}</span>
              <span className="text-sm text-tinta-2 truncate">{acao.empresa}</span>
            </h2>
            <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
              <span className={reserva ? 'text-tinta-2' : 'text-tinta'}>{fmtBRL(acao.preco)}</span>
              <span className={corVar}>{v == null ? 'sem variação no dia' : `${fmtVar(v)} no dia`}</span>
              {acao.pAlta3m != null && (
                <button
                  type="button"
                  onClick={() => onAbrirProb(acao.ticker)}
                  className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md border border-modelo/40 bg-modelo-claro text-modelo font-medium hover:border-modelo"
                >
                  P(alta) 3m {fmtProb(acao.pAlta3m)}
                  {acao.rank3m ? <span className="font-normal">#{acao.rank3m} de {rankTotal}</span> : null}
                </button>
              )}
            </div>
          </div>
          <button
            ref={fechar}
            type="button"
            onClick={onClose}
            aria-label={`Fechar opções de ${acao.ticker}`}
            className="p-2 -m-1 rounded-md text-tinta-2 hover:text-tinta hover:bg-fundo"
          >
            <X className="w-5 h-5" />
          </button>
        </header>

        <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-5 @container">
          <PainelOpcoes
            ticker={acao.ticker}
            currentPrice={acao.preco}
            opts={opts}
            isLoading={isLoading}
            reserva={reserva}
          />
        </div>

        <p className="border-t border-linha bg-superficie px-5 py-2.5 text-xs text-tinta-2">
          Não representa recomendação de investimento.
        </p>
      </motion.aside>
    </>
  );
}

/** Conteúdo do drawer de opções (antes era a linha expandida da tabela). */
function PainelOpcoes({
  ticker,
  isLoading,
  opts,
  currentPrice,
  reserva,
}: {
  ticker: string;
  isLoading: boolean;
  opts: OptionData[] | undefined;
  currentPrice: number;
  reserva: boolean;
}) {
  const [selectedOption, setSelectedOption] = useState<OptionData | null>(null);

  const vencimentos = useMemo(() => {
    if (!opts) return [];
    const v = new Set(opts.map((o) => o.vencimento));
    return Array.from(v).filter(Boolean).sort();
  }, [opts]);

  const [selectedVenc, setSelectedVenc] = useState<string>('');

  useEffect(() => {
    if (!selectedVenc && vencimentos.length > 0) {
      setSelectedVenc(vencimentos[0]);
    } else if (selectedVenc && !vencimentos.includes(selectedVenc) && vencimentos.length > 0) {
      setSelectedVenc(vencimentos[0]);
    }
  }, [vencimentos, selectedVenc]);

  const filteredOpts = useMemo(() => {
    if (!opts) return [];
    if (!selectedVenc) return opts;
    return opts.filter((o) => o.vencimento === selectedVenc);
  }, [opts, selectedVenc]);

  // Liquidez (COTAHIST): resumo do ativo e filtro "só séries líquidas"
  const liqAtivo = useMemo(() => liquidezAtivo(opts ?? []), [opts]);
  const liqMap = useMemo(() => {
    const m = new Map<string, LiquidezSerie | null>();
    for (const o of opts ?? []) m.set(o.ticker, liquidezSerie(o));
    return m;
  }, [opts]);
  const [soLiquidas, setSoLiquidas] = useState<boolean>(() => {
    try { return localStorage.getItem('soLiquidas') === '1'; } catch { return false; }
  });
  const toggleSoLiquidas = () => {
    setSoLiquidas((v) => {
      try { localStorage.setItem('soLiquidas', v ? '0' : '1'); } catch { /* sem storage */ }
      return !v;
    });
  };
  const liquida = (o: OptionData) => {
    const l = liqMap.get(o.ticker);
    return !l || l.nivel === 'alta' || l.nivel === 'media';
  };

  const callsTodas = filteredOpts.filter((o) => o.tipo === 'CALL');
  const putsTodas = filteredOpts.filter((o) => o.tipo === 'PUT');
  const calls = soLiquidas ? callsTodas.filter(liquida) : callsTodas;
  const puts = soLiquidas ? putsTodas.filter(liquida) : putsTodas;
  const ocultasCall = callsTodas.length - calls.length;
  const ocultasPut = putsTodas.length - puts.length;

  // Bid/Ask ao vivo (yfinance, ~15 min) para toda a cadeia do ticker
  const [liveMap, setLiveMap] = useState<Map<string, LiveOptionData>>(new Map());
  const [liveLoading, setLiveLoading] = useState(false);
  useEffect(() => {
    if (isLoading || !opts || opts.length === 0) return;
    // COTAHIST já trouxe as ofertas? Evita chamar o yfinance (lento e quase sempre vazio p/ B3)
    if (opts.every((o) => o.bid != null || o.ask != null)) return;
    let cancelled = false;
    setLiveLoading(true);
    getOptionsLive(ticker).then(({ opcoes }) => {
      if (cancelled) return;
      const m = new Map<string, LiveOptionData>();
      // yfinance usa outro formato de ticker: casa por tipo + vencimento + strike
      for (const o of opcoes) m.set(`${o.tipo}|${o.vencimento}|${o.strike?.toFixed(2)}`, o);
      setLiveMap(m);
      setLiveLoading(false);
    });
    return () => { cancelled = true; };
  }, [ticker, isLoading, opts]);

  // Camada quant (financial-analysis-framework) — calculada no servidor, cache diário
  const [quant, setQuant] = useState<OptionsQuant | null>(null);
  const [quantLoading, setQuantLoading] = useState(false);
  const [showQuant, setShowQuant] = useState<boolean>(() => {
    try { return localStorage.getItem('showQuant') !== '0'; } catch { return true; }
  });
  const toggleQuant = () => {
    setShowQuant((v) => {
      try { localStorage.setItem('showQuant', v ? '0' : '1'); } catch { /* sem storage */ }
      return !v;
    });
  };
  useEffect(() => {
    if (isLoading || !opts || opts.length === 0) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let tentativas = 0;
    setQuantLoading(true);
    setQuant(null);
    const buscar = () => {
      getOptionsQuant(ticker).then((q) => {
        if (cancelled) return;
        // Servidor ainda baixando o histórico da B3: tenta de novo (até ~15 min)
        if (q.preparando && tentativas < 60) {
          tentativas += 1;
          setQuant(q);
          timer = setTimeout(buscar, 15_000);
          return;
        }
        setQuant(q);
        setQuantLoading(false);
      });
    };
    buscar();
    return () => { cancelled = true; if (timer) clearTimeout(timer); };
  }, [ticker, isLoading, opts]);
  const quantOn = showQuant && (quantLoading || !!quant?.disponivel);
  const quantFor = (opt: OptionData): QuantSerie | undefined => quant?.series?.[opt.ticker];
  const vencQuant = quant?.vencimentos?.[selectedVenc];
  const colCtx: ColCtx = {
    ivAtm: vencQuant?.ivAtm ?? null,
    volPrev: vencQuant?.volPrev ?? null,
    metodo: quant?.vol?.metodoPrev,
  };

  const liveFor = (opt: OptionData) => liveMap.get(`${opt.tipo}|${opt.vencimento}|${opt.strike?.toFixed(2)}`);
  // Prioridade: oferta de fechamento do COTAHIST (rb3) > yfinance ao vivo
  const fmtLive = (v: number | null | undefined) =>
    v != null && v > 0 ? fmtBRL(v) : liveLoading ? '…' : SEM_DADO;

  return (
    <div>
        {isLoading ? (
          <div className="flex items-center justify-center gap-2 py-8 text-tinta-2" role="status">
            <RefreshCw className="w-4 h-4 animate-spin" aria-hidden="true" />
            <span className="text-sm">Carregando opções de {ticker}…</span>
          </div>
        ) : (opts ?? []).length === 0 ? (
          <div className="bg-superficie border border-linha rounded-lg p-5 space-y-1">
            <p className="text-sm font-medium text-tinta">{reserva ? `Sem opções de ${ticker} enquanto o servidor estiver fora do ar` : `Sem opções de ${ticker} no último pregão da B3`}</p>
            <p className="text-sm text-tinta-2">
              {reserva
                ? 'A fonte de reserva só traz exemplos de opções para duas ações. Use “Tentar de novo” na faixa do topo.'
                : 'Nenhuma série com vencimento futuro apareceu no arquivo COTAHIST. Ações sem opções listadas ou sem negócios recentes ficam de fora; confira na B3 se a ação tem séries abertas.'}
            </p>
          </div>
        ) : (
          <div className="space-y-6">
            {vencimentos.length > 0 ? (
              <div className="flex items-center gap-4">
                <label htmlFor={`venc-${ticker}`} className="text-sm font-medium text-tinta-2">
                  Vencimento
                </label>
                <div className="relative">
                  <select
                    id={`venc-${ticker}`}
                    className="appearance-none bg-white border border-linha rounded-md pl-3 pr-8 h-10 text-sm font-medium text-tinta cursor-pointer"
                    value={selectedVenc}
                    onChange={(e) => setSelectedVenc(e.target.value)}
                  >
                    {vencimentos.map((v) => (
                      <option key={v} value={v}>
                        {fmtData(v)}
                      </option>
                    ))}
                  </select>
                  <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center px-2 text-tinta-2">
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 9l-7 7-7-7"></path>
                    </svg>
                  </div>
                </div>
              </div>
            ) : null}

            {liqAtivo && <LiquidezResumo liq={liqAtivo} />}

            <QuantStrip quant={quant} loading={quantLoading} venc={selectedVenc} spot={currentPrice} />

            {(liqAtivo || quantLoading || quant?.disponivel) && (
              <div className="flex flex-wrap justify-end gap-2">
                {liqAtivo && (
                  <button
                    type="button"
                    onClick={toggleSoLiquidas}
                    aria-pressed={soLiquidas}
                    title="Esconde séries com liquidez baixa ou sem negócios nos últimos pregões"
                    className={cn(
                      'inline-flex items-center gap-2 min-h-[40px] px-4 rounded-full text-xs font-bold border transition-colors',
                      soLiquidas
                        ? 'bg-tinta text-white border-tinta hover:bg-tinta/85'
                        : 'bg-white text-tinta border-linha hover:bg-fundo'
                    )}
                  >
                    <Filter className="w-3.5 h-3.5" />
                    Só séries líquidas{soLiquidas ? ' ✓' : ''}
                  </button>
                )}
                {(quantLoading || quant?.disponivel) && (
                <button
                  type="button"
                  onClick={toggleQuant}
                  aria-pressed={showQuant}
                  className={cn(
                    'inline-flex items-center gap-2 min-h-[40px] px-4 rounded-full text-xs font-bold border transition-colors',
                    showQuant
                      ? 'bg-modelo text-white border-modelo hover:bg-modelo'
                      : 'bg-white text-modelo border-modelo/30 hover:bg-modelo-claro'
                  )}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  Colunas quant: {showQuant ? 'ligadas' : 'desligadas'}
                </button>
                )}
              </div>
            )}

            {/* CALL e PUT empilhadas: lado a lado a coluna de liquidez ficava fora da vista */}
            <div className="grid grid-cols-1 gap-8">
              {/* CALLS */}
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <TrendingUp className="w-4 h-4 text-tinta-2" />
                    <h4 className="text-xs font-semibold text-tinta">
                      CALL (direito de compra)
                    </h4>
                  </div>
                  {selectedVenc && (
                    <span className="text-xs text-tinta-2">
                      Vencimento {fmtData(selectedVenc)}
                    </span>
                  )}
                </div>
                <div className="bg-white rounded-md border border-linha overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-fundo border-b border-linha">
                      <tr>
                        <th className="px-4 py-2 font-medium text-tinta-2 whitespace-nowrap sticky left-0 z-[1] bg-fundo">Símbolo</th>
                        <th className="px-4 py-2 w-20 text-center"></th>
                        <th className="px-4 py-2 font-medium text-tinta-2 text-right">Strike</th>
                        <th className="px-4 py-2 font-medium text-tinta-2 text-right whitespace-nowrap" title="Melhor oferta de venda (ask) no fechamento do último pregão: quanto você paga para comprar">Compra</th>
                        <th className="px-4 py-2 font-medium text-tinta-2 text-right whitespace-nowrap" title="Melhor oferta de compra (bid) no fechamento do último pregão: quanto você recebe ao vender">Venda</th>
                        <th className="px-4 py-2 font-medium text-tinta-2 text-right whitespace-nowrap" title="Último negócio">Último</th>
                        <th className="px-4 py-2 font-medium text-tinta-2 whitespace-nowrap" title="Negócios e volume médios nos últimos pregões, e spread das ofertas no fechamento">Liquidez</th>
                        {quantOn && <QuantHeaderCells ctx={colCtx} />}
                      </tr>
                    </thead>
                    <tbody>
                      {calls.map((opt) => {
                        const moneyness = getMoneyness(opt.strike, currentPrice, 'CALL');
                        return (
                          <tr
                            key={opt.ticker}
                            className="border-b border-linha last:border-0 hover:bg-fundo transition-colors cursor-pointer"
                            onClick={() => setSelectedOption(opt)}
                          >
                            <td className="px-4 py-2 font-mono font-semibold whitespace-nowrap sticky left-0 z-[1] bg-white">{opt.ticker}</td>
                            <td className="px-4 py-2 w-20 text-center">
                              <MoneynessBadge moneyness={moneyness} />
                            </td>
                            <td className="px-4 py-2 text-right text-tinta-2 whitespace-nowrap">{fmtBRL(opt.strike)}</td>
                            <td className="px-4 py-2 text-right text-tinta whitespace-nowrap">
                              {fmtLive(opt.ask ?? liveFor(opt)?.ask)}
                            </td>
                            <td className="px-4 py-2 text-right text-tinta whitespace-nowrap">
                              {fmtLive(opt.bid ?? liveFor(opt)?.bid)}
                            </td>
                            <td className="px-4 py-2 text-right text-tinta font-semibold whitespace-nowrap">
                              {fmtBRL(opt.preco)}
                            </td>
                            <td className="px-4 py-2 whitespace-nowrap"><LiqBadge liq={liqMap.get(opt.ticker) ?? null} /></td>
                            {quantOn && <QuantCells q={quantFor(opt)} loading={quantLoading} />}
                          </tr>
                        );
                      })}
                      {calls.length > 0 && ocultasCall > 0 && (
                        <tr><td colSpan={quantOn ? 12 : 7} className="px-4 py-2 text-center text-xs text-tinta-2">{ocultasCall} série{ocultasCall > 1 ? 's' : ''} de baixa liquidez oculta{ocultasCall > 1 ? 's' : ''}</td></tr>
                      )}
                      {calls.length === 0 && (
                        <tr>
                          <td colSpan={quantOn ? 12 : 7} className="px-4 py-4 text-center text-tinta-2">
                            {ocultasCall > 0 ? `Nenhuma CALL líquida neste vencimento. ${ocultasCall} série${ocultasCall > 1 ? 's escondidas' : ' escondida'} pelo filtro “Só séries líquidas”.` : 'Sem séries de CALL neste vencimento no último pregão da B3. Escolha outro vencimento acima.'}
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* PUTS */}
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <TrendingDown className="w-4 h-4 text-tinta-2" />
                    <h4 className="text-xs font-semibold text-tinta">
                      PUT (direito de venda)
                    </h4>
                  </div>
                  {selectedVenc && (
                    <span className="text-xs text-tinta-2">
                      Vencimento {fmtData(selectedVenc)}
                    </span>
                  )}
                </div>
                <div className="bg-white rounded-md border border-linha overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-fundo border-b border-linha">
                      <tr>
                        <th className="px-4 py-2 font-medium text-tinta-2 whitespace-nowrap sticky left-0 z-[1] bg-fundo">Símbolo</th>
                        <th className="px-4 py-2 w-20 text-center"></th>
                        <th className="px-4 py-2 font-medium text-tinta-2 text-right">Strike</th>
                        <th className="px-4 py-2 font-medium text-tinta-2 text-right whitespace-nowrap" title="Melhor oferta de venda (ask) no fechamento do último pregão: quanto você paga para comprar">Compra</th>
                        <th className="px-4 py-2 font-medium text-tinta-2 text-right whitespace-nowrap" title="Melhor oferta de compra (bid) no fechamento do último pregão: quanto você recebe ao vender">Venda</th>
                        <th className="px-4 py-2 font-medium text-tinta-2 text-right whitespace-nowrap" title="Último negócio">Último</th>
                        <th className="px-4 py-2 font-medium text-tinta-2 whitespace-nowrap" title="Negócios e volume médios nos últimos pregões, e spread das ofertas no fechamento">Liquidez</th>
                        {quantOn && <QuantHeaderCells ctx={colCtx} />}
                      </tr>
                    </thead>
                    <tbody>
                      {puts.map((opt) => {
                        const moneyness = getMoneyness(opt.strike, currentPrice, 'PUT');
                        return (
                          <tr key={opt.ticker} className="border-b border-linha last:border-0 hover:bg-fundo transition-colors cursor-pointer" onClick={() => setSelectedOption(opt)}>
                            <td className="px-4 py-2 font-mono font-semibold whitespace-nowrap sticky left-0 z-[1] bg-white">{opt.ticker}</td>
                            <td className="px-4 py-2 w-20 text-center">
                              <MoneynessBadge moneyness={moneyness} />
                            </td>
                            <td className="px-4 py-2 text-right text-tinta-2 whitespace-nowrap">{fmtBRL(opt.strike)}</td>
                            <td className="px-4 py-2 text-right text-tinta whitespace-nowrap">
                              {fmtLive(opt.ask ?? liveFor(opt)?.ask)}
                            </td>
                            <td className="px-4 py-2 text-right text-tinta whitespace-nowrap">
                              {fmtLive(opt.bid ?? liveFor(opt)?.bid)}
                            </td>
                            <td className="px-4 py-2 text-right text-tinta font-semibold whitespace-nowrap">
                              {fmtBRL(opt.preco)}
                            </td>
                            <td className="px-4 py-2 whitespace-nowrap"><LiqBadge liq={liqMap.get(opt.ticker) ?? null} /></td>
                            {quantOn && <QuantCells q={quantFor(opt)} loading={quantLoading} />}
                          </tr>
                        );
                      })}
                      {puts.length > 0 && ocultasPut > 0 && (
                        <tr><td colSpan={quantOn ? 12 : 7} className="px-4 py-2 text-center text-xs text-tinta-2">{ocultasPut} série{ocultasPut > 1 ? 's' : ''} de baixa liquidez oculta{ocultasPut > 1 ? 's' : ''}</td></tr>
                      )}
                      {puts.length === 0 && (
                        <tr>
                          <td colSpan={quantOn ? 12 : 7} className="px-4 py-4 text-center text-tinta-2">
                            {ocultasPut > 0 ? `Nenhuma PUT líquida neste vencimento. ${ocultasPut} série${ocultasPut > 1 ? 's escondidas' : ' escondida'} pelo filtro “Só séries líquidas”.` : 'Sem séries de PUT neste vencimento no último pregão da B3. Escolha outro vencimento acima.'}
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>
        )}
        {/* Portal: o drawer tem transform e prenderia o position: fixed */}
        {createPortal(
        <AnimatePresence>
          {selectedOption && (
            <OptionDetailModal
              opt={selectedOption}
              stockPrice={currentPrice}
              stockTicker={ticker}
              serieChain={(opts ?? [])
                .filter((o) => o.tipo === selectedOption.tipo && o.vencimento === selectedOption.vencimento)
                .sort((a, b) => (a.strike ?? 0) - (b.strike ?? 0))}
              onClose={() => setSelectedOption(null)}
            />
          )}
        </AnimatePresence>,
        document.body)}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Liquidez das opções (COTAHIST): selo, resumo do ativo e detalhe da série
// ---------------------------------------------------------------------------
// Liquidez não é variação: medidor neutro de 3 pontos em vez de verde/âmbar/vermelho
const LIQ_PONTOS: Record<NivelLiquidez, number> = { alta: 3, media: 2, baixa: 1, sem: 0 };

function LiqMedidor({ nivel }: { nivel: NivelLiquidez }) {
  const n = LIQ_PONTOS[nivel];
  return (
    <span className="inline-flex items-center gap-0.5" aria-hidden="true">
      {[0, 1, 2].map((i) => (
        <span key={i} className={cn('w-1.5 h-1.5 rounded-full', i < n ? 'bg-tinta' : 'border border-tinta-2')} />
      ))}
    </span>
  );
}

const pctLiq = (x: number | null) => fmtProb(x, x != null && x < 0.1 ? 1 : 0);
const negTxt = (x: number) => (x >= 10 ? fmtInt(x) : fmtNum(x, 1));

function LiqBadge({ liq }: { liq: LiquidezSerie | null }) {
  if (!liq) return <span className="text-tinta-2">—</span>;
  const titulo = [
    `${negTxt(liq.negociosDia)} negócios/pregão`,
    `${brlCompacto(liq.volumeDia)}/pregão`,
    `negociou em ${liq.diasComNegocio} de ${liq.diasJanela} pregões`,
    liq.spread != null ? `spread no fechamento ${pctLiq(liq.spread)}${liq.umTick ? ' (1 centavo)' : ''}` : 'sem oferta dos dois lados no fechamento',
  ].join(' · ');
  return (
    <span title={titulo} className="inline-flex items-center gap-1.5 text-xs font-medium text-tinta">
      <LiqMedidor nivel={liq.nivel} />
      {NIVEL_LABEL[liq.nivel]}
    </span>
  );
}

function LiquidezResumo({ liq }: { liq: LiquidezAtivo }) {
  const liquidas = liq.porNivel.alta + liq.porNivel.media;
  return (
    <div className="bg-white rounded-md border border-linha px-4 py-3 flex flex-wrap items-center gap-x-5 gap-y-2">
      <div className="flex items-center gap-2">
        <Droplets className="w-4 h-4 text-tinta-2" />
        <span className="text-xs font-medium text-tinta-2">Liquidez das opções</span>
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-tinta">
          <LiqMedidor nivel={liq.nivel} />
          {NIVEL_LABEL[liq.nivel]}
        </span>
      </div>
      <span className="text-xs text-tinta">
        <span className="font-bold text-tinta">{liquidas}</span> de {liq.series} séries com liquidez alta ou média
      </span>
      <span className="text-xs text-tinta">
        <span className="font-bold text-tinta">{brlCompacto(liq.volumeDia)}</span>/pregão
      </span>
      <span className="text-xs text-tinta">
        <span className="font-bold text-tinta">{negTxt(liq.negociosDia)}</span> negócios/pregão
      </span>
      <span className="text-xs text-tinta-2 ml-auto">média de {liq.diasJanela} pregão{liq.diasJanela > 1 ? 's' : ''} · B3</span>
    </div>
  );
}

function LiquidezDetalhe({ liq }: { liq: LiquidezSerie }) {
  const spreadAlto = liq.spread != null && !liq.umTick && liq.spread > LIQ.spreadAlerta;
  return (
    <div className="bg-fundo rounded-md p-4 border border-linha space-y-3">
      <div className="flex items-center justify-between">
        <div className="text-xs font-medium text-tinta-2 flex items-center gap-1">
          <Droplets className="w-3 h-3" /> Liquidez
        </div>
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-tinta">
          <LiqMedidor nivel={liq.nivel} />
          {NIVEL_LABEL[liq.nivel]}
        </span>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div className="bg-white rounded-lg p-2.5 border border-linha">
          <div className="text-xs font-medium text-tinta-2">Negócios/pregão</div>
          <div className="font-bold text-sm mt-0.5">{negTxt(liq.negociosDia)}</div>
          <div className="text-xs text-tinta-2">em {liq.diasComNegocio} de {liq.diasJanela} pregões</div>
        </div>
        <div className="bg-white rounded-lg p-2.5 border border-linha">
          <div className="text-xs font-medium text-tinta-2">Volume/pregão</div>
          <div className="font-bold text-sm mt-0.5">{brlCompacto(liq.volumeDia)}</div>
        </div>
        <div className="bg-white rounded-lg p-2.5 border border-linha">
          <div className="text-xs font-medium text-tinta-2">Spread</div>
          <div className={cn('font-bold text-sm mt-0.5', spreadAlto && 'text-baixa')}>
            {pctLiq(liq.spread)}{liq.umTick ? ' · 1 centavo' : ''}
          </div>
          <div className="text-xs text-tinta-2">ofertas no fechamento</div>
        </div>
        <div className="bg-white rounded-lg p-2.5 border border-linha">
          <div className="text-xs font-medium text-tinta-2">Custo de ida e volta</div>
          <div className={cn('font-bold text-sm mt-0.5', spreadAlto && 'text-baixa')}>{pctLiq(liq.custoIdaVolta)}</div>
          <div className="text-xs text-tinta-2">comprar e vender na hora</div>
        </div>
      </div>
      {(spreadAlto || liq.nivel === 'baixa' || liq.nivel === 'sem') && (
        <div className="flex gap-2 rounded-md bg-fundo border border-linha px-3 py-2 text-xs text-tinta">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-px" />
          <span>
            {liq.nivel === 'baixa' || liq.nivel === 'sem'
              ? 'Poucos negócios: pode ser difícil sair da posição sem aceitar um preço pior. Prefira ordens limitadas.'
              : liq.nivel === 'alta' || liq.nivel === 'media'
                ? `Spread largo no fechamento (${pctLiq(liq.spread)}). Em série com bastante negócio isso costuma ser o livro esvaziado após o leilão; confira as ofertas durante o pregão.`
                : `Spread alto: só a diferença entre compra e venda custa ${pctLiq(liq.custoIdaVolta)} do prêmio. Use ordem limitada.`}
          </span>
        </div>
      )}
    </div>
  );
}
