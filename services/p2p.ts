import { desc, eq } from 'drizzle-orm';

import { db, nowISO } from '@/db';
import { p2pMarketSnapshots } from '@/db/schema';

export const BINANCE_LOGIN_URL = 'https://accounts.binance.com/en/login';
export const BINANCE_P2P_URL =
  'https://p2p.binance.com/en/trade/all-payments/USDT?fiat=VES';
const BINANCE_PUBLIC_ADS_URL = 'https://p2p.binance.com/bapi/c2c/v2/friendly/c2c/adv/search';
export const BINANCE_HOST_SUFFIXES = ['binance.com', 'binance.me'];

const UNDERCUT_STEP = 0.01; // 1 céntimo de Bs. Binance acepta 2 decimales en el precio.
const AGGRESSIVE_RANK = 0; // posición que queremos ocupar si vamos agresivos (#1)
const CONSERVATIVE_RANK = 3; // posición conservadora (#4) — fallback al último si no hay tantos
const WARN_COMPLETION_RATE = 0.95;
const WARN_ORDER_COUNT = 100;

export type P2PSide = 'BUY' | 'SELL';
export type P2PPaymentFilter = 'all' | 'PagoMovil';

export interface P2PAd {
  advertiserName: string;
  advertiserOrders: number;
  advertiserCompletionRate: number | null; // 0..1
  advertiserIsMerchant: boolean;
  price: number;
  minAmountVes: number;
  maxAmountVes: number;
  availableUsdt: number;
  tradeType: P2PSide;
  payTypes: string[];
}

export interface P2PAnalysisInput {
  side: P2PSide; // qué quiere hacer el usuario (publicar su ad)
  amountUsdt: number;
  sameSideAds: P2PAd[]; // anuncios con el mismo tradeType que el usuario (competidores)
  oppositeSideAds: P2PAd[]; // anuncios del otro lado (para el margen)
}

export interface P2PAnalysis {
  side: P2PSide;
  amountUsdt: number;
  viableSameSide: P2PAd[];
  oppositeSide: P2PAd[];
  aggressivePrice: number;
  conservativePrice: number;
  coverPrice: number | null; // mejor precio del lado opuesto (lo que ganaría/pagaría si TOMARA el mercado)
  aggressiveMarginPct: number | null;
  conservativeMarginPct: number | null;
  aggressiveProfitVes: number | null;
  conservativeProfitVes: number | null;
  warnings: string[];
}

/** El host coincide con alguno de los dominios conocidos de Binance. */
export function isBinanceUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return BINANCE_HOST_SUFFIXES.some(
      (suf) => u.hostname === suf || u.hostname.endsWith('.' + suf),
    );
  } catch {
    return false;
  }
}

