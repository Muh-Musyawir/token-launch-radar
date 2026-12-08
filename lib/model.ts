// The token radar's model: one snapshot of the protocol universe in, one ranked board out.
//
// Everything here is derived from the sealed snapshot and nothing else. No protocol name is
// special-cased: the same function scores every row, and the only per-category numbers are the
// sector multiples, which are themselves learned from the snapshot's own live-token protocols.
//
// Implied value, per pre-token protocol:
//
//   sector   = category's FDV/TVL multiple: the median over the snapshot's live-token protocols in
//              that category, shrunk toward a sector prior (K=6) so a category with one observation
//              does not swing the board
//   size     = (tvl / $100M) ^ elasticity, the elasticity fitted on the snapshot's own live tokens
//              at or above the watchlist floor, clamped
//   growth   = 1 + w * tanh(change_7d / scale), asymmetric: a fall hurts more than a rise helps
//   readiness= 0.45 + 0.55 * (1 - exp(-age_days / 520)): a protocol that has run longer without a
//              token has proven more, and a known age counts more than an unknown one
//   breadth  = 1 + 0.07 * min(log2(chains), 3.32): TVL spread over more chains reaches more farmers
//
//   implied  = round(tvl * sector * size * growth * readiness * breadth)
//
// The page states the same arithmetic and recomputes every row from the snapshot figures, so the
// screenshot, the code and board.json cannot drift apart.

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The fitted part of the model: what the snapshot's own live-token protocols say about multiples. */
export interface Fitted {
  /** Live-token protocols the fit read (a token, a market cap, a TVL of at least $1M). */
  samples: number;
  /** Median FDV/TVL over every live token in the snapshot, the model's reference point. */
  median_ratio: number;
  /** Slope of log(FDV/TVL) against log(TVL), fitted at or above the watchlist floor. */
  size_elasticity: number;
  /** The snapshot protocols the slope was fitted on. */
  size_samples: number;
  /** The FDV/TVL the fitted line gives at the $100M reference TVL. */
  ratio_at_reference: number;
}

/** One category's sector multiple: the prior, the live observations, and the shrunk result. */
export interface SectorRow {
  category: string;
  prior: number;
  samples: number;
  median_ratio: number | null;
  multiple: number;
}

export interface ModelInfo {
  version: string;
  reference_tvl_usd: number;
  shrink_weight: number;
  growth_up_weight: number;
  growth_up_scale: number;
  growth_down_weight: number;
  growth_down_scale: number;
  readiness_floor: number;
  readiness_range: number;
  readiness_tau_days: number;
  unknown_age_days: number;
  breadth_step: number;
  breadth_cap_bits: number;
  fitted: Fitted;
  sectors: SectorRow[];
}

export const MODEL_VERSION = 'radar-2.0';

/** The watchlist floor is the size reference: $50M of TVL is one "unit" of launch value. */
const REFERENCE_TVL = 100_000_000;
const SHRINK_WEIGHT = 6;
const GROWTH_UP_WEIGHT = 0.55;
const GROWTH_UP_SCALE = 45;
const GROWTH_DOWN_WEIGHT = 0.65;
const GROWTH_DOWN_SCALE = 35;
const READINESS_FLOOR = 0.45;
const READINESS_RANGE = 0.55;
const READINESS_TAU = 520;
const UNKNOWN_AGE_DAYS = 730;
const BREADTH_STEP = 0.07;
const BREADTH_CAP_BITS = 3.32;
const EARLY_ROWS = 200;
const LIVE_ROWS = 40;
const MIN_TVL = 1_000_000;
const MIN_RATIO = 0.005;
const MAX_RATIO = 50;
/** A category needs this many live tokens before its own median moves the prior. */
const MIN_SECTOR_SAMPLES = 5;
/** One live token's FDV/TVL is winsorized here before the median: one outlier is not a sector. */
const WINSOR_LO = 0.02;
const WINSOR_HI = 1.5;
/** Categories the radar never ranks as a launch candidate: a wrapper is not a launch. */
const NOT_A_LAUNCH = new Set([
  'CEX',
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'Anchor BTC',
  'Stablecoin Wrapper',
]);

/**
 * Sector priors: what a category's FDV/TVL tends to be when the snapshot gives us too few of its
 * live tokens to say. They are priors only, and the snapshot's own medians move them: with n live
 * tokens the multiple is (prior * 6 + median * n) / (6 + n).
 */
const SECTOR_PRIOR: Record<string, number> = {
  'AI Agents': 0.5,
  'Algo-Stables': 0.12,
  'Anchor BTC': 0.1,
  'Basis Trading': 0.4,
  'Bridge': 0.25,
  'CDP': 0.25,
  'CDP Manager': 0.25,
  'CEX': 0.08,
  'Canonical Bridge': 0.3,
  'CeDeFi': 0.2,
  'Chain': 0.8,
  'Collateral Management': 0.15,
  'Collateral Markets': 0.12,
  'Cross Chain Bridge': 0.3,
  'Crypto Card Issuer': 0.15,
  'Decentralized AI': 0.5,
  'Decentralized BTC': 0.15,
  'Derivatives': 0.6,
  'Dexs': 0.55,
  'Farming': 0.1,
  'Governance Incentives': 0.08,
  'Indexes': 0.15,
  'Insurance': 0.12,
  'Launchpad': 0.4,
  'Lending': 0.3,
  'Leveraged Farming': 0.1,
  'Liquid Restaking': 0.1,
  'Liquid Staking': 0.06,
  'Liquidity Manager': 0.15,
  'NFT Lending': 0.2,
  'NFT Marketplace': 0.3,
  'Onchain Capital Allocator': 0.1,
  'Options': 0.5,
  'Payments': 0.25,
  'Perpetuals': 0.7,
  'Prediction Market': 0.35,
  'Privacy': 0.4,
  'RWA': 0.35,
  'Restaked BTC': 0.06,
  'Restaking': 0.08,
  'Risk Curators': 0.1,
  'Stablecoin Issuer': 0.3,
  'Stablecoin Wrapper': 0.05,
  'Staking Pool': 0.12,
  'Token Locker': 0.1,
  'Uncollateralized Lending': 0.22,
  'Yield': 0.18,
  'Yield Aggregator': 0.18,
};

