#!/usr/bin/env python3
"""
prob_model.py
=============
Probabilidade de alta em 1, 3 e 6 meses (21, 63 e 126 pregões) para as ações
do site, pensada para investimento de médio e longo prazo.

Roda UMA vez por dia, depois do fechamento do pregão (agendado pelo
server/index.ts). Não há recálculo intradiário.

Método
------
* Preços diários ajustados (splits, grupamentos e proventos) do Yahoo Finance,
  10 anos, para as ações do site + uma base ampla de ações líquidas
  (scripts/prob_universe.json). Ajuste importa: grupamentos são comuns em
  penny stocks e quebrariam qualquer série sem ajuste.
* 12 métricas por ação e data (momento, médias, IFR, volatilidade, volume,
  liquidez, distância da máxima, força relativa ao IBOV e tendência do IBOV).
* Regressão logística com regularização L2, uma por horizonte, treinada com
  todas as ações juntas (amostragem semanal para reduzir sobreposição).
* Validação walk-forward por ano (6 anos), com "purga" do horizonte entre treino
  e teste: Brier, AUC, AUC de ranking (dentro de cada data), acerto e diagrama
  de confiabilidade fora da amostra, ano a ano. Calibração de Platt ajustada
  nessas previsões fora da amostra.
* Achado da validação: o modelo ORDENA as ações melhor que o acaso de forma
  consistente; o NÍVEL da probabilidade depende da direção do mercado, que ele
  prevê mal. Por isso a saída traz também a posição no ranking.
* Intervalo da probabilidade por bootstrap em blocos trimestrais (as datas são
  correlacionadas entre si e entre ações).
* Faixa de preço e P(±10%) por aproximação lognormal coerente com a P(alta) e
  com a volatilidade de 3 meses.

Saída: data/prob/prob_latest.json (lido pela API em /api/prob).

Uso:
    python3 scripts/prob_model.py                # baixa dados e recalcula
    python3 scripts/prob_model.py --offline      # usa só o cache de preços
    python3 scripts/prob_model.py --tickers COGN3,MGLU3
"""
from __future__ import annotations

import argparse
import contextlib
import json
import math
import os
import pickle
import sys
import time
from datetime import datetime, time as dtime
from pathlib import Path
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "data"
PROB_DIR = DATA_DIR / "prob"
HIST_CACHE = PROB_DIR / "precos.pkl"
OUT_FILE = PROB_DIR / "prob_latest.json"
STOCKS_JSON = ROOT_DIR / "public" / "stocks.json"
BASE_TICKERS = ROOT_DIR / "scripts" / "base_tickers.json"
UNIVERSE_JSON = ROOT_DIR / "scripts" / "prob_universe.json"

TZ = ZoneInfo("America/Sao_Paulo")
VERSAO = "v1"
ANOS = 10
HORIZONTES = {"1m": (21, "1 mês"), "3m": (63, "3 meses"), "6m": (126, "6 meses")}
STEP = 5                  # amostra semanal para treinar
LAMBDA = 10.0             # regularização L2
N_BOOT = 60               # reamostragens para o intervalo
LIQ_MIN = 200_000.0       # R$/dia (média 63d) para entrar no treino
HIST_DIAS = 60            # pregões no gráfico de evolução
LIMITE = 0.10             # P(subir/cair mais de 10%)
FECHAMENTO = dtime(18, 30)  # antes disso o candle do dia ainda é parcial
SELIC_FALLBACK = float(os.environ.get("SELIC_FALLBACK", "13.75"))

FEATURES = [
    ("mom21", "Retorno de 1 mês"),
    ("mom63", "Retorno de 3 meses"),
    ("mom12_1", "Momento de 12 meses"),
    ("ma200", "Distância da média de 200 dias"),
    ("rsi", "IFR 14"),
    ("vol63", "Volatilidade de 3 meses"),
    ("volratio", "Volatilidade recente / 6 meses"),
    ("volz", "Volume financeiro 1 mês / 6 meses"),
    ("liq", "Liquidez média diária"),
    ("dd252", "Distância da máxima de 1 ano"),
    ("rel63", "Retorno de 3 meses vs. IBOV"),
    ("ibov", "IBOV vs. média de 200 dias"),
]
FEAT_IDS = [f for f, _ in FEATURES]
FEAT_NOME = dict(FEATURES)