function parseNum(v: unknown): number {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  if (typeof v === 'string') {
    const n = parseFloat(v);
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

/**
 * Normaliza la respuesta cruda del endpoint /c2c/adv/search de Binance
 * (interceptada por el WebView) a un array de P2PAd.
 */
export function normalizeAds(raw: unknown): P2PAd[] {
  const list = (raw as { data?: unknown[] })?.data;
  if (!Array.isArray(list)) return [];
  const out: P2PAd[] = [];
  for (const item of list) {
    const adv = (item as { adv?: Record<string, unknown> })?.adv;
    const advertiser = (item as { advertiser?: Record<string, unknown> })?.advertiser;
    if (!adv || !advertiser) continue;
    if (adv.asset !== 'USDT' || adv.fiatUnit !== 'VES') continue;
    const tradeType = adv.tradeType === 'BUY' ? 'BUY' : adv.tradeType === 'SELL' ? 'SELL' : null;
    if (!tradeType) continue;
    const price = parseNum(adv.price);
    if (price <= 0) continue;
    const methods = Array.isArray(adv.tradeMethods) ? (adv.tradeMethods as Array<Record<string, unknown>>) : [];
    out.push({
      advertiserName: String(advertiser.nickName ?? '—'),
      advertiserOrders: parseNum(advertiser.monthOrderCount),
      advertiserCompletionRate: advertiser.monthFinishRate != null
        ? parseNum(advertiser.monthFinishRate)
        : null,
      advertiserIsMerchant: advertiser.userType === 'merchant',
      price,
      minAmountVes: parseNum(adv.minSingleTransAmount),
      maxAmountVes: parseNum(adv.maxSingleTransAmount),
      availableUsdt: parseNum(adv.surplusAmount),
      tradeType,
      payTypes: methods
        .map((m) => String(m.identifier ?? m.tradeMethodName ?? '').trim())
        .filter(Boolean),
    });
  }
  return out;
}

/** El anuncio soporta un ticket de `amount` USDT dado su precio. */
function adMatchesAmount(ad: P2PAd, amountUsdt: number): boolean {
  const vesValue = amountUsdt * ad.price;
  const inRange = ad.minAmountVes <= vesValue && (ad.maxAmountVes === 0 || vesValue <= ad.maxAmountVes);
  const hasStock = ad.availableUsdt >= amountUsdt;
  return inRange && hasStock;
}

/** Orden natural que se ve en Binance: SELL ASC por precio, BUY DESC. */
function sortByNaturalRank(ads: P2PAd[], side: P2PSide): P2PAd[] {
  return [...ads].sort((a, b) => (side === 'SELL' ? a.price - b.price : b.price - a.price));
}

export function analyzeMarket(input: P2PAnalysisInput): P2PAnalysis {
  const { side, amountUsdt, sameSideAds, oppositeSideAds } = input;
  const warnings: string[] = [];

  const viableSameSide = sortByNaturalRank(
    sameSideAds.filter((a) => a.tradeType === side && adMatchesAmount(a, amountUsdt)),
    side,
  );
  const sortedOpposite = sortByNaturalRank(
    oppositeSideAds.filter((a) => a.tradeType !== side && adMatchesAmount(a, amountUsdt)),
    side === 'SELL' ? 'BUY' : 'SELL',
  );

  if (viableSameSide.length === 0) {
    warnings.push('No hay anuncios compatibles con tu monto. Prueba con un monto distinto o aplica el filtro de Pago Móvil en Binance.');
  }
  if (sortedOpposite.length === 0) {
    warnings.push('No capturamos anuncios del lado opuesto. Cambia a la otra pestaña en Binance (comprar/vender) para que podamos calcular el margen.');
  }

  const topSame = viableSameSide[AGGRESSIVE_RANK];
  const conservativeIdx = Math.min(CONSERVATIVE_RANK, Math.max(0, viableSameSide.length - 1));
  const conservativeAd = viableSameSide[conservativeIdx];

  // Fallback si no hay anuncios viables: usamos cualquier ad del mismo lado (sin filtro de monto).
  const fallback = sortByNaturalRank(sameSideAds.filter((a) => a.tradeType === side), side)[0];

  let aggressivePrice: number;
  let conservativePrice: number;
  if (side === 'SELL') {
    const base = topSame?.price ?? fallback?.price ?? 0;
    const consBase = conservativeAd?.price ?? base;
    aggressivePrice = Math.max(0, base - UNDERCUT_STEP); // ser más barato que el #1 → mejor rank
    conservativePrice = Math.max(aggressivePrice, consBase - UNDERCUT_STEP);
  } else {
    const base = topSame?.price ?? fallback?.price ?? 0;
    const consBase = conservativeAd?.price ?? base;
    aggressivePrice = base + UNDERCUT_STEP; // pagar más que el #1 → mejor rank para que vendedores vengan a ti
    conservativePrice = Math.min(aggressivePrice, consBase + UNDERCUT_STEP);
  }

  // coverPrice: precio del lado opuesto que usarías si "tomaras" el mercado en vez de publicar.
  // SELL → coverPrice es el mejor BUY ad (al que podrías vender directo). Si publicas, ganas más.
  // BUY → coverPrice es el mejor SELL ad (al que podrías comprar directo). Si publicas, pagas menos.
  const coverPrice = sortedOpposite[0]?.price ?? null;

  let aggressiveMarginPct: number | null = null;
  let conservativeMarginPct: number | null = null;
  let aggressiveProfitVes: number | null = null;
  let conservativeProfitVes: number | null = null;

  if (coverPrice != null && coverPrice > 0 && amountUsdt > 0) {
    if (side === 'SELL') {
      // Ganas la diferencia entre tu precio de venta y el mejor BID del mercado.
      aggressiveProfitVes = amountUsdt * (aggressivePrice - coverPrice);
      conservativeProfitVes = amountUsdt * (conservativePrice - coverPrice);
      aggressiveMarginPct = (aggressivePrice - coverPrice) / coverPrice;
      conservativeMarginPct = (conservativePrice - coverPrice) / coverPrice;
    } else {
      aggressiveProfitVes = amountUsdt * (coverPrice - aggressivePrice);
      conservativeProfitVes = amountUsdt * (coverPrice - conservativePrice);
      aggressiveMarginPct = (coverPrice - aggressivePrice) / aggressivePrice;
      conservativeMarginPct = (coverPrice - conservativePrice) / conservativePrice;
    }
  }

  if (aggressiveMarginPct != null && aggressiveMarginPct < 0) {
    warnings.push('El precio agresivo resulta menos favorable que la referencia del lado opuesto. Revisa el mercado.');
  }

  const topTrader = viableSameSide[0];
  if (topTrader) {
    if (
      topTrader.advertiserCompletionRate != null &&
      topTrader.advertiserCompletionRate < WARN_COMPLETION_RATE
    ) {
      warnings.push(
        `Ojo: el trader #1 tiene ${Math.round(topTrader.advertiserCompletionRate * 100)}% de completadas.`,
      );
    }
    if (topTrader.advertiserOrders < WARN_ORDER_COUNT) {
      warnings.push(`Ojo: el trader #1 solo tiene ${topTrader.advertiserOrders} órdenes este mes (poca reputación).`);
    }
  }

  return {
    side,
    amountUsdt,
    viableSameSide: viableSameSide.slice(0, 10),
    oppositeSide: sortedOpposite.slice(0, 5),
    aggressivePrice: Number(aggressivePrice.toFixed(2)),
    conservativePrice: Number(conservativePrice.toFixed(2)),
    coverPrice: coverPrice != null ? Number(coverPrice.toFixed(2)) : null,
    aggressiveMarginPct,
    conservativeMarginPct,
    aggressiveProfitVes,
    conservativeProfitVes,
    warnings,
  };
}

/** Fetches public listings. Binance's request side is the taker's, opposite to the advertiser's. */
export async function fetchPublicP2PAds(advertiserSide: P2PSide, paymentFilter: P2PPaymentFilter): Promise<P2PAd[]> {
  const response = await fetch(BINANCE_PUBLIC_ADS_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ asset: 'USDT', fiat: 'VES', tradeType: advertiserSide === 'BUY' ? 'SELL' : 'BUY', page: 1, rows: 20, payTypes: paymentFilter === 'all' ? [] : [paymentFilter] }),
  });
  if (!response.ok) throw new Error(`Binance respondió con error ${response.status}.`);
  const data = await response.json() as { code?: string; data?: unknown[] };
  if (data.code !== '000000' || !Array.isArray(data.data)) throw new Error('Binance no devolvió una lista de anuncios válida.');
  return normalizeAds(data).filter(a => a.tradeType === advertiserSide && (paymentFilter === 'all' || a.payTypes.includes(paymentFilter)));
}

export async function saveSnapshot(a: P2PAnalysis): Promise<number> {
  const rows = await db
    .insert(p2pMarketSnapshots)
    .values({
      side: a.side,
      amountUsdt: a.amountUsdt,
      topSameSideJson: JSON.stringify(a.viableSameSide),
      topOppositeSideJson: JSON.stringify(a.oppositeSide),
      aggressivePrice: a.aggressivePrice,
      conservativePrice: a.conservativePrice,
      coverPrice: a.coverPrice,
      aggressiveMarginPct: a.aggressiveMarginPct,
      conservativeMarginPct: a.conservativeMarginPct,
      capturedAt: nowISO(),
    })
    .returning({ id: p2pMarketSnapshots.id });
  return rows[0]?.id ?? 0;
}

export async function getRecentSnapshots(limit = 10) {
  return db
    .select()
    .from(p2pMarketSnapshots)
    .orderBy(desc(p2pMarketSnapshots.capturedAt))
    .limit(limit);
}

export async function deleteSnapshot(id: number): Promise<void> {
  await db.delete(p2pMarketSnapshots).where(eq(p2pMarketSnapshots.id, id));
}