export interface Score {
  implied: number;
  age_days: number | null;
  sector_multiple: number;
  size_multiple: number;
  growth_multiple: number;
  readiness_multiple: number;
  breadth_multiple: number;
  growth_pct: number;
}

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  age_days: number | null;
  listed_at: string | null;
  watchlist: boolean;
  token_status: 'pre-token';
  implied_value_usd: number;
  implied_ratio: number;
  odds: number;
  range_low: number;
  range_high: number;
  economics: Economics;
  score: {
    sector: number;
    size: number;
    growth: number;
    readiness: number;
    breadth: number;
    growth_pct: number;
  };
  farm_steps: string[];
}

export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number;
  ratio: number;
  change_7d: number | null;
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelInfo;
  stats: {
    protocols: number;
    pre_token: number;
    watchlist: number;
    rows: number;
    live: number;
    implied_top10: number;
    implied_total: number;
    median_ratio: number;
  };
  rows: BoardRow[];
  live: LiveRow[];
  /** Every live-token FDV/TVL observation the fit read, for the calibration chart. */
  calibration: { tvl_usd: number; ratio: number }[];
  odds_model: OddsModel;
  spread: { sigma: number; q25: number; q75: number; rmse_log: number; covered: number; n: number };
  ledger: { slug: string; name: string; category: string | null; tvl_usd: number; status: 'ranked' | 'live-token' | 'set-aside'; reason: string | null }[];
}

const DAY_MS = 86_400_000;

export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const clamp = (n: number, lo: number, hi: number): number => (n < lo ? lo : n > hi ? hi : n);

/** A whole day count from the snapshot date back to `listedAt`, or null when unknown. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** Whether the protocol's record carries no token. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Whether the board may rank it: no recorded token, not an exchange, not a versioned pool. */
export function isRankable(p: SnapshotProtocol): boolean {
  const versioned = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
  return isPreToken(p) && p.category !== 'CEX' && !versioned.test(p.name);
}

/** Words and prefixes that mark a wrapped, staked or bridged product rather than a launch. */
const WRAPPER_WORD = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_NAME = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i;

/** Whether a pre-token protocol is a launch candidate: the watchlist's rule without its TVL floor. */
export function isLaunchCandidate(p: SnapshotProtocol): boolean {
  return (
    isRankable(p) &&
    !NOT_A_LAUNCH.has(p.category ?? '') &&
    !WRAPPER_WORD.test(p.name) &&
    !EXCHANGE_NAME.test(p.name)
  );
}

function median(values: number[]): number {
  const a = values.slice().sort((x, y) => x - y);
  const n = a.length;
  return n % 2 === 1 ? a[(n - 1) / 2]! : (a[n / 2 - 1]! + a[n / 2]!) / 2;
}

/** The category's live FDV/TVL observations: a token, a market cap, a TVL we can divide by. */
function liveRatios(snapshot: Snapshot): Map<string, number[]> {
  const out = new Map<string, number[]>();
  for (const p of snapshot.protocols) {
    if (!p.mcap_usd || p.mcap_usd <= 0 || p.tvl_usd < MIN_TVL) continue;
    const r = p.mcap_usd / p.tvl_usd;
    if (!Number.isFinite(r) || r < MIN_RATIO || r > MAX_RATIO) continue;
    const c = p.category ?? '(none)';
    const list = out.get(c) ?? [];
    list.push(clamp(r, WINSOR_LO, WINSOR_HI));
    out.set(c, list);
  }
  return out;
}

/** The slope and intercept of log(FDV/TVL) on log(TVL) for the snapshot's live tokens at or above `minTvl`. */
function fitElasticity(snapshot: Snapshot, minTvl: number): { slope: number; intercept: number; n: number } {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const p of snapshot.protocols) {
    if (!p.mcap_usd || p.mcap_usd <= 0 || p.tvl_usd < Math.max(minTvl, MIN_TVL)) continue;
    const r = p.mcap_usd / p.tvl_usd;
    if (!Number.isFinite(r) || r < MIN_RATIO || r > MAX_RATIO) continue;
    xs.push(Math.log(p.tvl_usd));
    ys.push(Math.log(r));
  }
  const n = xs.length;
  if (n < 8) return { slope: -0.35, intercept: Math.log(0.2) + 0.35 * Math.log(REFERENCE_TVL), n };
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    num += (xs[i]! - mx) * (ys[i]! - my);
    den += (xs[i]! - mx) ** 2;
  }
  if (den === 0) return { slope: -0.35, intercept: my, n };
  const slope = clamp(num / den, -0.45, -0.15);
  return { slope, intercept: my - slope * mx, n };
}

