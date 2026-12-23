/*
 * A Matrix-style downpour for the background.
 * Half-width katakana, digits and a few Latin capitals fall in two streams per
 * column. Trails are made by fading the previous frame, so the canvas stays
 * cheap and the code has no dependencies.
 */
(function () {
  "use strict";

  var canvas = document.getElementById("rain");
  if (!canvas) return;

  var ctx = canvas.getContext("2d");
  if (!ctx) return;

  var GLYPHS = "ｦｧｨｩｪｫｬｭｮｯｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜﾝ0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ<>[]{}/\\=+-*%#$&";
  var FONT = '"Cascadia Mono", "Consolas", "SFMono-Regular", ui-monospace, monospace';
  var BG = "5,4,3";
  var GREEN = "101,232,147";

  var W = 0, H = 0, DPR = 1;
  var cols = 0, rows = 0, colW = 0, rowH = 0;
  var drops = [];
  var last = 0;
  var calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var STREAMS_PER_COLUMN = 2;

  function rand(lo, hi) {
    return lo + Math.random() * (hi - lo);
  }

  function glyph() {
    return GLYPHS.charAt((Math.random() * GLYPHS.length) | 0);
  }

  function resetDrop(drop, initial) {
    drop.speed = rand(11, 26);
    drop.bright = rand(0.24, 0.52);
    drop.phase = Math.random() * 6.28;
    drop.y = initial ? rand(0, rows + 8) : -rand(0, 12);
    drop.lastRow = Math.floor(drop.y);
  }

  function resize() {
    W = Math.max(1, window.innerWidth);
    H = Math.max(1, window.innerHeight);
    DPR = Math.min(window.devicePixelRatio || 1, 2);

    canvas.width = Math.round(W * DPR);
    canvas.height = Math.round(H * DPR);
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);

    colW = Math.max(14, Math.min(22, W / 78));
    var fontPx = Math.max(10, Math.round(colW * 0.78));
    rowH = Math.max(13, Math.round(fontPx * 1.16));
    cols = Math.ceil(W / colW);
    rows = Math.ceil(H / rowH);

    ctx.font = "500 " + fontPx + "px " + FONT;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    drops = [];
    for (var i = 0; i < cols; i++) {
      for (var s = 0; s < STREAMS_PER_COLUMN; s++) {
        var drop = { col: i };
        resetDrop(drop, true);
        drops.push(drop);
      }
    }

    ctx.fillStyle = "rgb(" + BG + ")";
    ctx.fillRect(0, 0, W, H);
  }

  function draw(dt) {
    // Fade the previous frame instead of erasing it: old glyphs become the
    // fading tail of each column. Convert the per-step fade to a time-based
    // one so faster screens get the same trail length instead of a short blur.
    var stepAlpha = calm ? 0.075 : 0.055;
    var stepSeconds = calm ? 0.075 : 0.05;
    var trailAlpha = 1 - Math.pow(1 - stepAlpha, dt / stepSeconds);
    ctx.fillStyle = "rgba(" + BG + "," + trailAlpha.toFixed(4) + ")";
    ctx.fillRect(0, 0, W, H);

    var speedFactor = calm ? 0.55 : 1;

    for (var i = 0; i < drops.length; i++) {
      var drop = drops[i];
      drop.y += drop.speed * speedFactor * dt;

      var nextRow = Math.floor(drop.y);
      if (nextRow > drop.lastRow) {
        var from = Math.max(drop.lastRow + 1, 0);
        for (var row = from; row <= nextRow && row < rows; row++) {
          // The freshest glyph is the head; it fades in the frames after.
          var alpha = Math.min(0.86, drop.bright + 0.2 + 0.035 * Math.sin(row * 0.7 + drop.phase));
          ctx.fillStyle = "rgba(" + GREEN + "," + alpha.toFixed(3) + ")";
          ctx.fillText(glyph(), (drop.col + 0.5) * colW, (row + 0.5) * rowH);
        }
      }
      drop.lastRow = nextRow;

      if (drop.y > rows + 8) resetDrop(drop, false);
    }
  }

  function frame(now) {
    window.requestAnimationFrame(frame);
    // Normal motion follows the display; reduced motion stays capped near
    // 30fps and runs at 55% speed, which is still visibly faster than before.
    if (now - last < (calm ? 32 : 1)) return;
    var dt = Math.min((now - last) / 1000, 0.1);
    last = now;
    draw(dt);
  }

  window.addEventListener("resize", resize, { passive: true });
  document.addEventListener("visibilitychange", function () {
    if (!document.hidden) last = performance.now();
  });

  var motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  function onMotionChange(e) {
    calm = e.matches;
  }
  if (motionQuery.addEventListener) motionQuery.addEventListener("change", onMotionChange);
  else if (motionQuery.addListener) motionQuery.addListener(onMotionChange);

  resize();
  last = performance.now();
  window.requestAnimationFrame(frame);
})();