def log(msg: str) -> None:
    print(f"[prob_model] {msg}", file=sys.stderr, flush=True)


# ---------------------------------------------------------------------------
# Universo
# ---------------------------------------------------------------------------

def _read_json(p: Path):
    try:
        return json.loads(p.read_text(encoding="utf-8"))
    except Exception:
        return None


def universo(extra: list[str] | None) -> tuple[list[str], list[str]]:
    """(tickers para treinar, tickers exibidos no site)."""
    exibidos: list[str] = []
    st = _read_json(STOCKS_JSON)
    if isinstance(st, dict):
        for a in st.get("acoes", []) or []:
            t = str(a.get("ticker", "")).upper().strip()
            if t:
                exibidos.append(t)
    base = _read_json(BASE_TICKERS) or {}
    exibidos += [t.upper() for t in base.get("tickers", [])]
    if extra:
        exibidos += extra
    exibidos = sorted(set(exibidos))
    amplo = (_read_json(UNIVERSE_JSON) or {}).get("tickers", [])
    treino = sorted(set(exibidos) | {t.upper() for t in amplo})
    return treino, exibidos


# ---------------------------------------------------------------------------
# Preços
# ---------------------------------------------------------------------------

def baixar(tickers: list[str]) -> tuple[pd.DataFrame, pd.DataFrame]:
    import yfinance as yf

    syms = [f"{t}.SA" for t in tickers] + ["^BVSP"]
    closes, vols = [], []
    for i in range(0, len(syms), 40):
        chunk = syms[i:i + 40]
        df = None
        for tent in range(3):
            try:
                with contextlib.redirect_stdout(sys.stderr):
                    df = yf.download(chunk, period=f"{ANOS}y", interval="1d", auto_adjust=True,
                                     progress=False, threads=True, group_by="column")
                break
            except Exception as exc:
                log(f"falha no download ({type(exc).__name__}), tentativa {tent + 1}")
                time.sleep(5 * (tent + 1))
        if df is None or df.empty:
            continue
        c, v = df["Close"], df["Volume"]
        if isinstance(c, pd.Series):
            c, v = c.to_frame(chunk[0]), v.to_frame(chunk[0])
        closes.append(c)
        vols.append(v)
    if not closes:
        raise RuntimeError("Yahoo Finance não devolveu dados")
    close = pd.concat(closes, axis=1)
    volume = pd.concat(vols, axis=1)
    ren = {c: ("IBOV" if c == "^BVSP" else str(c).removesuffix(".SA")) for c in close.columns}
    close, volume = close.rename(columns=ren), volume.rename(columns=ren)
    close = close.loc[:, ~close.columns.duplicated()].dropna(axis=1, how="all")
    volume = volume.loc[:, ~volume.columns.duplicated()].reindex(columns=close.columns)
    close.index = pd.to_datetime(close.index).tz_localize(None).normalize()
    volume.index = close.index
    return close.sort_index(), volume.sort_index()


def carregar_precos(tickers: list[str], offline: bool) -> tuple[pd.DataFrame, pd.DataFrame, str]:
    PROB_DIR.mkdir(parents=True, exist_ok=True)
    if not offline:
        try:
            close, volume = baixar(tickers)
            tmp = HIST_CACHE.with_suffix(".tmp")
            with open(tmp, "wb") as f:
                pickle.dump({"close": close, "volume": volume, "em": datetime.now(TZ).isoformat()}, f)
            tmp.replace(HIST_CACHE)
            return close, volume, "Yahoo Finance"
        except Exception as exc:
            log(f"download indisponível ({exc}); usando o cache")
    if not HIST_CACHE.exists():
        raise RuntimeError("Sem dados de preços (download falhou e não há cache)")
    with open(HIST_CACHE, "rb") as f:
        c = pickle.load(f)
    return c["close"], c["volume"], f"cache de {c['em'][:10]}"