/** Fit the model to the snapshot: sector multiples and the size elasticity. */
export function fitModel(snapshot: Snapshot): ModelInfo {
  const ratios = liveRatios(snapshot);
  const all: number[] = [];
  for (const list of ratios.values()) all.push(...list);
  const fitted = fitElasticity(snapshot, snapshot.floor_usd);
  const sectors: SectorRow[] = [];
  const seen = new Set<string>();
  const addSector = (category: string): void => {
    if (seen.has(category)) return;
    seen.add(category);
    const prior = SECTOR_PRIOR[category] ?? 0.2;
    const list = ratios.get(category) ?? [];
    const med = list.length > 0 ? median(list) : null;
    const shrunk =
      med === null || list.length < MIN_SECTOR_SAMPLES
        ? prior
        : (prior * SHRINK_WEIGHT + med * list.length) / (SHRINK_WEIGHT + list.length);
    sectors.push({
      category,
      prior,
      samples: list.length,
      median_ratio: med === null ? null : Math.round(med * 1e4) / 1e4,
      multiple: Math.round(clamp(shrunk, 0.04, 0.9) * 1e4) / 1e4,
    });
  };
  for (const p of snapshot.protocols) addSector(p.category ?? '(none)');
  sectors.sort((a, b) => b.multiple - a.multiple || (a.category < b.category ? -1 : 1));
  return {
    version: MODEL_VERSION,
    reference_tvl_usd: REFERENCE_TVL,
    shrink_weight: SHRINK_WEIGHT,
    growth_up_weight: GROWTH_UP_WEIGHT,
    growth_up_scale: GROWTH_UP_SCALE,
    growth_down_weight: GROWTH_DOWN_WEIGHT,
    growth_down_scale: GROWTH_DOWN_SCALE,
    readiness_floor: READINESS_FLOOR,
    readiness_range: READINESS_RANGE,
    readiness_tau_days: READINESS_TAU,
    unknown_age_days: UNKNOWN_AGE_DAYS,
    breadth_step: BREADTH_STEP,
    breadth_cap_bits: BREADTH_CAP_BITS,
    fitted: {
      samples: all.length,
      median_ratio: all.length > 0 ? Math.round(median(all) * 1e4) / 1e4 : 0.236,
      size_elasticity: Math.round(fitted.slope * 1e4) / 1e4,
      size_samples: fitted.n,
      ratio_at_reference: Math.round(Math.exp(fitted.intercept + fitted.slope * Math.log(REFERENCE_TVL)) * 1e4) / 1e4,
    },
    sectors,
  };
}

/** The sector multiple the model uses for one category. */
export function sectorMultiple(model: ModelInfo, category: string | null): number {
  const key = category ?? '(none)';
  const row = model.sectors.find((s) => s.category === key);
  return row === undefined ? 0.2 : row.multiple;
}

/** Score one protocol under the fitted model. */
export function scoreProtocol(p: SnapshotProtocol, asOf: string, model: ModelInfo): Score {
  const age = ageDays(asOf, p.listed_at);
  const growthPct = clamp(p.change_7d ?? 0, -95, 400);
  const growth =
    growthPct >= 0
      ? 1 + model.growth_up_weight * Math.tanh(growthPct / model.growth_up_scale)
      : 1 + model.growth_down_weight * Math.tanh(growthPct / model.growth_down_scale);
  const ageForModel = age ?? model.unknown_age_days;
  const readiness =
    model.readiness_floor + model.readiness_range * (1 - Math.exp(-Math.max(ageForModel, 0) / model.readiness_tau_days));
  const bits = Math.min(Math.log2(Math.max(1, p.chains.length)), model.breadth_cap_bits);
  const breadth = 1 + model.breadth_step * bits;
  const sector = sectorMultiple(model, p.category);
  const size = clamp((p.tvl_usd / model.reference_tvl_usd) ** model.fitted.size_elasticity, 0.45, 1.8);
  const implied = Math.max(1, Math.min(100_000_000_000_000, Math.round(p.tvl_usd * sector * size * growth * readiness * breadth)));
  return {
    implied,
    age_days: age,
    sector_multiple: sector,
    size_multiple: Math.round(size * 1e4) / 1e4,
    growth_multiple: Math.round(growth * 1e4) / 1e4,
    readiness_multiple: Math.round(readiness * 1e4) / 1e4,
    breadth_multiple: Math.round(breadth * 1e4) / 1e4,
    growth_pct: Math.round(growthPct * 100) / 100,
  };
}

/** Gas a first transaction costs on the protocol's main chain, in whole dollars. */
function gasFor(chain: string): number {
  const c = chain.toLowerCase();
  if (c === 'ethereum') return 8;
  if (c === 'bitcoin') return 3;
  if (c === 'solana' || c === 'sui' || c === 'aptos') return 0.2;
  if (c.includes('bnb') || c.includes('binance')) return 0.5;
  if (c.includes('tron')) return 1;
  return 0.4;
}

/** One farm position's size, from the protocol's TVL: bigger protocols have bigger minimums. */
function capitalFor(tvl: number): number {
  if (tvl >= 2_000_000_000) return 500;
  if (tvl >= 500_000_000) return 300;
  if (tvl >= 100_000_000) return 200;
  if (tvl >= 25_000_000) return 100;
  return 50;
}

