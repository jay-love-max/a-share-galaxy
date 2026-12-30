/* A 股星系 v2.0 · 单 Canvas 2D/3D 板块轮动全景星图引擎
 * 三引擎：强弱 RS / 资金 IS / 均线全景 MA（含年线 240 与底部同步成交量柱图）
 * 粒子星云光环 · 贝塞尔历史尾迹 · 左侧 Top20 排行 · 右侧筛选表 · 悬停均线梯子 · 免费资金流 & K 线图
 */
(function () {
  "use strict";

  var DATA = window.GALAXY_DATA;
  var WATCH_KEY = "ashare_galaxy_watch_v1";
  var WINS = ["1d", "5d", "20d", "60d", "240d"];
  var WIN_LABELS = { "1d": "今日", "5d": "5日", "20d": "20日", "60d": "60日", "240d": "240日" };

  /* ---------------- State ---------------- */
  var state = {
    engine: "rs",          // rs | is | ma
    level: "sector",       // sector | group | stock
    win: "1d",             // 1d | 5d | 20d | 60d | 240d
    dim: "change",         // change | turnover | flow
    subFilter: "all",      // sub-tab inside left rank panel
    rankOpen: false,
    space: "2d",           // 2d | 3d
    spaceBlend: 0,
    showTrails: true,
    showNebula: true,
    showAllLabels: false,
    countLimit: 999,
    filter: null,          // null | mainline | pullback | limitup | catalyst
    watchOnly: false,
    watchlist: loadWatchlist(),
    sortBy: "chg",
    fSortBy: "rs",
    detailTab: "flow",     // flow | kline
    flowPeriod: "20d",     // 60d | 20d | 5d | 1d
    rsWin: "month",        // year | month
    maMode: "simple",      // simple (5/10/20) | full (5/20/60/120/240)
    showST: false,         // 默认不展示 ST / *ST 标的
    boardType: "all",      // all | main | chinext | star
    mcapRange: "all",      // all | s | m | l | xl
    priceRange: "all",     // all | p1 | p2 | p3 | p4
    boardStatus: "all",    // all | limitUp | broken | limitDown
    trailSpan: 10,         // 10 | 26 (weeks)
    selectedId: null,
    hoveredId: null,

    replayActive: false,
    replayPlaying: false,
    replayFrame: 11,
    replayAccum: 0,

    panX: 0,
    panY: 0,
    zoom: 1,
    targetZoom: 1,
    yaw: -0.46,
    pitch: 0.42,

    dragging: false,
    dragMoved: false,
    lastX: 0,
    lastY: 0,
    pointerX: 0,
    pointerY: 0
  };

  function loadWatchlist() {
    try {
      var raw = localStorage.getItem(WATCH_KEY);
      var arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch (e) { return []; }
  }
  function saveWatchlist() {
    try { localStorage.setItem(WATCH_KEY, JSON.stringify(state.watchlist)); } catch (e) {}
  }
  function isWatched(id) { return state.watchlist.indexOf(id) >= 0; }
  function toggleWatch(id) {
    var idx = state.watchlist.indexOf(id);
    if (idx >= 0) state.watchlist.splice(idx, 1);
    else state.watchlist.push(id);
    saveWatchlist();
    updateWatchUI();
  }

  /* ---------------- Canvas ---------------- */
  var canvas = document.getElementById("galaxyCanvas");
  var ctx = canvas.getContext("2d");
  var dpr = Math.min(window.devicePixelRatio || 1, 2);
  var W = window.innerWidth;
  var H = window.innerHeight;

  function resize() {
    W = window.innerWidth;
    H = window.innerHeight;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.floor(W * dpr);
    canvas.height = Math.floor(H * dpr);
    canvas.style.width = W + "px";
    canvas.style.height = H + "px";
  }
  resize();
  window.addEventListener("resize", resize);

  /* ---------------- Starfield ---------------- */
  var stars = [];
  for (var si = 0; si < 240; si++) {
    stars.push({
      x: Math.random(), y: Math.random(),
      r: 0.35 + Math.random() * 1.35,
      a: 0.12 + Math.random() * 0.50,
      tw: Math.random() * Math.PI * 2,
      sp: 0.4 + Math.random() * 1.1
    });
  }

  /* ---------------- Deterministic Helpers ---------------- */
  function hashStr(s) {
    var h = 2166136261;
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return Math.abs(h);
  }
  function seededRand(seed) {
    var x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
    return x - Math.floor(x);
  }
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
  function fmtSign(n, d) {
    var x = Number(n || 0);
    return (x >= 0 ? "+" : "") + x.toFixed(d === undefined ? 2 : d);
  }
  function groupName(gid) {
    var g = DATA.groups.find(function (x) { return x.id === gid; });
    return g ? g.name : gid;
  }

  /* Derive MA zone (-1..+1), MA prices, prev turnover, pullback flag, 20d curves */
  function deriveExtras(id, chg, chg5d, chg20d, rs, mom, turnover, flow, real) {
    var seed = hashStr(id);
    // MA position score in [-1, 1], where 0 = sitting on MA240 (年线)
    var rawPos = (rs - 100) * 0.068 + chg20d * 0.022 + (seededRand(seed + 1) - 0.5) * 0.16;
    var maPos = clamp(rawPos, -0.96, 0.96);

    var maLabel;
    if (maPos < -0.82) maLabel = "跌破5日";
    else if (maPos < -0.60) maLabel = "5-20日下";
    else if (maPos < -0.38) maLabel = "20-60日下";
    else if (maPos < -0.18) maLabel = "60-120日下";
    else if (maPos < -0.04) maLabel = "120-240下";
    else if (maPos <= 0.06) maLabel = "年线附近";
    else if (maPos < 0.24) maLabel = "240-120上";
    else if (maPos < 0.44) maLabel = "120-60上";
    else if (maPos < 0.64) maLabel = "60-20上";
    else if (maPos < 0.82) maLabel = "20-5上";
    else maLabel = "站上所有均线";

    // Synthetic price + MA ladder centered around realistic value
    var basePrice = 12 + (seed % 180) + seededRand(seed + 5) * 40;
    var price = basePrice * (1 + chg * 0.01);
    var ma5 = price * (1 - clamp(chg * 0.008 + mom * 0.004, -0.08, 0.08));
    var ma10 = price * (1 - clamp(chg * 0.005 + chg5d * 0.004 + (seededRand(seed + 6) - 0.5) * 0.02, -0.12, 0.12));
    var ma20 = price * (1 - clamp(chg5d * 0.009 + (seededRand(seed + 7) - 0.5) * 0.03, -0.16, 0.16));
    var ma60 = price * (1 - clamp(chg20d * 0.008 + (seededRand(seed + 9) - 0.5) * 0.05, -0.26, 0.26));
    var ma240 = price * (1 - maPos * 0.22);

    // Symmetric 60-day center axis (outermost = 5日线, inward = 10 -> 20 -> 60日线 0轴)
    var above5 = price >= ma5;
    var above10 = price >= ma10;
    var above20 = price >= ma20;
    var above60 = price >= ma60;
    var jitter = (seededRand(seed + 31) - 0.5) * 0.14;
    var maPosSimple, maLabelSimple;
    if (above60) {
      if (above5 && above10 && above20) {
        maPosSimple = clamp(0.84 + jitter, 0.72, 0.96);
        maLabelSimple = "60日上 · 站上20/10/5";
      } else if (above20 && above10) {
        maPosSimple = clamp(0.56 + jitter, 0.44, 0.68);
        maLabelSimple = "60日上 · 站上20/10";
      } else {
        maPosSimple = clamp(0.28 + jitter, 0.16, 0.40);
        maLabelSimple = "60日上 · 站上20日";
      }
    } else {
      if (!above5 && !above10 && !above20) {
        maPosSimple = clamp(-0.84 + jitter, -0.96, -0.72);
        maLabelSimple = "60日下 · 跌破20/10/5";
      } else if (!above20 && !above10) {
        maPosSimple = clamp(-0.56 + jitter, -0.68, -0.44);
        maLabelSimple = "60日下 · 跌破20/10";
      } else {
        maPosSimple = clamp(-0.28 + jitter, -0.40, -0.16);
        maLabelSimple = "60日下 · 跌破20日";
      }
    }

    var volRatio = 0.72 + clamp(Math.abs(chg) * 0.08 + mom * 0.05, -0.25, 0.85) + (seededRand(seed + 3) - 0.5) * 0.28;
    var prevTurnover = Math.max(8, turnover / Math.max(0.45, volRatio));
    var volDeltaPct = ((turnover - prevTurnover) / prevTurnover) * 100;

    var chg60d = chg20d * 1.48 + (seededRand(seed + 11) - 0.5) * 6;
    var chg240d = chg20d * 2.35 + (rs - 100) * 1.4 + (seededRand(seed + 13) - 0.5) * 14;

    var isHigh = chg20d > 9 && chg > 1.8;
    var isLow = chg20d < -4 && chg < -0.5;
    var isPullback = rs >= 100.5 && chg < 1.6 && chg20d > 3;

    var yearRatio = 92 + clamp((rs - 92) * 0.92 + chg240d * 0.1, -6, 22);
    var monthRatio = 94 + clamp((rs - 96) * 1.05 + chg20d * 0.25, -6, 18);
    var quadrantDays = 1 + (seed % 26);

    return {
      maPos: (real && typeof real.maPos === "number") ? real.maPos : maPos,
      maLabel: (real && real.maLabel) ? real.maLabel : maLabel,
      maPosSimple: (real && typeof real.maPosSimple === "number") ? real.maPosSimple : maPosSimple,
      maLabelSimple: (real && real.maLabelSimple) ? real.maLabelSimple : maLabelSimple,
      price: (real && typeof real.price === "number" && real.price > 0) ? real.price : price,
      ma5: (real && typeof real.ma5 === "number" && real.ma5 > 0) ? real.ma5 : ma5,
      ma10: (real && typeof real.ma10 === "number" && real.ma10 > 0) ? real.ma10 : ma10,
      ma20: (real && typeof real.ma20 === "number" && real.ma20 > 0) ? real.ma20 : ma20,
      ma60: (real && typeof real.ma60 === "number" && real.ma60 > 0) ? real.ma60 : ma60,
      ma240: (real && typeof real.ma240 === "number" && real.ma240 > 0) ? real.ma240 : ma240,
      prevTurnover: (real && typeof real.prevTurnover === "number" && real.prevTurnover > 0) ? real.prevTurnover : prevTurnover,
      volDeltaPct: (real && typeof real.volDeltaPct === "number") ? real.volDeltaPct : volDeltaPct,
      chg60d: (real && typeof real.chg60d === "number") ? real.chg60d : chg60d,
      chg240d: (real && typeof real.chg240d === "number") ? real.chg240d : chg240d,
      isHigh: isHigh,
      isLow: isLow,
      isPullback: isPullback,
      yearRatio: yearRatio,
      monthRatio: monthRatio,
      quadrantDays: quadrantDays
    };
  }

  /* ---------------- Intraday Factor ---------------- */
  function intradayProgress(frameIdx, seed) {
    var t = frameIdx / (DATA.meta.times.length - 1);
    if (t >= 1) return 1;
    var wave = Math.sin(t * Math.PI * 2.2 + (seed % 17)) * 0.16 * (1 - t);
    var openOffset = 0.26 + ((seed % 10) / 30);
    return clamp(openOffset + (1 - openOffset) * Math.pow(t, 0.85) + wave, 0.08, 1.16);
  }

  function getMetricForWindow(base, win, f) {
    var chg;
    if (win === "1d") chg = base.chg * f;
    else if (win === "5d") chg = base.chg5d * (0.4 + 0.6 * f);
    else if (win === "20d") chg = base.chg20d * (0.5 + 0.5 * f);
    else if (win === "60d") chg = base.chg60d * (0.6 + 0.4 * f);
    else chg = base.chg240d * (0.7 + 0.3 * f);

    var rsScale = win === "1d" ? 1 : (win === "5d" ? 1.18 : (win === "20d" ? 1.36 : 1.52));
    var rs = 100 + (base.rs - 100) * rsScale * (0.4 + 0.6 * f);
    var mom = base.mom * (0.45 + 0.55 * f);
    var turnover = base.turnover * (0.30 + 0.70 * (state.replayActive ? state.replayFrame / 11 : 1));
    var flow = base.flow * f * (win === "1d" ? 1 : (win === "5d" ? 1.9 : 3.2));
    return { chg: chg, rs: rs, mom: mom, turnover: turnover, flow: flow };
  }

  /* ---------------- Build Nodes ---------------- */
  var currentNodes = [];
  var screenPoints = []; // { node, x, y, r, alpha }

  function buildNodes() {
    var nodes = [];
    if (state.level === "sector") {
      DATA.sectors.forEach(function (sec) {
        var seed = hashStr(sec.id);
        var f = state.replayActive ? intradayProgress(state.replayFrame, seed) : 1;
        var ex = deriveExtras(sec.id, sec.chg, sec.chg5d, sec.chg20d, sec.rs, sec.mom, sec.turnover, sec.flow, sec);
        var m = getMetricForWindow({ chg: sec.chg, chg5d: sec.chg5d, chg20d: sec.chg20d, chg60d: ex.chg60d, chg240d: ex.chg240d, rs: sec.rs, mom: sec.mom, turnover: sec.turnover, flow: sec.flow }, state.win, f);
        nodes.push({
          kind: "sector", id: sec.id, code: "", name: sec.name,
          groupName: groupName(sec.group),
          rs: m.rs, mom: m.mom, chg: m.chg, turnover: m.turnover,
          prevTurnover: ex.prevTurnover, volDeltaPct: ex.volDeltaPct,
          flow: m.flow, limitUp: state.replayActive ? Math.round(sec.limitUp * Math.min(1, f * 1.05)) : sec.limitUp,
          catalyst: sec.catalyst || "",
          maPos: ex.maPos, maLabel: ex.maLabel, maPosSimple: ex.maPosSimple, maLabelSimple: ex.maLabelSimple,
          price: ex.price, ma5: ex.ma5, ma10: ex.ma10, ma20: ex.ma20, ma60: ex.ma60, ma240: ex.ma240,
          yearRatio: ex.yearRatio, monthRatio: ex.monthRatio, quadrantDays: ex.quadrantDays,
          isHigh: ex.isHigh, isLow: ex.isLow, isPullback: ex.isPullback,
          satellites: sec.stocks.length,
          hasLimitUp: sec.limitUp > 0,
          raw: sec
        });
      });
    } else if (state.level === "group") {
      DATA.groups.forEach(function (grp) {
        var list = DATA.sectors.filter(function (s) { return s.group === grp.id; });
        var totTurn = 0, totFlow = 0, wChg = 0, wChg5 = 0, wChg20 = 0, wRs = 0, wMom = 0, totLim = 0, cats = [];
        list.forEach(function (s) {
          totTurn += s.turnover; totFlow += s.flow; totLim += s.limitUp;
          wChg += s.chg * s.turnover; wChg5 += s.chg5d * s.turnover; wChg20 += s.chg20d * s.turnover;
          wRs += s.rs * s.turnover; wMom += s.mom * s.turnover;
          if (s.catalyst) cats.push(s.name);
        });
        var d = Math.max(1, totTurn);
        var seed = hashStr(grp.id);
        var f = state.replayActive ? intradayProgress(state.replayFrame, seed) : 1;
        var ex = deriveExtras(grp.id, wChg / d, wChg5 / d, wChg20 / d, wRs / d, wMom / d, totTurn, totFlow);
        var m = getMetricForWindow({ chg: wChg / d, chg5d: wChg5 / d, chg20d: wChg20 / d, chg60d: ex.chg60d, chg240d: ex.chg240d, rs: wRs / d, mom: wMom / d, turnover: totTurn, flow: totFlow }, state.win, f);
        nodes.push({
          kind: "group", id: "grp_" + grp.id, code: "", name: grp.name,
          groupName: grp.desc,
          rs: m.rs, mom: m.mom, chg: m.chg, turnover: m.turnover,
          prevTurnover: ex.prevTurnover, volDeltaPct: ex.volDeltaPct,
          flow: m.flow, limitUp: totLim,
          catalyst: cats.length ? ("覆盖催化板块：" + cats.slice(0, 4).join("、")) : "",
          maPos: ex.maPos, maLabel: ex.maLabel, maPosSimple: ex.maPosSimple, maLabelSimple: ex.maLabelSimple,
          price: ex.price, ma5: ex.ma5, ma10: ex.ma10, ma20: ex.ma20, ma60: ex.ma60, ma240: ex.ma240,
          yearRatio: ex.yearRatio, monthRatio: ex.monthRatio, quadrantDays: ex.quadrantDays,
          isHigh: ex.isHigh, isLow: ex.isLow, isPullback: ex.isPullback,
          satellites: list.length,
          hasLimitUp: totLim > 0,
          raw: { group: grp, sectors: list }
        });
      });
    } else {
      var stockPool = (Array.isArray(DATA.stocks) && DATA.stocks.length > 0) ? DATA.stocks : null;
      var bench = (DATA.meta && DATA.meta.benchmark) ? DATA.meta.benchmark : { chg1d: 0, chg5d: 0, chg20d: 0 };
      var items = stockPool
        ? stockPool.map(function (st) { return { st: st, sec: null }; })
        : [];
      if (!stockPool) {
        DATA.sectors.forEach(function (sec) {
          sec.stocks.forEach(function (st) { items.push({ st: st, sec: sec }); });
        });
      }
      items.forEach(function (item) {
        var st = item.st;
        var sec = item.sec;
        if (!state.showST && /(^\*?\s*ST|退市|退$)/i.test(st.name || "")) return;
        var btype = st.boardType || (st.code && st.code.indexOf("30") === 0 ? "chinext" : (st.code && st.code.indexOf("688") === 0 ? "star" : "main"));
        if (state.boardType !== "all" && btype !== state.boardType) return;
        var mcap = Number(st.mcap || 0);
        if (state.mcapRange === "s" && !(mcap > 0 && mcap < 100)) return;
        if (state.mcapRange === "m" && !(mcap >= 100 && mcap < 500)) return;
        if (state.mcapRange === "l" && !(mcap >= 500 && mcap <= 2000)) return;
        if (state.mcapRange === "xl" && !(mcap > 2000)) return;
        var px = Number(st.price || 0);
        if (state.priceRange === "p1" && !(px > 0 && px < 20)) return;
        if (state.priceRange === "p2" && !(px >= 20 && px < 50)) return;
        if (state.priceRange === "p3" && !(px >= 50 && px <= 100)) return;
        if (state.priceRange === "p4" && !(px > 100)) return;
        if (state.boardStatus !== "all") {
          var bs = st.boardStatus || (st.board > 0 ? "limitUp" : "normal");
          if (bs !== state.boardStatus) return;
        }

        var seed = hashStr(st.code);
        var f = state.replayActive ? intradayProgress(state.replayFrame, seed) : 1;
        var baseChg5 = (typeof st.chg5d === "number") ? st.chg5d : (sec ? sec.chg5d : (bench.chg5d || 0));
        var baseChg20 = (typeof st.chg20d === "number") ? st.chg20d : (sec ? sec.chg20d : (bench.chg20d || 0));
        var stRs = sec ? (sec.rs + (st.chg - sec.chg) * 0.9) : clamp(100 + (st.chg - (bench.chg1d || 0)) * 0.9 + (baseChg5 - (bench.chg5d || 0)) * 0.45 + (baseChg20 - (bench.chg20d || 0)) * 0.2, 84, 122);
        var stMom = sec ? (sec.mom + (st.chg - sec.chg) * 0.32) : clamp(baseChg5 - baseChg20 / 4, -8, 10);
        var stFlow = st.chg * st.turnover * 0.08;
        var ex = deriveExtras(st.code, st.chg, baseChg5, baseChg20, stRs, stMom, st.turnover, stFlow, st);
        var m = getMetricForWindow({ chg: st.chg, chg5d: baseChg5, chg20d: baseChg20, chg60d: ex.chg60d, chg240d: ex.chg240d, rs: stRs, mom: stMom, turnover: st.turnover, flow: stFlow }, state.win, f);
        var bLabel = btype === "chinext" ? "创业板" : (btype === "star" ? "科创板" : (btype === "bj" ? "北交所" : "主板"));
        nodes.push({
          kind: "stock", id: "st_" + st.code, code: st.code, name: st.name,
          groupName: sec ? sec.name : (bLabel + (mcap > 0 ? (" · " + Math.round(mcap) + "亿") : "")),
          boardType: btype, mcap: mcap,
          rs: m.rs, mom: m.mom, chg: m.chg, turnover: m.turnover,
          prevTurnover: ex.prevTurnover, volDeltaPct: ex.volDeltaPct,
          flow: m.flow, limitUp: st.board > 0 ? st.board : 0,
          catalyst: sec ? (sec.catalyst || "") : "",
          maPos: ex.maPos, maLabel: ex.maLabel, maPosSimple: ex.maPosSimple, maLabelSimple: ex.maLabelSimple,
          price: px > 0 ? px : ex.price, ma5: ex.ma5, ma10: ex.ma10, ma20: ex.ma20, ma60: ex.ma60, ma240: ex.ma240,
          yearRatio: ex.yearRatio, monthRatio: ex.monthRatio, quadrantDays: ex.quadrantDays,
          isHigh: ex.isHigh, isLow: ex.isLow, isPullback: ex.isPullback,
          satellites: 0,
          hasLimitUp: st.board > 0,
          board: st.board,
          raw: { stock: st, sector: sec || { name: bLabel, chg: bench.chg1d || 0, chg5d: baseChg5, chg20d: baseChg20, rs: 100, mom: 0, turnover: 0, flow: 0, stocks: [st] } }
        });
      });
    }

    // Apply count limit (especially useful in MA view) and strict turnover rank for Y-axis
    nodes.sort(function (a, b) { return b.turnover - a.turnover; });
    if (nodes.length > state.countLimit) {
      nodes = nodes.slice(0, state.countLimit);
    }
    var denom = Math.max(1, nodes.length - 1);
    for (var ri = 0; ri < nodes.length; ri++) {
      nodes[ri].turnRankNorm = 1 - (ri / denom);
    }
    return nodes;
  }

  /* ---------------- Filter Match ---------------- */
  function matchesFilter(n) {
    if (state.watchOnly && !isWatched(n.id)) return false;
    if (state.filter === "mainline") return n.rs >= 101.5 && n.chg >= 1.2;
    if (state.filter === "pullback") return n.isPullback || (n.rs >= 100 && n.chg < 1.8 && n.mom >= -0.2);
    if (state.filter === "limitup") return n.limitUp > 0;
    if (state.filter === "catalyst") return !!n.catalyst;
    return true;
  }

  function matchesSubFilter(n) {
    var sf = state.subFilter;
    if (sf === "all") return true;
    if (state.dim === "change") {
      if (sf === "up") return n.chg > 0;
      if (sf === "down") return n.chg < 0;
      if (sf === "high") return n.isHigh;
      if (sf === "low") return n.isLow;
    } else if (state.dim === "turnover") {
      if (sf === "surge") return n.volDeltaPct > 20;
      if (sf === "boom") return n.volDeltaPct > 45;
      if (sf === "shrink") return n.volDeltaPct < -5;
    } else if (state.dim === "flow") {
      if (sf === "in") return n.flow > 0;
      if (sf === "out") return n.flow < 0;
    }
    return true;
  }

  /* ---------------- Node Coordinates (World Space) ---------------- */
  function nodeWorld(n) {
    // When filtering a status bucket in stock view (涨停/炸板/跌停), lay out nodes in a clean non-overlapping galaxy grid
    if (state.level === "stock" && state.boardStatus !== "all" && state.engine !== "ma" && currentNodes.length > 1) {
      var idxG = currentNodes.indexOf(n);
      if (idxG >= 0) {
        var colsG = Math.max(4, Math.min(9, Math.ceil(Math.sqrt(currentNodes.length * 1.9))));
        var rowsG = Math.ceil(currentNodes.length / colsG);
        var cG = idxG % colsG;
        var rG = Math.floor(idxG / colsG);
        var gx = colsG > 1 ? ((cG / (colsG - 1)) - 0.5) * 1.72 : 0;
        var gy = rowsG > 1 ? (0.48 - (rG / (rowsG - 1)) * 1.05) : 0.12;
        var gz = (seededRand(hashStr(n.id) + 17) - 0.5) * 0.5;
        return { x: gx, y: gy, z: gz };
      }
    }
    if (state.engine === "ma") {
      // X = symmetric MA position (-1..1 around 0 axis), Y = strict turnover rank (largest at top)
      var pos = state.maMode === "simple" ? n.maPosSimple : n.maPos;
      var x = pos * 1.04;
      var tNorm = typeof n.turnRankNorm === "number" ? n.turnRankNorm : 0.5;
      var y = (tNorm - 0.50) * 1.46;
      var z = clamp(n.chg / 10, -0.8, 0.8) * 0.55;
      return { x: x, y: y, z: z };
    }
    if (state.engine === "is") {
      // X = 主力资金净流入, Y = 今日涨跌
      var flowScale = state.level === "group" ? 180 : (state.level === "stock" ? 16 : 75);
      var xi = clamp(n.flow / flowScale, -1.02, 1.02);
      var yi = clamp(n.chg / (state.win === "1d" ? (state.level === "stock" ? 12 : 7) : 18), -0.92, 0.92);
      var zi = clamp((n.rs - 100) / 14, -0.8, 0.8);
      return { x: xi, y: yi, z: zi };
    }
    // Default RS engine: X = 跑赢大盘 (RS - 100), Y = 今日/窗口涨跌, Z = 近 5 日势能
    var rsX = clamp((n.rs - 100) / 14, -1.04, 1.04);
    var chgScale = state.win === "1d" ? (state.level === "stock" ? 12.5 : 7.2) : (state.win === "5d" ? 14 : (state.win === "20d" ? 26 : 42));
    var yRs = clamp(n.chg / chgScale, -0.90, 0.90);
    // Gentle deterministic jitter in stock mode so identical-change stocks fan out instead of stacking on 1 pixel
    if (state.level === "stock" && currentNodes.length > 1) {
      var sd = hashStr(n.id);
      rsX = clamp(rsX + (seededRand(sd + 3) - 0.5) * 0.22, -1.08, 1.08);
      yRs = clamp(yRs + (seededRand(sd + 7) - 0.5) * 0.08, -0.94, 0.94);
    }
    var zRs = clamp(n.mom / 7.5, -0.85, 0.85);
    return { x: rsX, y: yRs, z: zRs };
  }

  /* ---------------- 2D / 3D Projection ---------------- */
  function project(wx, wy, wz) {
    var padBottom = (state.engine === "ma" && state.spaceBlend < 0.35) ? 92 : 20;
    var cx = W * 0.5 + state.panX;
    var cy = (H - padBottom) * 0.52 + state.panY;
    var baseScale = Math.min(W * 0.41, (H - padBottom) * 0.39) * state.zoom;

    // 2D screen position (Y up -> screen Y down)
    var x2 = cx + wx * baseScale * (state.engine === "ma" ? 1.12 : 1.0);
    var y2 = cy - wy * baseScale * (state.engine === "ma" ? 0.94 : 0.92);

    if (state.spaceBlend < 0.004) {
      return { x: x2, y: y2, scale: state.zoom, depth: 0 };
    }

    // 3D perspective (ground plane: x, z; height = y)
    var gx = wx * 1.12;
    var gz = wz * 1.06;
    var gy = wy * 0.86;
    var cosY = Math.cos(state.yaw), sinY = Math.sin(state.yaw);
    var cosP = Math.cos(state.pitch), sinP = Math.sin(state.pitch);

    var rx = gx * cosY - gz * sinY;
    var rz = gx * sinY + gz * cosY;
    var ry = gy * cosP - rz * sinP;
    var rz2 = gy * sinP + rz * cosP;

    var camDist = 3.45;
    var persp = camDist / Math.max(0.8, camDist + rz2);
    var x3 = cx + rx * baseScale * 1.02 * persp;
    var y3 = cy - ry * baseScale * 1.02 * persp;

    var b = state.spaceBlend;
    return {
      x: x2 + (x3 - x2) * b,
      y: y2 + (y3 - y2) * b,
      scale: (1 + (persp - 1) * b) * state.zoom,
      depth: rz2 * b
    };
  }

  function nodeRadius(n) {
    var base;
    if (state.level === "group") {
      base = 18 + Math.sqrt(n.turnover) * 0.34;
      return clamp(base, 9, state.engine === "ma" ? 28 : 34);
    }
    if (state.level === "stock") {
      // Scale bubble size by market cap (亿元) + adaptive density by visible count
      var mcap = Number(n.mcap || 0);
      var rawR = mcap > 0
        ? (3.2 + Math.pow(Math.max(10, mcap), 0.33) * 0.92)
        : (6.5 + Math.sqrt(Math.max(1, n.turnover)) * 0.62);
      var cnt = currentNodes.length || 1;
      if (cnt > 1200) return clamp(rawR * 0.36, 2.0, 9.5);
      if (cnt > 400)  return clamp(rawR * 0.48, 2.8, 13.5);
      if (cnt > 120)  return clamp(rawR * 0.62, 4.5, 19);
      if (cnt > 60)   return clamp(rawR * 0.78, 6.0, 23);
      if (cnt > 25)   return clamp(rawR * 0.94, 8.0, 28);
      return clamp(rawR * 1.12, 11.0, 32);
    }
    base = 12 + Math.sqrt(n.turnover) * 0.60;
    return clamp(base, 9, state.engine === "ma" ? 28 : 34);
  }

  function nodeColor(n) {
    var isUp = (state.dim === "flow" || state.engine === "is") ? n.flow >= 0 : n.chg >= 0;
    if (isUp) return { r: 255, g: 77, b: 106, hex: "#ff4d6a", soft: "rgba(255,77,106," };
    return { r: 31, g: 209, b: 165, hex: "#1fd1a5", soft: "rgba(31,209,165," };
  }

  /* ---------------- Background Ambience ---------------- */
  function drawBackground(time) {
    ctx.clearRect(0, 0, W, H);

    if (state.engine === "ma") {
      // Green-dark left -> dark center -> crimson-dark right (matching MA landscape!)
      var g = ctx.createLinearGradient(0, 0, W, 0);
      g.addColorStop(0, "#05191a");
      g.addColorStop(0.28, "#071119");
      g.addColorStop(0.50, "#080d16");
      g.addColorStop(0.76, "#160a14");
      g.addColorStop(1, "#240a16");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    } else {
      var rg = ctx.createRadialGradient(W * 0.5, H * 0.48, 0, W * 0.5, H * 0.48, Math.max(W, H) * 0.68);
      rg.addColorStop(0, "#0f1729");
      rg.addColorStop(0.52, "#070b14");
      rg.addColorStop(1, "#04060c");
      ctx.fillStyle = rg;
      ctx.fillRect(0, 0, W, H);

      // Subtle red/teal nebula washes
      var r1 = ctx.createRadialGradient(W * 0.78, H * 0.24, 0, W * 0.78, H * 0.24, W * 0.34);
      r1.addColorStop(0, "rgba(220, 48, 86, 0.11)");
      r1.addColorStop(1, "rgba(220, 48, 86, 0)");
      ctx.fillStyle = r1; ctx.fillRect(0, 0, W, H);

      var r2 = ctx.createRadialGradient(W * 0.22, H * 0.74, 0, W * 0.22, H * 0.74, W * 0.36);
      r2.addColorStop(0, "rgba(20, 184, 152, 0.10)");
      r2.addColorStop(1, "rgba(20, 184, 152, 0)");
      ctx.fillStyle = r2; ctx.fillRect(0, 0, W, H);
    }

    // Subtle twinkling stars
    for (var i = 0; i < stars.length; i++) {
      var s = stars[i];
      var tw = 0.65 + 0.35 * Math.sin(time * 0.0012 * s.sp + s.tw);
      ctx.fillStyle = "rgba(226,232,240," + (s.a * tw).toFixed(3) + ")";
      ctx.beginPath();
      ctx.arc(s.x * W, s.y * H, s.r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  /* ---------------- Axes & Grids ---------------- */
  var MA_ZONES_SIMPLE = [
    { x: -0.84, label: "跌破5" },
    { x: -0.56, label: "跌破10" },
    { x: -0.28, label: "跌破20" },
    { x: 0.0, label: "60日线 (0轴)", major: true },
    { x: 0.28, label: "站上20" },
    { x: 0.56, label: "站上10" },
    { x: 0.84, label: "站上5" }
  ];

  var MA_ZONES_FULL = [
    { x: -1.0, label: "跌破5日", short: "↓5" },
    { x: -0.78, label: "5-20" },
    { x: -0.54, label: "20-60" },
    { x: -0.30, label: "60-120" },
    { x: -0.10, label: "120-240" },
    { x: 0.0, label: "240 年线", major: true },
    { x: 0.18, label: "240-120" },
    { x: 0.38, label: "120-60" },
    { x: 0.58, label: "60-20" },
    { x: 0.78, label: "20-5" },
    { x: 0.96, label: "站上均线", short: "S1" }
  ];

  function drawAxes() {
    if (state.spaceBlend > 0.18) {
      // 3D ground grid plane at y = 0 with subtle glowing crosshairs + central vertical chg ruler
      var alpha = clamp(state.spaceBlend * 0.9, 0, 0.9);
      ctx.save();
      for (var i = -5; i <= 5; i++) {
        var t = i * 0.28;
        var isAxis = (i === 0);
        ctx.strokeStyle = isAxis
          ? ("rgba(226,232,240," + (0.28 * alpha).toFixed(3) + ")")
          : ("rgba(148,163,184," + (0.11 * alpha).toFixed(3) + ")");
        ctx.lineWidth = isAxis ? 1.2 : 1;
        var a = project(t, 0, -1.25), b = project(t, 0, 1.25);
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
        var c = project(-1.42, 0, t * 0.88), d = project(1.42, 0, t * 0.88);
        ctx.beginPath(); ctx.moveTo(c.x, c.y); ctx.lineTo(d.x, d.y); ctx.stroke();
      }
      // Subtle floor-plane horizon glow ellipse around origin
      var org = project(0, 0, 0);
      var fGlow = ctx.createRadialGradient(org.x, org.y, 4, org.x, org.y, Math.min(W, H) * 0.36);
      fGlow.addColorStop(0, "rgba(120,165,255," + (0.09 * alpha).toFixed(3) + ")");
      fGlow.addColorStop(1, "rgba(120,165,255,0)");
      ctx.fillStyle = fGlow;
      ctx.beginPath(); ctx.arc(org.x, org.y, Math.min(W, H) * 0.36, 0, Math.PI * 2); ctx.fill();

      // Central vertical ruler: 今日涨跌 (%)
      var topR = project(0, 0.92, 0), botR = project(0, -0.82, 0);
      ctx.strokeStyle = "rgba(226,232,240," + (0.26 * alpha).toFixed(3) + ")";
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(topR.x, topR.y); ctx.lineTo(botR.x, botR.y); ctx.stroke();
      ctx.font = "500 9.5px 'IBM Plex Mono','Noto Sans SC',sans-serif";
      ctx.textAlign = "left";
      ctx.fillStyle = "rgba(203,213,225," + (0.72 * alpha).toFixed(3) + ")";
      ctx.fillText("今日涨跌", topR.x + 6, topR.y - 6);
      var maxPct = state.win === "1d" ? (state.level === "stock" ? 12 : 7) : 14;
      [-0.75, -0.5, -0.25, 0.25, 0.5, 0.75].forEach(function (ry) {
        var rp = project(0, ry, 0);
        var pctVal = (ry * maxPct).toFixed(0);
        ctx.strokeStyle = "rgba(226,232,240," + (0.34 * alpha).toFixed(3) + ")";
        ctx.beginPath(); ctx.moveTo(rp.x - 3, rp.y); ctx.lineTo(rp.x + 3, rp.y); ctx.stroke();
        ctx.fillStyle = ry > 0
          ? ("rgba(255,112,138," + (0.78 * alpha).toFixed(3) + ")")
          : ("rgba(56,225,186," + (0.78 * alpha).toFixed(3) + ")");
        ctx.fillText((ry > 0 ? "+" : "") + pctVal + "%", rp.x + 6, rp.y + 3);
      });
      ctx.restore();
    }

    if (state.engine === "ma" && state.spaceBlend < 0.45) {
      var op = 1 - state.spaceBlend * 2.1;
      var axisY = H - 96;
      ctx.save();
      ctx.globalAlpha = clamp(op, 0, 1);
      var zones = state.maMode === "simple" ? MA_ZONES_SIMPLE : MA_ZONES_FULL;
      zones.forEach(function (z) {
        var pTop = project(z.x * 1.04, 0.92, 0);
        ctx.strokeStyle = z.major ? "rgba(255,255,255,0.68)" : "rgba(148,163,184,0.12)";
        ctx.lineWidth = z.major ? 1.8 : 1;
        ctx.beginPath();
        ctx.moveTo(pTop.x, 70);
        ctx.lineTo(pTop.x, axisY);
        ctx.stroke();

        ctx.font = (z.major ? "600 11px " : "500 10px ") + "'IBM Plex Mono','Noto Sans SC',sans-serif";
        ctx.fillStyle = z.major ? "#ffffff" : (z.x < 0 ? "rgba(31,209,165,0.72)" : "rgba(255,77,106,0.78)");
        ctx.textAlign = "center";
        ctx.fillText(z.label, pTop.x, axisY + 14);
      });

      // Top-left & top-right axis hint inside MA view
      ctx.font = "500 10.5px 'Noto Sans SC',sans-serif";
      ctx.fillStyle = "rgba(148,163,184,0.55)";
      ctx.textAlign = "left";
      ctx.fillText("↑ 成交额排序 (越往上越大)", 26, 78);
      ctx.textAlign = "right";
      ctx.fillText("← 跌破均线越多   60日线   站上均线越多 →", W - 138, 78);
      ctx.restore();
      return;
    }

    if (state.spaceBlend < 0.45) {
      var o = project(0, 0, 0);
      ctx.save();
      ctx.globalAlpha = 1 - state.spaceBlend * 2.1;
      ctx.strokeStyle = "rgba(148,163,184,0.20)";
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 6]);
      ctx.beginPath(); ctx.moveTo(0, o.y); ctx.lineTo(W, o.y); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(o.x, 0); ctx.lineTo(o.x, H); ctx.stroke();
      ctx.setLineDash([]);

      ctx.font = "500 10.5px 'Noto Sans SC',sans-serif";
      ctx.fillStyle = "rgba(148,163,184,0.48)";
      ctx.textAlign = "left";
      var xLabel = state.engine === "is" ? "← 主力流出        主力净流入 →" : "← 跑输大盘        跑赢大盘 →";
      ctx.fillText(xLabel, W - 210, o.y - 8);
      ctx.textAlign = "center";
      ctx.fillText("↑ 上涨加速", o.x + 42, state.level === "stock" ? 132 : 82);
      ctx.fillText("↓ 下跌走弱", o.x + 42, H - 58);
      ctx.restore();
    }
  }

  /* ---------------- Synchronized Bottom Histogram (MA Mode) ---------------- */
  function drawMaHistogram(nodes) {
    if (state.engine !== "ma" || state.spaceBlend > 0.35) return;
    var baseY = H - 20;
    var maxH = 54;
    var maxTurn = 1;
    nodes.forEach(function (n) { if (n.turnover > maxTurn) maxTurn = n.turnover; });

    ctx.save();
    ctx.globalAlpha = 1 - state.spaceBlend * 2.6;
    ctx.strokeStyle = "rgba(148,163,184,0.16)";
    ctx.beginPath(); ctx.moveTo(16, baseY); ctx.lineTo(W - 16, baseY); ctx.stroke();

    nodes.forEach(function (n) {
      var w = nodeWorld(n);
      var p = project(w.x, 0, 0);
      if (p.x < 18 || p.x > W - 18) return;
      var h = Math.max(3, (n.turnover / maxTurn) * maxH);
      var col = nodeColor(n);
      var isFocus = (n.id === state.selectedId || n.id === state.hoveredId);
      var hasFocus = !!(state.selectedId || state.hoveredId);
      ctx.globalAlpha = (hasFocus && !isFocus) ? 0.18 : 1;
      ctx.fillStyle = col.soft + (isFocus ? "0.96)" : "0.78)");
      ctx.fillRect(p.x - (isFocus ? 3 : 2.5), baseY - h, isFocus ? 6 : 5, h);

      if (h > 22 || isFocus) {
        ctx.fillStyle = isFocus ? "#ffffff" : "rgba(226,232,240,0.82)";
        ctx.font = (isFocus ? "700 " : "500 ") + "9px 'IBM Plex Mono',monospace";
        ctx.textAlign = "center";
        ctx.fillText(Math.round(n.turnover), p.x, baseY - h - 4);
      }
    });
    ctx.globalAlpha = 1 - state.spaceBlend * 2.6;

    ctx.fillStyle = "rgba(148,163,184,0.62)";
    ctx.font = "500 10px 'Noto Sans SC',sans-serif";
    ctx.textAlign = "left";
    ctx.fillText("成交额分布 (亿)", 18, baseY - maxH - 8);
    ctx.restore();
  }

  /* ---------------- Benchmark Star (上证指数) ---------------- */
  function drawBenchmark(time) {
    if (state.engine === "ma") return;
    var p = project(0, 0, 0);
    var pulse = 1 + 0.08 * Math.sin(time * 0.0024);
    var r = 20 * pulse * clamp(p.scale, 0.72, 1.35);

    ctx.save();
    var glow = ctx.createRadialGradient(p.x, p.y, 2, p.x, p.y, r * 2.5);
    glow.addColorStop(0, "rgba(255,255,255,0.42)");
    glow.addColorStop(0.45, "rgba(148,163,184,0.16)");
    glow.addColorStop(1, "rgba(148,163,184,0)");
    ctx.fillStyle = glow;
    ctx.beginPath(); ctx.arc(p.x, p.y, r * 2.5, 0, Math.PI * 2); ctx.fill();

    ctx.fillStyle = "rgba(12,18,30,0.85)";
    ctx.strokeStyle = "rgba(255,255,255,0.82)";
    ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();

    var bm = DATA.meta.benchmark;
    var chg = state.win === "1d" ? bm.chg1d : (state.win === "5d" ? bm.chg5d : bm.chg20d);
    ctx.textAlign = "center";
    ctx.fillStyle = "#ff8598";
    ctx.font = "600 " + Math.round(9.5 * clamp(p.scale, 0.85, 1.2)) + "px 'IBM Plex Mono',monospace";
    ctx.fillText(fmtSign(chg, 2) + "%", p.x, p.y - 4);
    ctx.fillStyle = "#ffffff";
    ctx.font = "700 " + Math.round(10.5 * clamp(p.scale, 0.85, 1.2)) + "px 'IBM Plex Mono',monospace";
    ctx.fillText(bm.price.replace(/\.(\d+)/, ""), p.x, p.y + 8);
    ctx.fillStyle = "rgba(226,232,240,0.78)";
    ctx.font = "600 10px 'Noto Sans SC',sans-serif";
    ctx.fillText(bm.name, p.x, p.y + r + 13);
    ctx.restore();
  }

  /* ---------------- Curved Dashed Trail ---------------- */
  function drawTrail(n, pNow, col, alpha) {
    if (!state.showTrails && n.id !== state.selectedId) return;
    var seed = hashStr(n.id);
    var wNow = nodeWorld(n);
    var dx = (seededRand(seed + 17) - 0.5) * 0.28 + (n.chg >= 0 ? -0.18 : 0.16);
    var dy = state.engine === "ma" ? -0.26 - seededRand(seed + 19) * 0.22 : (n.chg >= 0 ? -0.16 : 0.18);
    var wPrev = { x: wNow.x + dx, y: wNow.y + dy, z: wNow.z - (n.mom * 0.04) };
    var pPrev = project(wPrev.x, wPrev.y, wPrev.z);
    var ctrlX = (pNow.x + pPrev.x) * 0.5 + (seededRand(seed + 23) - 0.5) * 44;
    var ctrlY = (pNow.y + pPrev.y) * 0.5 + (state.engine === "ma" ? 28 : (seededRand(seed + 29) - 0.5) * 32);

    ctx.save();
    ctx.globalAlpha = alpha * (n.id === state.selectedId ? 0.72 : 0.34);
    ctx.strokeStyle = col.hex;
    ctx.lineWidth = n.id === state.selectedId ? 1.5 : 1.05;
    ctx.setLineDash([3, 4]);
    ctx.beginPath();
    ctx.moveTo(pPrev.x, pPrev.y);
    ctx.quadraticCurveTo(ctrlX, ctrlY, pNow.x, pNow.y);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = col.soft + "0.35)";
    ctx.beginPath(); ctx.arc(pPrev.x, pPrev.y, 2.2, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  /* ---------------- Particle Nebula Halo ---------------- */
  function drawNebula(n, p, r, col, alpha, time) {
    if (!state.showNebula || state.engine === "ma") return;
    var seed = hashStr(n.id);
    var count = n.kind === "group" ? 28 : (n.kind === "sector" ? 18 + (n.satellites * 2) : 6);
    ctx.save();
    ctx.globalAlpha = alpha * 0.85;
    for (var i = 0; i < count; i++) {
      var ang = seededRand(seed + i * 3.1) * Math.PI * 2 + time * 0.00018 * (i % 2 === 0 ? 1 : -1);
      var dist = r * (1.18 + Math.pow(seededRand(seed + i * 7.3), 1.2) * 1.45);
      var px = p.x + Math.cos(ang) * dist;
      var py = p.y + Math.sin(ang) * dist * (state.spaceBlend > 0.2 ? 0.86 : 1);
      var pr = 0.7 + seededRand(seed + i * 11.7) * 1.5;
      ctx.fillStyle = col.soft + (0.28 + seededRand(seed + i * 5.9) * 0.52).toFixed(2) + ")";
      ctx.beginPath(); ctx.arc(px, py, pr, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }

  /* ---------------- Connector Line & Selected Constellation ---------------- */
  function drawSelectedTrailArc(sp, col) {
    if (state.engine === "ma") return;
    var n = sp.node;
    var seed = hashStr(n.id);
    var wNow = sp.w;
    var spanFactor = state.trailSpan === 26 ? 1.55 : 0.95;
    var pts = [];
    var steps = 18;
    for (var i = steps; i >= 0; i--) {
      var t = i / steps; // 1 = oldest, 0 = now
      var ang = t * Math.PI * (0.95 + seededRand(seed + 101) * 0.65) + (n.chg >= 0 ? -0.4 : 2.3);
      var rad = t * 0.42 * spanFactor;
      var wx = wNow.x + Math.cos(ang) * rad * 1.35 - t * (n.chg >= 0 ? 0.38 : -0.32) * spanFactor;
      var wy = wNow.y + Math.sin(ang) * rad * 0.85 - t * (n.chg >= 0 ? 0.14 : -0.14) * spanFactor;
      var wz = wNow.z - t * 0.25 * spanFactor;
      pts.push(project(wx, wy, wz));
    }

    ctx.save();
    var grad = ctx.createLinearGradient(pts[0].x, pts[0].y, pts[pts.length - 1].x, pts[pts.length - 1].y);
    grad.addColorStop(0, col.soft + "0.06)");
    grad.addColorStop(0.5, col.soft + "0.48)");
    grad.addColorStop(1, col.soft + "0.95)");
    ctx.strokeStyle = grad;
    ctx.lineWidth = 2.4;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (var j = 1; j < pts.length - 1; j++) {
      var mx = (pts[j].x + pts[j + 1].x) * 0.5;
      var my = (pts[j].y + pts[j + 1].y) * 0.5;
      ctx.quadraticCurveTo(pts[j].x, pts[j].y, mx, my);
    }
    ctx.lineTo(pts[pts.length - 1].x, pts[pts.length - 1].y);
    ctx.stroke();

    // Anchor pill label at mid-point
    var mid = pts[Math.floor(pts.length * 0.48)];
    ctx.fillStyle = "rgba(8, 13, 24, 0.88)";
    ctx.strokeStyle = col.soft + "0.65)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(mid.x - 18, mid.y - 9, 36, 18, 9);
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = "#e2e8f0";
    ctx.font = "600 9.5px 'IBM Plex Mono','Noto Sans SC',sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(state.trailSpan + "周", mid.x, mid.y);
    ctx.restore();
  }

  function drawSelectedConstellation(selPoint, col) {
    if (state.engine === "ma" || selPoint.node.kind !== "sector") return;
    var stocks = (selPoint.node.raw && selPoint.node.raw.stocks) ? selPoint.node.raw.stocks.slice(0, 6) : [];
    if (!stocks.length) return;
    var seed = hashStr(selPoint.node.id);
    ctx.save();
    stocks.forEach(function (st, idx) {
      var ang = (idx / stocks.length) * Math.PI * 2 + (seed % 7) * 0.3;
      var dist = 78 + (idx % 2) * 34;
      var sx = selPoint.x + Math.cos(ang) * dist;
      var sy = selPoint.y + Math.sin(ang) * dist * 0.72;
      var scol = st.chg >= 0 ? "#ff4d6a" : "#1fd1a5";

      ctx.strokeStyle = "rgba(226,232,240,0.34)";
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 3]);
      ctx.beginPath(); ctx.moveTo(selPoint.x, selPoint.y); ctx.lineTo(sx, sy); ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = "rgba(8,14,26,0.90)";
      ctx.strokeStyle = scol;
      ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.arc(sx, sy, 13, 0, Math.PI * 2); ctx.fill(); ctx.stroke();

      ctx.fillStyle = "#f1f5f9";
      ctx.font = "600 9px 'Noto Sans SC',sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(st.name.slice(0, 4), sx, sy);
    });
    ctx.restore();
  }

  function drawSelectionConnector(selPoint, col) {
    drawSelectedTrailArc(selPoint, col);
    drawSelectedConstellation(selPoint, col);

    var drawer = document.getElementById("detailDrawer");
    if (!selPoint || drawer.classList.contains("hidden")) return;
    if (W <= 1024) return;
    var rect = drawer.getBoundingClientRect();
    var ax = rect.right;
    var ay = clamp(selPoint.y, rect.top + 30, rect.bottom - 30);

    ctx.save();
    ctx.strokeStyle = col.soft + "0.75)";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(selPoint.x - selPoint.r - 4, selPoint.y);
    ctx.stroke();

    ctx.fillStyle = col.hex;
    ctx.beginPath(); ctx.arc(ax, ay, 3, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  /* ---------------- Main Frame Loop ---------------- */
  function frame(time) {
    // Smooth transitions
    var targetBlend = state.space === "3d" ? 1 : 0;
    state.spaceBlend += (targetBlend - state.spaceBlend) * 0.14;
    state.zoom += (state.targetZoom - state.zoom) * 0.16;

    // Replay stepping
    if (state.replayActive && state.replayPlaying) {
      state.replayAccum += 16;
      if (state.replayAccum >= 620) {
        state.replayAccum = 0;
        state.replayFrame = (state.replayFrame + 1) % DATA.meta.times.length;
        document.getElementById("replaySlider").value = state.replayFrame;
        document.getElementById("replayTime").textContent = DATA.meta.times[state.replayFrame];
        currentNodes = buildNodes();
      }
    }

    ctx.save();
    ctx.scale(dpr, dpr);

    drawBackground(time);
    drawAxes();

    var hasFilter = !!(state.filter || state.watchOnly);
    var hasSel = !!state.selectedId;

    // Project and depth-sort
    screenPoints = currentNodes.map(function (n) {
      var w = nodeWorld(n);
      var p = project(w.x, w.y, w.z);
      var r = nodeRadius(n) * clamp(p.scale, 0.58, 1.55);
      var active = matchesFilter(n);
      var alpha = 1;
      if (hasSel) {
        alpha = (n.id === state.selectedId) ? 1 : (n.id === state.hoveredId ? 0.72 : 0.18);
      } else if (hasFilter) {
        alpha = active ? 1 : 0.14;
      }
      return { node: n, w: w, p: p, r: r, x: p.x, y: p.y, alpha: alpha, active: active };
    });

    screenPoints.sort(function (a, b) {
      if (a.node.id === state.selectedId) return 1;
      if (b.node.id === state.selectedId) return -1;
      return b.p.depth - a.p.depth;
    });

    // Bottom histogram in MA mode
    drawMaHistogram(currentNodes);

    // Draw trails & cinema-grade 3D ground-plane turnover pillars behind spheres
    var fastDots = state.level === "stock" && currentNodes.length > 600;
    if (!fastDots) {
      var maxTurn3d = 1;
      if (state.spaceBlend > 0.12) {
        for (var ti = 0; ti < currentNodes.length; ti++) {
          if (currentNodes[ti].turnover > maxTurn3d) maxTurn3d = currentNodes[ti].turnover;
        }
      }
      screenPoints.forEach(function (sp) {
        var col = nodeColor(sp.node);
        if (state.spaceBlend > 0.12) {
          var gPt = project(sp.w.x, 0, sp.w.z);
          var rx = clamp(sp.r * 0.44, 4.5, 11.5) * sp.p.scale;
          var ry = rx * 0.42;
          var barW = clamp(sp.r * 0.30, 3.2, 7.5) * sp.p.scale;
          var barH = clamp((sp.node.turnover / maxTurn3d) * 78 * sp.p.scale, 6, 86);
          ctx.save();
          ctx.globalAlpha = sp.alpha * state.spaceBlend;

          // Subtle dashed vertical tether connecting ground anchor to floating planet
          ctx.strokeStyle = col.soft + "0.34)";
          ctx.lineWidth = 1;
          ctx.setLineDash([2, 3]);
          ctx.beginPath(); ctx.moveTo(gPt.x, gPt.y); ctx.lineTo(sp.x, sp.y); ctx.stroke();
          ctx.setLineDash([]);

          // Ground-plane perspective ellipse ring (base shadow/anchor)
          ctx.strokeStyle = col.soft + "0.62)";
          ctx.lineWidth = 1.1;
          ctx.fillStyle = col.soft + "0.14)";
          ctx.beginPath(); ctx.ellipse(gPt.x, gPt.y, rx, ry, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();

          // Luminous translucent turnover pillar rising from the ground ellipse
          var pg = ctx.createLinearGradient(gPt.x, gPt.y, gPt.x, gPt.y - barH);
          pg.addColorStop(0, col.soft + "0.12)");
          pg.addColorStop(0.55, col.soft + "0.48)");
          pg.addColorStop(1, col.soft + "0.86)");
          ctx.fillStyle = pg;
          ctx.beginPath();
          ctx.roundRect(gPt.x - barW * 0.5, gPt.y - barH, barW, barH, [barW * 0.5, barW * 0.5, 2, 2]);
          ctx.fill();

          // Bright cap highlight + turnover value floating above bar
          ctx.fillStyle = col.soft + "0.95)";
          ctx.beginPath(); ctx.arc(gPt.x, gPt.y - barH + 1, barW * 0.45, 0, Math.PI * 2); ctx.fill();
          if (sp.alpha > 0.35 && (barH > 18 || sp.node.id === state.selectedId || sp.node.id === state.hoveredId)) {
            ctx.font = "500 9px 'IBM Plex Mono',monospace";
            ctx.textAlign = "center";
            ctx.fillStyle = "rgba(226,232,240,0.82)";
            ctx.fillText(Math.round(sp.node.turnover), gPt.x, gPt.y - barH - 4);
          }
          ctx.restore();
        }
        if (sp.alpha > 0.25) {
          drawTrail(sp.node, sp.p, col, sp.alpha);
        }
      });
    }

    // Benchmark center star (RS / IS)
    drawBenchmark(time);

    // Draw planets
    var selPoint = null;
    screenPoints.forEach(function (sp) {
      var n = sp.node;
      var col = nodeColor(n);
      var r = sp.r;
      var isSel = n.id === state.selectedId;
      var isHov = n.id === state.hoveredId;
      if (isSel) selPoint = sp;

      if (fastDots && !isSel && !isHov && !(hasFilter && sp.active)) {
        ctx.globalAlpha = sp.alpha * (hasFilter ? 0.14 : 0.72);
        ctx.fillStyle = col.hex;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, r, 0, Math.PI * 2);
        ctx.fill();
        return;
      }

      // Particle nebula halo (RS / IS)
      if (!fastDots && sp.alpha > 0.25) {
        drawNebula(n, sp.p, r, col, sp.alpha, time);
      }

      ctx.save();
      ctx.globalAlpha = sp.alpha;

      // Outer atmospheric neon glow (stronger halo in 3D for luminous glass orb look)
      var glowR = r * (isSel || isHov ? 2.75 : (state.spaceBlend > 0.2 ? 2.35 : 1.95));
      var glow = ctx.createRadialGradient(sp.x, sp.y, r * 0.22, sp.x, sp.y, glowR);
      glow.addColorStop(0, col.soft + (isSel ? "0.72)" : (state.spaceBlend > 0.2 ? "0.50)" : "0.38)")));
      glow.addColorStop(0.55, col.soft + "0.12)");
      glow.addColorStop(1, col.soft + "0)");
      ctx.fillStyle = glow;
      ctx.beginPath(); ctx.arc(sp.x, sp.y, glowR, 0, Math.PI * 2); ctx.fill();

      // Core dark-translucent glowing glass sphere (AssetMetra Galaxy look!)
      var body = ctx.createRadialGradient(sp.x - r * 0.30, sp.y - r * 0.30, 1, sp.x, sp.y, r);
      body.addColorStop(0, col.soft + "0.46)");
      body.addColorStop(0.62, "rgba(6, 12, 24, 0.56)");
      body.addColorStop(0.88, col.soft + "0.36)");
      body.addColorStop(1, col.soft + "0.72)");
      ctx.fillStyle = body;
      ctx.beginPath(); ctx.arc(sp.x, sp.y, r, 0, Math.PI * 2); ctx.fill();

      ctx.strokeStyle = isSel ? "#ffffff" : (col.hex);
      ctx.lineWidth = isSel ? 2.4 : (isHov ? 2.1 : 1.65);
      ctx.beginPath(); ctx.arc(sp.x, sp.y, r, 0, Math.PI * 2); ctx.stroke();

      // Golden pulsing ring for limit-up sectors/stocks
      if (n.hasLimitUp && sp.alpha > 0.3) {
        var gp = 1 + 0.08 * Math.sin(time * 0.003 + hashStr(n.id));
        ctx.strokeStyle = "rgba(245, 196, 81, 0.78)";
        ctx.lineWidth = 1.25;
        ctx.beginPath(); ctx.arc(sp.x, sp.y, r * 1.18 * gp, 0, Math.PI * 2); ctx.stroke();
      }

      // Tiny crown/flag icon above high/limit-up strong nodes
      if ((n.hasLimitUp || n.isHigh) && sp.alpha > 0.35 && r >= 12) {
        ctx.fillStyle = n.hasLimitUp ? "#f5c451" : "#ff6b81";
        ctx.font = "700 9px sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(n.hasLimitUp ? "★" : "▲", sp.x, sp.y - r - 4);
      }

      // Adaptive label display by visible stock count:
      // >60 stocks: hover/select/filter only (dense clean starfield)
      // 26-60 stocks: show labels on larger bubbles (r >= 15) + focus
      // <=25 stocks: auto-show all stock names
      var cnt = currentNodes.length || 1;
      var showLabel;
      if (state.showAllLabels || isSel || isHov || (hasFilter && sp.active)) {
        showLabel = true;
      } else if (state.level === "stock") {
        if (cnt > 80) showLabel = false;
        else if (cnt > 55) showLabel = r >= 15;
        else showLabel = true;
      } else {
        showLabel = r >= 13;
      }
      if (showLabel && sp.alpha > 0.22) {
        var fs = clamp(Math.round(r * 0.56), 9.5, 12.5);
        ctx.font = "600 " + fs + "px 'Noto Sans SC',sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.lineWidth = 3;
        ctx.strokeStyle = "rgba(5,8,15,0.82)";
        var label = n.name.length > 6 ? n.name.slice(0, 6) : n.name;
        if (r >= 17) {
          ctx.strokeText(label, sp.x, sp.y);
          ctx.fillStyle = "#ffffff";
          ctx.fillText(label, sp.x, sp.y);
        } else {
          ctx.strokeText(label, sp.x, sp.y);
          ctx.fillStyle = "#f1f5f9";
          ctx.fillText(label, sp.x, sp.y);
        }
      }

      ctx.restore();
    });

    // Connector line to floating left detail card
    if (selPoint) {
      drawSelectionConnector(selPoint, nodeColor(selPoint.node));
    }

    ctx.restore();
    requestAnimationFrame(frame);
  }

  /* ---------------- Hit Testing ---------------- */
  function hitTest(mx, my) {
    for (var i = screenPoints.length - 1; i >= 0; i--) {
      var sp = screenPoints[i];
      var dx = mx - sp.x, dy = my - sp.y;
      var hitR = Math.max(sp.r + 5, 14);
      if (dx * dx + dy * dy <= hitR * hitR) return sp.node;
    }
    return null;
  }

  /* ---------------- Hover Tooltip with MA Ladder ---------------- */
  var tooltip = document.getElementById("tooltip");

  function renderTooltip(n, mx, my) {
    var col = nodeColor(n);
    var isSimpleMa = state.maMode === "simple";
    var vals = isSimpleMa ? [n.price, n.ma5, n.ma10, n.ma20] : [n.price, n.ma5, n.ma10, n.ma20, n.ma60, n.ma240];
    var lo = Math.min.apply(null, vals);
    var hi = Math.max.apply(null, vals);
    var span = Math.max(0.01, hi - lo);
    var yMap = function (v) { return 8 + ((hi - v) / span) * 62; };

    var maLines = (isSimpleMa ? [
      { k: "MA5", v: n.ma5, c: "#f5c451" },
      { k: "MA10", v: n.ma10, c: "#a78bfa" },
      { k: "MA20", v: n.ma20, c: "#38bdf8" }
    ] : [
      { k: "MA5", v: n.ma5, c: "#f5c451" },
      { k: "MA10", v: n.ma10, c: "#fb923c" },
      { k: "MA20", v: n.ma20, c: "#38bdf8" },
      { k: "MA60", v: n.ma60, c: "#a78bfa" },
      { k: "年线", v: n.ma240, c: "#94a3b8" }
    ]).sort(function (a, b) { return b.v - a.v; });

    var svgLines = maLines.map(function (m) {
      var y = yMap(m.v);
      return '<line x1="6" y1="' + y.toFixed(1) + '" x2="112" y2="' + y.toFixed(1) + '" stroke="' + m.c + '" stroke-width="1" stroke-dasharray="2,2" opacity="0.8"/>' +
             '<text x="116" y="' + (y + 3).toFixed(1) + '" fill="' + m.c + '" font-size="9" font-family="IBM Plex Mono,monospace">' + m.k + ' ' + m.v.toFixed(1) + '</text>';
    }).join("");

    var py = yMap(n.price);
    var barW = clamp(50 + n.volDeltaPct * 0.7, 10, 100);
    var vSign = n.volDeltaPct >= 0 ? "+" : "";

    tooltip.innerHTML =
      '<div class="tt-title"><span>' + esc(n.name) + '</span><span class="tt-code">' + esc(n.code || n.groupName) + '</span></div>' +
      (state.engine !== "ma" ? '<div class="tt-quad-badge">已停留当前象限 <strong>' + n.quadrantDays + '</strong> 个交易日</div>' : '') +
      '<div class="tt-chg-row">' +
        '<span style="color:var(--text-dim);font-size:10.5px">' + esc(WIN_LABELS[state.win]) + '涨跌</span>' +
        '<span class="mono" style="font-size:14px;font-weight:700;color:' + col.hex + '">' + fmtSign(n.chg, 2) + '%</span>' +
      '</div>' +
      '<div class="tt-ma-ladder">' +
        '<div class="tt-ma-title"><span>均线梯子</span><span style="color:#7dd3fc">' + esc(isSimpleMa ? n.maLabelSimple : n.maLabel) + '</span></div>' +
        '<svg viewBox="0 0 190 78" width="100%" height="78">' +
          svgLines +
          '<line x1="58" y1="' + (py - 8).toFixed(1) + '" x2="58" y2="' + (py + 8).toFixed(1) + '" stroke="' + col.hex + '" stroke-width="1.4"/>' +
          '<rect x="52" y="' + (py - 4).toFixed(1) + '" width="12" height="8" rx="1.5" fill="' + col.hex + '"/>' +
          '<text x="6" y="' + (py + 3).toFixed(1) + '" fill="#fff" font-size="9" font-weight="600" font-family="IBM Plex Mono,monospace">' + n.price.toFixed(1) + '</text>' +
        '</svg>' +
      '</div>' +
      '<div class="tt-vol-compare">' +
        '<div class="tt-vol-head"><span>成交额较前日</span><span class="mono" style="color:' + (n.volDeltaPct >= 0 ? 'var(--up)' : 'var(--down)') + '">' + vSign + Math.round(n.volDeltaPct) + '%</span></div>' +
        '<div class="tt-vol-bar"><div class="tt-vol-fill" style="width:' + barW.toFixed(0) + '%;background:' + col.hex + '"></div></div>' +
        '<div class="tt-vol-foot"><span>今日 ' + Math.round(n.turnover) + '亿</span><span>前日 ' + Math.round(n.prevTurnover) + '亿</span></div>' +
      '</div>';

    tooltip.classList.remove("hidden");
    var tx = mx + 18, ty = my - 12;
    if (tx + 245 > W) tx = mx - 252;
    if (ty + 210 > H) ty = H - 220;
    tooltip.style.left = Math.max(8, tx) + "px";
    tooltip.style.top = Math.max(8, ty) + "px";
  }

  /* ---------------- Free Detail Card (Fund Flow + K-Line) ---------------- */
  var detailDrawer = document.getElementById("detailDrawer");
  var detailBody = document.getElementById("detailBody");
  var detailWatchBtn = document.getElementById("detailWatchBtn");

  function buildFlowChartSvg(n, periodKey) {
    var pk = periodKey || state.flowPeriod || "20d";
    var days = pk === "60d" ? 30 : (pk === "20d" ? 20 : (pk === "5d" ? 10 : 8));
    var scale = pk === "60d" ? 3.2 : (pk === "20d" ? 2.1 : (pk === "5d" ? 1.35 : 0.9));
    var seed = hashStr(n.id + "_" + pk);
    var tot = [0], inst = [0], hot = [0];
    var targetTot = n.flow * scale;
    for (var i = 1; i < days; i++) {
      var drift = targetTot / days;
      var iStep = drift * 0.72 + (seededRand(seed + i * 3) - 0.48) * Math.abs(n.flow) * 0.36;
      var hStep = drift * 0.28 + (seededRand(seed + i * 7) - 0.50) * Math.abs(n.flow) * 0.42;
      inst.push(inst[i - 1] + iStep);
      hot.push(hot[i - 1] + hStep);
      tot.push(inst[i] + hot[i]);
    }
    var all = tot.concat(inst, hot);
    var lo = Math.min.apply(null, all), hi = Math.max.apply(null, all);
    var span = Math.max(1, hi - lo);
    var Wc = 264, Hc = 86;
    function path(arr) {
      return arr.map(function (v, idx) {
        var x = (idx / (days - 1)) * Wc;
        var y = 6 + ((hi - v) / span) * (Hc - 12);
        return (idx === 0 ? "M" : "L") + x.toFixed(1) + "," + y.toFixed(1);
      }).join(" ");
    }
    var zeroY = 6 + ((hi - 0) / span) * (Hc - 12);
    var totCol = tot[days - 1] >= 0 ? "#ff4d6a" : "#1fd1a5";
    var fillPath = path(tot) + " L" + Wc + "," + zeroY.toFixed(1) + " L0," + zeroY.toFixed(1) + " Z";

    return '<svg viewBox="0 0 ' + Wc + ' ' + Hc + '" width="100%" height="90">' +
      '<line x1="0" y1="' + zeroY.toFixed(1) + '" x2="' + Wc + '" y2="' + zeroY.toFixed(1) + '" stroke="rgba(148,163,184,0.28)" stroke-dasharray="3,3"/>' +
      '<path d="' + fillPath + '" fill="' + totCol + '" opacity="0.16"/>' +
      '<path d="' + path(inst) + '" fill="none" stroke="#f5c451" stroke-width="1.3" opacity="0.85"/>' +
      '<path d="' + path(hot) + '" fill="none" stroke="#38bdf8" stroke-width="1.3" opacity="0.85"/>' +
      '<path d="' + path(tot) + '" fill="none" stroke="' + totCol + '" stroke-width="2"/>' +
    '</svg>' +
    '<div class="chart-legend">' +
      '<span><i style="background:' + totCol + '"></i>合计 ' + fmtSign(tot[days - 1], 1) + '亿</span>' +
      '<span><i style="background:#f5c451"></i>机构 ' + fmtSign(inst[days - 1], 1) + '亿</span>' +
      '<span><i style="background:#38bdf8"></i>游资 ' + fmtSign(hot[days - 1], 1) + '亿</span>' +
    '</div>';
  }

  function buildKlineSvg(n) {
    var seed = hashStr(n.id);
    var count = 20;
    var closes = [], candles = [];
    var p = n.price * (1 - clamp(n.chg / 100 * 1.8, -0.15, 0.15));
    for (var i = 0; i < count; i++) {
      var o = p;
      var delta = (seededRand(seed + i * 13) - 0.48 + (n.chg >= 0 ? 0.06 : -0.05)) * n.price * 0.036;
      var c = i === count - 1 ? n.price : o + delta;
      var hi = Math.max(o, c) + seededRand(seed + i * 17) * n.price * 0.015;
      var lo = Math.min(o, c) - seededRand(seed + i * 19) * n.price * 0.015;
      candles.push({ o: o, c: c, h: hi, l: lo });
      closes.push(c);
      p = c;
    }
    var hiAll = Math.max.apply(null, candles.map(function (c) { return c.h; }));
    var loAll = Math.min.apply(null, candles.map(function (c) { return c.l; }));
    var span = Math.max(0.1, hiAll - loAll);
    var Wc = 264, Hc = 92;
    var ym = function (v) { return 6 + ((hiAll - v) / span) * (Hc - 12); };
    var step = Wc / count;

    var bars = candles.map(function (c, i) {
      var x = i * step + step * 0.5;
      var col = c.c >= c.o ? "#ff4d6a" : "#1fd1a5";
      var top = ym(Math.max(c.o, c.c)), bot = ym(Math.min(c.o, c.c));
      return '<line x1="' + x.toFixed(1) + '" y1="' + ym(c.h).toFixed(1) + '" x2="' + x.toFixed(1) + '" y2="' + ym(c.l).toFixed(1) + '" stroke="' + col + '" stroke-width="1"/>' +
             '<rect x="' + (x - step * 0.28).toFixed(1) + '" y="' + top.toFixed(1) + '" width="' + (step * 0.56).toFixed(1) + '" height="' + Math.max(1.5, bot - top).toFixed(1) + '" fill="' + col + '"/>';
    }).join("");

    var ma5Pts = [];
    for (var j = 4; j < count; j++) {
      var sum = 0; for (var k = j - 4; k <= j; k++) sum += closes[k];
      ma5Pts.push((j * step + step * 0.5).toFixed(1) + "," + ym(sum / 5).toFixed(1));
    }

    return '<svg viewBox="0 0 ' + Wc + ' ' + Hc + '" width="100%" height="94">' +
      bars +
      '<polyline fill="none" stroke="#f5c451" stroke-width="1.2" points="' + ma5Pts.join(" ") + '"/>' +
    '</svg>' +
    '<div class="chart-legend">' +
      '<span><i style="background:#f5c451"></i>MA5 ' + n.ma5.toFixed(1) + '</span>' +
      '<span><i style="background:#38bdf8"></i>MA20 ' + n.ma20.toFixed(1) + '</span>' +
      '<span>位置：' + esc(n.maLabel) + '</span>' +
    '</div>';
  }

  function renderConstituentTable(stocks, parentSec, currentCode) {
    if (!stocks || !stocks.length) return "";
    return '<div class="section-label"><span>成分股明细</span><span>' + stocks.length + ' 只</span></div>' +
      '<table class="dt-table"><thead><tr><th>名称</th><th>强弱</th><th>动能</th><th>20日资金</th><th>状态</th></tr></thead><tbody>' +
      stocks.map(function (st) {
        var stRs = parentSec.rs + (st.chg - parentSec.chg) * 0.9;
        var stMom = parentSec.mom + (st.chg - parentSec.chg) * 0.32;
        var stFlow = st.chg * st.turnover * 0.14;
        var tagCls = st.board > 0 ? "new" : (stRs >= 101 ? "keep" : "weak");
        var tagTxt = st.board > 0 ? (st.board + "板") : (stRs >= 101 ? "持续" : "观察");
        var isCur = currentCode && st.code === currentCode;
        return '<tr class="' + (isCur ? "is-current" : "") + '" data-stcode="' + esc(st.code) + '">' +
          '<td>' + esc(st.name) + ' <span style="color:var(--text-mute);font-size:9px;font-family:var(--font-mono)">' + esc(st.code) + '</span></td>' +
          '<td class="' + (stRs >= 100 ? "up" : "down") + '">' + stRs.toFixed(1) + '</td>' +
          '<td class="' + (stMom >= 0 ? "up" : "down") + '">' + fmtSign(stMom, 1) + '</td>' +
          '<td class="' + (stFlow >= 0 ? "up" : "down") + '">' + fmtSign(stFlow, 1) + '</td>' +
          '<td><span class="dt-status-tag ' + tagCls + '">' + tagTxt + '</span></td>' +
        '</tr>';
      }).join("") +
      '</tbody></table>';
  }

  function renderDetail(n) {
    document.getElementById("detailKicker").textContent = (n.code ? (n.code + " · ") : "") + n.groupName + " · 成交 " + Math.round(n.turnover) + " 亿";
    document.getElementById("detailTitle").textContent = n.name;
    var watched = isWatched(n.id);
    detailWatchBtn.textContent = watched ? "★" : "☆";
    detailWatchBtn.classList.toggle("watched", watched);

    var catHtml = n.catalyst
      ? '<div class="cat-box"><strong>外围催化：</strong>' + esc(n.catalyst) + '</div>'
      : '';

    var periodHtml = '<div class="dt-period-row">' +
      ["60d", "20d", "5d", "1d"].map(function (p) {
        return '<button class="dt-pbtn ' + (state.flowPeriod === p ? "active" : "") + '" data-fp="' + p + '">' + p.replace("d", "日") + '</button>';
      }).join("") +
    '</div>';

    var parentCardHtml = "";
    var tableHtml = "";
    if (n.kind === "sector" && n.raw && n.raw.stocks) {
      tableHtml = renderConstituentTable(n.raw.stocks, n.raw, null);
    } else if (n.kind === "stock" && n.raw && n.raw.sector) {
      var pSec = n.raw.sector;
      var pFlow = pSec.flow * (state.flowPeriod === "60d" ? 3.2 : (state.flowPeriod === "20d" ? 2.1 : (state.flowPeriod === "5d" ? 1.35 : 1)));
      parentCardHtml = '<div class="dt-parent-card">' +
        '<div class="dt-parent-head"><span class="nm">所属板块 · ' + esc(pSec.name) + '</span>' +
        '<span class="val ' + (pFlow >= 0 ? "up" : "down") + '">' + fmtSign(pFlow, 1) + ' 亿</span></div>' +
        buildFlowChartSvg({ id: pSec.id, flow: pSec.flow }, state.flowPeriod) +
      '</div>';
      tableHtml = renderConstituentTable(pSec.stocks, pSec, n.code);
    }

    detailBody.innerHTML =
      parentCardHtml +
      '<div class="dt-submetrics">' +
        '<div class="dt-chip"><div class="k">今日涨跌</div><div class="v ' + (n.chg >= 0 ? 'up' : 'down') + '">' + fmtSign(n.chg, 2) + '%</div></div>' +
        '<div class="dt-chip"><div class="k">年线强弱</div><div class="v">' + n.yearRatio.toFixed(1) + '</div></div>' +
        '<div class="dt-chip"><div class="k">月线强弱</div><div class="v">' + n.monthRatio.toFixed(1) + '</div></div>' +
      '</div>' +
      periodHtml +
      '<div class="dt-tabs">' +
        '<button class="dt-tab ' + (state.detailTab === "flow" ? "active" : "") + '" data-dtab="flow">资金流向</button>' +
        '<button class="dt-tab ' + (state.detailTab === "kline" ? "active" : "") + '" data-dtab="kline">K 线走势</button>' +
      '</div>' +
      '<div class="chart-card">' + (state.detailTab === "flow" ? buildFlowChartSvg(n, state.flowPeriod) : buildKlineSvg(n)) + '</div>' +
      catHtml + tableHtml;

    detailBody.querySelectorAll(".dt-tab").forEach(function (btn) {
      btn.addEventListener("click", function () {
        state.detailTab = btn.dataset.dtab;
        renderDetail(n);
      });
    });
    detailBody.querySelectorAll(".dt-pbtn").forEach(function (btn) {
      btn.addEventListener("click", function () {
        state.flowPeriod = btn.dataset.fp;
        renderDetail(n);
      });
    });
    detailBody.querySelectorAll("tr[data-stcode]").forEach(function (tr) {
      tr.addEventListener("click", function () {
        var code = tr.dataset.stcode;
        state.level = "stock";
        document.querySelectorAll('[data-level]').forEach(function (b) { b.classList.toggle("active", b.dataset.level === "stock"); });
        refreshAll();
        var target = currentNodes.find(function (x) { return x.id === "st_" + code; });
        if (target) openDetail(target);
      });
    });
  }

  function openDetail(n) {
    state.selectedId = n.id;
    renderDetail(n);
    detailDrawer.classList.remove("hidden");
    updateHint();
  }
  function closeDetail() {
    state.selectedId = null;
    detailDrawer.classList.add("hidden");
    updateHint();
  }

  document.getElementById("detailCloseBtn").addEventListener("click", closeDetail);
  detailWatchBtn.addEventListener("click", function () {
    if (!state.selectedId) return;
    toggleWatch(state.selectedId);
    var n = currentNodes.find(function (x) { return x.id === state.selectedId; });
    if (n) renderDetail(n);
  });

  /* ---------------- Left Expandable Top 20 Ranking Panel ---------------- */
  var rankPanel = document.getElementById("rankPanel");
  var subTabs = document.getElementById("subTabs");
  var rankList = document.getElementById("rankList");
  var SUB_OPTS = {
    change: [["all", "全部"], ["up", "上涨"], ["down", "下跌"], ["high", "创高"], ["low", "创低"]],
    turnover: [["all", "成交额"], ["surge", "放量"], ["boom", "爆量"], ["shrink", "缩量"]],
    flow: [["all", "全部"], ["in", "净流入"], ["out", "净流出"]]
  };

  function renderRankPanel() {
    var opts = SUB_OPTS[state.dim] || SUB_OPTS.change;
    subTabs.innerHTML = opts.map(function (o) {
      return '<button class="sub-tab ' + (state.subFilter === o[0] ? "active" : "") + '" data-sf="' + o[0] + '">' + o[1] + '</button>';
    }).join("");
    subTabs.querySelectorAll(".sub-tab").forEach(function (btn) {
      btn.addEventListener("click", function () {
        state.subFilter = btn.dataset.sf;
        renderRankPanel();
      });
    });

    document.getElementById("rankMetricLabel").textContent =
      state.dim === "turnover" ? "成交额" : (state.dim === "flow" ? "主力净流" : "涨跌幅");

    var list = currentNodes.filter(matchesSubFilter).slice();
    if (state.dim === "turnover") list.sort(function (a, b) { return b.turnover - a.turnover; });
    else if (state.dim === "flow") list.sort(function (a, b) { return b.flow - a.flow; });
    else list.sort(function (a, b) { return b.chg - a.chg; });
    list = list.slice(0, 20);

    var maxAbs = 1;
    list.forEach(function (x) {
      var v = state.dim === "turnover" ? x.turnover : (state.dim === "flow" ? Math.abs(x.flow) : Math.abs(x.chg));
      if (v > maxAbs) maxAbs = v;
    });

    rankList.innerHTML = list.map(function (n, idx) {
      var raw = state.dim === "turnover" ? n.turnover : (state.dim === "flow" ? n.flow : n.chg);
      var str = state.dim === "turnover" ? (Math.round(raw) + "亿") : (state.dim === "flow" ? (fmtSign(raw, 1) + "亿") : (fmtSign(raw, 2) + "%"));
      var pos = state.dim === "turnover" ? n.chg >= 0 : raw >= 0;
      var pct = Math.min(100, (Math.abs(raw) / maxAbs) * 100);
      return '<div class="rank-row ' + (n.id === state.selectedId ? "selected" : "") + '" data-id="' + n.id + '">' +
        '<span class="rank-idx">' + (idx + 1) + '</span>' +
        '<span class="rank-name">' + esc(n.name) + '</span>' +
        '<span class="rank-val ' + (pos ? "up" : "down") + '">' + str + '</span>' +
        '<div class="rank-bar-bg"><div class="rank-bar-fill" style="width:' + pct.toFixed(0) + '%;background:' + (pos ? "var(--up)" : "var(--down)") + '"></div></div>' +
      '</div>';
    }).join("");

    rankList.querySelectorAll(".rank-row").forEach(function (el) {
      el.addEventListener("click", function () {
        var n = currentNodes.find(function (x) { return x.id === el.dataset.id; });
        if (n) openDetail(n);
      });
    });
  }

  /* ---------------- Right Filter Results Drawer ---------------- */
  var filterDrawer = document.getElementById("filterDrawer");
  var FILTER_NAMES = { mainline: "强势主线", pullback: "强势拉回", limitup: "涨停聚集", catalyst: "外围催化" };

  function renderFilterDrawer() {
    if (!state.filter) {
      filterDrawer.classList.add("hidden");
      return;
    }
    var rows = currentNodes.filter(matchesFilter).slice();
    var k = state.fSortBy;
    rows.sort(function (a, b) { return (b[k] || 0) - (a[k] || 0); });
    document.getElementById("fdTitle").textContent = FILTER_NAMES[state.filter] + " · " + rows.length + " 项";
    document.getElementById("fdBody").innerHTML = rows.map(function (n) {
      var col = nodeColor(n);
      return '<div class="fd-row" data-id="' + n.id + '">' +
        '<div class="nm"><span class="dot" style="background:' + col.hex + '"></span><span>' + esc(n.name) + '</span></div>' +
        '<span class="num ' + (n.rs >= 100 ? "up" : "down") + '">' + n.rs.toFixed(1) + '</span>' +
        '<span class="num ' + (n.mom >= 0 ? "up" : "down") + '">' + fmtSign(n.mom, 1) + '</span>' +
        '<span class="num">' + Math.round(n.turnover) + '</span>' +
        '<span class="num" style="color:var(--text-dim)">' + Math.round(n.prevTurnover) + '</span>' +
      '</div>';
    }).join("");
    filterDrawer.querySelectorAll(".fd-row").forEach(function (el) {
      el.addEventListener("click", function () {
        var n = currentNodes.find(function (x) { return x.id === el.dataset.id; });
        if (n) openDetail(n);
      });
    });
    filterDrawer.classList.remove("hidden");
  }

  /* ---------------- Full List Drawer ---------------- */
  var listDrawer = document.getElementById("listDrawer");
  function renderList() {
    var rows = currentNodes.slice();
    var k = state.sortBy;
    rows.sort(function (a, b) { return (b[k] || 0) - (a[k] || 0); });
    document.getElementById("listBody").innerHTML = rows.map(function (n) {
      return '<div class="list-row" data-id="' + n.id + '">' +
        '<div><div style="font-size:13px;font-weight:600">' + esc(n.name) + '</div>' +
        '<div style="font-size:10.5px;color:var(--text-dim)">' + esc(n.groupName) + ' · ' + esc(n.maLabel) + '</div></div>' +
        '<div class="mono" style="text-align:right"><div class="' + (n.chg >= 0 ? "up" : "down") + '" style="font-size:13px;font-weight:600">' + fmtSign(n.chg, 2) + '%</div>' +
        '<div style="font-size:10px;color:var(--text-dim)">' + Math.round(n.turnover) + '亿</div></div>' +
      '</div>';
    }).join("");
    listDrawer.querySelectorAll(".list-row").forEach(function (el) {
      el.addEventListener("click", function () {
        var n = currentNodes.find(function (x) { return x.id === el.dataset.id; });
        if (n) openDetail(n);
      });
    });
  }

  /* ---------------- UI Helpers ---------------- */
  function updateWatchUI() {
    document.getElementById("watchCount").textContent = state.watchlist.length;
  }
  function updateHint() {
    var hint = document.getElementById("hintText");
    if (state.engine === "ma") {
      hint.textContent = state.maMode === "simple"
        ? "60 日线为 0 轴，左右对称 5 / 10 / 20（右 = 站上越多，左 = 跌破越多）· 上下严格按成交额排序"
        : "均线扩展版（5/20/60/120/240）：白线为 240 日年线 · 上下严格按成交额排序 · 底部同步成交额柱图";
    } else if (state.space === "3d") {
      hint.textContent = "拖拽旋转 3D 视角 · 滚轮缩放 · 球高 = 涨跌，竖柱 = 成交额 · 双击复位";
    } else {
      hint.textContent = "拖拽平移 · 滚轮缩放 · 悬停看均线梯子 · 点击看资金流与 K 线 · 双击复位";
    }
    document.getElementById("maModeGroup").classList.toggle("hidden", state.engine !== "ma");
    document.getElementById("countGroup").classList.toggle("hidden", state.engine !== "ma");
    document.getElementById("rsWinGroup").classList.toggle("hidden", state.engine === "ma");
    document.getElementById("spanGroup").classList.toggle("hidden", state.engine === "ma" || !state.selectedId);
    document.getElementById("bottomLegend").classList.toggle("hidden", state.engine === "ma");
    var facetBar = document.getElementById("stockFacetBar");
    if (facetBar) facetBar.classList.toggle("hidden", state.level !== "stock");
    var metaEl = document.getElementById("topMetaLine");
    if (metaEl) {
      var engTxt = state.engine === "ma"
        ? (state.maMode === "simple" ? "MA 精简 (60轴 · 5/10/20)" : "MA 扩展 (5/20/60/120/240)")
        : (state.engine === "is" ? "IS 资金共振" : ("RS 强弱 · " + (state.rsWin === "year" ? "年线" : "月线")));
      var totRaw = state.level === "sector" ? DATA.sectors.length : (state.level === "group" ? DATA.groups.length : ((Array.isArray(DATA.stocks) && DATA.stocks.length > 0) ? DATA.stocks.length : DATA.sectors.reduce(function (a, s) { return a + s.stocks.length; }, 0)));
      var tag = (DATA.meta && DATA.meta.isLive) ? DATA.meta.asOf : "演示快照";
      metaEl.textContent = tag + " · " + engTxt + " · " + WIN_LABELS[state.win] + " · 显示 " + currentNodes.length + " / " + totRaw + " 档";
    }
  }
  function refreshAll() {
    currentNodes = buildNodes();
    if (state.rankOpen) renderRankPanel();
    renderFilterDrawer();
    if (!listDrawer.classList.contains("hidden")) renderList();
    updateHint();
  }

  /* ---------------- Event Bindings ---------------- */
  // Left dim buttons (click toggles rank drawer!)
  document.querySelectorAll(".dim-btn[data-dim]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var d = btn.dataset.dim;
      if (state.dim === d && state.rankOpen) {
        state.rankOpen = false;
      } else {
        state.dim = d;
        state.subFilter = "all";
        state.rankOpen = true;
      }
      document.querySelectorAll(".dim-btn[data-dim]").forEach(function (b) { b.classList.toggle("active", b.dataset.dim === state.dim); });
      rankPanel.classList.toggle("hidden", !state.rankOpen);
      if (state.rankOpen) renderRankPanel();
    });
  });
  document.getElementById("btnToggleRank").addEventListener("click", function () {
    state.rankOpen = !state.rankOpen;
    rankPanel.classList.toggle("hidden", !state.rankOpen);
    if (state.rankOpen) renderRankPanel();
  });
  document.getElementById("trailToggle").addEventListener("click", function () {
    state.showTrails = !state.showTrails;
    this.dataset.active = String(state.showTrails);
  });

  // Window slider
  var winSlider = document.getElementById("winSlider");
  function setWin(w) {
    state.win = w;
    winSlider.value = WINS.indexOf(w);
    document.querySelectorAll("#winLabels button").forEach(function (b) { b.classList.toggle("active", b.dataset.win === w); });
    refreshAll();
  }
  winSlider.addEventListener("input", function () { setWin(WINS[Number(this.value)]); });
  document.querySelectorAll("#winLabels button").forEach(function (b) {
    b.addEventListener("click", function () { setWin(b.dataset.win); });
  });

  // Top-center icons
  document.getElementById("btnToggleLinks").addEventListener("click", function () {
    state.showNebula = !state.showNebula;
    this.classList.toggle("active", state.showNebula);
  });
  document.getElementById("btnToggleLabels").addEventListener("click", function () {
    state.showAllLabels = !state.showAllLabels;
    this.classList.toggle("active", state.showAllLabels);
  });

  // Three Engines (RS / IS / MA)
  document.querySelectorAll(".engine-group .pill-btn").forEach(function (btn) {
    btn.addEventListener("click", function () {
      state.engine = btn.dataset.engine;
      document.querySelectorAll(".engine-group .pill-btn").forEach(function (b) { b.classList.toggle("active", b === btn); });
      state.panX = 0; state.panY = 0; state.targetZoom = 1;
      refreshAll();
    });
  });

  // Levels (sector / group / stock)
  document.querySelectorAll('[data-level]').forEach(function (btn) {
    btn.addEventListener("click", function () {
      state.level = btn.dataset.level;
      document.querySelectorAll('[data-level]').forEach(function (b) { b.classList.toggle("active", b === btn); });
      closeDetail();
      refreshAll();
    });
  });

  // MA mode toggle (精简 5/10/20 vs 扩展全均线)
  document.querySelectorAll('[data-mamode]').forEach(function (btn) {
    btn.addEventListener("click", function () {
      state.maMode = btn.dataset.mamode;
      document.querySelectorAll('[data-mamode]').forEach(function (b) { b.classList.toggle("active", b === btn); });
      refreshAll();
    });
  });

  // Zero-input click-pill facet filters (个股视图：市场 / 市值 / 股价 / 隐藏ST)
  document.querySelectorAll('#stockFacetBar .facet-group').forEach(function (grp) {
    var key = grp.dataset.facet;
    grp.querySelectorAll('.facet-pill').forEach(function (btn) {
      btn.addEventListener("click", function () {
        state[key] = btn.dataset.val;
        grp.querySelectorAll('.facet-pill').forEach(function (b) { b.classList.toggle("active", b === btn); });
        refreshAll();
      });
    });
  });
  var btnHideST = document.getElementById("btnHideST");
  if (btnHideST) {
    btnHideST.addEventListener("click", function () {
      state.showST = !state.showST;
      btnHideST.classList.toggle("active", !state.showST);
      btnHideST.textContent = state.showST ? "显示ST" : "隐藏ST";
      refreshAll();
    });
  }

  // Count limit (MA view)
  document.querySelectorAll('[data-limit]').forEach(function (btn) {
    btn.addEventListener("click", function () {
      state.countLimit = Number(btn.dataset.limit);
      document.querySelectorAll('[data-limit]').forEach(function (b) { b.classList.toggle("active", b === btn); });
      refreshAll();
    });
  });

  // RS window (年 / 月) & Trail span (10周 / 26周)
  document.querySelectorAll('[data-rswin]').forEach(function (btn) {
    btn.addEventListener("click", function () {
      state.rsWin = btn.dataset.rswin;
      document.querySelectorAll('[data-rswin]').forEach(function (b) { b.classList.toggle("active", b === btn); });
      setWin(state.rsWin === "year" ? "240d" : "20d");
    });
  });
  document.querySelectorAll('[data-span]').forEach(function (btn) {
    btn.addEventListener("click", function () {
      state.trailSpan = Number(btn.dataset.span);
      document.querySelectorAll('[data-span]').forEach(function (b) { b.classList.toggle("active", b === btn); });
    });
  });

  // 2D / 3D toggle
  document.querySelectorAll(".view-mode-group .pill-btn").forEach(function (btn) {
    btn.addEventListener("click", function () {
      state.space = btn.dataset.space;
      document.querySelectorAll(".view-mode-group .pill-btn").forEach(function (b) { b.classList.toggle("active", b === btn); });
      updateHint();
    });
  });

  // Watchlist filter
  document.getElementById("btnWatchOnly").addEventListener("click", function () {
    state.watchOnly = !state.watchOnly;
    this.classList.toggle("active", state.watchOnly);
  });

  // Right rail filters
  document.querySelectorAll(".rail-btn[data-filter]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var f = btn.dataset.filter;
      state.filter = (state.filter === f) ? null : f;
      document.querySelectorAll(".rail-btn[data-filter]").forEach(function (b) { b.classList.toggle("active", b.dataset.filter === state.filter); });
      renderFilterDrawer();
    });
  });
  document.getElementById("btnClearFilter").addEventListener("click", function () {
    state.filter = null;
    document.querySelectorAll(".rail-btn[data-filter]").forEach(function (b) { b.classList.remove("active"); });
    renderFilterDrawer();
  });
  document.querySelectorAll(".fd-sort").forEach(function (btn) {
    btn.addEventListener("click", function () {
      state.fSortBy = btn.dataset.fsort;
      document.querySelectorAll(".fd-sort").forEach(function (b) { b.classList.toggle("active", b === btn); });
      renderFilterDrawer();
    });
  });

  // Full list drawer
  document.getElementById("btnOpenList").addEventListener("click", function () {
    listDrawer.classList.remove("hidden");
    renderList();
  });
  document.getElementById("listCloseBtn").addEventListener("click", function () { listDrawer.classList.add("hidden"); });
  document.querySelectorAll(".sort-btn").forEach(function (btn) {
    btn.addEventListener("click", function () {
      state.sortBy = btn.dataset.sort;
      document.querySelectorAll(".sort-btn").forEach(function (b) { b.classList.toggle("active", b === btn); });
      renderList();
    });
  });

  // Replay
  var replayBar = document.getElementById("replayBar");
  var hintText = document.getElementById("hintText");
  document.getElementById("btnReplay").addEventListener("click", function () {
    state.replayActive = true;
    state.replayPlaying = true;
    state.replayFrame = 0;
    replayBar.classList.remove("hidden");
    hintText.classList.add("hidden");
    document.getElementById("replayPlayBtn").textContent = "❚❚";
    currentNodes = buildNodes();
  });
  document.getElementById("replayPlayBtn").addEventListener("click", function () {
    state.replayPlaying = !state.replayPlaying;
    this.textContent = state.replayPlaying ? "❚❚" : "▶";
  });
  document.getElementById("replaySlider").addEventListener("input", function () {
    state.replayPlaying = false;
    state.replayFrame = Number(this.value);
    document.getElementById("replayPlayBtn").textContent = "▶";
    document.getElementById("replayTime").textContent = DATA.meta.times[state.replayFrame];
    currentNodes = buildNodes();
  });
  document.getElementById("replayCloseBtn").addEventListener("click", function () {
    state.replayActive = false; state.replayPlaying = false; state.replayFrame = 11;
    replayBar.classList.add("hidden"); hintText.classList.remove("hidden");
    currentNodes = buildNodes();
  });

  // Reset camera
  document.getElementById("btnResetCam").addEventListener("click", function () {
    state.panX = 0; state.panY = 0; state.targetZoom = 1; state.yaw = -0.46; state.pitch = 0.42;
  });

  // Pointer interactions
  canvas.addEventListener("pointerdown", function (e) {
    state.dragging = true; state.dragMoved = false;
    state.lastX = e.clientX; state.lastY = e.clientY;
    canvas.classList.add("grabbing");
  });
  window.addEventListener("pointermove", function (e) {
    state.pointerX = e.clientX; state.pointerY = e.clientY;
    if (state.dragging) {
      var dx = e.clientX - state.lastX, dy = e.clientY - state.lastY;
      if (Math.abs(dx) + Math.abs(dy) > 3) state.dragMoved = true;
      if (state.space === "3d") {
        state.yaw += dx * 0.0065;
        state.pitch = clamp(state.pitch + dy * 0.0055, -0.35, 1.15);
      } else {
        state.panX += dx; state.panY += dy;
      }
      state.lastX = e.clientX; state.lastY = e.clientY;
      tooltip.classList.add("hidden");
      return;
    }
    if (e.target !== canvas) { tooltip.classList.add("hidden"); return; }
    var hit = hitTest(e.clientX, e.clientY);
    state.hoveredId = hit ? hit.id : null;
    canvas.classList.toggle("hovering", !!hit);
    if (hit) renderTooltip(hit, e.clientX, e.clientY);
    else tooltip.classList.add("hidden");
  });
  window.addEventListener("pointerup", function (e) {
    if (!state.dragging) return;
    state.dragging = false;
    canvas.classList.remove("grabbing");
    if (!state.dragMoved && e.target === canvas) {
      var hit = hitTest(e.clientX, e.clientY);
      if (hit) openDetail(hit);
      else closeDetail();
    }
  });
  canvas.addEventListener("dblclick", function () {
    state.panX = 0; state.panY = 0; state.targetZoom = 1; state.yaw = -0.46; state.pitch = 0.42;
  });
  canvas.addEventListener("wheel", function (e) {
    e.preventDefault();
    var factor = e.deltaY < 0 ? 1.12 : 0.89;
    state.targetZoom = clamp(state.targetZoom * factor, 0.55, 2.6);
  }, { passive: false });

  // Search
  var searchOverlay = document.getElementById("searchOverlay");
  var searchInput = document.getElementById("searchInput");
  var searchResults = document.getElementById("searchResults");
  function openSearch() {
    searchOverlay.classList.remove("hidden");
    searchInput.value = "";
    renderSearch("");
    setTimeout(function () { searchInput.focus(); }, 20);
  }
  function closeSearch() { searchOverlay.classList.add("hidden"); }
  function renderSearch(q) {
    q = (q || "").trim().toLowerCase();
    var hits = [];
    DATA.sectors.forEach(function (sec) {
      if (!q || sec.name.toLowerCase().indexOf(q) >= 0) {
        hits.push({ level: "sector", id: sec.id, label: sec.name, sub: "板块 · " + groupName(sec.group), chg: sec.chg });
      }
      sec.stocks.forEach(function (st) {
        if (q && (st.name.toLowerCase().indexOf(q) >= 0 || st.code.indexOf(q) >= 0)) {
          hits.push({ level: "stock", id: "st_" + st.code, label: st.name, sub: st.code + " · " + sec.name, chg: st.chg });
        }
      });
    });
    searchResults.innerHTML = hits.slice(0, 18).map(function (h) {
      return '<div class="sr-item" data-level="' + h.level + '" data-id="' + h.id + '">' +
        '<div><span>' + esc(h.label) + '</span><span class="sr-sub">' + esc(h.sub) + '</span></div>' +
        '<span class="mono ' + (h.chg >= 0 ? "up" : "down") + '">' + fmtSign(h.chg, 2) + '%</span></div>';
    }).join("");
    searchResults.querySelectorAll(".sr-item").forEach(function (el) {
      el.addEventListener("click", function () {
        state.level = el.dataset.level;
        document.querySelectorAll('[data-level]').forEach(function (b) { b.classList.toggle("active", b.dataset.level === state.level); });
        closeSearch();
        refreshAll();
        var target = currentNodes.find(function (x) { return x.id === el.dataset.id; });
        if (target) openDetail(target);
      });
    });
  }
  document.getElementById("btnSearchOpen").addEventListener("click", openSearch);
  searchInput.addEventListener("input", function () { renderSearch(this.value); });
  searchOverlay.addEventListener("click", function (e) { if (e.target === searchOverlay) closeSearch(); });
  window.addEventListener("keydown", function (e) {
    if (e.key === "/" && document.activeElement !== searchInput) { e.preventDefault(); openSearch(); }
    else if (e.key === "Escape") { closeSearch(); closeDetail(); listDrawer.classList.add("hidden"); }
  });

  // Export PNG
  document.getElementById("btnExportPng").addEventListener("click", function () {
    var out = document.createElement("canvas");
    out.width = canvas.width; out.height = canvas.height;
    var octx = out.getContext("2d");
    octx.drawImage(canvas, 0, 0);
    octx.fillStyle = "rgba(241,245,249,0.72)";
    octx.font = "600 " + Math.round(13 * dpr) + "px 'Noto Sans SC',sans-serif";
    octx.fillText("A 股星系 v2 · " + state.engine.toUpperCase() + " 视图（脱敏演示样本）", Math.round(24 * dpr), out.height - Math.round(20 * dpr));
    var a = document.createElement("a");
    a.download = "a-share-galaxy-" + state.engine + "-" + state.space + ".png";
    a.href = out.toDataURL("image/png");
    a.click();
  });

  function esc(str) {
    return String(str || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  /* ---------------- Boot ---------------- */
  updateWatchUI();
  refreshAll();
  requestAnimationFrame(frame);
})();
