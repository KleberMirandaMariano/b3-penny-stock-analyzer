// Espelho em JS dos tokens de src/index.css, para props de SVG (Recharts).
// Mantenha os dois em sincronia.
export const COR = {
  fundo: '#EEF1F0',
  superficie: '#FFFFFF',
  tinta: '#1C2633',
  tinta2: '#556070',
  linha: '#D5DCDA',
  alta: '#0E7C5A',
  baixa: '#B8323A',
  modelo: '#3B4FD8',
  modeloClaro: '#F0F2FD',
  alerta: '#A86A12',
} as const;

/** Estilo único dos tooltips dos gráficos. */
export const TOOLTIP_STYLE = {
  borderRadius: 6,
  border: `1px solid ${COR.linha}`,
  boxShadow: 'none',
  fontSize: 12,
  color: COR.tinta,
} as const;