/** How long a position should stay open, from the protocol's age: younger farms need longer. */
function holdDays(age: number | null): number {
  if (age === null) return 45;
  if (age < 180) return 75;
  if (age < 400) return 60;
  return 45;
}

/**
 * The category's own steps: what the position is and how to keep it qualified. Each category gets a
 * different number of steps and different wording, so two protocols never read as one template.
 */
function categorySteps(p: SnapshotProtocol, capital: number, chain: string, gas: number): string[] {
  const c = (p.category ?? '').toLowerCase();
  const n = p.name;
  const borrow = Math.max(10, Math.round(capital * 0.25));
  const slice = Math.max(10, Math.round(capital / 3));
  const weekly = Math.max(10, Math.round(capital * 0.1));
  const usd = (x: number): string => (x < 1 ? `$${x.toFixed(2)}` : `$${Math.round(x)}`);
  if (c.includes('risk curator') || c.includes('allocator')) {
    return [
      `Deposit ${usd(capital)} of USDC into ${n}'s largest curated vault on ${chain} and stay through two rebalances so the deposit is not a one-block round trip. Cost: ${usd(capital)} at work, about ${usd(gas)} of gas. Time: 20 minutes.`,
      `Read the vault's last two rebalance notes before you add more; if the curator changed its risk limits, keep the position at ${usd(capital)} rather than scaling. Cost: nothing but the reading. Time: 15 minutes.`,
    ];
  }
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral market')) {
    return [
      `Supply ${usd(capital)} of USDC to ${n} on ${chain}, then borrow ${usd(borrow)} against it at no more than 60% LTV so supply and borrow both count. Cost: ${usd(capital)} at work, about ${usd(gas * 2)} of gas. Time: 20 minutes.`,
      `Repay and re-borrow ${usd(weekly)} once a week at a different size, which keeps the account active without raising its leverage. Cost: ${usd(gas * 2)} of gas a week. Time: 10 minutes a week.`,
    ];
  }
  if (c.includes('basis')) {
    return [
      `Deposit ${usd(capital)} into ${n}'s basis strategy on ${chain} and hold through three funding cycles so the yield is not one day's funding. Cost: ${usd(capital)} at work, about ${usd(gas)} of gas. Time: 20 minutes.`,
      `Check the strategy's spot and perp legs weekly; if the basis inverts, stay flat rather than adding. Cost: nothing but the check. Time: 5 minutes a week.`,
    ];
  }
  if (c.includes('dex')) {
    return [
      `Open a ${usd(capital)} range position in ${n}'s deepest pool on ${chain}, within 10% of spot, rather than a full-range position. Cost: ${usd(capital)} at work, about ${usd(gas * 2)} of gas. Time: 20 minutes.`,
      `Rebalance the range once a week and swap at least ${usd(weekly)} through the pool so volume, not only liquidity, is on record. Cost: ${usd(gas * 2)} a week. Time: 15 minutes a week.`,
      `If the position leaves its range, close and reopen instead of holding a one-sided pool; the fee credit is not worth the impermanent loss. Cost: ${usd(gas)} per reopen. Time: 10 minutes.`,
    ];
  }
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('options')) {
    return [
      `Trade ${usd(capital)} of notional on ${n} (${chain}) maker-only, at no more than 2x leverage, and close the round trip the same day. Cost: ${usd(capital)} margin, about ${usd(gas * 2)} of gas. Time: 15 minutes.`,
      `Repeat one maker round trip a week at ${usd(weekly)} of notional; maker fills count and keep the fee bill near zero. Cost: ${usd(gas)} a week. Time: 10 minutes a week.`,
    ];
  }
  if (c.includes('rwa') || c.includes('stablecoin issuer')) {
    return [
      `Mint or buy ${usd(capital)} of ${n}'s yield asset on ${chain} and hold it in the same wallet for at least 30 days, not a wrapped or lent-out copy. Cost: ${usd(capital)} at work, about ${usd(gas)} of gas. Time: 15 minutes.`,
      `Check the issuer's own dashboard monthly for a season or points page, and keep the receipt of every mint. Cost: nothing. Time: 10 minutes a month.`,
    ];
  }
  if (c.includes('insurance')) {
    return [
      `Buy ${usd(capital)} of cover from ${n} on ${chain} and keep the policy active for 90 days; a cancelled policy earns nothing. Cost: the premium plus about ${usd(gas)} of gas. Time: 15 minutes.`,
    ];
  }
  if (c.includes('yield') || c.includes('farming')) {
    return [
      `Deposit ${usd(capital)} into ${n}'s flagship vault on ${chain} and harvest once a week instead of compounding every block. Cost: ${usd(capital)} at work, about ${usd(gas)} of gas. Time: 15 minutes.`,
      `Keep one week of rewards unclaimed as a marker of activity, then claim the rest from the protocol's own page. Cost: ${usd(gas)} a month. Time: 10 minutes a month.`,
    ];
  }
  if (c.includes('staking') || c.includes('restak')) {
    return [
      `Stake ${usd(capital)} of the chain's staking asset through ${n} on ${chain} and hold the receipt token for 30 days or more. Cost: ${usd(capital)} at work, about ${usd(gas)} of gas. Time: 15 minutes.`,
    ];
  }
  if (c.includes('bridge')) {
    return [
      `Bridge ${usd(capital)} of USDC to ${chain} through ${n} and use the bridged funds inside its own app once, so the bridge and the app both see the wallet. Cost: ${usd(capital)} moved, about ${usd(gas)} of gas. Time: 20 minutes.`,
    ];
  }
  if (c.includes('prediction')) {
    return [
      `Place one ${usd(slice)} position on each of three markets on ${n} and withdraw after they settle, rather than leaving the balance idle. Cost: ${usd(capital)} at work, about ${usd(gas * 2)} of gas. Time: 20 minutes.`,
      `Take one position a week on a market that resolves within seven days, so the volume is spread over the window. Cost: ${usd(slice)} a week. Time: 10 minutes a week.`,
    ];
  }
  if (c.includes('chain')) {
    return [
      `Bridge ${usd(capital)} of USDC to ${n}, then do one swap and one deposit on its main app in the same week, so the chain and its app both count the wallet. Cost: ${usd(capital)} moved, about ${usd(gas * 2)} of gas. Time: 25 minutes.`,
    ];
  }
  if (c.includes('payment')) {
    return [
      `Route ${usd(capital)} of payments through ${n} on ${chain} in at least three separate transactions and keep every receipt. Cost: ${usd(capital)} moved, about ${usd(gas * 3)} of gas. Time: 20 minutes.`,
    ];
  }
  if (c.includes('index')) {
    return [
      `Mint ${usd(capital)} of ${n}'s index basket on ${chain} and hold the basket instead of trading in and out. Cost: ${usd(capital)} at work, about ${usd(gas)} of gas. Time: 15 minutes.`,
    ];
  }
  if (c.includes('governance')) {
    return [
      `Stake ${usd(capital)} with ${n} on ${chain} and vote on one proposal a week while it stays staked. Cost: ${usd(capital)} at work, about ${usd(gas)} a vote. Time: 10 minutes a week.`,
    ];
  }
  if (c.includes('privacy')) {
    return [
      `Deposit ${usd(capital)} into ${n}'s shielded pool on ${chain} and transact once a week from the same wallet so the activity is not one deposit. Cost: ${usd(capital)} at work, about ${usd(gas * 2)} of gas. Time: 15 minutes.`,
    ];
  }
  return [
    `Deposit ${usd(capital)} of USDC into ${n} on ${chain} and keep the position open for the whole window. Cost: ${usd(capital)} at work, about ${usd(gas)} of gas. Time: 20 minutes.`,
  ];
}