def limpar(close: pd.DataFrame, volume: pd.DataFrame) -> tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame]:
    """Remove candle parcial, preços inválidos e picos isolados (erro de cotação)."""
    agora = datetime.now(TZ)
    if len(close) and close.index[-1].date() == agora.date() and agora.time() < FECHAMENTO:
        close, volume = close.iloc[:-1], volume.iloc[:-1]
    close = close.where(close > 0)
    r = np.log(close).diff()
    pico = ((r > 0.7) & (r.shift(-1) < -0.7)) | ((r < -0.7) & (r.shift(-1) > 0.7))
    close = close.mask(pico)
    negociou = close.notna() & (volume.fillna(0) > 0)
    return close.ffill(limit=5), volume.fillna(0), negociou


# ---------------------------------------------------------------------------
# Métricas
# ---------------------------------------------------------------------------

def metricas(close: pd.DataFrame, volume: pd.DataFrame) -> tuple[dict[str, pd.DataFrame], pd.DataFrame]:
    ibov = close["IBOV"]
    c = close.drop(columns=["IBOV"])
    v = volume.reindex(columns=c.columns).fillna(0)
    lc = np.log(c)
    lr = lc.diff()

    ganho = lr.clip(lower=0).ewm(alpha=1 / 14, adjust=False, min_periods=14).mean()
    perda = (-lr.clip(upper=0)).ewm(alpha=1 / 14, adjust=False, min_periods=14).mean()
    rsi = 100 - 100 / (1 + ganho / perda.replace(0, np.nan))
    rsi = rsi.where(perda > 0, 100.0).where(ganho.notna())

    vol21 = lr.rolling(21, min_periods=18).std()
    vol63 = lr.rolling(63, min_periods=50).std()
    vol126 = lr.rolling(126, min_periods=100).std()
    vval = c * v
    vv21 = vval.rolling(21, min_periods=15).mean()
    vv63 = vval.rolling(63, min_periods=45).mean()
    vv126 = vval.rolling(126, min_periods=90).mean()
    mom63 = lc - lc.shift(63)
    libov = np.log(ibov)
    ibov63 = libov - libov.shift(63)
    ibov_tend = libov - np.log(ibov.rolling(200, min_periods=150).mean())

    f = {
        "mom21": lc - lc.shift(21),
        "mom63": mom63,
        "mom12_1": lc.shift(21) - lc.shift(252),
        "ma200": lc - np.log(c.rolling(200, min_periods=150).mean()),
        "rsi": (rsi - 50) / 50,
        "vol63": np.log(vol63 * math.sqrt(252)),
        "volratio": np.log(vol21 / vol126),
        "volz": np.log((vv21 + 1) / (vv126 + 1)),
        "liq": np.log(vv63 + 1),
        "dd252": lc - np.log(c.rolling(252, min_periods=200).max()),
        "rel63": mom63.sub(ibov63, axis=0),
        "ibov": pd.DataFrame({col: ibov_tend for col in c.columns}, index=c.index),
    }
    f = {k: df.replace([np.inf, -np.inf], np.nan) for k, df in f.items()}
    return f, vv63


def fmt_br(x: float, nd: int = 1) -> str:
    return f"{x:,.{nd}f}".replace(",", "X").replace(".", ",").replace("X", ".")


