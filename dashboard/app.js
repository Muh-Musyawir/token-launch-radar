// Token Radar's dashboard: one static page over window.RADAR, written beside dashboard/ by main.ts.
// Three views (the pre-token board, the live-token comparison set and the model), a filterable and
// sortable table, and a detail panel for every protocol. No network, no framework, no fetch: every
// byte it shows is in data.js, and every implied value is recomputed from the snapshot figures.
(function () {
  'use strict';

  var D = window.RADAR;
  if (!D) return;

  var $ = function (id) { return document.getElementById(id); };
  var state = { tab: 'board', q: '', cat: 'all', chain: 'all', watch: false, sort: 'implied', dir: -1, slug: null };
  var MAX = Math.max.apply(null, D.rows.map(function (r) { return r.implied_value_usd; }));
  var bySlug = {};
  D.rows.forEach(function (r) { bySlug[r.slug] = r; });

  // ---------------------------------------------------------------- formatting
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function usd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    var a = Math.abs(n);
    if (a >= 1e9) return '$' + (n / 1e9).toFixed(a >= 1e10 ? 1 : 2) + 'B';
    if (a >= 1e6) return '$' + (n / 1e6).toFixed(a >= 1e8 ? 1 : 2) + 'M';
    if (a >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return '$' + Math.round(n);
  }
  function pct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    var s = (n > 0 ? '+' : '') + n.toFixed(1) + '%';
    return n > 0 ? '▲ ' + s : n < 0 ? '▼ ' + s.slice(1) : '· 0.0%';
  }
  function age(d) {
    if (d === null || d === undefined) return 'unknown';
    if (d >= 730) return (d / 365).toFixed(1) + 'y';
    if (d >= 60) return Math.round(d / 30.4) + 'mo';
    return d + 'd';
  }
  function mult(x) { return x.toFixed(2) + '×'; }
  function cls(n) { return n === null || n === undefined ? 'flat' : n > 0 ? 'up' : n < 0 ? 'down' : 'flat'; }

  // ---------------------------------------------------------------- the model, recomputed
  // The same arithmetic lib/model.ts runs, so a reader can see the board's value follow the inputs.
  function impliedOf(r) {
    var m = D.model;
    var g = Math.max(-95, Math.min(400, r.change_7d === null ? 0 : r.change_7d));
    var growth = g >= 0
      ? 1 + m.growth_up_weight * Math.tanh(g / m.growth_up_scale)
      : 1 + m.growth_down_weight * Math.tanh(g / m.growth_down_scale);
    var ad = r.age_days === null ? m.unknown_age_days : r.age_days;
    var readiness = m.readiness_floor + m.readiness_range * (1 - Math.exp(-Math.max(ad, 0) / m.readiness_tau_days));
    var bits = Math.min(Math.log2(Math.max(1, r.chains.length)), m.breadth_cap_bits);
    var breadth = 1 + m.breadth_step * bits;
    var size = Math.max(0.45, Math.min(1.8, Math.pow(r.tvl_usd / m.reference_tvl_usd, m.fitted.size_elasticity)));
    return Math.round(r.tvl_usd * r.score.sector * size * growth * readiness * breadth);
  }

  // ---------------------------------------------------------------- views
  function matches(r) {
    if (state.cat !== 'all' && (r.category || '(none)') !== state.cat) return false;
    if (state.chain !== 'all' && r.chains.indexOf(state.chain) < 0) return false;
    if (state.watch && !r.watchlist) return false;
    if (state.q) {
      var q = state.q.toLowerCase();
      if ((r.name + ' ' + r.slug + ' ' + (r.category || '')).toLowerCase().indexOf(q) < 0) return false;
    }
    return true;
  }
  var SORT = {
    rank: function (r) { return r.rank; },
    implied: function (r) { return r.implied_value_usd; },
    tvl: function (r) { return r.tvl_usd; },
    growth: function (r) { return r.change_7d === null ? -999 : r.change_7d; },
    age: function (r) { return r.age_days === null ? -1 : r.age_days; },
    ratio: function (r) { return r.implied_ratio; },
    odds: function (r) { return r.odds; },
    name: function (r) { return r.name.toLowerCase(); }
  };
  function visible() {
    var list = D.rows.filter(matches);
    var key = SORT[state.sort];
    list.sort(function (a, b) {
      var x = key(a), y = key(b);
      if (x < y) return -state.dir;
      if (x > y) return state.dir;
      return a.rank - b.rank;
    });
    return list;
  }

  function stats() {
    var s = D.stats;
    var cells = [
      ['Protocols scanned', s.protocols.toLocaleString('en-US'), 'every record in the snapshot'],
      ['Record no token', s.pre_token.toLocaleString('en-US'), 'DefiLlama carries no token for them'],
      ['Launch candidates', s.rows.toLocaleString('en-US'), 'pre-token, not a wrapped or staked product'],
      ['Watchlist, $50M and up', s.watchlist.toLocaleString('en-US'), 'the house floor, covered in full'],
      ['Implied value, top 10', usd(s.implied_top10), 'the model’s own claim, not a forecast']
    ];
    $('stats').innerHTML = cells.map(function (c) {
      return '<div class="stat"><span class="k">' + esc(c[0]) + '</span><b>' + esc(c[1]) + '</b><span class="n">' + esc(c[2]) + '</span></div>';
    }).join('');
  }

  function tabs() {
    var live = D.rows.length ? D.stats.live : 0;
    var defs = [['board', 'Board', D.rows.length], ['ledger', 'Ledger', D.ledger.length], ['live', 'Trades already', live], ['model', 'Model', '']];
    $('tabs').innerHTML = defs.map(function (d) {
      return '<button role="tab" data-tab="' + d[0] + '"' + (state.tab === d[0] ? ' class="on" aria-selected="true"' : '') + '>' +
        esc(d[1]) + (d[2] === '' ? '' : ' <span>' + d[2] + '</span>') + '</button>';
    }).join('');
  }

  function chainChips(chains) {
    var shown = chains.slice(0, 2).map(function (c) { return '<span class="chain">' + esc(c) + '</span>'; }).join('');
    if (chains.length > 2) shown += '<span class="chain more">+' + (chains.length - 2) + '</span>';
    return shown;
  }

  function boardView() {
    var rows = visible();
    function arrow(key) {
      return state.sort === key ? '<i class="sarrow">' + (state.dir === 1 ? '↑' : '↓') + '</i>' : '';
    }
    var head = '<div class="thead"><table><thead><tr>' +
      '<th class="c-rank" data-sort="rank">#' + arrow('rank') + '</th>' +
      '<th class="c-proto">Protocol</th>' +
      '<th class="c-cat">Category</th>' +
      '<th class="c-chains">Chains</th>' +
      '<th class="c-num" data-sort="tvl">TVL' + arrow('tvl') + '</th>' +
      '<th class="c-num" data-sort="growth">7d' + arrow('growth') + '</th>' +
      '<th class="c-num" data-sort="age">No token' + arrow('age') + '</th>' +
      '<th class="c-num" data-sort="odds">P(token)' + arrow('odds') + '</th>' +
      '<th class="c-num" data-sort="ratio">Implied/TVL' + arrow('ratio') + '</th>' +
      '<th class="c-imp" data-sort="implied">Implied launch value' + arrow('implied') + '</th>' +
      '</tr></thead></table></div>';
    var body = rows.map(function (r) {
      var w = Math.max(2, Math.round((r.implied_value_usd / MAX) * 100));
      return '<tr data-slug="' + esc(r.slug) + '" tabindex="0"' + (state.slug === r.slug ? ' class="on"' : '') + '>' +
        '<td class="c-rank"><span class="rk' + (r.rank <= 3 ? ' top' : '') + '">' + r.rank + '</span><i class="vd ' + r.economics.verdict + '" title="' + (r.economics.verdict === 'farm' ? 'farm now: net $' + r.economics.net_week_usd.toFixed(2) + ' a week' : r.economics.verdict === 'marginal' ? 'marginal: net $' + r.economics.net_week_usd.toFixed(2) + ' a week' : 'skip: the gas costs more than the expected value') + '"></i></td>' +
        '<td class="c-proto"><span class="nm">' + esc(r.name) + (r.watchlist ? '<i class="wl" title="On the $50M watchlist">WL</i>' : '') + '</span>' +
          '<span class="sl">' + esc(r.slug) + '</span></td>' +
        '<td class="c-cat">' + esc(r.category || 'none') + '</td>' +
        '<td class="c-chains">' + chainChips(r.chains) + '</td>' +
        '<td class="c-num mono">' + usd(r.tvl_usd) + '</td>' +
        '<td class="c-num mono ' + cls(r.change_7d) + '">' + pct(r.change_7d) + '</td>' +
        '<td class="c-num mono">' + age(r.age_days) + '</td>' +
        '<td class="c-num"><span class="odds"><i style="width:' + Math.round(r.odds * 100) + '%"></i></span><span class="mono oddsv">' + Math.round(r.odds * 100) + '%</span></td>' +
        '<td class="c-num mono">' + r.implied_ratio.toFixed(3) + '×</td>' +
        '<td class="c-imp"><span class="v mono">' + usd(r.implied_value_usd) + '</span>' +
          '<span class="track"><i class="band" style="left:' + Math.max(0, Math.min(99, (r.range_low / MAX) * 100)).toFixed(1) + '%;width:' + Math.max(1.5, Math.min(100, ((r.range_high - r.range_low) / MAX) * 100)).toFixed(1) + '%"></i>' +
          '<i class="pin" style="left:' + Math.round((r.implied_value_usd / MAX) * 100) + '%"></i></span></td>' +
        '</tr>';
    }).join('');
    return head + '<div class="tbody"><table><tbody>' + body + '</tbody></table></div>';
  }

  function ledgerView() {
    var ranked = D.ledger.filter(function (l) { return l.status === 'ranked'; }).length;
    var trading = D.ledger.filter(function (l) { return l.status === 'live-token'; }).length;
    var aside = D.ledger.length - ranked - trading;
    var rows = D.ledger.map(function (l) {
      var label = l.status === 'ranked' ? 'ranked' : l.status === 'live-token' ? 'trades' : 'set aside';
      return '<tr><td class="c-proto"><span class="nm">' + esc(l.name) + '</span><span class="sl">' + esc(l.slug) + '</span></td>' +
        '<td class="c-cat">' + esc(l.category || 'none') + '</td>' +
        '<td class="c-num mono">' + usd(l.tvl_usd) + '</td>' +
        '<td class="c-cat"><span class="lstatus ' + l.status + '">' + label + '</span></td>' +
        '<td class="c-cat">' + esc(l.reason || '—') + '</td></tr>';
    }).join('');
    return '<div class="note">Every record in the snapshot and what the radar did with it: <b>' + ranked + '</b> ranked, ' +
      '<b>' + trading + '</b> already trading and kept out of the board, <b>' + aside + '</b> set aside, each with the reason.</div>' +
      '<div class="thead"><table><thead><tr><th class="c-proto">Protocol</th><th class="c-cat">Category</th>' +
      '<th class="c-num">TVL</th><th class="c-cat">Status</th><th class="c-cat">Why</th></tr></thead></table></div>' +
      '<div class="tbody"><table><tbody>' + rows + '</tbody></table></div>';
  }

  function liveView() {
    var rows = D.live.map(function (r) {
      return '<tr>' +
        '<td class="c-proto"><span class="nm">' + esc(r.name) + '</span><span class="sl">' + esc(r.slug) + '</span></td>' +
        '<td class="c-cat">' + esc(r.category || 'none') + '</td>' +
        '<td class="c-chains">' + chainChips(r.chains) + '</td>' +
        '<td class="c-num mono">' + usd(r.tvl_usd) + '</td>' +
        '<td class="c-num mono">' + usd(r.mcap_usd) + '</td>' +
        '<td class="c-num mono">' + r.ratio.toFixed(3) + '×</td>' +
        '<td class="c-num mono ' + cls(r.change_7d) + '">' + pct(r.change_7d) + '</td></tr>';
    }).join('');
    return '<div class="note">These protocols record a token, so the market already prices them. The radar ' +
      'keeps them out of the board and calibrates on their FDV/TVL: ' +
      D.model.fitted.samples + ' live-token protocols, median ' + mult(D.model.fitted.median_ratio) +
      ', observations outside 0.005× to 50× left out and the rest winsorized at 1.5×.</div>' +
      '<div class="thead"><table><thead><tr><th class="c-proto">Protocol</th><th class="c-cat">Category</th>' +
      '<th class="c-chains">Chains</th><th class="c-num">TVL</th><th class="c-num">Market cap</th>' +
      '<th class="c-num">FDV/TVL</th><th class="c-num">7d</th></tr></thead></table></div>' +
      '<div class="tbody"><table><tbody>' + rows + '</tbody></table></div>';
  }

  // The calibration chart: every live-token FDV/TVL the fit read, and the line it fitted.
  function calibrationChart() {
    var m = D.model, pts = D.calibration || [];
    var W = 340, H = 152, L = 34, B = 20, T = 8, R = 8;
    var x0 = 6, x1 = 11, y0 = -1.7, y1 = 1.3;
    function px(tvl) { return L + (Math.log10(tvl) - x0) / (x1 - x0) * (W - L - R); }
    function py(r) { return H - B - (Math.log10(r) - y0) / (y1 - y0) * (H - B - T); }
    var grid = '';
    [[-1, '0.1×'], [0, '1×'], [1, '10×']].forEach(function (g) {
      grid += '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + py(Math.pow(10, g[0])).toFixed(1) + '" y2="' + py(Math.pow(10, g[0])).toFixed(1) + '" stroke="rgba(255,255,255,.06)"/>' +
        '<text x="2" y="' + (py(Math.pow(10, g[0])) + 3).toFixed(1) + '" fill="#64718a" font-size="7">' + g[1] + '</text>';
    });
    [[6, '$1M'], [8, '$100M'], [11, '$100B']].forEach(function (g) {
      grid += '<line x1="' + px(Math.pow(10, g[0])).toFixed(1) + '" x2="' + px(Math.pow(10, g[0])).toFixed(1) + '" y1="' + T + '" y2="' + (H - B) + '" stroke="rgba(255,255,255,.05)"/>' +
        '<text x="' + (px(Math.pow(10, g[0])) - 8).toFixed(1) + '" y="' + (H - 6) + '" fill="#64718a" font-size="7">' + g[1] + '</text>';
    });
    var dots = pts.map(function (p) {
      var x = px(p.tvl_usd), y = py(p.ratio);
      if (x < L || x > W - R || y < T || y > H - B) return '';
      return '<circle cx="' + x.toFixed(1) + '" cy="' + y.toFixed(1) + '" r="1.4" fill="#6dc8ff" opacity=".5"/>';
    }).join('');
    var path = '';
    for (var i = 0; i <= 30; i++) {
      var tvl = Math.pow(10, x0 + (x1 - x0) * i / 30);
      var r = m.fitted.ratio_at_reference * Math.pow(tvl / m.reference_tvl_usd, m.fitted.size_elasticity);
      path += (i ? 'L' : 'M') + px(tvl).toFixed(1) + ' ' + py(r).toFixed(1) + ' ';
    }
    return '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" height="152" role="img" aria-label="Live-token FDV/TVL against TVL, with the fitted line">' +
      grid + dots + '<path d="' + path + '" fill="none" stroke="#58f2a8" stroke-width="1.6"/>' +
      '<circle cx="' + px(m.reference_tvl_usd).toFixed(1) + '" cy="' + py(m.fitted.ratio_at_reference).toFixed(1) + '" r="2.6" fill="#58f2a8"/></svg>';
  }

  // The sandbox: three weights a reader can move, and the top of the board re-forming under them.
  function sandboxCard() {
    var m = D.model;
    return '<section class="card wide sandbox"><div class="sb-controls">' +
      '<h3>Sandbox: move the model</h3>' +
      '<p class="hint">The board handed in uses the fitted values. Drag a weight to see what each one does to the top of the board.</p>' +
      '<label>Rise from 7-day growth <b id="sb-gv">' + m.growth_up_weight.toFixed(2) + '</b><input id="sb-g" type="range" min="0" max="100" value="' + Math.round(m.growth_up_weight * 100) + '"></label>' +
      '<label>Size elasticity <b id="sb-ev">' + m.fitted.size_elasticity.toFixed(2) + '</b><input id="sb-e" type="range" min="-60" max="0" value="' + Math.round(m.fitted.size_elasticity * 100) + '"></label>' +
      '<label>Readiness half-life, days <b id="sb-tv">' + m.readiness_tau_days + '</b><input id="sb-t" type="range" min="200" max="1000" step="20" value="' + m.readiness_tau_days + '"></label>' +
      '<button class="toggle" id="sb-reset" type="button">Reset to the fitted model</button></div>' +
      '<div class="sb-preview"><table><thead><tr><th>#</th><th>Protocol</th><th>From</th><th>Now</th><th>Δ</th></tr></thead><tbody id="sb-body"></tbody></table></div>' +
      '</section>';
  }

  function applySandbox() {
    var m = D.model;
    var gw = Number($('sb-g').value) / 100;
    var ee = Number($('sb-e').value) / 100;
    var tau = Number($('sb-t').value);
    $('sb-gv').textContent = gw.toFixed(2);
    $('sb-ev').textContent = ee.toFixed(2);
    $('sb-tv').textContent = tau + ' d';
    var out = D.rows.map(function (r) {
      var g = Math.max(-95, Math.min(400, r.change_7d === null ? 0 : r.change_7d));
      var growth = g >= 0 ? 1 + gw * Math.tanh(g / m.growth_up_scale) : 1 + m.growth_down_weight * Math.tanh(g / m.growth_down_scale);
      var ad = r.age_days === null ? m.unknown_age_days : r.age_days;
      var readiness = m.readiness_floor + m.readiness_range * (1 - Math.exp(-Math.max(ad, 0) / tau));
      var size = Math.max(0.45, Math.min(1.8, Math.pow(r.tvl_usd / m.reference_tvl_usd, ee)));
      var bits = Math.min(Math.log2(Math.max(1, r.chains.length)), m.breadth_cap_bits);
      return { r: r, v: Math.max(1, Math.round(r.tvl_usd * r.score.sector * size * growth * readiness * (1 + m.breadth_step * bits))) };
    });
    out.sort(function (a, b) { return b.v - a.v; });
    $('sb-body').innerHTML = out.slice(0, 6).map(function (x, i) {
      var d = x.v - x.r.implied_value_usd;
      var pct = x.r.implied_value_usd ? (d / x.r.implied_value_usd) * 100 : 0;
      var sign = d === 0 ? '·' : d > 0 ? '+' : '−';
      return '<tr><td class="mono">' + (i + 1) + '</td><td>' + esc(x.r.name) + '</td>' +
        '<td class="mono">' + usd(x.r.implied_value_usd) + '</td><td class="mono strong">' + usd(x.v) + '</td>' +
        '<td class="mono ' + (d > 0 ? 'up' : d < 0 ? 'down' : '') + '">' + sign + Math.abs(pct).toFixed(1) + '%</td></tr>';
    }).join('');
  }

  function csvOf(list) {
    var head = ['rank', 'slug', 'name', 'category', 'chains', 'tvl_usd', 'change_7d', 'age_days', 'implied_value_usd', 'implied_ratio'];
    var q = function (s) { return '"' + String(s).replace(/"/g, '""') + '"'; };
    var lines = [head.join(',')].concat(list.map(function (r) {
      return [r.rank, q(r.slug), q(r.name), q(r.category || ''), q(r.chains.join('|')), r.tvl_usd,
        r.change_7d === null ? '' : r.change_7d, r.age_days === null ? '' : r.age_days, r.implied_value_usd, r.implied_ratio].join(',');
    }));
    var blob = new Blob([lines.join('\n') + '\n'], { type: 'text/csv' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'token-radar.csv';
    a.click();
  }

  function modelView() {
    var m = D.model;
    // The multiple the board uses, recomputed here from the prior, the live observations and their
    // median: a category needs shrink_weight live tokens before its own median moves the prior.
    function learnedMultiple(s) {
      if (s.samples < m.shrink_weight || s.median_ratio === null) return s.prior;
      return (s.prior * m.shrink_weight + s.median_ratio * s.samples) / (m.shrink_weight + s.samples);
    }
    var sectors = m.sectors.filter(function (s) { return s.multiple >= 0.06; }).slice(0, 26);
    var table = sectors.map(function (s) {
      var used = learnedMultiple(s);
      var byPrior = s.samples < m.shrink_weight || s.median_ratio === null;
      return '<tr><td>' + esc(s.category) + '</td><td class="mono">' + s.prior.toFixed(2) + '</td>' +
        '<td class="mono">' + s.samples + '</td><td class="mono' + (byPrior ? ' unused' : '') + '">' +
        (s.median_ratio === null ? '—' : s.median_ratio.toFixed(3)) + '</td>' +
        '<td class="mono strong">' + used.toFixed(3) + '×' + (byPrior ? '<sup>p</sup>' : '') + '</td></tr>';
    }).join('');
    return '<div class="model">' +
      '<section class="card"><h3>What the number is</h3>' +
      '<p>The implied value is the fully diluted value a token would carry if the protocol’s record stayed as it is today. ' +
      'It is the entry’s own claim: the snapshot says nothing about whether, or when, a token is issued.</p>' +
      '<pre>implied = TVL\n        × sector multiple\n        × size factor\n        × 7-day growth factor\n        × readiness (age without a token)\n        × chain breadth</pre></section>' +
      '<section class="card"><h3>Fitted to this snapshot</h3>' +
      '<p><b>' + m.fitted.samples + '</b> live-token protocols calibrate the sector multiples; their median FDV/TVL is <b>' +
      mult(m.fitted.median_ratio) + '</b>. Across the <b>' + m.fitted.size_samples + '</b> at or above the floor, FDV/TVL falls with size at an elasticity of <b>' +
      m.fitted.size_elasticity.toFixed(3) + '</b>, the size factor used here.</p>' +
      '<p>Growth is asymmetric: +55% of a rise counts, 65% of a fall. Readiness runs from ' + m.readiness_floor.toFixed(2) +
      ' at a new listing to 1.00 for a protocol that has run years without a token, with a ' + m.readiness_tau_days + '-day half-life. ' +
      'Breadth adds ' + (m.breadth_step * 100).toFixed(0) + '% per doubling of chains, up to ' + m.breadth_cap_bits + ' doublings.</p>' +
      '<div class="chart">' + calibrationChart() +
      '<p class="hint">Each dot is one live-token protocol the fit read (' + m.fitted.samples + '); the green line is the fitted relation, ' +
      mult(m.fitted.ratio_at_reference) + ' at $100M of TVL and ' + m.fitted.size_elasticity.toFixed(2) + ' per e-fold of size.</p></div></section>' +
      '<section class="card"><h3>Validation, out of sample</h3>' +
      '<p>Token odds are fitted on every protocol and scored on the half the fit did not see: <b>' + D.odds_model.auc_holdout.toFixed(3) +
      '</b> AUC, <b>' + D.odds_model.logloss_holdout.toFixed(3) + '</b> log-loss and <b>' + D.odds_model.brier_holdout.toFixed(3) +
      '</b> Brier against a base rate of <b>' + D.odds_model.base_rate.toFixed(3) + '</b>, over ' + D.odds_model.samples + ' protocols in ' + D.odds_model.folds + ' folds.</p>' +
      '<p>The implied value is the fitted FDV/TVL line applied to the protocol’s TVL. The live tokens scatter <b>' + D.spread.q25.toFixed(2) +
      '× to ' + D.spread.q75.toFixed(2) + '×</b> around that line, which is the P25–P75 band every row carries, at a log RMSE of <b>' +
      D.spread.rmse_log.toFixed(2) + '</b> over ' + D.spread.n + ' protocols; the band holds ' +
      Math.round(D.spread.covered * 100) + '% of them, as an interquartile range should.</p>' +
      '<p>The odds model reads log TVL, log age, 7-day growth, chain breadth and the category’s live-token share; its weights are printed here so a reader can re-fit it.</p></section>' +
      sandboxCard() +
      '<section class="card wide"><h3>Sector multiples, from the snapshot’s own live tokens</h3>' +
      '<p class="hint">A prior, the live observations in that category, their median FDV/TVL, and the multiple the board uses. ' +
      'A category needs ' + m.shrink_weight + ' or more live tokens before its median moves the prior; rows marked <sup>p</sup> keep the prior.</p>' +
      '<table class="sectors"><thead><tr><th>Category</th><th>Prior</th><th>Live n</th><th>Median</th><th>Used</th></tr></thead><tbody>' +
      table + '</tbody></table></section></div>';
  }

  // ---------------------------------------------------------------- the detail panel
  function openDetail(slug) {
    var r = bySlug[slug];
    if (!r) return;
    state.slug = slug;
    var m = D.model;
    var factors = [
      ['Sector', r.score.sector, 'FDV/TVL multiple for ' + (r.category || 'this category')],
      ['Size', r.score.size, 'TVL against the $100M reference'],
      ['Growth', r.score.growth, '7-day TVL change, ' + pct(r.change_7d)],
      ['Readiness', r.score.readiness, r.age_days === null ? 'no listing date recorded' : r.age_days + ' days without a token'],
      ['Breadth', r.score.breadth, r.chains.length + (r.chains.length === 1 ? ' chain' : ' chains') + ' of TVL']
    ];
    var tiles = factors.map(function (f) {
      var pctW = Math.max(3, Math.min(100, ((f[1] - 0.4) / 1.2) * 100));
      return '<div class="tile" title="' + esc(f[2]) + '"><span class="k">' + f[0] + '</span><b class="mono">' + f[1].toFixed(3) + '</b>' +
        '<span class="tmeter"><i style="width:' + pctW.toFixed(0) + '%"></i></span><span class="n">' + esc(f[2]) + '</span></div>';
    }).join('');
    var plan = r.farm_steps.map(function (s, i) {
      var cost = '', time = '', text = s;
      var cm = s.match(/ Cost: (.*?)\. Time: (.*?)\.$/);
      if (cm) { text = s.slice(0, s.length - cm[0].length); cost = cm[1]; time = cm[2]; }
      return '<li><span class="pn">' + (i + 1) + '</span><div><p>' + esc(text) + '</p>' +
        '<div class="badges">' + (cost ? '<span class="badge">' + esc(cost) + '</span>' : '') +
        (time ? '<span class="badge time">' + esc(time) + '</span>' : '') + '</div></div></li>';
    }).join('');
    $('drawer').innerHTML =
      '<div class="dr-top"><span class="dr-rank">#' + r.rank + ' <i>of ' + D.rows.length + '</i></span>' +
      '<button class="dr-x" type="button" aria-label="Close detail">✕</button></div>' +
      '<h2>' + esc(r.name) + '</h2>' +
      '<p class="dr-sub">' + esc(r.category || 'uncategorised') + ' · ' + r.chains.length + (r.chains.length === 1 ? ' chain' : ' chains') +
      ' · <span class="norec">records no token</span></p>' +
      '<div class="dr-value"><span class="k">Implied launch value</span><b class="mono">' + usd(r.implied_value_usd) + '</b>' +
      '<span class="n">' + r.implied_ratio.toFixed(3) + '× TVL · ' + usd(r.tvl_usd) + ' of TVL</span></div>' +
      '<div class="tiles">' + tiles + '</div>' +
      '<div class="math mono">' + usd(r.tvl_usd) + ' × ' + r.score.sector.toFixed(2) + ' × ' + r.score.size.toFixed(2) + ' × ' +
      r.score.growth.toFixed(2) + ' × ' + r.score.readiness.toFixed(2) + ' × ' + r.score.breadth.toFixed(2) + ' = ' + usd(r.implied_value_usd) + '</div>' +
      '<div class="mini">P(token) <b>' + Math.round(r.odds * 100) + '%</b> · P25–P75 <b>' + usd(r.range_low) + '–' + usd(r.range_high) +
      '</b> · net <b>' + (r.economics.net_week_usd < 0 ? '−' : '') + '$' + Math.abs(r.economics.net_week_usd).toFixed(2) + '/wk</b> on ' +
      usd(r.economics.capital_usd) + ' over ' + r.economics.weeks.toFixed(0) + ' weeks</div>' +
      '<dl class="kv"><div><dt>TVL</dt><dd class="mono">' + usd(r.tvl_usd) + '</dd></div>' +
      '<div><dt>7-day change</dt><dd class="mono ' + cls(r.change_7d) + '">' + pct(r.change_7d) + '</dd></div>' +
      '<div><dt>Listed</dt><dd class="mono">' + (r.listed_at || 'not recorded') + '</dd></div>' +
      '<div><dt>Watchlist</dt><dd>' + (r.watchlist ? 'yes, $50M floor' : r.tvl_usd >= D.floor_usd ? 'not named by the house rule' : 'below the $50M floor') + '</dd></div></dl>' +
      '<h3 class="plan-h">Farm plan <span>' + r.chains.slice(0, 3).map(esc).join(' · ') + '</span></h3>' +
      '<ol class="plan">' + plan + '</ol>' +
      '<p class="dr-foot">Step costs are estimates for one position at this protocol’s size; every action is on the protocol’s own app.</p>';
    $('drawer').classList.add('open');
    $('drawer').setAttribute('aria-hidden', 'false');
    $('scrim').hidden = false;
    var selected = document.querySelector('tr.on');
    if (selected) selected.classList.add('on');
    syncHash();
  }
  function closeDetail() {
    state.slug = null;
    $('drawer').classList.remove('open');
    $('drawer').setAttribute('aria-hidden', 'true');
    $('scrim').hidden = true;
    Array.prototype.forEach.call(document.querySelectorAll('tr.on'), function (tr) { tr.classList.remove('on'); });
    syncHash();
  }

  // ---------------------------------------------------------------- filters and hash
  function activeChips() {
    var out = [];
    if (state.q) out.push(['q', '“' + state.q + '”']);
    if (state.cat !== 'all') out.push(['cat', state.cat]);
    if (state.chain !== 'all') out.push(['chain', state.chain]);
    if (state.watch) out.push(['watch', 'Watchlist only']);
    $('active').innerHTML = out.length === 0 ? '' : out.map(function (c) {
      return '<button class="fchip" data-clear="' + c[0] + '">' + esc(c[1]) + ' <i>✕</i></button>';
    }).join('') + '<button class="fchip clearall" data-clear="all">Clear all</button>';
  }
  function syncHash() {
    var parts = [];
    if (state.tab !== 'board') parts.push('tab=' + state.tab);
    if (state.slug) parts.push('s=' + state.slug);
    if (state.q) parts.push('q=' + encodeURIComponent(state.q));
    if (state.cat !== 'all') parts.push('c=' + encodeURIComponent(state.cat));
    if (state.chain !== 'all') parts.push('chain=' + encodeURIComponent(state.chain));
    if (state.watch) parts.push('watch=1');
    if (state.sort !== 'implied') parts.push('sort=' + state.sort);
    if (state.dir !== -1) parts.push('dir=-1');
    var h = parts.length ? '#' + parts.join('&') : ' ';
    if (location.hash !== h) history.replaceState(null, '', h);
  }
  function readHash() {
    var h = location.hash.replace(/^#/, '');
    if (!h) return;
    h.split('&').forEach(function (kv) {
      var i = kv.indexOf('=');
      if (i < 0) return;
      var k = kv.slice(0, i), v = decodeURIComponent(kv.slice(i + 1));
      if (k === 'tab' && (v === 'board' || v === 'live' || v === 'model')) state.tab = v;
      if (k === 's') state.slug = v;
      if (k === 'q') state.q = v;
      if (k === 'c') state.cat = v;
      if (k === 'chain') state.chain = v;
      if (k === 'watch') state.watch = v === '1';
      if (k === 'sort' && SORT[v]) state.sort = v;
      if (k === 'dir') state.dir = v === '-1' ? -1 : 1;
    });
  }

  // ---------------------------------------------------------------- rendering
  function render() {
    $('asof').textContent = D.as_of;
    $('model-chip').textContent = D.model.version;
    $('source-chip').textContent = 'DefiLlama · ' + D.stats.protocols + ' protocols';
    tabs();
    var rows = visible();
    $('shown').innerHTML = '<b>' + rows.length + '</b> shown' + (rows.length !== D.rows.length ? ' of ' + D.rows.length : '');
    $('q').value = state.q;
    $('cat').value = state.cat;
    $('chain').value = state.chain;
    $('sort').value = state.sort;
    $('watch').setAttribute('aria-pressed', state.watch ? 'true' : 'false');
    $('watch').classList.toggle('on', state.watch);
    $('dir').textContent = state.dir === 1 ? '↑' : '↓';
    activeChips();
    var view = state.tab === 'board' ? boardView() : state.tab === 'live' ? liveView() : state.tab === 'ledger' ? ledgerView() : modelView();
    $('view').innerHTML = view;
    var boardTab = state.tab === 'board';
    $('toolbar').style.display = boardTab ? '' : 'none';
    $('active').style.display = boardTab ? '' : 'none';
    $('formula').style.display = boardTab ? '' : 'none';
    if (boardTab) {
      $('formula').innerHTML = '<span>implied value</span><span class="sep">=</span><b>TVL</b>' +
        '<span class="sep">×</span><b>sector</b> <span>(' + D.model.fitted.samples + ' live tokens, median ' + mult(D.model.fitted.median_ratio) + ')</span>' +
        '<span class="sep">×</span><b>size</b> <span>(elasticity ' + D.model.fitted.size_elasticity.toFixed(2) + ')</span>' +
        '<span class="sep">×</span><b>growth</b> <span>(7d, asymmetric)</span>' +
        '<span class="sep">×</span><b>readiness</b> <span>(age without a token)</span>' +
        '<span class="sep">×</span><b>breadth</b> <span>(chains)</span>' +
        '<span class="sep">·</span><em>every row recomputed from the snapshot</em>' +
        '<span class="sep">·</span><span class="vdk"><i class="vd farm"></i>farm</span><span class="vdk"><i class="vd marginal"></i>marginal</span><span class="vdk"><i class="vd skip"></i>skip</span>';
    }
    if (state.slug && bySlug[state.slug]) openDetail(state.slug);
    if (state.tab === 'model') {
      applySandbox();
      ['sb-g', 'sb-e', 'sb-t'].forEach(function (id) { $(id).addEventListener('input', applySandbox); });
      $('sb-reset').addEventListener('click', function () {
        $('sb-g').value = String(Math.round(D.model.growth_up_weight * 100));
        $('sb-e').value = String(Math.round(D.model.fitted.size_elasticity * 100));
        $('sb-t').value = String(D.model.readiness_tau_days);
        applySandbox();
      });
    }
    syncHash();
  }

  // ---------------------------------------------------------------- wiring
  function fillSelects() {
    var cats = [], chains = [];
    D.rows.forEach(function (r) {
      var c = r.category || '(none)';
      if (cats.indexOf(c) < 0) cats.push(c);
      r.chains.forEach(function (ch) { if (chains.indexOf(ch) < 0) chains.push(ch); });
    });
    cats.sort();
    chains.sort();
    $('cat').innerHTML = '<option value="all">All categories</option>' +
      cats.map(function (c) { return '<option value="' + esc(c) + '">' + esc(c) + '</option>'; }).join('');
    $('chain').innerHTML = '<option value="all">All chains</option>' +
      chains.map(function (c) { return '<option value="' + esc(c) + '">' + esc(c) + '</option>'; }).join('');
  }

  $('q').addEventListener('input', function (e) { state.q = e.target.value.trim(); render(); });
  $('cat').addEventListener('change', function (e) { state.cat = e.target.value; render(); });
  $('chain').addEventListener('change', function (e) { state.chain = e.target.value; render(); });
  $('watch').addEventListener('click', function () { state.watch = !state.watch; render(); });
  $('sort').addEventListener('change', function (e) { state.sort = e.target.value; state.dir = e.target.value === 'name' ? 1 : -1; render(); });
  $('dir').addEventListener('click', function () { state.dir = -state.dir; render(); });
  $('csv').addEventListener('click', function () { csvOf(visible()); });
  $('tabs').addEventListener('click', function (e) {
    var b = e.target.closest('button[data-tab]');
    if (!b) return;
    state.tab = b.getAttribute('data-tab');
    if (state.tab !== 'board') closeDetail();
    render();
  });
  $('active').addEventListener('click', function (e) {
    var c = e.target.closest('button[data-clear]');
    if (!c) return;
    var what = c.getAttribute('data-clear');
    if (what === 'q') state.q = '';
    if (what === 'cat') state.cat = 'all';
    if (what === 'chain') state.chain = 'all';
    if (what === 'watch') state.watch = false;
    if (what === 'all') { state.q = ''; state.cat = 'all'; state.chain = 'all'; state.watch = false; }
    render();
  });
  $('view').addEventListener('click', function (e) {
    var th = e.target.closest('th[data-sort]');
    if (th) {
      var s = th.getAttribute('data-sort');
      if (s === 'rank') { state.sort = 'rank'; state.dir = 1; } else if (state.sort === s) { state.dir = -state.dir; } else { state.sort = s; state.dir = -1; }
      render();
      return;
    }
    var tr = e.target.closest('tr[data-slug]');
    if (tr) openDetail(tr.getAttribute('data-slug'));
  });
  $('view').addEventListener('keydown', function (e) {
    if (e.key !== 'Enter') return;
    var tr = e.target.closest('tr[data-slug]');
    if (tr) openDetail(tr.getAttribute('data-slug'));
  });
  $('drawer').addEventListener('click', function (e) {
    if (e.target.closest('.dr-x')) closeDetail();
  });
  $('scrim').addEventListener('click', closeDetail);
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') closeDetail();
    if (e.key === '/' && document.activeElement !== $('q') && state.tab !== 'model') { e.preventDefault(); $('q').focus(); }
  });

  readHash();
  fillSelects();
  stats();
  render();
})();