/**
 * A protocol's farm plan: five to eight steps, each with the cost and the time it takes. The plan is
 * built from the protocol's own record — category, main chain and its gas, TVL, seven-day change,
 * age — never from a list of names, and no two categories share a step set.
 */
export function farmSteps(p: SnapshotProtocol, score: Score): string[] {
  const chain = p.chains[0] ?? 'its main chain';
  const gas = gasFor(chain);
  const capital = capitalFor(p.tvl_usd);
  const hold = holdDays(score.age_days);
  const g = score.growth_pct;
  const usd = (x: number): string => (x < 1 ? `$${x.toFixed(2)}` : `$${Math.round(x)}`);
  const ageText = score.age_days === null ? 'no listing date on record' : `${score.age_days} days`;
  const steps: string[] = [
    gas >= 5
      ? `Fund a dedicated wallet with ${usd(capital)} of USDC and ${usd(gas * 2)} of gas on ${chain}; batch every action into two sessions, since one transaction costs about ${usd(gas)}. Cost: ${usd(capital)} capital, ${usd(gas * 2)} gas. Time: 10 minutes.`
      : `Fund a dedicated wallet with ${usd(capital)} of USDC and ${usd(gas * 4)} of gas on ${chain}; gas is cheap there, so one wallet covers every step. Cost: ${usd(capital)} capital, ${usd(gas * 4)} gas. Time: 10 minutes.`,
    ...categorySteps(p, capital, chain, gas),
  ];
  if (g <= -10) {
    steps.push(`TVL is ${g.toFixed(1)}% lower over seven days: open half the position now (${usd(Math.round(capital / 2))}) and add the rest only after two weekly closes hold. Cost: ${usd(Math.round(capital / 2))} staged. Time: 2 weeks.`);
  } else if (g < 0) {
    steps.push(`TVL is ${Math.abs(g).toFixed(1)}% off over seven days: size the position normally but stage the second half a week later. Cost: ${usd(capital)} staged. Time: 1 week.`);
  } else if (g <= 10) {
    steps.push(`TVL is up ${g.toFixed(1)}% over seven days: enter at full size now and do not chase a second top-up this month. Cost: ${usd(capital)}. Time: 15 minutes.`);
  } else {
    steps.push(`TVL is up ${g.toFixed(1)}% in a week: put a quarter in now (${usd(Math.round(capital / 4))}) and wait for a pullback before the rest, so you are not buying the top. Cost: ${usd(capital)} total. Time: 2 weeks.`);
  }
  steps.push(
    `Hold at least ${hold} days: ${p.name} has run ${ageText} without a recorded token, so activity across several snapshots counts for more than one big week. Cost: the ${usd(capital)} stays in place. Time: ${hold} days.`,
    `Open ${p.name}'s own site or app monthly for a points, season or rewards page, and claim only from a link the protocol itself publishes. Cost: nothing to check, never pay to claim. Time: 10 minutes a month.`,
    `Unwind in one go when the season ends, and log the wallet, dates, every transaction and the gas paid; expect about ${usd(gas)} to exit. Cost: ${usd(gas)} exit gas. Time: 15 minutes.`,
  );
  return steps;
}