def descrever(fid: str, x: float) -> str:
    """Valor da métrica em linguagem de mercado."""
    if x is None or not np.isfinite(x):
        return "—"
    pct = lambda y: f"{'+' if y >= 0 else '−'}{fmt_br(abs(y) * 100, 1)}%"
    if fid in ("mom21", "mom63", "mom12_1", "ma200", "dd252", "ibov"):
        return pct(math.exp(x) - 1)
    if fid == "rsi":
        return fmt_br(50 + 50 * x, 0)
    if fid == "vol63":
        return f"{fmt_br(math.exp(x) * 100, 0)}% a.a."
    if fid in ("volratio", "volz"):
        return f"{fmt_br(math.exp(x), 2)}×"
    if fid == "liq":
        r = math.exp(x)
        return f"R$ {fmt_br(r / 1e6, 1)} mi" if r >= 1e6 else f"R$ {fmt_br(r / 1e3, 0)} mil"
    if fid == "rel63":
        return f"{'+' if x >= 0 else '−'}{fmt_br(abs(x) * 100, 1)} p.p."
    return fmt_br(x, 2)


# ---------------------------------------------------------------------------
# Modelo
# ---------------------------------------------------------------------------

def sig(z):
    return 1.0 / (1.0 + np.exp(-np.clip(z, -30, 30)))


class Escala:
    """Winsoriza em 1%/99% e padroniza com as estatísticas do treino."""

    def __init__(self, X: np.ndarray):
        self.lo = np.nanpercentile(X, 1, axis=0)
        self.hi = np.nanpercentile(X, 99, axis=0)
        Xc = np.clip(X, self.lo, self.hi)
        self.mu = Xc.mean(axis=0)
        self.sd = Xc.std(axis=0)
        self.sd[self.sd < 1e-12] = 1.0

    def __call__(self, X: np.ndarray) -> np.ndarray:
        return (np.clip(X, self.lo, self.hi) - self.mu) / self.sd


def ajustar(Z: np.ndarray, y: np.ndarray, w0: np.ndarray | None = None, iters: int = 30) -> np.ndarray:
    """Regressão logística L2 por Newton-Raphson (IRLS)."""
    n, k = Z.shape
    Xb = np.hstack([np.ones((n, 1)), Z])
    w = np.zeros(k + 1) if w0 is None else w0.copy()
    R = LAMBDA * np.eye(k + 1)
    R[0, 0] = 0.0
    for _ in range(iters):
        p = sig(Xb @ w)
        g = Xb.T @ (p - y) + R @ w
        H = (Xb * (p * (1 - p))[:, None]).T @ Xb + R
        passo = np.linalg.solve(H, g)
        w -= passo
        if np.max(np.abs(passo)) < 1e-7:
            break
    return w


def prever(w: np.ndarray, Z: np.ndarray) -> np.ndarray:
    return sig(w[0] + Z @ w[1:])


def auc(y: np.ndarray, p: np.ndarray) -> float | None:
    n1 = int(y.sum())
    n0 = len(y) - n1
    if n1 == 0 or n0 == 0:
        return None
    r = pd.Series(p).rank().to_numpy()
    return float((r[y == 1].sum() - n1 * (n1 + 1) / 2) / (n1 * n0))


def _logit(p: np.ndarray) -> np.ndarray:
    p = np.clip(p, 1e-6, 1 - 1e-6)
    return np.log(p / (1 - p))


def platt(p: np.ndarray, y: np.ndarray) -> np.ndarray:
    """Calibração de Platt: P = sig(a + b·logit(p)). Corrige excesso de confiança."""
    return ajustar(_logit(p)[:, None], y)


def calibrar(ab: np.ndarray | None, p: np.ndarray) -> np.ndarray:
    return p if ab is None else sig(ab[0] + ab[1] * _logit(p))


def auc_xs(y: np.ndarray, p: np.ndarray, pos: np.ndarray) -> float | None:
    """AUC média DENTRO de cada data: mede só a ordenação entre ações,
    sem o efeito da direção do mercado (que é igual para todas)."""
    vals = []
    for d in np.unique(pos):
        m = pos == d
        if m.sum() >= 10:
            a = auc(y[m], p[m])
            if a is not None:
                vals.append(a)
    return float(np.mean(vals)) if vals else None


