/*
 * Read You Like a Book — browser port.
 * Same five predictors and the same 57 counters as the C++ original
 * (3 frequency + 9 first-order + 27 second-order + 9 after-win + 9 after-not-win).
 * No ML: every round is one += 1 and a few argmax lookups.
 */
(function () {
  "use strict";

  var MOVES = ["R", "P", "S"];
  var BEATS = { R: "P", P: "S", S: "R" }; // BEATS[x] defeats x
  var ROUNDS = 60;
  var STORE = "rylab.v1";

  /* ---------- model states ---------- */

  var T = {
    baseline: "BASELINE",
    freq: "FREQUENCY",
    m1: "MARKOV-1",
    m2: "MARKOV-2",
    react: "REACT"
  };

  function blank() {
    return {
      c: [0, 0, 0],
      t1: zeros(9),
      t2: zeros(27),
      w: zeros(9),
      l: zeros(9),
      rounds: 0,
      last: -1,
      prev: -1,
      wonLast: null // true / false (draw counts as not won)
    };
  }

  function zeros(n) {
    var a = [];
    for (var i = 0; i < n; i++) a.push(0);
    return a;
  }

  function sum(row) {
    var s = 0;
    for (var i = 0; i < row.length; i++) s += row[i];
    return s;
  }

  function argmax(row) {
    var best = 0;
    for (var i = 1; i < row.length; i++) if (row[i] > row[best]) best = i;
    return best;
  }

  function slice3(arr, key) {
    return [arr[key * 3], arr[key * 3 + 1], arr[key * 3 + 2]];
  }

  /* ---------- predictors ----------
   * Each returns { guess: 0|1|2, scored: bool }.
   * scored=false means the model fell back because its own context is empty,
   * so the guess is not counted as an attempt (same backoff chain as the original).
   */

  function byFrequency(p) {
    if (sum(p.c) === 0) return null;
    return argmax(p.c);
  }

  function byMarkov1(p) {
    if (p.last < 0) return null;
    var row = slice3(p.t1, p.last);
    if (sum(row) === 0) return null;
    return argmax(row);
  }

  function byMarkov2(p) {
    if (p.last < 0 || p.prev < 0) return null;
    var row = slice3(p.t2, (p.prev * 3 + p.last));
    if (sum(row) === 0) return null;
    return argmax(row);
  }

  function byReact(p) {
    if (p.last < 0 || p.wonLast === null) return null;
    var table = p.wonLast ? p.w : p.l;
    var row = slice3(table, p.last);
    if (sum(row) === 0) return null;
    return argmax(row);
  }

  var MODELS = [
    {
      id: T.baseline,
      predict: function () { return { guess: 0, scored: true }; }
    },
    {
      id: T.freq,
      predict: function (p) {
        var g = byFrequency(p);
        return g === null ? { guess: 0, scored: false } : { guess: g, scored: true };
      }
    },
    {
      id: T.m1,
      predict: function (p) {
        var g = byMarkov1(p);
        if (g !== null) return { guess: g, scored: true };
        var f = byFrequency(p);
        return { guess: f === null ? 0 : f, scored: false };
      }
    },
    {
      id: T.m2,
      predict: function (p) {
        var g = byMarkov2(p);
        if (g !== null) return { guess: g, scored: true };
        var m1 = byMarkov1(p);
        if (m1 !== null) return { guess: m1, scored: false };
        var f = byFrequency(p);
        return { guess: f === null ? 0 : f, scored: false };
      }
    },
    {
      id: T.react,
      predict: function (p) {
        var g = byReact(p);
        if (g !== null) return { guess: g, scored: true };
        var f = byFrequency(p);
        return { guess: f === null ? 0 : f, scored: false };
      }
    }
  ];

  /* ---------- one round ---------- */

  function resolve(p, stats, move) {
    var guesses = [];
    for (var i = 0; i < MODELS.length; i++) guesses.push(MODELS[i].predict(p));

    for (var j = 0; j < guesses.length; j++) {
      if (!guesses[j].scored) continue;
      stats.attempts[j] += 1;
      if (guesses[j].guess === move) stats.hits[j] += 1;
    }

    var chosen = 0;
    for (var k = 1; k < MODELS.length; k++) {
      if (stats.hits[k] > stats.hits[chosen]) chosen = k;
    }

    var played = MOVES[move];
    var machine = BEATS[MOVES[guesses[chosen].guess]];
    var outcome = machine === played ? "draw" : (BEATS[machine] === played ? "win" : "lose");

    p.c[move] += 1;
    if (p.last >= 0) {
      p.t1[p.last * 3 + move] += 1;
      var table = p.wonLast ? p.w : p.l;
      table[p.last * 3 + move] += 1;
      if (p.prev >= 0) p.t2[(p.prev * 3 + p.last) * 3 + move] += 1;
    }
    p.prev = p.last;
    p.last = move;
    p.wonLast = outcome === "win";
    p.rounds += 1;

    return {
      guesses: guesses,
      chosen: chosen,
      machine: machine,
      player: move,
      outcome: outcome
    };
  }

  function bestRate(stats) {
    var best = 0;
    for (var i = 0; i < MODELS.length; i++) {
      if (stats.attempts[i] === 0) continue;
      var r = stats.hits[i] / stats.attempts[i];
      if (r > best) best = r;
    }
    return best;
  }

  function bestModel(stats) {
    var best = 0;
    var at = -1;
    for (var i = 0; i < MODELS.length; i++) {
      if (stats.attempts[i] === 0) continue;
      var r = stats.hits[i] / stats.attempts[i];
      if (r > at) { at = r; best = i; }
    }
    return { id: MODELS[best].id, rate: at < 0 ? 0 : at };
  }

  /* ---------- storage ---------- */

  function readStore() {
    try {
      var raw = localStorage.getItem(STORE);
      if (!raw) return { profiles: {}, board: [] };
      var obj = JSON.parse(raw);
      if (!obj || typeof obj !== "object") return { profiles: {}, board: [] };
      if (!obj.profiles) obj.profiles = {};
      if (!obj.board) obj.board = [];
      return obj;
    } catch (e) {
      return { profiles: {}, board: [] };
    }
  }

  function writeStore(store) {
    try { localStorage.setItem(STORE, JSON.stringify(store)); } catch (e) {}
  }

  function hydrate(saved) {
    var p = blank();
    if (!saved) return p;
    var copy = ["c", "t1", "t2", "w", "l"];
    for (var i = 0; i < copy.length; i++) {
      var key = copy[i];
      if (Array.isArray(saved[key]) && saved[key].length === p[key].length) p[key] = saved[key].slice();
    }
    p.rounds = saved.rounds || 0;
    p.last = typeof saved.last === "number" ? saved.last : -1;
    p.prev = -1;
    p.wonLast = typeof saved.wonLast === "boolean" ? saved.wonLast : null;
    return p;
  }

  /* ---------- strings ---------- */

  var TEXT = {
    en: {
      enterName: "Enter your name",
      nameHint: "Up to 18 characters. Letters, digits and symbols; no comma.",
      start: "Start",
      board: "Leaderboard",
      noGames: "No games recorded yet.",
      memory: "MEMORY: this machine has already watched you for {n} rounds",
      round: "Round {n} / 60",
      you: "you",
      machine: "machine",
      result: "win",
      draw: "draw",
      lose: "lose",
      models: "models",
      model: "model",
      guess: "guess",
      rate: "hit rate",
      chose: "in play",
      yourMove: "Your move",
      rock: "rock",
      paper: "paper",
      scissors: "scissors",
      over: "Game over",
      bestIs: "The sharpest model read you {rate} of the time.",
      verdictHigh: "PREDICTABLE. you have a tell.",
      verdictMid: "SOMEWHAT READABLE. a pattern is forming.",
      verdictLow: "UNREADABLE. the machine never got a handle on you.",
      again: "Play again",
      close: "Close",
      saved: "Saved under {name} · {n} rounds on record",
      empty: "—"
    },
    zh: {
      enterName: "輸入名字",
      nameHint: "最多 18 個字元，可用字母、數字和符號，不能有逗號。",
      start: "開始",
      board: "排行榜",
      noGames: "還沒有紀錄。",
      memory: "記憶：這台機器已經看過你 {n} 回合",
      round: "第 {n} / 60 回合",
      you: "你",
      machine: "機器",
      result: "贏",
      draw: "平手",
      lose: "輸",
      models: "模型",
      model: "模型",
      guess: "猜",
      rate: "命中率",
      chose: "採用",
      yourMove: "出拳",
      rock: "石頭",
      paper: "布",
      scissors: "剪刀",
      over: "結束",
      bestIs: "最準的那個模型讀中你 {rate} 的回合。",
      verdictHigh: "有套路：你被讀懂了。",
      verdictMid: "有點可讀：法則正在形成。",
      verdictLow: "讀不懂：機器抓不到你。",
      again: "再來一局",
      close: "關閉",
      saved: "已存為 {name} · 累計 {n} 回合",
      empty: "—"
    }
  };

  function fmt(str, vars) {
    var out = str;
    for (var k in vars) {
      if (Object.prototype.hasOwnProperty.call(vars, k)) out = out.split("{" + k + "}").join(vars[k]);
    }
    return out;
  }

  function pct(x) {
    return (Math.round(x * 1000) / 10).toFixed(1) + "%";
  }

  /* ---------- UI ---------- */

  var MOVE_LABEL = { en: { R: "rock", P: "paper", S: "scissors" }, zh: { R: "石頭", P: "布", S: "剪刀" } };

  function mount(opts) {
    var root = opts.root;
    var getLang = opts.getLang;
    var onClose = opts.onClose || function () {};
    var store = readStore();
    var state = null;
    var lock = false;

    function t(key, vars) {
      var lang = getLang() === "zh" ? "zh" : "en";
      return fmt(TEXT[lang][key] || key, vars || {});
    }

    /* Rebuilt from the move indexes every render, so switching language
     * while the modal is open re-localises the last result line too. */
    function resultText(r) {
      var lang = getLang() === "zh" ? "zh" : "en";
      var label = r.outcome === "win" ? t("result") : (r.outcome === "draw" ? t("draw") : t("lose"));
      return t("you") + ": " + MOVE_LABEL[lang][MOVES[r.player]] +
        "  ·  " + t("machine") + ": " + MOVE_LABEL[lang][r.machine] +
        "  ·  " + label;
    }

    function esc(s) {
      return String(s).replace(/[&<>"']/g, function (ch) {
        return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch];
      });
    }

    function boardRows() {
      if (!store.board.length) return '<li class="game__empty">' + esc(t("noGames")) + "</li>";
      var sorted = store.board.slice().sort(function (a, b) { return b.best - a.best; }).slice(0, 8);
      var out = "";
      for (var i = 0; i < sorted.length; i++) {
        var row = sorted[i];
        out += '<li><span class="game__rank">' + (i + 1) + "</span>" +
          '<span class="game__who">' + esc(row.name) + "</span>" +
          '<span class="game__num">' + pct(row.best) + "</span></li>";
      }
      return out;
    }

    /* ----- start screen ----- */
    function renderStart() {
      root.innerHTML =
        '<div class="game game--start">' +
          '<p class="game__lead">' + esc(t("enterName")) + "</p>" +
          '<form class="game__form" id="rps-form">' +
            '<input class="game__input" id="rps-name" maxlength="18" autocomplete="off" spellcheck="false" placeholder="parco">' +
            '<button class="game__btn game__btn--go" type="submit">' + esc(t("start")) + "</button>" +
          "</form>" +
          '<p class="game__hint">' + esc(t("nameHint")) + "</p>" +
          '<h4 class="game__sub">' + esc(t("board")) + "</h4>" +
          '<ol class="game__board">' + boardRows() + "</ol>" +
        "</div>";

      var form = root.querySelector("#rps-form");
      var input = root.querySelector("#rps-name");
      form.addEventListener("submit", function (e) {
        e.preventDefault();
        startGame(input.value);
      });
      input.focus();
    }

    /* ----- play screen ----- */
    function renderGame(round, memoryRounds) {
      var rows = "";
      for (var i = 0; i < MODELS.length; i++) {
        var g = round.guesses[i];
        var st = state.stats;
        var rate = st.attempts[i] ? pct(st.hits[i] / st.attempts[i]) : t("empty");
        rows +=
          '<tr class="' + (i === round.chosen ? "is-hot" : "") + '">' +
            "<td>" + esc(MODELS[i].id) + "</td>" +
            "<td>" + esc(MOVE_LABEL[getLang() === "zh" ? "zh" : "en"][MOVES[g.guess]]) + "</td>" +
            "<td>" + rate + "</td>" +
            "<td>" + (g.scored ? "✓" : "·") + "</td>" +
          "</tr>";
      }

      root.innerHTML =
        '<div class="game game--play">' +
          '<div class="game__meta">' +
            '<span>' + esc(t("round", { n: state.round })) + "</span>" +
            '<span class="game__score">' + state.stats.wins + "W · " + state.stats.draws + "D · " + state.stats.losses + "L</span>" +
          "</div>" +
          (memoryRounds
            ? '<p class="game__memory">' + esc(t("memory", { n: memoryRounds })) + "</p>"
            : "") +
          '<div class="game__stage">' +
            '<button class="game__move" data-move="R"><b>' + esc(t("rock")) + "</b><span>R</span></button>" +
            '<button class="game__move" data-move="P"><b>' + esc(t("paper")) + "</b><span>P</span></button>" +
            '<button class="game__move" data-move="S"><b>' + esc(t("scissors")) + "</b><span>S</span></button>" +
          "</div>" +
          '<p class="game__result' + (state.lastRound ? " is-" + state.lastRound.outcome : "") + '" id="rps-result">' +
            (state.lastRound ? esc(resultText(state.lastRound)) : esc(t("yourMove")) + "…") +
          "</p>" +
          '<h4 class="game__sub">' + esc(t("models")) + "</h4>" +
          '<table class="game__table">' +
            "<thead><tr><th>" + esc(t("model")) + "</th><th>" + esc(t("guess")) + "</th><th>" + esc(t("rate")) + "</th><th></th></tr></thead>" +
            "<tbody>" + rows + "</tbody>" +
          "</table>" +
        "</div>";

      var buttons = root.querySelectorAll("[data-move]");
      for (var b = 0; b < buttons.length; b++) {
        buttons[b].addEventListener("click", function (ev) {
          play(ev.currentTarget.getAttribute("data-move"));
        });
      }
    }

    /* ----- end screen ----- */
    function renderEnd() {
      var rate = bestRate(state.stats);
      var verdict = rate >= 0.5 ? "verdictHigh" : (rate >= 0.4 ? "verdictMid" : "verdictLow");
      var top = bestModel(state.stats);

      root.innerHTML =
        '<div class="game game--end">' +
          '<p class="game__kicker">' + esc(t("over")) + "</p>" +
          '<p class="game__rate">' + pct(rate) + "</p>" +
          '<p class="game__verdict">' + esc(t(verdict)) + "</p>" +
          '<p class="game__note">' + esc(t("bestIs", { rate: pct(top.rate) })) +
            " <b>" + esc(top.id) + "</b></p>" +
          '<p class="game__hint">' + esc(t("saved", { name: state.name, n: state.profile.rounds })) + "</p>" +
          '<div class="game__actions">' +
            '<button class="game__btn game__btn--go" id="rps-again">' + esc(t("again")) + "</button>" +
            '<button class="game__btn" data-close>' + esc(t("close")) + "</button>" +
          "</div>" +
          '<h4 class="game__sub">' + esc(t("board")) + "</h4>" +
          '<ol class="game__board">' + boardRows() + "</ol>" +
        "</div>";

      root.querySelector("#rps-again").addEventListener("click", function () {
        startGame(state.name);
      });
      var closer = root.querySelector("[data-close]");
      if (closer) closer.addEventListener("click", onClose);
    }

    /* ----- flow ----- */
    function cleanName(raw) {
      return String(raw || "").replace(/[,\u0000-\u001f]/g, "").trim().slice(0, 18);
    }

    function startGame(rawName) {
      var name = cleanName(rawName) || "anon";
      var saved = store.profiles[name];
      var memoryRounds = saved && saved.rounds > 0 ? saved.rounds : 0;
      state = {
        name: name,
        profile: hydrate(saved),
        round: 1,
        stats: { hits: zeros(5), attempts: zeros(5), wins: 0, draws: 0, losses: 0 },
        memory: memoryRounds,
        lastRound: null
      };
      renderGame(buildRound(), memoryRounds);
    }

    function buildRound() {
      return {
        guesses: MODELS.map(function (m) { return m.predict(state.profile); }),
        chosen: 0,
        machine: null,
        player: null,
        outcome: null
      };
    }

    function play(move) {
      if (lock) return;
      var idx = MOVES.indexOf(move);
      if (idx < 0) return;
      lock = true;

      var round = resolve(state.profile, state.stats, idx);
      if (round.outcome === "win") state.stats.wins += 1;
      else if (round.outcome === "draw") state.stats.draws += 1;
      else state.stats.losses += 1;
      state.lastRound = { player: round.player, machine: round.machine, outcome: round.outcome };

      var result = root.querySelector("#rps-result");
      if (result) {
        result.textContent = resultText(state.lastRound);
        result.className = "game__result is-" + round.outcome;
      }

      var buttons = root.querySelectorAll("[data-move]");
      for (var i = 0; i < buttons.length; i++) buttons[i].disabled = true;

      window.setTimeout(function () {
        lock = false;
        state.round += 1;
        if (state.round > ROUNDS) {
          finish();
        } else if (root.isConnected) {
          renderGame(buildRound(), 0);
        }
      }, 850);
    }

    function finish() {
      var rate = bestRate(state.stats);
      var saved = store.profiles[state.name] || null;
      store.profiles[state.name] = state.profile;
      var row = null;
      for (var i = 0; i < store.board.length; i++) {
        if (store.board[i].name === state.name) { row = store.board[i]; break; }
      }
      if (!row) {
        row = { name: state.name, best: 0, rounds: 0 };
        store.board.push(row);
      }
      row.best = Math.max(row.best, rate);
      row.rounds = state.profile.rounds;
      writeStore(store);
      renderEnd();
      void saved;
    }

    function rerender() {
      if (!state) { renderStart(); return; }
      if (state.round > ROUNDS) { renderEnd(); return; }
      renderGame(buildRound(), 0);
    }

    renderStart();

    return {
      setLang: rerender,
      reset: function () { state = null; store = readStore(); renderStart(); },
      focus: function () {
        var input = root.querySelector("#rps-name");
        if (input) input.focus();
      }
    };
  }

  window.RYLAB = { mount: mount };
})();