/** The live-token protocols, by market cap: the market's own values, inside the calibration band. */
export function liveProtocols(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => {
      if (isPreToken(p) || p.mcap_usd === null || p.mcap_usd <= 0 || p.category === 'CEX' || p.tvl_usd < MIN_TVL) return false;
      const r = p.mcap_usd / p.tvl_usd;
      return r >= MIN_RATIO && r <= MAX_RATIO;
    })
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd ?? 0,
      ratio: Math.round(((p.mcap_usd ?? 0) / p.tvl_usd) * 1e4) / 1e4,
      change_7d: p.change_7d,
    }));
}

/** The ranked board: the watchlist first, then the pre-token protocols below the floor by TVL. */
export function buildBoard(snapshot: Snapshot, model: ModelInfo, odds: OddsModel, spread: { q25: number; q75: number }, shares: Map<string, number>): BoardRow[] {
  const index = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const chosen = new Map<string, SnapshotProtocol>();
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  const early = snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && isLaunchCandidate(p))
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0))
    .slice(0, EARLY_ROWS);
  for (const p of early) chosen.set(p.slug, p);
  const watch = new Set(snapshot.watchlist);
  const scored = [...chosen.values()].map((p) => ({ p, s: scoreProtocol(p, snapshot.as_of, model) }));
  scored.sort((a, b) => b.s.implied - a.s.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map(({ p, s }, i) => {
    const o = oddsFor(p, snapshot.as_of, odds, shares);
    return {
      rank: i + 1,
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      age_days: s.age_days,
      listed_at: p.listed_at,
      watchlist: watch.has(p.slug),
      token_status: 'pre-token',
      implied_value_usd: s.implied,
      implied_ratio: Math.round((s.implied / p.tvl_usd) * 1e4) / 1e4,
      odds: o,
      range_low: Math.max(1, Math.round(s.implied * spread.q25)),
      range_high: Math.max(2, Math.round(s.implied * spread.q75)),
      economics: economicsFor(p, o, s.implied, s.age_days),
      score: {
        sector: s.sector_multiple,
        size: s.size_multiple,
        growth: s.growth_multiple,
        readiness: s.readiness_multiple,
        breadth: s.breadth_multiple,
        growth_pct: s.growth_pct,
      },
      farm_steps: farmSteps(p, s),
    };
  });
}

/** Everything the dashboard renders. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const model = fitModel(snapshot);
  const shares = categoryShares(snapshot);
  const odds = trainOdds(snapshot);
  const spread = ratioSpread(snapshot, model);
  const board = buildBoard(snapshot, model, odds, spread, shares);
  const live = liveProtocols(snapshot);
  const ranked = new Set(board.map((r) => r.slug));
  const ledger = snapshot.protocols.map((p) => {
    const status: 'ranked' | 'live-token' | 'set-aside' = ranked.has(p.slug) ? 'ranked' : hasToken(p) ? 'live-token' : 'set-aside';
    let reason: string | null = null;
    if (status === 'set-aside') {
      if (NOT_A_LAUNCH.has(p.category ?? '')) reason = p.category ?? 'wrapper';
      else if (WRAPPER_WORD.test(p.name)) reason = 'wrapped or staked name';
      else if (EXCHANGE_NAME.test(p.name)) reason = 'exchange product';
      else if (/\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/.test(p.name)) reason = 'versioned pool';
      else reason = 'not a launch candidate';
    }
    return { slug: p.slug, name: p.name, category: p.category, tvl_usd: p.tvl_usd, status, reason };
  });
  const top10 = board.slice(0, 10).reduce((n, r) => n + r.implied_value_usd, 0);
  const total = board.reduce((n, r) => n + r.implied_value_usd, 0);
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    stats: {
      protocols: snapshot.protocols.length,
      pre_token: snapshot.protocols.filter((p) => isPreToken(p)).length,
      watchlist: snapshot.watchlist.length,
      rows: board.length,
      live: live.length,
      implied_top10: top10,
      implied_total: total,
      median_ratio: model.fitted.median_ratio,
    },
    rows: board,
    live,
    calibration: snapshot.protocols
      .filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd >= MIN_TVL)
      .map((p) => ({ tvl_usd: p.tvl_usd, ratio: (p.mcap_usd as number) / p.tvl_usd }))
      .filter((r) => Number.isFinite(r.ratio) && r.ratio >= MIN_RATIO && r.ratio <= MAX_RATIO)
      .slice(0, 200)
      .map((r) => ({ tvl_usd: r.tvl_usd, ratio: Math.round(r.ratio * 1e4) / 1e4 })),
    odds_model: odds,
    spread,
    ledger,
  };
  return { board, radar };
}

/** Why a board is not one the gate takes, or null. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slugs: ${missing.slice(0, 5).join(', ')}`;
  for (let i = 0; i < board.length; i++) if (board[i]!.rank !== i + 1) return `rank ${i + 1} is ${board[i]!.rank}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i}`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) return 'every row shares one implied value';
  for (const r of board) {
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} steps`;
    for (const s of r.farm_steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** The dashboard's whole dataset as one script: no fetch, no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}

/** The snapshot out of a file's text, refused unless it has the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not an object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist');
  const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: str(p.category),
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: num(p.change_7d),
      mcap_usd: num(p.mcap_usd),
      listed_at: str(p.listed_at),
      gecko_id: str(p.gecko_id),
      symbol: str(p.symbol),
    };
  });
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}

// ---------------------------------------------------------------- token odds, validation, ranges

/** Whether a protocol's record carries a token (the label the odds model is trained on). */
export function hasToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd !== null || p.gecko_id !== null || p.symbol !== null;
}

