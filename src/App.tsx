import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getStocks, getOptions, getOptionsLive, getOptionsQuant, analyzeOption, triggerUpdate, getUpdateStatus, getMe, type StocksResponse, type LiveOptionData, type ChainRow, type AnalyzeResult, type OptionsQuant, type QuantSerie } from './services/stockService';
import { AiAnalysisCard } from './components/AiAnalysisCard';
import { FafDashboardCard } from './components/FafDashboardCard';
import { ProbabilityPanel, ProbCell } from './components/ProbabilityPanel';
import { getProbResumo, type ProbResumo } from './services/probService';
import { liquidezSerie, liquidezAtivo, brlCompacto, NIVEL_LABEL, LIQ, type LiquidezSerie, type LiquidezAtivo, type NivelLiquidez } from './liquidez';
import { GuideTip, RegimeGuide, VolGuide, MonteCarloGuide, FaixaGuide, MatrizGuide, ColVIGuide, ColDeltaGuide, ColJustoGuide, ColEdgeGuide, ColPExercGuide, type GuideCtx, type ColCtx } from './components/QuantGuides';
import { cn, fmtBRL, fmtNum, fmtInt, fmtPct, fmtVar, fmtProb, fmtData, SEM_DADO, type StockData, type OptionData } from './utils';
import { COR, TOOLTIP_STYLE } from './tokens';
import { calcIV, calcGreeks, bsPrice, normCDF } from './blackScholes';
import { bayesianUpdate, bayesianSensitivity } from './bayesian';
import {
  TrendingUp,
  TrendingDown,
  BarChart3,
  Search,
  ArrowUpDown,
  Activity,
  DollarSign,
  Layers,
  RefreshCw,
  Wifi,
  WifiOff,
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
  const [sortConfig, setSortConfig] = useState<{ key: keyof StockData; direction: 'asc' | 'desc' } | null>(
    { key: 'varDia', direction: 'desc' }
  );
  const [selectedTicker, setSelectedTicker] = useState<string | null>(null);
  const [expandedTickers, setExpandedTickers] = useState<Set<string>>(new Set());
  const [optionsCache, setOptionsCache] = useState<Record<string, OptionData[]>>({});
  const [loadingOptions, setLoadingOptions] = useState<string | null>(null);
  const [showStocksList, setShowStocksList] = useState(false);
  const [probResumo, setProbResumo] = useState<ProbResumo | null>(null);
  const [probTicker, setProbTicker] = useState<string | null>(null);

  const toggleExpand = async (ticker: string) => {
    const isExpanded = expandedTickers.has(ticker);

    setExpandedTickers((prev) => {
      const next = new Set(prev);
      if (next.has(ticker)) next.delete(ticker);
      else next.add(ticker);
      return next;
    });

    // Busca opções ao expandir (se ainda não tem no cache)
    if (!isExpanded && !optionsCache[ticker]) {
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
    setUpdateMsg(ok ? 'Atualização iniciada. A tabela recarrega quando terminar.' : `Erro: ${mensagem}`);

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
            setSelectedTicker(targetTicker);
            if (!expandedTickers.has(targetTicker)) {
              setExpandedTickers(prev => new Set(prev).add(targetTicker));
            }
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
  const allStocks = useMemo(
    () => rawStocks.map((s) => ({ ...s, pAlta3m: probResumo?.resumo?.[s.ticker]?.['3m'] ?? null })),
    [rawStocks, probResumo]
  );
  const isLive = response?.isLive ?? false;
  const fonte = response?.fonte ?? '';
  const lastUpdate = response?.lastUpdate ?? allStocks[0]?.ultimaAtualizacao ?? '';

  // Mantém apenas os tickers fixos, na ordem definida
  const displayStocks = useMemo(() =>
    FIXED_TICKERS
      .map(t => allStocks.find(s => s.ticker === t))
      .filter((s): s is StockData => s !== undefined),
    [allStocks]
  );

  const isSearching = searchTerm.trim().length > 0;

  // ---- filtro + ordenação --------------------------------------------------
  const filteredStocks = useMemo(() => {
    const source = isSearching ? allStocks : displayStocks;
    let stocks = source.filter(
      (s) =>
        s.ticker.toLowerCase().includes(searchTerm.toLowerCase()) ||
        s.empresa.toLowerCase().includes(searchTerm.toLowerCase()) ||
        s.setor.toLowerCase().includes(searchTerm.toLowerCase())
    );

    if (sortConfig) {
      stocks = [...stocks].sort((a, b) => {
        const aVal = a[sortConfig.key];
        const bVal = b[sortConfig.key];
        if (aVal === null) return 1;
        if (bVal === null) return -1;
        if (aVal < bVal) return sortConfig.direction === 'asc' ? -1 : 1;
        if (aVal > bVal) return sortConfig.direction === 'asc' ? 1 : -1;
        return 0;
      });
    }
    return stocks;
  }, [allStocks, displayStocks, isSearching, searchTerm, sortConfig]);

  // ---- estatísticas --------------------------------------------------------
  const stats = useMemo(() => {
    if (displayStocks.length === 0)
      return { avgPrice: 0, topGainer: null, topLoser: null };

    const avgPrice = displayStocks.reduce((a, s) => a + s.preco, 0) / displayStocks.length;
    const topGainer = [...displayStocks].sort((a, b) => (b.varDia ?? -999) - (a.varDia ?? -999))[0];
    const topLoser = [...displayStocks].sort((a, b) => (a.varDia ?? 999) - (b.varDia ?? 999))[0];

    return { avgPrice, topGainer, topLoser };
  }, [displayStocks]);

  const handleSort = (key: keyof StockData) => {
    setSortConfig((prev) =>
      prev?.key === key && prev.direction === 'asc'
        ? { key, direction: 'desc' }
        : { key, direction: 'asc' }
    );
  };

  // ---- estados de carregamento / erro --------------------------------------
  if (loading) {
    return (
      <div className="min-h-screen bg-fundo flex items-center justify-center">
        <div className="text-center space-y-4">
          <div className="w-10 h-10 border-2 border-tinta border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-sm text-tinta-2">Carregando dados da B3…</p>
        </div>
      </div>
    );
  }

  if (error && allStocks.length === 0) {
    return (
      <div className="min-h-screen bg-fundo flex items-center justify-center p-8">
        <div className="bg-white rounded-lg border border-baixa/30 p-8 max-w-md text-center space-y-4">
          <AlertTriangle className="w-10 h-10 text-baixa mx-auto" />
          <h2 className="font-bold text-lg">Erro ao carregar dados</h2>
          <p className="text-sm text-tinta-2">{error}</p>
          <button
            onClick={loadData}
            className="px-6 py-2 bg-tinta text-white rounded-full text-sm hover:bg-tinta/80 transition-colors"
          >
            Tentar novamente
          </button>
        </div>
      </div>
    );
  }


  // ---- página: lista de ativos ---------------------------------------------
  if (showStocksList) {
    return (
      <div className="min-h-screen bg-fundo text-tinta font-sans">
        <div className="bg-white border-b border-linha px-6 py-4 flex items-center gap-4 sticky top-0 z-10">
          <button
            onClick={() => setShowStocksList(false)}
            className="p-2 rounded-full hover:bg-fundo transition-colors"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
          <div>
            <h2 className="font-bold text-lg">Carteira monitorada</h2>
            <p className="text-xs text-tinta-2">{displayStocks.length} ativos</p>
          </div>
        </div>
        <div className="max-w-2xl mx-auto p-6 space-y-2">
          {displayStocks.map((stock, idx) => (
            <motion.div
              key={stock.ticker}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: idx * 0.03 }}
              className="bg-white rounded-lg border border-linha px-5 py-4 flex items-center justify-between hover:border-tinta-2 transition-colors cursor-pointer"
              onClick={() => { setShowStocksList(false); setSelectedTicker(stock.ticker); }}
            >
              <div className="flex items-center gap-4">
                <span className="text-xs font-medium text-tinta-2 w-5 text-right">{idx + 1}</span>
                <div>
                  <p className="font-mono font-semibold text-sm">{stock.ticker}</p>
                  <p className="text-xs text-tinta-2 truncate max-w-[200px]">{stock.empresa}</p>
                </div>
              </div>
              <div className="text-right">
                <p className="font-bold text-sm">{fmtBRL(stock.preco)}</p>
                <p className={cn("text-xs", varClass(stock.varDia))}>
                  {fmtVar(stock.varDia)}
                </p>
              </div>
            </motion.div>
          ))}
        </div>
      </div>
    );
  }

  // ---- render principal ----------------------------------------------------
  return (
    <div className="min-h-screen bg-fundo text-tinta font-sans p-4 md:p-8">
      <div className="max-w-7xl mx-auto space-y-8">

        {/* Header */}
        <header className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-linha pb-6">
          <div>
            <h1 className="text-xl font-bold tracking-tight">Stock Radar BR</h1>
          </div>
          <div className="flex items-center gap-3 flex-wrap">
            {/* Badge de fonte */}
            <div className={cn(
              "flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium",
              isLive
                ? "bg-white text-tinta-2 border border-linha"
                : "bg-alerta-claro text-alerta-texto border border-alerta/50"
            )}>
              {isLive ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
              {isLive ? 'Dados ao vivo' : 'Dados de reserva'}
            </div>

            {/* Busca */}
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-tinta-2" />
              <input
                type="text"
                placeholder="Buscar ticker ou empresa"
                className="pl-10 pr-8 py-2 bg-white border border-linha rounded-full text-sm w-full md:w-64 transition-colors"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
              />
              {isSearching && (
                <button
                  onClick={() => setSearchTerm('')}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-tinta-2 hover:text-tinta-2"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Botão de pesquisar */}
            <button
              onClick={handleRefresh}
              disabled={refreshing}
              title={searchTerm.trim() ? `Baixar de novo os dados de ${searchTerm.toUpperCase()}` : "Baixar de novo os dados de todas as ações"}
              className={cn(
                "flex items-center gap-2 px-6 py-2.5 rounded-full text-sm font-bold transition-colors border",
                refreshing
                  ? "bg-tinta text-white/80 border-tinta cursor-not-allowed shadow-none"
                  : "bg-tinta text-white border-tinta hover:bg-tinta/90"
              )}
            >
              <RefreshCw className={cn("w-4 h-4", refreshing && "animate-spin")} />
              {refreshing ? 'Atualizando…' : 'Atualizar dados'}
            </button>

            {/* Última atualização */}
            <div className="hidden lg:block text-right">
              <p className="text-xs font-medium text-tinta-2">Última atualização</p>
              <p className="text-xs">{lastUpdate}</p>
            </div>

            {/* Usuário logado + sair */}
            {me?.email && (
              <div className="flex items-center gap-2 pl-3 border-l border-linha">
                <span className="hidden md:inline text-xs text-tinta-2 max-w-[160px] truncate" title={me.email}>{me.email}</span>
                <a
                  href={me.logoutUrl ?? '/_oauth/logout'}
                  className="text-xs font-semibold text-tinta-2 hover:text-tinta border border-linha rounded-full px-3 py-1.5 transition-colors"
                >
                  Sair
                </a>
              </div>
            )}
          </div>
        </header>

        {/* Mensagem de status da atualização */}
        <AnimatePresence>
          {updateMsg && (
            <motion.div
              initial={{ opacity: 0, y: -10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="bg-modelo-claro border border-modelo/30 rounded-md px-4 py-3 text-sm text-modelo"
            >
              {updateMsg}
            </motion.div>
          )}
        </AnimatePresence>

        {/* Vista de busca: só tabela */}
        {isSearching ? (
          <div className="bg-white rounded-lg border border-linha overflow-hidden">
            <div className="p-6 border-b border-linha flex items-center justify-between">
              <div>
                <h3 className="font-semibold text-lg">Resultados para "{searchTerm}"</h3>
                <p className="text-xs text-tinta-2 mt-0.5">{filteredStocks.length} ativo{filteredStocks.length !== 1 ? 's' : ''} encontrado{filteredStocks.length !== 1 ? 's' : ''}</p>
              </div>
              <Activity className="w-4 h-4 text-tinta-2" />
            </div>
            <StocksTable
              stocks={filteredStocks}
              selectedTicker={selectedTicker}
              expandedTickers={expandedTickers}
              optionsCache={optionsCache}
              loadingOptions={loadingOptions}
              onSort={handleSort}
              onRowClick={(ticker) => { setSelectedTicker(ticker); toggleExpand(ticker); }}
              onOpenProb={setProbTicker}
            />
          </div>
        ) : (
          <>
            {/* Stats Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <StatCard
                label="Total de ativos"
                value={displayStocks.length}
                icon={<Layers className="w-4 h-4" />}
                onIconClick={() => setShowStocksList(true)}
              />
              <StatCard label="Preço médio" value={fmtBRL(stats.avgPrice)} icon={<DollarSign className="w-4 h-4" />} />
              <StatCard
                label="Maior alta do dia"
                value={stats.topGainer?.ticker ?? SEM_DADO}
                subValue={stats.topGainer?.varDia != null ? fmtVar(stats.topGainer.varDia) : undefined}
                icon={<TrendingUp className="w-4 h-4 text-alta" />}
              />
              <StatCard
                label="Maior baixa do dia"
                value={stats.topLoser?.ticker ?? SEM_DADO}
                subValue={stats.topLoser?.varDia != null ? fmtVar(stats.topLoser.varDia) : undefined}
                icon={<TrendingDown className="w-4 h-4 text-baixa" />}
              />
            </div>

        {/* Charts Section */}
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
          <div className="xl:col-span-2 flex flex-col">

            {/* Comparativo de Preços (estica até a altura do card ao lado) */}
            <div className="flex-1 bg-white p-4 md:p-6 rounded-lg border border-linha">
              <div className="flex items-center justify-between mb-6">
                <div>
                  <h3 className="font-semibold text-lg">Comparativo de preços</h3>
                  <p className="text-xs text-tinta-2">Clique em uma barra para ver o histórico detalhado</p>
                </div>
                <BarChart3 className="w-4 h-4 text-tinta-2" />
              </div>
              <div className="h-[250px] md:h-[300px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={displayStocks}
                    margin={{ top: 10, right: 10, left: -20, bottom: 0 }}
                    onClick={(data) => data && setSelectedTicker(data.activeLabel ?? null)}
                  >
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={COR.linha} />
                    <XAxis dataKey="ticker" axisLine={false} tickLine={false} tick={{ fontSize: 12, fill: COR.tinta2 }} />
                    <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 12, fill: COR.tinta2 }} />
                    <Tooltip contentStyle={TOOLTIP_STYLE} cursor={{ fill: COR.fundo }} />
                    <Bar dataKey="preco" fill={COR.tinta} radius={[4, 4, 0, 0]} barSize={32} className="cursor-pointer">
                      {displayStocks.map((entry, index) => (
                        <Cell
                          key={`cell-${index}`}
                          fill={entry.ticker === selectedTicker ? COR.modelo : COR.tinta}
                          fillOpacity={entry.ticker === selectedTicker ? 1 : 0.8}
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          {/* Dashboard do financial-analysis-framework (substitui o gráfico de setores) */}
          <FafDashboardCard />
        </div>

        {/* Tabela */}
        <div className="bg-white rounded-lg border border-linha overflow-hidden">
          <div className="p-6 border-b border-linha flex items-center justify-between">
            <div>
              <h3 className="font-semibold text-lg">Visão detalhada</h3>
              <p className="text-xs text-tinta-2 mt-0.5">{filteredStocks.length} de {displayStocks.length} ativos</p>
            </div>
            <Activity className="w-4 h-4 text-tinta-2" />
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-fundo border-b border-linha">
                  <TableHead label="Ticker" sortKey="ticker" onSort={handleSort} />
                  <TableHead label="Empresa" sortKey="empresa" onSort={handleSort} />
                  <TableHead label="Preço" sortKey="preco" onSort={handleSort} />
                  <TableHead label="P(alta) 3m" sortKey="pAlta3m" onSort={handleSort} />
                  <TableHead label="Setor" sortKey="setor" onSort={handleSort} />
                  <TableHead label="Var. Dia" sortKey="varDia" onSort={handleSort} />
                  <TableHead label="Var. Semana" sortKey="varSemana" onSort={handleSort} />
                  <TableHead label="Var. Ano" sortKey="var1a" onSort={handleSort} />
                  <TableHead label="P/L" sortKey="pl" onSort={handleSort} />
                  <TableHead label="P/VP" sortKey="pvp" onSort={handleSort} />
                  <TableHead label="Upside" sortKey="upsideGraham" onSort={handleSort} />
                </tr>
              </thead>
              <tbody>
                <AnimatePresence mode="popLayout">
                  {filteredStocks.map((stock) => (
                    <React.Fragment key={stock.ticker}>
                      <motion.tr
                        layout
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        onClick={() => {
                          setSelectedTicker(stock.ticker);
                          toggleExpand(stock.ticker);
                        }}
                        className={cn(
                          "border-b border-linha hover:bg-fundo transition-colors cursor-pointer",
                          selectedTicker === stock.ticker && "bg-modelo-claro"
                        )}
                      >
                        <td className="px-6 py-4 font-mono font-semibold text-sm">
                          <div className="flex items-center gap-2">
                            <motion.span
                              animate={{ rotate: expandedTickers.has(stock.ticker) ? 180 : 0 }}
                              className="text-tinta-2"
                            >
                              ▾
                            </motion.span>
                            {stock.ticker}
                          </div>
                        </td>
                        <td className="px-6 py-4 text-sm text-tinta truncate max-w-[200px]">{stock.empresa}</td>
                        <td className="px-6 py-4 text-sm whitespace-nowrap">{fmtBRL(stock.preco)}</td>
                        <td className="px-6 py-4 whitespace-nowrap">
                          <ProbCell p={stock.pAlta3m} onOpen={() => setProbTicker(stock.ticker)} />
                        </td>
                        <td className="px-6 py-4 text-xs text-tinta-2">{stock.setor}</td>
                        <td className={cn("px-6 py-4 text-sm", varClass(stock.varDia))}>
                          {fmtVar(stock.varDia)}
                        </td>
                        <td className={cn("px-6 py-4 text-sm", varClass(stock.varSemana))}>
                          {fmtVar(stock.varSemana)}
                        </td>
                        <td className={cn("px-6 py-4 text-sm", varClass(stock.var1a))}>
                          {fmtVar(stock.var1a)}
                        </td>
                        <td className="px-6 py-4 text-sm">{fmtNum(stock.pl)}</td>
                        <td className="px-6 py-4 text-sm">{fmtNum(stock.pvp)}</td>
                        <td className={cn("px-6 py-4 text-sm", varClass(stock.upsideGraham))}>
                          {fmtVar(stock.upsideGraham)}
                        </td>
                      </motion.tr>

                      {/* Visão Detalhada de Opções (lazy-loaded) */}
                      <AnimatePresence>
                        {expandedTickers.has(stock.ticker) && (
                          <ExpandedOptionsRow
                            key={`opts-${stock.ticker}`}
                            ticker={stock.ticker}
                            currentPrice={stock.preco}
                            opts={optionsCache[stock.ticker]}
                            isLoading={loadingOptions === stock.ticker || !optionsCache[stock.ticker]}
                          />
                        )}
                      </AnimatePresence>
                    </React.Fragment>
                  ))}
                </AnimatePresence>
              </tbody>
            </table>
          </div>
        </div>
          </>
        )}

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

                {/* Footer */}
        <footer className="pt-8 pb-12 text-center space-y-2">
          <p className="text-xs text-tinta-2">
            Atualizado em {lastUpdate || fmtData(new Date().toISOString())}
            {fonte && <> · Fonte: {fonte}</>}
          </p>
          <p className="text-xs text-tinta-2">
            Não representa recomendação de investimento. Dados: B3, rb3, Yahoo Finance.
          </p>
        </footer>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Helpers de formatação
// ---------------------------------------------------------------------------

function varClass(val: number | null): string {
  if (val == null) return 'text-tinta-2';
  return val > 0 ? 'text-alta' : val < 0 ? 'text-baixa' : 'text-tinta-2';
}

// ---------------------------------------------------------------------------
// StocksTable
// ---------------------------------------------------------------------------
function StocksTable({
  stocks,
  selectedTicker,
  expandedTickers,
  optionsCache,
  loadingOptions,
  onSort,
  onRowClick,
  onOpenProb,
}: {
  stocks: StockData[];
  selectedTicker: string | null;
  expandedTickers: Set<string>;
  optionsCache: Record<string, OptionData[]>;
  loadingOptions: string | null;
  onSort: (key: keyof StockData) => void;
  onRowClick: (ticker: string) => void;
  onOpenProb: (ticker: string) => void;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left border-collapse">
        <thead>
          <tr className="bg-fundo border-b border-linha">
            <TableHead label="Ticker" sortKey="ticker" onSort={onSort} />
            <TableHead label="Empresa" sortKey="empresa" onSort={onSort} />
            <TableHead label="Preço" sortKey="preco" onSort={onSort} />
            <TableHead label="P(alta) 3m" sortKey="pAlta3m" onSort={onSort} />
            <TableHead label="Setor" sortKey="setor" onSort={onSort} />
            <TableHead label="Var. Dia" sortKey="varDia" onSort={onSort} />
            <TableHead label="Var. Semana" sortKey="varSemana" onSort={onSort} />
            <TableHead label="Var. Ano" sortKey="var1a" onSort={onSort} />
            <TableHead label="P/L" sortKey="pl" onSort={onSort} />
            <TableHead label="P/VP" sortKey="pvp" onSort={onSort} />
            <TableHead label="Upside" sortKey="upsideGraham" onSort={onSort} />
          </tr>
        </thead>
        <tbody>
            {stocks.map((stock) => (
              <React.Fragment key={stock.ticker}>
                <tr
                  onClick={() => onRowClick(stock.ticker)}
                  className={cn(
                    "border-b border-linha hover:bg-fundo transition-colors cursor-pointer",
                    selectedTicker === stock.ticker && "bg-modelo-claro"
                  )}
                >
                  <td className="px-6 py-4 font-mono font-semibold text-sm">
                    <div className="flex items-center gap-2">
                      <span
                        className={cn(
                          "text-tinta-2 transition-transform duration-200 inline-block",
                          expandedTickers.has(stock.ticker) && "rotate-180"
                        )}
                      >
                        ▾
                      </span>
                      {stock.ticker}
                    </div>
                  </td>
                  <td className="px-6 py-4 text-sm text-tinta truncate max-w-[200px]">{stock.empresa}</td>
                  <td className="px-6 py-4 text-sm whitespace-nowrap">{fmtBRL(stock.preco)}</td>
                  <td className="px-6 py-4 whitespace-nowrap">
                    <ProbCell p={stock.pAlta3m} onOpen={() => onOpenProb(stock.ticker)} />
                  </td>
                  <td className="px-6 py-4 text-xs text-tinta-2">{stock.setor}</td>
                  <td className={cn("px-6 py-4 text-sm", varClass(stock.varDia))}>
                    {fmtVar(stock.varDia)}
                  </td>
                  <td className={cn("px-6 py-4 text-sm", varClass(stock.varSemana))}>
                    {fmtVar(stock.varSemana)}
                  </td>
                  <td className={cn("px-6 py-4 text-sm", varClass(stock.var1a))}>
                    {fmtVar(stock.var1a)}
                  </td>
                  <td className="px-6 py-4 text-sm">{fmtNum(stock.pl)}</td>
                  <td className="px-6 py-4 text-sm">{fmtNum(stock.pvp)}</td>
                  <td className={cn("px-6 py-4 text-sm", varClass(stock.upsideGraham))}>
                    {fmtVar(stock.upsideGraham)}
                  </td>
                </tr>

                {expandedTickers.has(stock.ticker) && (
                  <ExpandedOptionsRow
                    key={`opts-${stock.ticker}`}
                    ticker={stock.ticker}
                    currentPrice={stock.preco}
                    opts={optionsCache[stock.ticker]}
                    isLoading={loadingOptions === stock.ticker || !optionsCache[stock.ticker]}
                  />
                )}
              </React.Fragment>
            ))}
        </tbody>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------
function StatCard({
  label, value, subValue, icon, onIconClick,
}: {
  label: string; value: string | number; subValue?: string; icon: React.ReactNode; onIconClick?: () => void;
}) {
  return (
    <div className="bg-white p-6 rounded-lg border border-linha flex flex-col justify-between group hover:border-tinta-2 transition-colors">
      <div className="flex items-center justify-between mb-4">
        <span className="text-xs font-medium text-tinta-2">{label}</span>
        <div
          onClick={onIconClick}
          className={cn(
            "p-2 bg-fundo rounded-lg group-hover:bg-tinta group-hover:text-white transition-colors",
            onIconClick && "cursor-pointer"
          )}
        >
          {icon}
        </div>
      </div>
      <div className="flex items-baseline gap-2">
        <span className="text-xl font-bold">{value}</span>
        {subValue && <span className="text-sm text-tinta-2">{subValue}</span>}
      </div>
    </div>
  );
}

function TableHead({
  label, sortKey, onSort,
}: {
  label: string; sortKey: keyof StockData; onSort: (key: keyof StockData) => void;
}) {
  return (
    <th
      className="px-6 py-4 text-xs font-medium text-tinta-2 cursor-pointer hover:text-tinta transition-colors"
      onClick={() => onSort(sortKey)}
    >
      <div className="flex items-center gap-2">
        {label}
        <ArrowUpDown className="w-3 h-3 opacity-50" />
      </div>
    </th>
  );
}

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
      <div className="fixed inset-0 z-40 bg-tinta/30 backdrop-blur-[2px]" onClick={onClose} />
      <motion.div
        initial={{ x: '100%' }}
        animate={{ x: 0 }}
        exit={{ x: '100%' }}
        transition={{ type: 'spring', damping: 28, stiffness: 220 }}
        className="fixed top-0 right-0 z-50 w-full max-w-sm h-full bg-white shadow-2xl flex flex-col overflow-hidden"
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
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-fundo transition-colors text-tinta-2 hover:text-tinta"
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
              <div className={`text-xs font-bold text-tinta-2`}>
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

function ExpandedOptionsRow({
  ticker,
  isLoading,
  opts,
  currentPrice,
}: {
  key?: string;
  ticker: string;
  isLoading: boolean;
  opts: OptionData[] | undefined;
  currentPrice: number;
}) {
  const [selectedOption, setSelectedOption] = useState<OptionData | null>(null);

  // A tabela de ações rola na horizontal no celular; o painel acompanha só a
  // largura visível (fixo à esquerda) em vez da largura total da tabela.
  const panelRef = useRef<HTMLDivElement>(null);
  const [panelWidth, setPanelWidth] = useState<number | null>(null);
  useEffect(() => {
    const scroller = panelRef.current?.closest('.overflow-x-auto') as HTMLElement | null;
    if (!scroller) return;
    const update = () => setPanelWidth(scroller.clientWidth);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(scroller);
    return () => ro.disconnect();
  }, []);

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
    <tr className="bg-fundo">
      <td colSpan={11} className="p-0">
        <div
          ref={panelRef}
          className="sticky left-0 box-border px-4 sm:px-6 py-6 sm:py-8"
          style={panelWidth ? { width: panelWidth } : undefined}
        >
        {isLoading ? (
          <div className="flex items-center justify-center gap-2 py-8 text-tinta-2">
            <RefreshCw className="w-4 h-4 animate-spin" />
            <span className="text-xs">Carregando opções de {ticker}…</span>
          </div>
        ) : (
          <div className="space-y-6">
            {vencimentos.length > 0 ? (
              <div className="flex items-center gap-4">
                <label className="text-xs font-medium text-tinta-2">
                  Vencimento
                </label>
                <div className="relative">
                  <select
                    className="appearance-none bg-white border border-linha rounded-lg pl-3 pr-8 py-1.5 text-sm font-bold text-tinta cursor-pointer"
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

            <div className={cn('grid grid-cols-1 gap-8', quantOn ? 'grid-cols-1' : 'lg:grid-cols-2')}>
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
                        <th className="px-4 py-2 font-bold text-tinta-2 whitespace-nowrap">Símbolo</th>
                        <th className="px-4 py-2 w-20 text-center"></th>
                        <th className="px-4 py-2 font-bold text-tinta-2">Strike</th>
                        <th className="px-4 py-2 font-bold text-tinta-2 text-right whitespace-nowrap" title="Melhor oferta de venda (ask) no fechamento do último pregão: quanto você paga para comprar">Compra</th>
                        <th className="px-4 py-2 font-bold text-tinta-2 text-right whitespace-nowrap" title="Melhor oferta de compra (bid) no fechamento do último pregão: quanto você recebe ao vender">Venda</th>
                        <th className="px-4 py-2 font-bold text-tinta-2 text-right whitespace-nowrap" title="Último negócio">Último</th>
                        <th className="px-4 py-2 font-bold text-tinta-2 whitespace-nowrap" title="Negócios e volume médios nos últimos pregões, e spread das ofertas no fechamento">Liquidez</th>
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
                            <td className="px-4 py-2 font-mono font-semibold whitespace-nowrap">{opt.ticker}</td>
                            <td className="px-4 py-2 w-20 text-center">
                              <MoneynessBadge moneyness={moneyness} />
                            </td>
                            <td className="px-4 py-2 text-tinta-2 whitespace-nowrap">{fmtBRL(opt.strike)}</td>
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
                            {ocultasCall > 0 ? `Nenhuma CALL líquida (${ocultasCall} oculta${ocultasCall > 1 ? 's' : ''} pelo filtro)` : 'Nenhuma CALL disponível'}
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
                        <th className="px-4 py-2 font-bold text-tinta-2 whitespace-nowrap">Símbolo</th>
                        <th className="px-4 py-2 w-20 text-center"></th>
                        <th className="px-4 py-2 font-bold text-tinta-2">Strike</th>
                        <th className="px-4 py-2 font-bold text-tinta-2 text-right whitespace-nowrap" title="Melhor oferta de venda (ask) no fechamento do último pregão: quanto você paga para comprar">Compra</th>
                        <th className="px-4 py-2 font-bold text-tinta-2 text-right whitespace-nowrap" title="Melhor oferta de compra (bid) no fechamento do último pregão: quanto você recebe ao vender">Venda</th>
                        <th className="px-4 py-2 font-bold text-tinta-2 text-right whitespace-nowrap" title="Último negócio">Último</th>
                        <th className="px-4 py-2 font-bold text-tinta-2 whitespace-nowrap" title="Negócios e volume médios nos últimos pregões, e spread das ofertas no fechamento">Liquidez</th>
                        {quantOn && <QuantHeaderCells ctx={colCtx} />}
                      </tr>
                    </thead>
                    <tbody>
                      {puts.map((opt) => {
                        const moneyness = getMoneyness(opt.strike, currentPrice, 'PUT');
                        return (
                          <tr key={opt.ticker} className="border-b border-linha last:border-0 hover:bg-fundo transition-colors cursor-pointer" onClick={() => setSelectedOption(opt)}>
                            <td className="px-4 py-2 font-mono font-semibold whitespace-nowrap">{opt.ticker}</td>
                            <td className="px-4 py-2 w-20 text-center">
                              <MoneynessBadge moneyness={moneyness} />
                            </td>
                            <td className="px-4 py-2 text-tinta-2 whitespace-nowrap">{fmtBRL(opt.strike)}</td>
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
                            {ocultasPut > 0 ? `Nenhuma PUT líquida (${ocultasPut} oculta${ocultasPut > 1 ? 's' : ''} pelo filtro)` : 'Nenhuma PUT disponível'}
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
        </AnimatePresence>
        </div>
      </td>
    </tr>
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