def validar(F: np.ndarray, Y: np.ndarray, pos: np.ndarray, anos: np.ndarray, h: int) -> tuple[dict, np.ndarray | None]:
    """Walk-forward anual (6 anos) com purga de h pregões entre treino e teste.

    Cada ano de teste usa um modelo treinado só com dados cujo resultado já era
    conhecido antes do início do ano. Sobre as previsões fora da amostra ajusta
    uma calibração de Platt (2 parâmetros), usada também nas previsões atuais.
    """
    folds = []
    for ano in sorted(set(anos))[-6:]:
        te = anos == ano
        if te.sum() < 500:
            continue
        tr = pos + h < pos[te].min()
        if tr.sum() < 5000:
            continue
        esc = Escala(F[tr])
        w = ajustar(esc(F[tr]), Y[tr])
        folds.append((int(ano), prever(w, esc(F[te])), Y[te], np.full(te.sum(), Y[tr].mean()), pos[te]))
    if not folds:
        return {"disponivel": False, "nivelConfiavel": False, "rankingConfiavel": False}, None

    y = np.concatenate([f[2] for f in folds])
    ab = platt(np.concatenate([f[1] for f in folds]), y) if len(folds) > 1 else None
    if ab is not None and ab[1] <= 0:  # calibração degenerada: não usa
        ab = None

    por_ano = []
    for ano, p_i, y_i, b_i, d_i in folds:
        pc = calibrar(ab, p_i)
        bb = float(np.mean((b_i - y_i) ** 2))
        a_i, x_i = auc(y_i, pc), auc_xs(y_i, pc, d_i)
        por_ano.append({
            "ano": ano,
            "skill": round(1 - float(np.mean((pc - y_i) ** 2)) / bb, 4) if bb > 0 else None,
            "auc": round(a_i, 4) if a_i is not None else None,
            "aucRanking": round(x_i, 4) if x_i is not None else None,
            "taxaAlta": round(float(y_i.mean()), 4),
            "n": int(len(y_i)),
        })

    p = calibrar(ab, np.concatenate([f[1] for f in folds]))
    b = np.concatenate([f[3] for f in folds])
    d = np.concatenate([f[4] for f in folds])
    brier = float(np.mean((p - y) ** 2))
    brier_base = float(np.mean((b - y) ** 2))
    skill = 1 - brier / brier_base if brier_base > 0 else 0.0
    a = auc(y, p)
    xs = auc_xs(y, p, d)
    alta, baixa = p >= 0.55, p <= 0.45
    bins = []
    for lo in np.arange(0.0, 1.0, 0.05):
        m = (p >= lo) & (p < lo + 0.05)
        if m.sum() >= 30:
            bins.append({"prev": round(float(p[m].mean()), 4), "obs": round(float(y[m].mean()), 4), "n": int(m.sum())})
    anos_rank_ok = sum(1 for r in por_ano if (r["aucRanking"] or 0) > 0.5)
    anos_skill_ok = sum(1 for r in por_ano if (r["skill"] or 0) > 0)
    return {
        "disponivel": True,
        "periodo": f"{folds[0][0]}–{folds[-1][0]}",
        "n": int(len(y)),
        "brier": round(brier, 4),
        "brierBase": round(brier_base, 4),
        "skill": round(float(skill), 4),
        "auc": round(a, 4) if a is not None else None,
        "aucRanking": round(xs, 4) if xs is not None else None,
        "taxaAlta": round(float(y.mean()), 4),
        "acertoAlta": round(float(y[alta].mean()), 4) if alta.sum() >= 30 else None,
        "nAlta": int(alta.sum()),
        "acertoBaixa": round(float(1 - y[baixa].mean()), 4) if baixa.sum() >= 30 else None,
        "nBaixa": int(baixa.sum()),
        "bins": bins,
        "porAno": por_ano,
        "anosComVantagem": anos_skill_ok,
        "anosRankingOk": anos_rank_ok,
        # Nível: a probabilidade em si superou a taxa-base na maioria dos anos
        "nivelConfiavel": bool(skill > 0 and anos_skill_ok > len(por_ano) / 2),
        # Ranking: ordenou as ações melhor que o acaso de forma consistente
        "rankingConfiavel": bool((xs or 0) > 0.52 and anos_rank_ok > len(por_ano) / 2),
    }, ab