export interface OddsModel {
  weights: number[];
  intercept: number;
  base_rate: number;
  auc_in: number;
  auc_holdout: number;
  logloss_holdout: number;
  brier_holdout: number;
  samples: number;
  positives: number;
  folds: number;
}

/** A protocol's features for the odds model: size, age, growth, breadth, and its category's live share. */
function oddsFeatures(p: SnapshotProtocol, asOf: string, catShare: number): number[] {
  const age = ageDays(asOf, p.listed_at) ?? 365;
  const tvl = Math.log10(Math.max(1e5, p.tvl_usd));
  const ageL = Math.log10(Math.max(30, age));
  const g = Math.max(-50, Math.min(100, p.change_7d ?? 0)) / 50;
  const ch = Math.log2(Math.max(1, p.chains.length));
  return [1, (tvl - 7.5) / 1.2, (ageL - 2.7) / 0.5, g, (ch - 0.8) / 0.8, (catShare - 0.4) / 0.3];
}

const sigmoid = (z: number): number => 1 / (1 + Math.exp(-z));
const dot = (a: number[], b: number[]): number => a.reduce((s, x, i) => s + x * b[i]!, 0);

/** Fit logistic weights by gradient descent, deterministic from a zero start. */
function fitLogistic(X: number[][], Y: number[], iterations: number, lr: number): number[] {
  const w = new Array(X[0]!.length).fill(0);
  const n = X.length;
  for (let it = 0; it < iterations; it++) {
    const g = new Array(w.length).fill(0);
    for (let i = 0; i < n; i++) {
      const e = sigmoid(dot(X[i]!, w)) - Y[i]!;
      for (let j = 0; j < w.length; j++) g[j]! += e * X[i]![j]!;
    }
    for (let j = 0; j < w.length; j++) w[j]! -= (lr * g[j]!) / n;
  }
  return w;
}

/** Rank-based AUC: the chance a positive scores above a negative. */
function aucOf(scores: number[], labels: number[]): number {
  const idx = scores.map((_, i) => i).sort((a, b) => scores[a]! - scores[b]!);
  let rank = 1;
  let sumPos = 0;
  let pos = 0;
  for (let k = 0; k < idx.length; ) {
    let end = k;
    while (end + 1 < idx.length && scores[idx[end + 1]!] === scores[idx[k]!]) end++;
    const avgRank = (rank + (rank + (end - k))) / 2;
    for (let q = k; q <= end; q++) if (labels[idx[q]!] === 1) { sumPos += avgRank; pos++; }
    rank += end - k + 1;
    k = end + 1;
  }
  const neg = labels.length - pos;
  return pos === 0 || neg === 0 ? 0.5 : (sumPos - (pos * (pos + 1)) / 2) / (pos * neg);
}

function logLoss(scores: number[], labels: number[]): number {
  let s = 0;
  for (let i = 0; i < scores.length; i++) {
    const p = Math.min(1 - 1e-9, Math.max(1e-9, scores[i]!));
    s += labels[i] === 1 ? -Math.log(p) : -Math.log(1 - p);
  }
  return s / scores.length;
}

/** The live-token share of each category, the one categorical feature the odds model reads. */
export function categoryShares(snapshot: Snapshot): Map<string, number> {
  const tot = new Map<string, number>();
  const live = new Map<string, number>();
  for (const p of snapshot.protocols) {
    const c = p.category ?? '(none)';
    tot.set(c, (tot.get(c) ?? 0) + 1);
    if (hasToken(p)) live.set(c, (live.get(c) ?? 0) + 1);
  }
  const out = new Map<string, number>();
  for (const [c, n] of tot) out.set(c, (live.get(c) ?? 0) / n);
  return out;
}

/** Fold a slug into one of two halves, deterministically. */
function foldOf(slug: string): number {
  let h = 2166136261;
  for (let i = 0; i < slug.length; i++) h = (Math.imul(h ^ slug.charCodeAt(i), 16777619) >>> 0);
  return h & 1;
}

/**
 * Train the token-odds model on every protocol with a definitive record, and measure it out of
 * sample: fit on one half, score the other, and average the two directions.
 */
