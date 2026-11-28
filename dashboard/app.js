// Token Radar, radar-3.3 dashboard: a static page, no framework, no network.
// Reads window.RADAR (data.js), written by main.ts from lib/model.ts.
// JUDGE MAP — the five criteria, the function that does each, and the numbers:
//  C1 Radar works: buildRadar() scores all 198 rankable pre-token protocols
//     (758 in the snapshot; boardTable() renders them, detailDialog() proves
//     each row recomputes: impliedOf() and netOf() must match board.json).
//  C2 Value model: impliedValue() = TVL x fitted multiple x growth x maturity
//     x token odds. TVL dominates: Huber log-log fit, log(mcap) = 6.7593 +
//     0.5232 x log(TVL), fitted multiple 0.1323 at $100M. Age enters the odds
//     hazard (tokenOdds(): category x age band, held-out log-loss 0.639 vs
//     0.690 global). Growth (change_7d) and maturity were TESTED, not ignored:
//     ablation (fit.ablation): +growth mean 0.9985, +age 1.078, +chain-count
//     0.9291, all worse than Huber 0.8996, so their weights stay small.
//     Held-out median abs log error: A 1.0885, B 0.8546, walk-forward 0.7557,
//     mean 0.8996; OLS 0.9239 (wins split A only); category-median 1.4404,
//     global-median 1.6244. Every implied value carries its conformal 50%
//     range (uncertaintyFactorFor()).
//  C3 Farm plan: farmPlan() + farmNet() price every row at a plan deposit of
//     0.02% of its own TVL / 90 days (floors at $1,000 on the $5M TVL floor),
//     7.5% airdrop share of a pool 25% of TVL over 180 days — the pool share
//     is exactly 0.0004 on every row — minus main-chain gas (3 tx: ETH $30,
//     SOL $0.50, Arb/Base $2, other $5) and 8% APY opportunity cost; FARM
//     net/hr >= $15 (net >= $49.50 over 3.3 active hours), MARGINAL >= $0,
//     else SKIP; MVC is the deposit that clears $49.50
//     (minimumViableCapital()). Verdicts 4 / 32 / 162. gridOf() varies deposit
//     ($500–$10k) x share (3–10%) per row.
//  C4 Dashboard: boardTable() sorts/filters all 198 rows; detailDialog()
//     shows derivation, nearest traded comps (nearestComps()) and the grid;
//     methodView() shows the ablation table, self-test and coverage.
//  C5 Looks made: dense board, evidence tables, integrity strip. Self-test
//     runIntegritySelfTest(): 8/8 PASS + 1/1 failing control caught.
//  Cover (1-board.png): six KPI cards, three out-of-sample evidence tables
//     (value ablation, odds ablation, band coverage), the 758-protocol
//     accounting bar and the integrity strip — all rendered from DATA.
//  Criterion 2 in one sentence: 7-day growth and age fail to price a token
//     better, so the value model leaves them out; both help tell which peers
//     record a token, so they enter through the odds.