# ---------------------------------------------------------------------------
# Distribuição (aproximação lognormal)
# ---------------------------------------------------------------------------

def _ndtri(p: float) -> float:
    """Inversa da normal padrão (Acklam), precisão ~1e-9."""
    p = min(max(p, 1e-9), 1 - 1e-9)
    a = [-3.969683028665376e+01, 2.209460984245205e+02, -2.759285104469687e+02, 1.383577518672690e+02, -3.066479806614716e+01, 2.506628277459239e+00]
    b = [-5.447609879822406e+01, 1.615858368580409e+02, -1.556989798598866e+02, 6.680131188771972e+01, -1.328068155288572e+01]
    c = [-7.784894002430293e-03, -3.223964580411365e-01, -2.400758277161838e+00, -2.549732539343734e+00, 4.374664141464968e+00, 2.938163982698783e+00]
    d = [7.784695709041462e-03, 3.224671290700398e-01, 2.445134137142996e+00, 3.754408661907416e+00]
    if p < 0.02425:
        q = math.sqrt(-2 * math.log(p))
        return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
    if p > 1 - 0.02425:
        return -_ndtri(1 - p)
    q = p - 0.5
    r = q * q
    return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1)


def _ncdf(x: float) -> float:
    return 0.5 * (1 + math.erf(x / math.sqrt(2)))


def distribuicao(preco: float, p: float, vol_aa: float, h: int, selic: float) -> dict:
    s = vol_aa * math.sqrt(h / 252)
    mu = s * _ndtri(p)
    cdi_h = (1 + selic / 100) ** (h / 252) - 1
    return {
        "faixa80": [round(preco * math.exp(mu - 1.2816 * s), 2), round(preco * math.exp(mu + 1.2816 * s), 2)],
        "pSobe10": round(1 - _ncdf((math.log(1 + LIMITE) - mu) / s), 4),
        "pCai10": round(_ncdf((math.log(1 - LIMITE) - mu) / s), 4),
        "pCdi": round(1 - _ncdf((math.log(1 + cdi_h) - mu) / s), 4),
        "cdiPeriodo": round(cdi_h, 4),
    }


def selic_atual() -> float:
    try:
        import requests
        r = requests.get("https://api.bcb.gov.br/dados/serie/bcdata.sgs.432/dados/ultimos/1?formato=json", timeout=15)
        r.raise_for_status()
        v = float(str(r.json()[-1]["valor"]).replace(",", "."))
        if 1 < v < 100:
            return v
    except Exception as exc:
        log(f"Selic indisponível ({type(exc).__name__}); usando {SELIC_FALLBACK}%")
    return SELIC_FALLBACK


# ---------------------------------------------------------------------------
# Pipeline
# ---------------------------------------------------------------------------