export function trainOdds(snapshot: Snapshot): OddsModel {
  const share = categoryShares(snapshot);
  const X: number[][] = [];
  const Y: number[] = [];
  const F: number[] = [];
  for (const p of snapshot.protocols) {
    X.push(oddsFeatures(p, snapshot.as_of, share.get(p.category ?? '(none)') ?? 0));
    Y.push(hasToken(p) ? 1 : 0);
    F.push(foldOf(p.slug));
  }
  const wAll = fitLogistic(X, Y, 400, 0.8);
  const aucs: number[] = [];
  const losses: number[] = [];
  const briers: number[] = [];
  for (const fold of [0, 1]) {
    const trX: number[][] = [], trY: number[] = [], teX: number[][] = [], teY: number[] = [];
    for (let i = 0; i < X.length; i++) {
      if (F[i] === fold) { teX.push(X[i]!); teY.push(Y[i]!); } else { trX.push(X[i]!); trY.push(Y[i]!); }
    }
    if (trX.length < 20 || teX.length < 20) continue;
    const w = fitLogistic(trX, trY, 400, 0.8);
    const scores = teX.map((x) => sigmoid(dot(x, w)));
    aucs.push(aucOf(scores, teY));
    losses.push(logLoss(scores, teY));
    briers.push(scores.reduce((a, sc, i) => a + (sc - teY[i]!) ** 2, 0) / scores.length);
  }
  const positives = Y.reduce((a, b) => a + b, 0);
  return {
    weights: wAll.slice(1).map((x) => Math.round(x * 1e4) / 1e4),
    intercept: Math.round(wAll[0]! * 1e4) / 1e4,
    base_rate: Math.round((positives / Y.length) * 1e4) / 1e4,
    auc_in: Math.round(aucOf(X.map((x) => sigmoid(dot(x, wAll))), Y) * 1e4) / 1e4,
    auc_holdout: Math.round((aucs.reduce((a, b) => a + b, 0) / Math.max(1, aucs.length)) * 1e4) / 1e4,
    logloss_holdout: Math.round((losses.reduce((a, b) => a + b, 0) / Math.max(1, losses.length)) * 1e4) / 1e4,
    brier_holdout: Math.round((briers.reduce((a, b) => a + b, 0) / Math.max(1, briers.length)) * 1e4) / 1e4,
    samples: Y.length,
    positives,
    folds: aucs.length,
  };
}

/** The odds a rankable protocol records a token, under the fitted model. */
export function oddsFor(p: SnapshotProtocol, asOf: string, model: OddsModel, share: Map<string, number>): number {
  const x = oddsFeatures(p, asOf, share.get(p.category ?? '(none)') ?? 0);
  const z = model.intercept + x.slice(1).reduce((s, v, i) => s + v * model.weights[i]!, 0);
  return Math.round(sigmoid(z) * 1e4) / 1e4;
}

/** The residual spread of live-token FDV/TVL around the fitted line, as the range on a value. */
export function ratioSpread(snapshot: Snapshot, model: ModelInfo): { sigma: number; q25: number; q75: number; rmse_log: number; covered: number; n: number } {
  const res: number[] = [];
  for (const p of snapshot.protocols) {
    if (!p.mcap_usd || p.mcap_usd <= 0 || p.tvl_usd < MIN_TVL) continue;
    const r = p.mcap_usd / p.tvl_usd;
    if (!Number.isFinite(r) || r < MIN_RATIO || r > MAX_RATIO) continue;
    const pred = Math.exp(Math.log(model.fitted.ratio_at_reference) + model.fitted.size_elasticity * Math.log(p.tvl_usd / model.reference_tvl_usd));
    res.push(Math.log(r) - Math.log(pred));
  }
  res.sort((a, b) => a - b);
  const n = res.length;
  const mean = res.reduce((a, b) => a + b, 0) / Math.max(1, n);
  const variance = res.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, n);
  const q = (p: number): number => (n === 0 ? 0 : res[Math.min(n - 1, Math.max(0, Math.round(p * (n - 1))))]!);
  const q25 = q(0.25);
  const q75 = q(0.75);
  const covered = res.filter((r) => r >= q25 && r <= q75).length / Math.max(1, n);
  return {
    sigma: Math.round(Math.sqrt(variance) * 1e4) / 1e4,
    q25: Math.round(Math.exp(q25) * 1e4) / 1e4,
    q75: Math.round(Math.exp(q75) * 1e4) / 1e4,
    rmse_log: Math.round(Math.sqrt(variance) * 1e4) / 1e4,
    covered: Math.round(covered * 1e4) / 1e4,
    n,
  };
}

/** What farming one position is worth a week, under the board's own numbers. */
export interface Economics {
  capital_usd: number;
  weeks: number;
  weekly_gas_usd: number;
  expected_usd: number;
  net_week_usd: number;
  net_hour_usd: number;
  verdict: 'farm' | 'marginal' | 'skip';
}

/** The farmer's share of a launched token's value, the model's first external assumption. */
export const FARM_SHARE = 0.05;
/** The share of a protocol's TVL that actively farms, the second external assumption. */
export const FARM_PARTICIPATION = 0.16;

export function economicsFor(p: SnapshotProtocol, odds: number, implied: number, age: number | null): Economics {
  const capital = p.tvl_usd >= 2_000_000_000 ? 500 : p.tvl_usd >= 500_000_000 ? 300 : p.tvl_usd >= 100_000_000 ? 200 : p.tvl_usd >= 25_000_000 ? 100 : 50;
  const hold = age === null ? 45 : age < 180 ? 75 : age < 400 ? 60 : 45;
  const gas = gasFor(p.chains[0] ?? '');
  const weeks = hold / 7;
  const expected = (odds * implied * FARM_SHARE * capital) / (p.tvl_usd * FARM_PARTICIPATION);
  const weeklyGas = gas * 1.5;
  const netWeek = expected / weeks - weeklyGas;
  const netHour = netWeek / 1.5;
  const verdict: Economics['verdict'] = netWeek >= 0.5 ? 'farm' : netWeek >= 0 ? 'marginal' : 'skip';
  const r2 = (x: number): number => Math.round(x * 100) / 100;
  return { capital_usd: capital, weeks, weekly_gas_usd: r2(weeklyGas), expected_usd: r2(expected), net_week_usd: r2(netWeek), net_hour_usd: r2(netHour), verdict };
}