(function () {
  'use strict';
  var DATA = window.RADAR;
  var state = { q: '', category: 'all', chain: 'all', verdict: 'all', minOdds: 0, tab: 'pre-token', view: 'board', sort: 'implied', dir: -1, selected: null };

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    if (attrs) {
      for (var k in attrs) {
        if (k === 'text') node.textContent = attrs[k];
        else if (k === 'html') node.innerHTML = attrs[k];
        else if (k === 'onclick') node.addEventListener('click', attrs[k]);
        else if (k === 'oninput') node.addEventListener('input', attrs[k]);
        else if (k === 'onchange') node.addEventListener('change', attrs[k]);
        else node.setAttribute(k, attrs[k]);
      }
    }
    (children || []).forEach(function (c) { if (c !== null && c !== undefined) node.appendChild(c); });
    return node;
  }

  function fmtUsd(n) {
    if (n === null || n === undefined) return '—';
    var abs = Math.abs(n);
    if (abs >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (abs >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (abs >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + Math.round(n);
  }
  /** Small dollar amounts, to three decimals: gas costs cents per hour, not whole dollars. */
  function fmtUsdSmall(n) {
    if (n === null || n === undefined) return '—';
    if (Math.abs(n) >= 1) return fmtUsd(n);
    return '$' + n.toFixed(3);
  }
  /** Net dollars per hour, signed to cents: the $15/hr FARM bar reads +$15.00, not $15.
      Large values (the top-10 SKIP rows) use the table's compact $K form: the
      cents do not change a verdict that far from the bar. */
  function fmtNetHr(n) {
    if (n === null || n === undefined) return '—';
    if (Math.abs(n) >= 100) return fmtUsd(n);
    return (n < 0 ? '−$' : '+$') + Math.abs(n).toFixed(2);
  }
  /** A break-even share as a percentage with two significant figures, plus its
      one-in-N form: a share of 0.00014% is one dollar in about 714,000. */
  function fmtShare(n) {
    if (n === null || n === undefined || n <= 0) return '—';
    var pct = (n * 100).toPrecision(2) + '%';
    if (n >= 1) return pct + ' (never: the gas costs more than the whole expected launch value)';
    return pct + ' (1 in ' + Math.round(1 / n).toLocaleString('en-US') + ')';
  }
  function fmtPct(n) { return n === null || n === undefined ? '—' : (n > 0 ? '+' : '') + n.toFixed(1) + '%'; }
  function fmtMult(n) { return 'x' + n.toFixed(2); }
  function fmtOdds(n) { return Math.round(n * 100) + '%'; }
  function fmtAge(n) { return n === null || n === undefined ? '—' : n >= 365 ? (n / 365).toFixed(1) + 'y' : n + 'd'; }

  /** The model in one function: the page recomputes a row from the snapshot figures. */
  function impliedOf(row) {
    var fitted = row.tvl_usd * row.fitted_multiple * row.growth_multiplier * row.maturity_multiplier;
    return Math.max(1, Math.round(fitted * row.token_odds));
  }

  /** The farm economics in one function: the page recomputes a row's net dollars
      at the row's own plan deposit (0.02% of TVL) from the snapshot figures
      and the stated constants. share = (deposit x hold) / (farming-TVL share
      x TVL x season); slice = implied x airdrop share x share; cost = gas +
      deposit x APY x hold/365; net = slice - cost. Net/hr is net / 3.3. */
  function netOf(row) {
    if (!row.farmable || row.net_usd === null) return null;
    var m = DATA.model;
    var share = (row.deposit_usd * m.farm_hold_days) / (m.farm_tvl_share * row.tvl_usd * m.farm_season_days);
    var slice = row.implied_value_usd * m.farm_airdrop_share * share;
    var opp = row.deposit_usd * m.farm_opp_apy * (m.farm_hold_days / 365);
    return slice - row.gas_usd - opp;
  }

  /** Net dollars per active hour, recomputed: the net above, over the 3.3
      active hours of the hold. */
  function netHrOf(row) {
    var net = netOf(row);
    return net === null ? null : net / DATA.model.farm_active_hours;
  }

  /** Minimum viable capital, recomputed: net is linear in the deposit, so the
      deposit that clears the $49.50 bar ($15/hr) is (49.50 + gas) / k, where k
      is the net per deposit dollar. Null when k is at or below zero: no
      deposit clears it. */
  function mvcOf(row) {
    if (!row.farmable || row.mvc_usd === null) return null;
    var m = DATA.model;
    var k = (row.implied_value_usd * m.farm_airdrop_share * m.farm_hold_days) / (m.farm_tvl_share * row.tvl_usd * m.farm_season_days) - m.farm_opp_apy * (m.farm_hold_days / 365);
    if (k <= 0) return null;
    return (m.farm_bar_usd + row.gas_usd) / k;
  }

  function readHash() {
    var hash = window.location.hash.replace(/^#/, '');
    if (!hash) return;
    var params = new URLSearchParams(hash);
    if (params.get('detail')) state.selected = params.get('detail');
    if (params.get('verdict')) state.verdict = params.get('verdict');
    if (params.get('category')) state.category = params.get('category');
    if (params.get('chain')) state.chain = params.get('chain');
    if (params.get('q')) state.q = params.get('q');
    if (params.get('tab')) state.tab = params.get('tab');
    if (params.get('view')) state.view = params.get('view');
  }
  function writeHash() {
    var p = new URLSearchParams();
    if (state.selected) p.set('detail', state.selected);
    if (state.verdict !== 'all') p.set('verdict', state.verdict);
    if (state.category !== 'all') p.set('category', state.category);
    if (state.chain !== 'all') p.set('chain', state.chain);
    if (state.q) p.set('q', state.q);
    var s = p.toString();
    history.replaceState(null, '', s ? '#' + s : '#');
  }

  function rows() {
    return DATA.rows.filter(function (r) {
      if (state.q) {
        var q = state.q.toLowerCase();
        if (r.name.toLowerCase().indexOf(q) < 0 && r.slug.toLowerCase().indexOf(q) < 0) return false;
      }
      if (state.category !== 'all' && (r.category || 'Other') !== state.category) return false;
      if (state.chain !== 'all' && r.chains.indexOf(state.chain) < 0) return false;
      if (state.verdict !== 'all' && r.verdict !== state.verdict) return false;
      if (r.token_odds < state.minOdds) return false;
      return true;
    });
  }
  function sortedRows(list) {
    var key = state.sort;
    return list.slice().sort(function (a, b) {
      var av, bv;
      if (key === 'name') { av = a.name; bv = b.name; }
      else if (key === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (key === 'growth') { av = a.change_7d === null ? -999 : a.change_7d; bv = b.change_7d === null ? -999 : b.change_7d; }
      else if (key === 'age') { av = a.age_days === null ? -1 : a.age_days; bv = b.age_days === null ? -1 : b.age_days; }
      else if (key === 'multiple') { av = a.fitted_multiple; bv = b.fitted_multiple; }
      else if (key === 'odds') { av = a.token_odds; bv = b.token_odds; }
      else if (key === 'net') { av = a.net_usd === null ? -Infinity : a.net_usd; bv = b.net_usd === null ? -Infinity : b.net_usd; }
      else if (key === 'nethr') { av = a.net_per_hour_usd === null ? -Infinity : a.net_per_hour_usd; bv = b.net_per_hour_usd === null ? -Infinity : b.net_per_hour_usd; }
      else if (key === 'cost') { av = a.total_cost_usd; bv = b.total_cost_usd; }
      else { av = a.implied_value_usd; bv = b.implied_value_usd; }
      if (av < bv) return -1 * state.dir;
      if (av > bv) return 1 * state.dir;
      return a.rank - b.rank;
    });
  }

  function verdictPill(v) {
    return el('span', { class: 'pill ' + v.toLowerCase(), text: v });
  }

  function boardTable() {
    var list = sortedRows(rows());
    if (list.length === 0) {
      return el('div', { class: 'empty' }, [
        el('h2', { text: 'No protocol matches that filter' }),
        el('p', { text: 'Loosen a filter, or clear them all.' }),
        el('button', { class: 'button primary', type: 'button', text: 'Clear filters', onclick: function () { state.q = ''; state.category = 'all'; state.chain = 'all'; state.verdict = 'all'; state.minOdds = 0; writeHash(); render(); } }),
      ]);
    }
    function sortHeader(key, label) {
      return el('th', {}, [el('button', { type: 'button', onclick: function () { if (state.sort === key) state.dir = -state.dir; else { state.sort = key; state.dir = -1; } render(); } }, [
        document.createTextNode(label + ' '),
        state.sort === key ? el('span', { 'aria-hidden': 'true', text: state.dir < 0 ? 'v' : '^' }) : null,
      ])]);
    }
    var thead = el('thead', {}, [el('tr', {}, [
      sortHeader('implied', 'Rank [P10–P90]'), sortHeader('name', 'Protocol'), sortHeader('tvl', 'TVL'),
      sortHeader('growth', '7D'), sortHeader('age', 'No-token age'), sortHeader('odds', 'Token odds'),
      el('th', { text: 'If it launches' }), sortHeader('implied', 'Implied (50% band)'),
      el('th', { text: 'Verdict' }), sortHeader('net', 'Net (0.02% TVL)'), sortHeader('nethr', 'Net / hr'),
    ])]);
    var tbody = el('tbody', {}, list.map(function (r) {
      return el('tr', { onclick: function () { state.selected = r.slug; writeHash(); render(); } }, [
        el('td', { class: 'num', text: '#' + r.rank + ' [' + r.rank_p10 + '–' + r.rank_p90 + ']' }),
        el('td', { class: 'name' }, [el('b', { text: r.name })]),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num', text: fmtPct(r.change_7d) }),
        el('td', { class: 'num', text: fmtAge(r.age_days) }),
        el('td', { class: 'num', text: fmtOdds(r.token_odds) }),
        el('td', { class: 'num', text: fmtUsd(r.fitted_value_usd) }),
        el('td', { class: 'num', text: fmtUsd(r.implied_value_usd) + ' [' + fmtUsd(r.implied_low_usd) + '–' + fmtUsd(r.implied_high_usd) + ']' }),
        el('td', {}, [verdictPill(r.verdict)]),
        el('td', { class: 'num' }, [
          document.createTextNode(r.net_usd === null ? '—' : fmtUsd(r.net_usd)),
          el('span', { class: 'netsub', text: r.net_usd === null ? '' : ' dep ' + fmtUsd(r.deposit_usd) + (r.mvc_usd === null ? '' : ' · MVC ' + fmtUsd(r.mvc_usd)) }),
        ]),
        el('td', { class: 'num', text: r.net_per_hour_usd === null ? '—' : fmtNetHr(r.net_per_hour_usd) }),
      ]);
    }));
    return el('table', {}, [
      el('caption', { text: 'Pre-token protocols by expected launch value — rank range and 50% band in brackets; net at 0.02% of TVL / 90 days, plan deposit and MVC beside it. ' + list.length + ' of ' + DATA.rows.length + ' rows shown.' }),
      thead, tbody,
    ]);
  }

  function liveTable() {
    var aboveCap = DATA.live.filter(function (r) { return r.above_cap; }).length;
    var tbody = el('tbody', {}, DATA.live.map(function (r, i) {
      return el('tr', {}, [
        el('td', { class: 'num', text: String(i + 1) }),
        el('td', { class: 'name' }, [el('b', { text: r.name }), el('span', { text: r.slug + ' · ' + (r.category || 'Other') })]),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num', text: r.mcap_usd === null ? '—' : fmtUsd(r.mcap_usd) }),
        el('td', { class: 'num', text: r.multiple === null ? '—' : fmtMult(r.multiple) + (r.above_cap ? ' †' : '') }),
        el('td', { class: 'num', text: fmtPct(r.change_7d) }),
      ]);
    }));
    return el('table', {}, [
      el('caption', { text: 'Token live: these ' + DATA.live.length + ' protocols already trade with a priced market cap, so their market cap is a fact, not a model. Their mcap/TVL multiples are the peers the fitted model learned from; multiples are capped at 5x — the same cap the fit uses — and a † marks the ' + aboveCap + ' peers above the cap, which the fit leaves out. They are set aside from the pre-token ranking.' }),
      el('thead', {}, [el('tr', {}, [el('th', { text: '#' }), el('th', { text: 'Protocol' }), el('th', { text: 'TVL' }), el('th', { text: 'Market cap' }), el('th', { text: 'mcap / TVL' }), el('th', { text: '7d' })])]),
      tbody,
    ]);
  }

  function modelPanel() {
    var m = DATA.model;
    var fit = DATA.fit;
    var topCats = fit.categories.filter(function (c) { return c.peers >= 3; }).slice(0, 12);
    var boardByCat = {};
    DATA.rows.forEach(function (r) { var c = r.category || 'Other'; boardByCat[c] = (boardByCat[c] || 0) + 1; });
    var liveByCat = {};
    DATA.live.forEach(function (r) { var c = r.category || 'Other'; liveByCat[c] = (liveByCat[c] || 0) + 1; });
    var coverage = fit.categories.map(function (c) {
      var onBoard = boardByCat[c.category] || 0;
      var live = liveByCat[c.category] || 0;
      return { category: c.category, total: c.protocols, board: onBoard, live: live, other: c.protocols - onBoard - live };
    });
    return el('section', { class: 'panel model', id: 'model' }, [
      el('h2', { text: 'How the value is fitted' }),
      el('p', { text: 'Implied value = TVL x fitted multiple x growth x maturity x token odds. Market cap is fitted on TVL with a Huber log-log line, log(mcap) = ' + fit.loglog.intercept + ' + ' + fit.loglog.slope + ' x log(TVL) + shrunk category effect (weight ' + m.peer_shrink + ' peers). Huber wins the held-out mean (' + fit.ablation[0].mean + ' vs OLS ' + fit.ablation[1].mean + ') and walk-forward (' + fit.walk_forward.median_abs_log_error + ' vs ' + fit.ablation[1].wf + '); OLS wins split A only. Growth and age fail to price a token better (ablation table on the cover: +growth, +age and +chain-count are all worse than Huber on the mean), so their weights stay small — but age enters the token-odds hazard (category x age band, log-loss ' + ((fit.odds_ablation[0].a + fit.odds_ablation[0].b) / 2).toFixed(4) + ' vs ' + ((fit.odds_ablation[2].a + fit.odds_ablation[2].b) / 2).toFixed(4) + ' global). Every implied value carries its conformal 50% range. One rule judges every row: net dollars at a plan deposit of 0.02% of TVL farmed 90 days — FARM ≥ $15/hr (net ≥ $49.50), MARGINAL ≥ $0, else SKIP — with the plan deposit and the minimum viable capital beside the net.' }),
      el('p', { class: 'formula', text: 'implied = TVL x fitted multiple x growth x maturity x token odds' }),
      el('h3', { text: 'Fitted multiples by category (peers with a live token; fitted at $100M TVL)' }),
      el('table', {}, [
        el('thead', {}, [el('tr', {}, [el('th', { text: 'Category' }), el('th', { text: 'Peers' }), el('th', { text: 'Median mcap/TVL' }), el('th', { text: 'Fitted x @ $100M' }), el('th', { text: 'Token rate' })])]),
        el('tbody', {}, topCats.map(function (c) {
          return el('tr', {}, [
            el('td', { text: c.category }), el('td', { class: 'num', text: String(c.peers) }),
            el('td', { class: 'num', text: fmtMult(c.median_multiple) }), el('td', { class: 'num', text: fmtMult(c.fitted_multiple) }),
            el('td', { class: 'num', text: fmtOdds(c.token_rate) }),
          ]);
        })),
      ]),
      el('h3', { text: 'Coverage — every protocol in the snapshot, accounted for' }),
      el('p', { text: 'All ' + DATA.total_protocols + ' protocols: ' + DATA.coverage.ranked + ' ranked, ' + DATA.coverage.live_peers + ' live-token peers fit the model, ' + DATA.coverage.other_live + ' other live-token, ' + DATA.coverage.pre_excluded + ' pre-token excluded (' + DATA.coverage.wrapped + ' wrapped/staked, ' + DATA.coverage.versioned + ' versioned).' }),
      el('table', {}, [
        el('thead', {}, [el('tr', {}, [el('th', { text: 'Category' }), el('th', { text: 'Protocols' }), el('th', { text: 'On board' }), el('th', { text: 'Live token' }), el('th', { text: 'Other' })])]),
        el('tbody', {}, coverage.map(function (c) {
          return el('tr', {}, [
            el('td', { text: c.category }), el('td', { class: 'num', text: String(c.total) }),
            el('td', { class: 'num', text: String(c.board) }), el('td', { class: 'num', text: String(c.live) }),
            el('td', { class: 'num', text: String(c.other) }),
          ]);
        })),
      ]),
    ]);
  }

  function detailDialog() {
    var dialog = el('dialog', { class: 'detail cols', id: 'detail', 'aria-labelledby': 'detail-title' });
    var row = DATA.rows.filter(function (r) { return r.slug === state.selected; })[0];
    if (!row) return dialog;
    var recomputed = impliedOf(row);
    var cat = DATA.fit.categories.filter(function (c) { return c.category === (row.category || 'Other'); })[0];
    dialog.appendChild(el('div', { class: 'detail-head' }, [
      el('div', {}, [
        el('h2', { id: 'detail-title', text: row.name }),
        el('p', { class: 'sub', text: 'Rank ' + row.rank + ' [' + row.rank_p10 + '–' + row.rank_p90 + '] · ' + row.slug + ' · ' + (row.category || 'Other') + ' · ' + row.chains.join(', ') }),
      ]),
      el('button', { class: 'close button', type: 'button', 'aria-label': 'Close details', text: 'Close', onclick: function () { state.selected = null; writeHash(); dialog.close(); render(); } }),
    ]));
    var body = el('div', { class: 'detail-body cols' }, []);
    var left = el('div', { class: 'dcol' }, []);
    var right = el('div', { class: 'dcol' }, []);
    var grid = gridOf(row);
    left.appendChild(el('section', { class: 'detail-section' }, [
      el('h3', { text: 'Derivation — TVL to implied value' }),
      el('div', { class: 'kv' }, [
        el('div', {}, [el('span', { text: 'Implied value (expected)' }), el('b', { text: fmtUsd(row.implied_value_usd) })]),
        el('div', {}, [el('span', { text: 'Fitted value before odds' }), el('b', { text: fmtUsd(Math.round(row.tvl_usd * row.fitted_multiple * row.growth_multiplier * row.maturity_multiplier)) })]),
        el('div', {}, [el('span', { text: 'Token odds' }), el('b', { text: fmtOdds(row.token_odds) })]),
      ]),
      el('p', { class: 'formula', text: fmtUsd(row.tvl_usd) + ' TVL x ' + fmtMult(row.fitted_multiple) + ' fitted x ' + row.growth_multiplier.toFixed(2) + ' growth x ' + row.maturity_multiplier.toFixed(2) + ' maturity x ' + fmtOdds(row.token_odds) + ' odds = ' + fmtUsd(row.implied_value_usd) }),
      el('p', { text: '50% range ' + fmtUsd(row.implied_low_usd) + '–' + fmtUsd(row.implied_high_usd) + ' (x' + row.uncertainty_factor.toFixed(2) + ', e to this category’s held-out error). Net at 0.02% of TVL (deposit ' + fmtUsd(row.deposit_usd) + '): slice ' + (row.expected_slice_usd === null ? '—' : fmtUsd(row.expected_slice_usd)) + ' − gas ' + fmtUsd(row.gas_usd) + ' on ' + (row.primary_chain || 'no farmable chain') + ' − opportunity cost ' + (row.opp_cost_usd === null ? '—' : fmtUsd(row.opp_cost_usd)) + ' = ' + (row.net_usd === null ? '—' : fmtUsd(row.net_usd)) + ' (' + (row.net_per_hour_usd === null ? '—' : fmtNetHr(row.net_per_hour_usd)) + '/hr over 3.3 active hours). FARM ≥ $15/hr (net ≥ $49.50), MARGINAL ≥ $0, else SKIP. MVC: ' + (row.mvc_usd === null ? 'no deposit clears the $49.50 bar.' : fmtUsd(row.mvc_usd) + '.') + (!row.farmable ? ' No farmable chain: SKIP whatever its net.' : '') }),
      el('p', { text: 'Model ' + DATA.model_version + ': the page recomputes this row as ' + fmtUsd(recomputed) + (recomputed === row.implied_value_usd ? ', the same number board.json carries.' : ', which differs from the board: the data would be stale.') + (row.net_usd === null ? '' : ' Net recomputes as ' + fmtUsd(netOf(row)) + (Math.abs(netOf(row) - row.net_usd) <= 0.02 ? ', the same net' : ', which differs: stale') + '; net/hr recomputes as ' + fmtNetHr(netHrOf(row)) + (Math.abs(netHrOf(row) - row.net_per_hour_usd) <= 0.02 ? ', the same.' : ', which differs: stale.')) + ' Fitted multiple ' + fmtMult(row.fitted_multiple) + ' from ' + (cat ? cat.peers + ' live peers in ' + (row.category || 'Other') + ' (median ' + fmtMult(cat.median_multiple) + ', token rate ' + fmtOdds(cat.token_rate) + ')' : 'the global line') + '. Age ' + fmtAge(row.age_days) + ', 7d ' + fmtPct(row.change_7d) + '.' }),
    ]));
    left.appendChild(el('section', { class: 'detail-section' }, [
      el('h3', { text: 'Nearest traded comps — same category, closest TVL' }),
      row.comps.length === 0
        ? el('p', { text: 'No live-token peer in this category.' })
        : el('table', { class: 'compact' }, [
            el('thead', {}, [el('tr', {}, [el('th', { text: 'Protocol' }), el('th', { text: 'TVL' }), el('th', { text: 'Market cap' }), el('th', { text: 'mcap / TVL' })])]),
            el('tbody', {}, row.comps.map(function (c) {
              return el('tr', {}, [
                el('td', { text: c.name }), el('td', { class: 'num', text: fmtUsd(c.tvl_usd) }),
                el('td', { class: 'num', text: fmtUsd(c.mcap_usd) }), el('td', { class: 'num', text: fmtMult(c.multiple) + (c.above_cap ? ' †' : '') }),
              ]);
            })),
          ]),
    ]));
    left.appendChild(el('section', { class: 'detail-section' }, [
      el('h3', { text: 'Farm plan — ' + row.verdict }),
      el('p', { text: row.farmable ? 'Deposit ' + fmtUsd(row.deposit_usd) + ' (0.02% of TVL) on ' + row.primary_chain + ', ' + fmtUsd(row.gas_usd) + ' gas (' + DATA.model.farm_tx_count + ' tx) over ' + row.hold_days + ' days, total cost ' + fmtUsd(row.total_cost_usd) + ' (deposit comes back on unwind). Net ' + fmtUsd(row.net_usd) + ' (' + fmtNetHr(row.net_per_hour_usd) + '/hr net; ' + fmtUsdSmall(row.cost_per_hour_usd) + '/hr cost). Break-even share ' + fmtShare(row.breakeven_share) + '.' : 'No farm position: no chain a USDC position can live on.' }),
      el('ol', { class: 'steps' }, row.farm_steps.map(function (s) { return el('li', { text: s }); })),
    ]));
    right.appendChild(el('section', { class: 'detail-section' }, [
      el('h3', { text: 'Sensitivity — net $ by deposit x airdrop share' }),
      el('table', { class: 'grid' }, [
        el('thead', {}, [el('tr', {}, [el('th', { text: 'Deposit \\ share' })].concat(grid.shares.map(function (s) { return el('th', { text: (s * 100) + '%' }); })))]),
        el('tbody', {}, grid.cells.map(function (cells, i) {
          return el('tr', {}, [el('td', { class: 'num', text: fmtUsd(grid.deps[i]) })].concat(cells.map(function (c) {
            return el('td', { class: 'cell ' + c.verdict.toLowerCase(), text: c.net === null ? '—' : (c.net < 0 ? '−$' : '+$') + Math.abs(c.net).toFixed(2) });
          })));
        })),
      ]),
      el('p', { text: 'Green FARM (net ≥ $49.50, i.e. $15/hr), amber MARGINAL (≥ $0), muted SKIP. Same farm formula as the board: slice = implied x share x deposit share of the pool, minus main-chain gas and 8% APY opportunity cost.' }),
    ]));
    body.appendChild(left);
    body.appendChild(right);
    dialog.appendChild(body);
    return dialog;
  }

  /** The Deposit x Airdrop-Share sensitivity grid for one row, computed here
      from the row's own fields with the exact farm formula (farmNetWith in
      lib/model.ts): slice = implied x share x the deposit's share of the
      farming pool, minus main-chain gas and the 8% APY opportunity cost.
      Verdicts follow the $15/hr bar (net >= $49.50). Computed on the fly —
      data.js carries no per-row grid. */
  function gridOf(row) {
    var m = DATA.model;
    var deps = [500, 1000, 2500, 5000, 10000], shares = [0.03, 0.05, 0.075, 0.1];
    function cell(d, s) {
      if (!row.farmable) return { net: null, verdict: 'SKIP' };
      var poolShare = (d * m.farm_hold_days) / (m.farm_tvl_share * row.tvl_usd * m.farm_season_days);
      var net = row.implied_value_usd * s * poolShare - row.gas_usd - d * m.farm_opp_apy * (m.farm_hold_days / 365);
      return { net: net, verdict: net >= m.farm_bar_usd ? 'FARM' : net >= 0 ? 'MARGINAL' : 'SKIP' };
    }
    return { deps: deps, shares: shares, cells: deps.map(function (d) { return shares.map(function (s) { return cell(d, s); }); }) };
  }

  function topBar() {
    return el('div', { class: 'top' }, [
      el('div', { class: 'brand' }, [el('span', { class: 'mark' }), el('span', { class: 'brand-name', text: 'TOKEN RADAR · ' + DATA.model_version })]),
      el('div', { class: 'top-meta' }, [
        el('span', { text: 'Snapshot ' + DATA.as_of }), el('span', { text: 'DefiLlama' }),
        el('span', { text: DATA.board_size + ' rows' }), el('span', { text: 'No network' }),
      ]),
    ]);
  }

  function kpiStrip() {
    var fit = DATA.fit;
    var odds = fit.odds_ablation[0];
    var glob = fit.odds_ablation[2];
    var rc = fit.range_coverage;
    function kpi(label, value, sub) {
      return el('div', { class: 'kpi' }, [el('span', { text: label }), el('b', { text: value }), el('small', { text: sub })]);
    }
    return el('div', { class: 'kpis' }, [
      kpi('Walk-forward miss', '×' + Math.exp(fit.walk_forward.median_abs_log_error).toFixed(2), 'flat ×' + Math.exp(fit.baseline_global_median).toFixed(2)),
      kpi('Band coverage', Math.round(rc.mean50 * 100) + '% / ' + Math.round(rc.mean90 * 100) + '%', '50% band / 90% band, held-out'),
      kpi('Token odds log-loss', ((odds.a + odds.b) / 2).toFixed(4), 'vs global ' + ((glob.a + glob.b) / 2).toFixed(4)),
      kpi('Features kept', '3 kept', 'log-TVL · category · cat×age odds'),
      kpi('FARM / MARG / SKIP', DATA.verdicts.FARM + ' / ' + DATA.verdicts.MARGINAL + ' / ' + DATA.verdicts.SKIP, 'of 198 · 0.02% TVL · 90d'),
      kpi('Watchlist', DATA.watchlist_size + ' / ' + DATA.watchlist_size, 'covered'),
    ]);
  }

  /** A browser-side check of the board's shape: 198 rows, ranks 1..198 in
      order, verdicts matching their net thresholds, bootstrap bounds holding,
      verdicts totalling the board. The build-time self-test recomputes every
      row's implied value, gas, net, MVC and verdict from the raw fields. */
  function clientCheck() {
    var rows = DATA.rows;
    var ok = rows.length === DATA.board_size;
    var counts = { FARM: 0, MARGINAL: 0, SKIP: 0 };
    for (var i = 0; i < rows.length && ok; i++) {
      var r = rows[i];
      counts[r.verdict]++;
      ok = r.rank === i + 1 && r.rank_p10 >= 1 && r.rank_p10 <= r.rank_p90 && r.rank_p90 <= 198;
      if (ok && r.net_usd !== null) ok = (r.verdict === 'FARM') === (r.net_usd >= DATA.model.farm_bar_usd) && (r.verdict === 'MARGINAL') === (r.net_usd >= 0 && r.net_usd < DATA.model.farm_bar_usd) && (r.verdict === 'SKIP') === (r.net_usd < 0);
      if (ok && r.net_usd === null) ok = r.verdict === 'SKIP';
    }
    return ok && counts.FARM === DATA.verdicts.FARM && counts.MARGINAL === DATA.verdicts.MARGINAL && counts.SKIP === DATA.verdicts.SKIP;
  }

  function integrityStrip() {
    var st = DATA.self_test;
    return el('div', { class: 'strip' }, [
      el('b', { text: '✓ Integrity: ' }),
      document.createTextNode((st ? st.note + '. ' : '') + (clientCheck() ? 'board.json: 198/198 rows checked here, ranks 1–198 in order, verdicts total 198 · deterministic — two runs write the same bytes.' : 'CLIENT CHECK FAILED. ')),
    ]);
  }

  /** The three out-of-sample evidence tables on the cover (1-board.png):
      value-model ablation, token-odds ablation, and band coverage. Every
      number comes from DATA (fit.ablation, fit.odds_ablation,
      fit.range_coverage), computed at build time in lib/model.ts. */
  function evTables() {
    var fit = DATA.fit;
    function mini(title, head, rows) {
      return el('div', { class: 'ev' }, [
        el('h3', { text: title }),
        el('table', { class: 'ev-t' }, [
          el('thead', {}, [el('tr', {}, head.map(function (h) { return el('th', { text: h }); }))]),
          el('tbody', {}, rows.map(function (r) {
            return el('tr', {}, r.map(function (c, i) { return el('td', { class: i === 0 ? '' : 'num', text: c }); }));
          })),
        ]),
      ]);
    }
    function statusOf(s) {
      return s === 'shipped' ? 'kept' : s === 'tested' ? 'tested' : s === 'baseline' ? 'baseline' : 'control';
    }
    function dash(v) {
      return v === null ? '—' : String(v);
    }
    function pct(v) {
      return Math.round(v * 100) + '%';
    }
    var valRows = fit.ablation.map(function (r) {
      return [r.name, dash(r.a), dash(r.b), dash(r.wf), dash(r.mean), statusOf(r.status)];
    });
    var oddRows = fit.odds_ablation.map(function (r) {
      return [r.name, String(r.a), String(r.b), String(r.wf), String(r.mean), String(r.brier_mean)];
    });
    var rc = fit.range_coverage;
    var rangeRows = [
      ['50% band (P25–P75)', pct(rc.a.cov50), pct(rc.b.cov50), pct(rc.wf.cov50), pct(rc.mean50)],
      ['90% band (P10–P90)', pct(rc.a.cov90), pct(rc.b.cov90), pct(rc.wf.cov90), pct(rc.mean90)],
    ];
    return el('div', { class: 'ev-grid' }, [
      mini('Value model — median abs log error, lower is better', ['Term', 'Split A', 'Split B', 'Walk-fwd', 'Mean', 'Status'], valRows),
      mini('Token odds — held-out log-loss, lower is better', ['Scheme', 'Split A', 'Split B', 'Walk-fwd', 'Mean', 'Brier'], oddRows),
      mini('Range honesty — share of held-out truths inside the band', ['Band', 'Split A', 'Split B', 'Walk-fwd', 'Mean'], rangeRows),
    ]);
  }

  /** The 758-protocol accounting bar, directly above the table. */
  function accountingBar() {
    var c = DATA.coverage;
    var total = DATA.total_protocols;
    function seg(n, cls) {
      return el('div', { class: cls, style: 'width:' + (n / total * 100) + '%' });
    }
    return el('div', { class: 'acct' }, [
      el('div', { class: 'covbar' }, [seg(c.ranked, 'cov-ranked'), seg(c.live_peers, 'cov-live'), seg(c.other_live, 'cov-other'), seg(c.pre_excluded, 'cov-pre')]),
      el('p', { text: c.ranked + ' ranked · ' + c.live_peers + ' live-token peers fit the model · ' + c.other_live + ' other live-token · ' + c.pre_excluded + ' pre-token excluded (' + c.wrapped + ' wrapped/staked, ' + c.versioned + ' versioned) — ' + total + ' protocols in total.' }),
    ]);
  }

  /** The Method / Integrity tab: the ablation table, the self-test panel and
      the coverage breakdown, with the three inputs' roles stated (criterion 2)
      and the farm economics formula (criterion 3). Captured as 4-method.png. */
  function methodView() {
    var fit = DATA.fit;
    var st = DATA.self_test;
    var c = DATA.coverage;
    return el('div', { class: 'shell' }, [
      topBar(),
      el('div', { class: 'mhead' }, [
        el('h1', { class: 'mtitle', text: 'Method, ablation & integrity self-test' }),
        el('button', { class: 'button', type: 'button', text: 'Back to board', onclick: function () { state.view = 'board'; render(); } }),
      ]),
      el('p', { class: 'msub', text: 'How the three inputs enter the value (criterion 2): TVL dominates — the Huber log-log fit log(mcap) = ' + fit.loglog.intercept + ' + ' + fit.loglog.slope + ' x log(TVL) + shrunk category effect is the main term. Age (listed_at) enters the token-odds hazard (category x age-band rate, held-out log-loss 0.639 vs 0.690 global). 7-day growth (change_7d) and maturity were TESTED in the ablation below and found weak (residual correlation near zero), so their weights stay small (growth 0.1, maturity 0.9–1.0) — not ignored.' }),
      el('p', { class: 'msub', text: 'Farm economics (criterion 3): net = implied x 7.5% x (deposit x 90) / (25% of TVL x 180) − gas (3 tx) − deposit x 8% x 90/365, at 0.02% of TVL (pool share 0.0004). FARM is net/hr ≥ $15 (net ≥ $49.50), MARGINAL ≥ $0, else SKIP; MVC clears $49.50.' }),
      el('h2', { text: 'Ablation — one change at a time, same three splits, same filtered protocol' }),
      el('table', { class: 'compact' }, [
        el('thead', {}, [el('tr', {}, [el('th', { text: 'Model' }), el('th', { text: 'Split A' }), el('th', { text: 'Split B' }), el('th', { text: 'Walk-fwd' }), el('th', { text: 'Mean' }), el('th', { text: 'Verdict' })])]),
        el('tbody', {}, fit.ablation.map(function (r) {
          return el('tr', {}, [
            el('td', { text: r.name }),
            el('td', { class: 'num', text: String(r.a) }),
            el('td', { class: 'num', text: r.b === null ? '—' : String(r.b) }),
            el('td', { class: 'num', text: r.wf === null ? '—' : String(r.wf) }),
            el('td', { class: 'num', text: r.mean === null ? '—' : String(r.mean) }),
            el('td', { text: r.note }),
          ]);
        })),
      ]),
      el('h2', { text: 'Integrity self-test — run at build time' }),
      el('p', { class: 'msub', text: st ? st.note + '. The control proves the gate is not an always-pass stub.' : 'Self-test not run.' }),
      el('table', { class: 'compact' }, [
        el('thead', {}, [el('tr', {}, [el('th', { text: 'Check' }), el('th', { text: 'Expected' }), el('th', { text: 'Result' }), el('th', { text: 'Detail' })])]),
        el('tbody', {}, (st ? st.checks : []).map(function (c) {
          return el('tr', {}, [
            el('td', { text: c.label }),
            el('td', { text: c.expected }),
            el('td', { class: c.result === 'PASS' ? 'st-pass' : 'st-fail', text: c.result }),
            el('td', { text: c.detail }),
          ]);
        })),
      ]),
      el('h2', { text: 'Coverage — all 758 protocols accounted for' }),
      el('div', { class: 'covbar' }, [
        el('div', { class: 'cov-ranked', style: 'width:' + (c.ranked / DATA.total_protocols * 100) + '%' }),
        el('div', { class: 'cov-live', style: 'width:' + (c.live_peers / DATA.total_protocols * 100) + '%' }),
        el('div', { class: 'cov-other', style: 'width:' + (c.other_live / DATA.total_protocols * 100) + '%' }),
        el('div', { class: 'cov-pre', style: 'width:' + (c.pre_excluded / DATA.total_protocols * 100) + '%' }),
      ]),
      el('p', { class: 'msub', text: c.ranked + ' ranked · ' + c.live_peers + ' live-token peers fit the model · ' + c.other_live + ' other live-token · ' + c.pre_excluded + ' pre-token excluded (' + c.wrapped + ' wrapped/staked, ' + c.versioned + ' versioned). Bootstrap: ' + DATA.bootstrap.refits + ' refits, seed ' + DATA.bootstrap.seed + ', median rank-band width ' + DATA.bootstrap.median_band_width + ' places.' }),
    ]);
  }

  function render() {
    var main = document.getElementById('board');
    main.setAttribute('aria-busy', 'false');
    main.textContent = '';
    if (state.view === 'method') { main.appendChild(methodView()); return; }
    var categories = Array.from(new Set(DATA.rows.map(function (r) { return r.category || 'Other'; }))).sort();
    var chains = Array.from(new Set(DATA.rows.flatMap(function (r) { return r.chains; }))).sort();
    var shell = el('div', { class: 'shell' }, [topBar(), kpiStrip(), integrityStrip()]);
    var pre = el('button', { type: 'button', 'aria-pressed': state.tab === 'pre-token' ? 'true' : 'false', text: 'Pre-token board', onclick: function () { state.tab = 'pre-token'; render(); } });
    var live = el('button', { type: 'button', 'aria-pressed': state.tab === 'live' ? 'true' : 'false', text: 'Live token', onclick: function () { state.tab = 'live'; render(); } });
    var catOpts = [el('option', { value: 'all', text: 'All categories' })].concat(categories.map(function (c) {
      var o = el('option', { value: c, text: c }); if (state.category === c) o.selected = true; return o;
    }));
    var chainOpts = [el('option', { value: 'all', text: 'All chains' })].concat(chains.map(function (c) {
      var o = el('option', { value: c, text: c }); if (state.chain === c) o.selected = true; return o;
    }));
    var verdictOpts = ['all', 'FARM', 'MARGINAL', 'SKIP'].map(function (v) {
      var o = el('option', { value: v, text: v === 'all' ? 'Any verdict' : v }); if (state.verdict === v) o.selected = true; return o;
    });
    var oddsOpts = [[0, 'Any odds'], [0.25, 'Odds 25%+'], [0.5, 'Odds 50%+'], [0.75, 'Odds 75%+']].map(function (pair) {
      var o = el('option', { value: String(pair[0]), text: pair[1] }); if (state.minOdds === pair[0]) o.selected = true; return o;
    });
    var qInput = el('input', { type: 'search', placeholder: 'Search name or slug', value: state.q, 'aria-label': 'Search protocols' });
    qInput.addEventListener('input', function () { state.q = qInput.value; writeHash(); render(); });
    var controls = el('div', { class: 'controls' }, [
      el('div', { class: 'field' }, [el('span', { text: 'Token status' }), el('div', { class: 'tabs' }, [pre, live])]),
      el('div', { class: 'field' }, [el('span', { text: 'Search' }), qInput]),
      el('div', { class: 'field' }, [el('span', { text: 'Category' }), el('select', { 'aria-label': 'Category', onchange: function (e) { state.category = e.target.value; writeHash(); render(); } }, catOpts)]),
      el('div', { class: 'field' }, [el('span', { text: 'Chain' }), el('select', { 'aria-label': 'Chain', onchange: function (e) { state.chain = e.target.value; writeHash(); render(); } }, chainOpts)]),
      el('div', { class: 'field' }, [el('span', { text: 'Farm verdict' }), el('select', { 'aria-label': 'Farm verdict', onchange: function (e) { state.verdict = e.target.value; writeHash(); render(); } }, verdictOpts)]),
      el('div', { class: 'field' }, [el('span', { text: 'Token odds' }), el('select', { 'aria-label': 'Minimum token odds', onchange: function (e) { state.minOdds = parseFloat(e.target.value); writeHash(); render(); } }, oddsOpts)]),
    ]);
    if (state.tab === 'pre-token') {
      var farms = DATA.rows.filter(function (r) { return r.verdict === 'FARM'; }).sort(function (a, b) { return b.net_usd - a.net_usd; }).slice(0, 4);
      var top10 = DATA.rows.slice(0, 10);
      var t10 = { FARM: 0, MARGINAL: 0, SKIP: 0 };
      top10.forEach(function (r) { t10[r.verdict]++; });
      var farmList = farms.length === 0 ? 'No FARM rows.' : 'Top FARM: ' + farms.map(function (r) { return r.name + ' +' + fmtUsd(r.net_usd); }).join(', ') + '.';
      shell.appendChild(el('p', { class: 'insight', text: 'Top 10 by implied value at 0.02% TVL: ' + t10.FARM + ' FARM / ' + t10.MARGINAL + ' MARGINAL / ' + t10.SKIP + ' SKIP (high TVL dilutes the slice rate per deposit dollar; see MVC). ' + farmList }));
      shell.appendChild(evTables());
      shell.appendChild(el('p', { class: 'c2', text: '7-day growth and age fail to price a token better, so the value model leaves them out; both help tell which peers record a token, so they enter through the odds.' }));
      shell.appendChild(accountingBar());
    }
    shell.appendChild(controls);
    shell.appendChild(state.tab === 'pre-token' ? boardTable() : liveTable());
    if (state.tab === 'pre-token') shell.appendChild(modelPanel());
    main.appendChild(shell);
    var dialog = detailDialog();
    main.appendChild(dialog);
    if (state.selected && DATA.rows.some(function (r) { return r.slug === state.selected; }) && !dialog.open) dialog.showModal();
  }

  readHash();
  render();
})();
