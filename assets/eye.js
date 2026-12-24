/*
 * A character-drawn eye for the homepage.
 *
 * The grid-of-glyphs idea and the idle-eye behaviour follow the growing
 * "ASCII eye" genre, especially G93-32/eye (https://github.com/G93-32/eye).
 * This is an independent Canvas 2D implementation: no code or assets were
 * copied from that project.
 */
(function () {
  "use strict";

  var canvas = document.getElementById("eye");
  if (!canvas) return;

  // Transparent on purpose: the falling-code canvas lives behind this one.
  var ctx = canvas.getContext("2d", { alpha: true });
  if (!ctx) return;

  var BG_RGB = "5,4,3";

  // Ordered from lightest to heaviest ink. The field below picks a character
  // from this ramp for each cell.
  var RAMP = " .,:;-=+*xX#%@";
  var INK = {
    cream: "#efe9dc",
    amber: "#ffb055",
    ember: "#c7833e",
    ash: "#8a8173",
    hot: "#ffe6ad"
  };
  var FONT = '"Cascadia Mono", "Consolas", "SFMono-Regular", ui-monospace, monospace';

  var PUPIL_R = 0.19;
  var IRIS_R = 0.47;
  var NEST_K = 0.155;

  var W = 0, H = 0, DPR = 1;
  var canvasW = 0, canvasH = 0;
  var unit = 0, cellW = 0, cellH = 0, cols = 0, rows = 0, lineW = 0;
  var atlases = null;

  var clock = 0;
  var last = 0;
  var nextBlink = 2.8;
  var blinkStarted = -1;
  var lastPointer = -1e9;
  var nextWander = 1.2;
  var calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  var gaze = { x: 0, y: 0, tx: 0, ty: 0 };
  var outB = 0;
  var outInk = "cream";
  var outA = 1;
  var innerAlphaNow = 0;

  var link = document.querySelector(".enter");
  var diving = false;
  var leaving = false;
  var diveStart = 0;
  var diveDuration = 1.55;
  var diveGaze = { x: 0, y: 0 };
  var diveDest = "";
  var DIVE_ZOOM = 13;

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function smooth(a, b, x) {
    var t = clamp((x - a) / (b - a), 0, 1);
    return t * t * (3 - 2 * t);
  }

  function paintEyeBed(scale, camX, camY, cy) {
    // The glyphs live on a transparent canvas, so rain would otherwise show
    // through the gaps and read as falling across the eye. Paint a soft-edged
    // ink ellipse first, in the same camera space, so it expands with the eye
    // during the dive. The rest of this canvas stays transparent.
    ctx.save();
    ctx.translate(canvasW * 0.5 - camX * scale, cy + camY * scale);
    ctx.scale(scale, -scale);
    ctx.translate(0, 0.095);
    ctx.scale(1.14, 0.72);

    var bed = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    bed.addColorStop(0, "rgba(" + BG_RGB + ",1)");
    bed.addColorStop(0.94, "rgba(" + BG_RGB + ",1)");
    bed.addColorStop(1, "rgba(" + BG_RGB + ",0)");
    ctx.fillStyle = bed;
    ctx.beginPath();
    ctx.arc(0, 0, 1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function hash(x, y, seed) {
    var h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(seed | 0, 1442695041);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967295;
  }

  function noise(x, y, seed) {
    var ix = Math.floor(x), iy = Math.floor(y);
    var fx = x - ix, fy = y - iy;
    fx = fx * fx * (3 - 2 * fx);
    fy = fy * fy * (3 - 2 * fy);
    var a = hash(ix, iy, seed);
    var b = hash(ix + 1, iy, seed);
    var c = hash(ix, iy + 1, seed);
    var d = hash(ix + 1, iy + 1, seed);
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
  }

  function buildAtlases() {
    atlases = Object.create(null);
    var fontPx = Math.max(1, Math.round(cellH * 0.84));
    var font = "500 " + fontPx + "px " + FONT;

    for (var ink in INK) {
      if (!Object.prototype.hasOwnProperty.call(INK, ink)) continue;

      var a = document.createElement("canvas");
      a.width = cellW * RAMP.length;
      a.height = cellH;
      var x = a.getContext("2d");
      x.clearRect(0, 0, a.width, a.height);
      x.fillStyle = INK[ink];
      x.font = font;
      x.textAlign = "center";
      x.textBaseline = "middle";

      for (var i = 0; i < RAMP.length; i++) {
        x.fillText(RAMP[i], (i + 0.5) * cellW, Math.round(cellH * 0.52));
      }
      atlases[ink] = a;
    }
  }

  function resize() {
    W = Math.max(1, window.innerWidth);
    H = Math.max(1, window.innerHeight);
    DPR = Math.min(window.devicePixelRatio || 1, 2);

    canvas.width = Math.round(W * DPR);
    canvas.height = Math.round(H * DPR);
    canvasW = canvas.width;
    canvasH = canvas.height;

    // The eye is two units wide. The diagonal guard keeps the dark around it
    // generous on wide screens and lets it fill a narrow phone screen.
    if (W < H) {
      unit = Math.min(W * 0.49, H * 0.55);
    } else {
      unit = Math.max(Math.min(W / 2.8, H / 1.65), Math.hypot(W, H) / 4.2);
    }

    var baseH = Math.max(10, Math.min(15, Math.min(H / 64, W / 82)));
    cellH = Math.max(6, Math.round(baseH * DPR));
    cellW = Math.max(4, Math.round(cellH * 0.56));
    cols = Math.ceil(canvasW / cellW);
    rows = Math.ceil(canvasH / cellH);
    lineW = (Math.max(cellW, cellH) / DPR) / unit;

    buildAtlases();
  }

  /*
   * Shade one character cell. The eye is drawn in eye units: it runs from
   * x = -1 to 1, with an upper lid around 0.54 and a lower lid around -0.36.
   * The iris and pupil sit at (gx, gy). The pupil stays black until a dive
   * raises innerAlpha; then it opens onto one smaller, centred copy of the
   * eye drawn with the same function.
   */
  function shade(x, y, open, gx, gy, innerAlpha) {
    outB = 0;
    outInk = "cream";
    outA = 1;

    if (x < -1.42 || x > 1.42 || y < -0.95 || y > 1.25) return;

    var ax = Math.abs(x);
    var body = Math.max(0, 1 - x * x);
    var tilt = 0.05 * x;
    var upperOpen = 0.54 * Math.pow(body, 0.68) + tilt;
    var lower = -0.36 * Math.pow(body, 0.9) + tilt;
    var upper = lower + Math.max(0.008, upperOpen - lower) * open;

    // Inside the eyeball.
    if (ax < 1.015 && y < upper && y > lower) {
      // Shadow under the upper lid, fading towards the middle of the eye.
      var shadeTop = 0.64 + 0.36 * smooth(0, 0.18, upper - y);
      var dx = x - gx;
      var dy = y - gy;
      var r = Math.sqrt(dx * dx + dy * dy);

      // At rest the pupil itself is solid black. During a dive, it becomes a
      // window onto one smaller eye that fades in with the zoom.
      if (r < PUPIL_R) {
        if (innerAlpha > 0.001) {
          shade((x - gx) / NEST_K, (y - gy) / NEST_K, 1, 0, 0, 0);
          outA = innerAlpha;
        }
      } else if (r >= 0.452 && r < 0.49) {
        // A narrow dark ring separates the iris from the sclera.
        return;
      } else if (r < IRIS_R) {
        // Iris fibres: two angular noise fields, a bright inner ring and a
        // darker rim where the iris meets the sclera.
        var rr = (r - PUPIL_R) / (IRIS_R - PUPIL_R);
        var nx = dx / (r || 1);
        var ny = dy / (r || 1);
        var f1 = noise(nx * 3.4 + 8.7, ny * 3.4 + 2.1, 7);
        var f2 = noise(nx * 7.8 + 1.4, ny * 7.8 + 9.2, 23);
        var fibre = f1 * 0.56 + f2 * 0.44;
        var b = 0.55 + 0.36 * fibre;
        b += 0.20 * Math.exp(-Math.pow((rr - 0.17) / 0.11, 2));
        b *= 1 - 0.55 * smooth(0.75, 1, rr);
        b *= 0.56 + 0.44 * smooth(0, 0.15, rr);
        b *= shadeTop;
        outB = clamp(b, 0, 1);
        outInk = rr > 0.79 ? "ember" : "amber";
      } else {
        // Sclera: cream, slightly darker in the corners and under the lid.
        var sb = 0.80 - 0.20 * Math.pow(ax, 1.7) + 0.05 * noise(x * 4.5 + 9, y * 4.5 + 3, 5);
        sb *= shadeTop;

        // A thin warm rim just outside the iris.
        var rim = 1 - smooth(0, 0.08, r - IRIS_R);
        if (rim > 0.35) {
          outInk = "amber";
          sb *= 0.82;
        } else {
          outInk = "cream";
        }
        outB = clamp(sb, 0, 0.96);
      }

      // Catch-light sits on top of the pupil and iris. Apply it after the
      // pupil/inner-eye pass so the dark pupil cannot clip it.
      var hx = x - (gx - 0.095);
      var hy = y - (gy + 0.145);
      var hr = Math.sqrt(hx * hx + hy * hy);
      if (hr < 0.105) {
        if (hr < 0.068) {
          outB = 0.98;
          outInk = "hot";
          outA = 1;
        } else {
          var glow = 0.75 * (1 - (hr - 0.068) / 0.037);
          if (glow > outB) {
            outB = glow;
            outInk = "hot";
            outA = 1;
          }
        }
      }
      return;
    }

    // Everything below is the lid, crease, lashes and soft halo outside the
    // eyeball. These are made of thinner/dimmer glyphs.
    var b2 = 0;
    var ink = "ember";
    var dU = y - upper;
    var dL = lower - y;
    var w = Math.max(lineW * 0.85, 0.032);

    if (ax < 1.05) {
      if (dU > 0) {
        var eU = 1 - smooth(0, w * 1.6, dU);
        if (eU > b2) { b2 = eU; ink = "amber"; }
      }
      if (dL > 0) {
        var eL = 0.82 * (1 - smooth(0, w * 1.6, dL));
        if (eL > b2) { b2 = eL; ink = "amber"; }
      }
    }

    // The crease above the open lid does not blink with it.
    if (ax < 0.96) {
      var cY = upperOpen * 1.17 + 0.065;
      var cd = y - cY;
      var c = 0.34 * Math.exp(-(cd * cd) / 0.011) * Math.pow(body, 0.55);
      if (y > upper + 0.02 && c > b2) { b2 = c; ink = "ember"; }
    }

    // Short lashes along the upper contour, only while the eye is mostly open.
    if (ax < 0.96 && open > 0.55 && y > upper + 0.02 && y < upper + 0.16) {
      var dd = y - upper;
      var stripe = x * 17 - dd * 6 + 0.5;
      var sf = stripe - Math.floor(stripe);
      if (sf > 0.62) {
        var lash = 0.56 * (1 - dd / 0.16) * smooth(0.05, 0.3, body);
        if (lash > b2) { b2 = lash; ink = "ember"; }
      }
    }

    // Soft scatter close to the eye.
    var away = Math.max(Math.max(dU, dL), ax - 1);
    if (away > 0) {
      var halo = 0.055 * Math.exp(-(away * away) / 0.02);
      if (halo > b2) { b2 = halo; ink = "ash"; }
    }

    outB = clamp(b2, 0, 1);
    outInk = ink;
  }

  function lookAt(clientX, clientY) {
    gaze.tx = clamp(((clientX - W / 2) / unit) * 0.3, -0.26, 0.26);
    gaze.ty = clamp((-(clientY - H / 2) / unit) * 0.22, -0.1, 0.12);
    lastPointer = clock;
    nextWander = clock + 2.2;
  }

  function update(dt) {
    clock += dt;

    if (diving) return;

    // Left alone, the eye glances around by itself. With reduced-motion
    // requested it still watches, but far less often and without shimmer.
    if (clock - lastPointer > 2.2 && clock > nextWander) {
      gaze.tx = (Math.random() - 0.5) * 0.48;
      gaze.ty = (Math.random() - 0.5) * 0.18;
      nextWander = clock + (calm ? 2.6 + Math.random() * 3.2 : 0.95 + Math.random() * 2.7);
    }

    var snap = 1 - Math.exp(-dt * 8.5);
    gaze.x += (gaze.tx - gaze.x) * snap;
    gaze.y += (gaze.ty - gaze.y) * snap;
  }

  function eyeOpen() {
    if (clock >= nextBlink) {
      blinkStarted = clock;
      nextBlink = clock + (calm ? 4.5 + Math.random() * 4 : 2.8 + Math.random() * 3.4);
      if (!calm && Math.random() < 0.18) nextBlink = clock + 0.9 + Math.random() * 0.7;
    }

    if (blinkStarted < 0) return 1;

    var p = (clock - blinkStarted) / 0.18;
    if (p >= 1) {
      blinkStarted = -1;
      return 1;
    }
    return 1 - 0.93 * Math.pow(Math.sin(Math.PI * p), 0.8);
  }

  function startDive() {
    if (diving) return;

    diving = true;
    leaving = false;
    diveStart = clock;
    diveGaze.x = gaze.x;
    diveGaze.y = gaze.y;
    diveDest = link ? link.href : "./projects/";
    diveDuration = calm ? 1.05 : 1.55;

    if (link) link.setAttribute("aria-busy", "true");
    document.documentElement.classList.add("is-diving");
  }

  function draw() {
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, canvasW, canvasH);

    var open = diving ? 1 : eyeOpen();

    var u = unit * DPR;
    var cy = canvasH * 0.52;
    var n = RAMP.length;
    var tick = calm ? 0 : Math.floor(clock * 8);
    var atl = atlases;

    var diveT = 0;
    var zoom = 1;
    var camX = 0;
    var camY = 0;

    if (diving) {
      diveT = clamp((clock - diveStart) / diveDuration, 0, 1);
      zoom = 1 + (DIVE_ZOOM - 1) * Math.pow(diveT, 2.2);
      var pan = smooth(0, 1, diveT);
      camX = diveGaze.x * pan;
      camY = diveGaze.y * pan;
      innerAlphaNow = smooth(0.12, 0.55, diveT);
    } else {
      innerAlphaNow = 0;
    }

    var scale = u * zoom;
    paintEyeBed(scale, camX, camY, cy);

    for (var row = 0; row < rows; row++) {
      var py = (row + 0.5) * cellH;
      var y = camY + (cy - py) / scale;

      for (var col = 0; col < cols; col++) {
        var px = (col + 0.5) * cellW;
        var x = camX + (px - canvasW * 0.5) / scale;

        shade(x, y, open, gaze.x, gaze.y, innerAlphaNow);

        // Brightness chooses a glyph weight; a little per-cell jitter makes
        // the surface breathe and keeps the glyphs from reading as an image.
        var jitter = (hash(col, row, 31 + tick) - 0.5) * 0.045;
        var idx = Math.round(clamp(outB * (n - 1) + jitter * n, 0, n - 1));
        if (idx <= 0) continue;

        var glyphs = atl[outInk];
        if (!glyphs) continue;

        ctx.globalAlpha = outA;
        ctx.drawImage(
          glyphs,
          idx * cellW, 0, cellW, cellH,
          col * cellW, row * cellH, cellW, cellH
        );
      }
    }
    ctx.globalAlpha = 1;

    if (diving) {
      var fade = smooth(0.8, 1, diveT);
      if (fade > 0) {
        ctx.fillStyle = "rgba(" + BG_RGB + "," + fade.toFixed(3) + ")";
        ctx.fillRect(0, 0, canvasW, canvasH);
      }

      if (diveT >= 1 && !leaving) {
        leaving = true;
        window.location.assign(diveDest);
      }
    }
  }

  function frame(now) {
    window.requestAnimationFrame(frame);

    var elapsed = now - last;
    if (elapsed < 30) return;
    last = now;

    update(Math.min(elapsed / 1000, 0.05));
    draw();
  }

  if (link) {
    link.addEventListener("click", function (e) {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      startDive();
    });
  }

  window.addEventListener("pointermove", function (e) {
    if (diving || e.pointerType === "touch") return;
    lookAt(e.clientX, e.clientY);
  }, { passive: true });

  window.addEventListener("resize", resize, { passive: true });
  document.addEventListener("visibilitychange", function () {
    if (!document.hidden) last = performance.now();
  });

  // Returning through the back/forward cache must not leave the page stuck
  // in its black, zoomed-in dive state.
  window.addEventListener("pageshow", function (e) {
    if (!e.persisted) return;
    diving = false;
    leaving = false;
    document.documentElement.classList.remove("is-diving");
    if (link) link.removeAttribute("aria-busy");
    last = performance.now();
  });

  var motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  function onMotionChange(e) {
    calm = e.matches;
    if (calm) {
      blinkStarted = -1;
      nextBlink = clock + 4.5;
      nextWander = clock + 2.6;
    }
  }
  if (motionQuery.addEventListener) motionQuery.addEventListener("change", onMotionChange);
  else if (motionQuery.addListener) motionQuery.addListener(onMotionChange);

  resize();
  gaze.x = 0;
  gaze.y = 0;
  last = performance.now();
  draw();
  window.requestAnimationFrame(frame);
})();