def rodar(offline: bool, extra: list[str] | None) -> dict:
    t0 = time.time()
    treino, exibidos = universo(extra)
    log(f"universo: {len(treino)} ações para treino, {len(exibidos)} exibidas")
    close, volume, fonte = carregar_precos(treino, offline)
    if "IBOV" not in close.columns:
        raise RuntimeError("Série do IBOV ausente")
    close, volume, negociou = limpar(close, volume)
    with np.errstate(divide="ignore", invalid="ignore"):
        feats, vv63 = metricas(close, volume)
    acoes = list(feats["mom21"].columns)
    datas = feats["mom21"].index
    T, N, K = len(datas), len(acoes), len(FEAT_IDS)
    F3 = np.stack([feats[fid].to_numpy(dtype=float) for fid in FEAT_IDS], axis=2)  # T×N×K
    lc = np.log(close[acoes].to_numpy(dtype=float))
    liq = vv63.to_numpy(dtype=float)
    traded = negociou[acoes].to_numpy()
    ultimo = T - 1
    data_ref = datas[ultimo].date().isoformat()
    log(f"{T} pregões × {N} ações, referência {data_ref}")

    amostra = np.arange(ultimo, 251, -STEP)[::-1]  # datas de treino (semanal, ancorada no fim)
    selic = selic_atual()
    horizontes_out: dict = {}
    por_acao: dict[str, dict] = {}

    # Ações exibidas com dado recente
    idx_exib: dict[str, int] = {}
    motivos: dict[str, str] = {}
    for t in exibidos:
        if t not in acoes:
            motivos[t] = "Sem histórico no Yahoo Finance."
            continue
        j = acoes.index(t)
        neg = np.where(traded[:, j])[0]
        if len(neg) < 260:
            motivos[t] = "Menos de um ano de negociação."
            continue
        if ultimo - neg[-1] > 5:
            motivos[t] = "Sem negociação nos últimos pregões."
            continue
        if not np.all(np.isfinite(F3[ultimo, j])):
            motivos[t] = "Métricas incompletas na data de referência."
            continue
        idx_exib[t] = j

    for hk, (h, rotulo) in HORIZONTES.items():
        fwd = np.full((T, N), np.nan)
        fwd[:-h] = lc[h:] - lc[:-h]
        rows_t, rows_n = np.meshgrid(amostra, np.arange(N), indexing="ij")
        rows_t, rows_n = rows_t.ravel(), rows_n.ravel()
        X = F3[rows_t, rows_n]
        yv = fwd[rows_t, rows_n]
        ok = (np.all(np.isfinite(X), axis=1) & np.isfinite(yv) & traded[rows_t, rows_n]
              & (np.nan_to_num(liq[rows_t, rows_n]) >= LIQ_MIN))
        X, y, pos = X[ok], (yv[ok] > 0).astype(float), rows_t[ok]
        anos = datas[pos].year.to_numpy()
        log(f"{hk}: {len(y)} observações de treino, {len(set(rows_n[ok]))} ações")

        val, ab = validar(X, y, pos, anos, h)

        esc = Escala(X)
        Z = esc(X)
        w = ajustar(Z, y)
        base = float(calibrar(ab, sig(np.array([w[0]])))[0])

        # Previsões atuais e bootstrap em blocos trimestrais
        exib = list(idx_exib.items())
        Zc = esc(F3[ultimo, [j for _, j in exib]]) if exib else np.zeros((0, K))
        p_hat = calibrar(ab, prever(w, Zc))
        trimestre = (datas[pos].year * 4 + (datas[pos].month - 1) // 3).to_numpy()
        blocos = [np.where(trimestre == q)[0] for q in np.unique(trimestre)]
        rng = np.random.default_rng(42)
        boots = []
        for _ in range(N_BOOT):
            sel = np.concatenate([blocos[i] for i in rng.integers(0, len(blocos), len(blocos))])
            wb = ajustar(Z[sel], y[sel], w0=w, iters=8)
            boots.append(calibrar(ab, prever(wb, Zc)))
        B = np.array(boots) if boots else np.zeros((0, len(exib)))

        # Posição no ranking entre todas as ações com dados na data de referência
        vivas = [j for j in range(N) if np.all(np.isfinite(F3[ultimo, j])) and traded[max(0, ultimo - 5):ultimo + 1, j].any()]
        p_todas = calibrar(ab, prever(w, esc(F3[ultimo, vivas]))) if vivas else np.zeros(0)
        ordem = {j: r + 1 for r, j in enumerate(np.array(vivas)[np.argsort(-p_todas)])} if vivas else {}

        # Evolução nos últimos HIST_DIAS pregões
        dias_hist = np.arange(max(0, ultimo - HIST_DIAS + 1), ultimo + 1)

        for i, (t, j) in enumerate(exib):
            p = float(p_hat[i])
            z = Zc[i]
            c = w[1:] * z * (ab[1] if ab is not None else 1.0)  # efeito no logit calibrado
            dL = float(c.sum())
            inclin = (p - base) / dL if abs(dL) > 1e-6 else base * (1 - base)
            contribs = sorted(
                ({"id": fid, "nome": FEAT_NOME[fid], "valor": descrever(fid, float(F3[ultimo, j, k])),
                  "pp": round(float(c[k] * inclin * 100), 2)} for k, fid in enumerate(FEAT_IDS)),
                key=lambda d: -abs(d["pp"]),
            )
            hist = []
            for d in dias_hist:
                xr = F3[d, j]
                hist.append(None if not np.all(np.isfinite(xr)) else round(float(calibrar(ab, prever(w, esc(xr[None, :])))[0]), 4))
            preco = float(close[t].iloc[ultimo])
            vol_aa = float(math.exp(F3[ultimo, j, FEAT_IDS.index("vol63")]))
            ic = [round(float(np.percentile(B[:, i], 10)), 4), round(float(np.percentile(B[:, i], 90)), 4)] if len(B) else None
            ac = por_acao.setdefault(t, {
                "preco": round(preco, 2),
                "liquidezBaixa": bool(np.nan_to_num(liq[ultimo, j]) < LIQ_MIN),
                "horizontes": {},
            })
            ac["horizontes"][hk] = {
                "p": round(p, 4),
                "ic": ic,
                **distribuicao(preco, p, vol_aa, h, selic),
                "ranking": {"posicao": ordem.get(j), "total": len(vivas)},
                "contribs": contribs,
                "historico": hist,
            }

        horizontes_out[hk] = {
            "pregoes": h,
            "rotulo": rotulo,
            "base": round(base, 4),
            "nTreino": int(len(y)),
            "acoesTreino": int(len(set(rows_n[ok]))),
            "validacao": val,
            "calibracao": None if ab is None else {"a": round(float(ab[0]), 4), "b": round(float(ab[1]), 4)},
            "pesos": [{"id": fid, "nome": FEAT_NOME[fid], "peso": round(float(w[k + 1]), 4)} for k, fid in enumerate(FEAT_IDS)],
        }

    hist_datas = [datas[d].date().isoformat() for d in range(max(0, ultimo - HIST_DIAS + 1), ultimo + 1)]
    return {
        "disponivel": True,
        "versao": VERSAO,
        "geradoEm": datetime.now(TZ).isoformat(timespec="seconds"),
        "dataReferencia": data_ref,
        "fonte": fonte,
        "selic": selic,
        "neutro": [0.45, 0.55],
        "limite": LIMITE,
        "historicoDatas": hist_datas,
        "universo": {"treino": N, "exibidos": len(por_acao)},
        "horizontes": horizontes_out,
        "ativos": por_acao,
        "semModelo": motivos,
        "duracaoSeg": round(time.time() - t0, 1),
    }


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[2])
    ap.add_argument("--offline", action="store_true", help="usa só o cache de preços")
    ap.add_argument("--tickers", default="", help="tickers extras a exibir, separados por vírgula")
    args = ap.parse_args()
    extra = [t.strip().upper() for t in args.tickers.split(",") if t.strip()]

    import fcntl
    PROB_DIR.mkdir(parents=True, exist_ok=True)
    with open(PROB_DIR / ".lock", "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        try:
            res = rodar(args.offline, extra)
        except Exception as exc:
            print(json.dumps({"ok": False, "erro": f"{type(exc).__name__}: {exc}"}, ensure_ascii=False))
            sys.exit(1)
        tmp = OUT_FILE.with_suffix(".tmp")
        tmp.write_text(json.dumps(res, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        tmp.replace(OUT_FILE)
    print(json.dumps({
        "ok": True,
        "dataReferencia": res["dataReferencia"],
        "ativos": len(res["ativos"]),
        "duracaoSeg": res["duracaoSeg"],
        "validacao": {k: {m: v["validacao"].get(m) for m in ("skill", "aucRanking", "acertoAlta", "acertoBaixa", "nivelConfiavel", "rankingConfiavel")}
                      for k, v in res["horizontes"].items()},
    }, ensure_ascii=False))


if __name__ == "__main__":
    main()
