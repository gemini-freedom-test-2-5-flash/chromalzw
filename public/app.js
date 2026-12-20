(() => {
  const $ = (id) => document.getElementById(id);
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

  const els = {
    statusPill: $('statusPill'), savingsPill: $('savingsPill'),
    btnSweep: $('btnSweep'), btnExportGif: $('btnExportGif'), fileUpload: $('fileUpload'),
    sceneButtons: $('sceneButtons'), btnPlay: $('btnPlay'),
    frameScrubber: $('frameScrubber'), frameLabel: $('frameLabel'),
    modeButtons: $('modeButtons'),
    lambdaVal: $('lambdaVal'), lambdaSlider: $('lambdaSlider'),
    paletteVal: $('paletteVal'), paletteSlider: $('paletteSlider'),
    ditherVal: $('ditherVal'), ditherSlider: $('ditherSlider'),
    reuseCheck: $('reuseCheck'),
    paletteCountMeta: $('paletteCountMeta'), paletteSwatches: $('paletteSwatches'),
    viewTabs: $('viewTabs'), stageLegend: $('stageLegend'),
    canvasWrap: $('canvasWrap'), stageCanvas: $('stageCanvas'),
    liveGifImg: $('liveGifImg'), splitHandle: $('splitHandle'), hoverReadout: $('hoverReadout'),
    kpiBytes: $('kpiBytes'), kpiBpp: $('kpiBpp'), kpiPsnr: $('kpiPsnr'), kpiMse: $('kpiMse'),
    kpiPhrase: $('kpiPhrase'), kpiTotalPhrases: $('kpiTotalPhrases'),
    kpiClears: $('kpiClears'), kpiReuse: $('kpiReuse'),
    rdChart: $('rdChart'), rdLegend: $('rdLegend'),
    dictMeta: $('dictMeta'), phraseList: $('phraseList'),
    expCount: $('expCount'), saveForm: $('saveForm'),
    expNameInput: $('expNameInput'), experimentsList: $('experimentsList')
  };

  const ditherIsPct = parseFloat(els.ditherSlider?.max || '1') > 2;
  const paletteIsBits = parseFloat(els.paletteSlider?.max || '256') <= 8;

  const readDither = () => {
    const v = parseFloat(els.ditherSlider.value);
    return ditherIsPct ? v / 100 : v;
  };
  const writeDither = (v) => {
    els.ditherSlider.value = ditherIsPct ? Math.round(v * 100) : v;
    els.ditherVal.textContent = Math.round(v * 100) + '%';
  };
  const readPalette = () => {
    const v = parseInt(els.paletteSlider.value, 10);
    return paletteIsBits ? (1 << v) : v;
  };
  const writePalette = (n) => {
    els.paletteSlider.value = paletteIsBits ? Math.round(Math.log2(n)) : n;
    els.paletteVal.textContent = String(n);
  };

  const state = {
    scene: 'prism',
    mode: 'rd-lzw',
    lambda: parseFloat(els.lambdaSlider?.value || '1.2'),
    paletteSize: readPalette() || 64,
    ditherStrength: readDither(),
    frameReuse: els.reuseCheck ? els.reuseCheck.checked : true,
    view: 'split',
    splitPos: 0.5,
    playing: true,
    frameIdx: 0,
    width: 240,
    height: 150,
    framesRGBA: [],
    result: null,
    baselineBytes: null,
    gifBlobUrl: null,
    sweepData: [],
    draggingSplit: false
  };

  const offCanvas = document.createElement('canvas');
  const offCtx = offCanvas.getContext('2d');

  function getPaletteRGB(palette, idx) {
    if (!palette) return [0, 0, 0];
    if (Array.isArray(palette[0]) || (palette[0] && palette[0].length === 3)) {
      const c = palette[idx] || [0, 0, 0];
      return [c[0], c[1], c[2]];
    }
    const o = idx * 3;
    return [palette[o] || 0, palette[o + 1] || 0, palette[o + 2] || 0];
  }

  function toHex(r, g, b) {
    return '#' + [r, g, b].map((n) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, '0')).join('');
  }

  function generateSceneFrames(scene, W, H, count = 8) {
    const frames = [];
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const ctx = c.getContext('2d');
    for (let f = 0; f < count; f++) {
      const t = (f / count) * Math.PI * 2;
      const img = ctx.createImageData(W, H);
      const d = img.data;
      if (scene === 'prism') {
        for (let y = 0; y < H; y++) {
          const ny = y / H;
          for (let x = 0; x < W; x++) {
            const nx = x / W;
            const wave = Math.sin(nx * 6 + t) * 0.04;
            const sky = clamp(ny + wave, 0, 1);
            let r = 20 + 220 * Math.pow(sky, 0.85) + 35 * Math.sin(nx * 4 - t);
            let g = 28 + 135 * Math.sin(sky * Math.PI) + 25 * Math.cos(ny * 7 + t);
            let b = 85 + 150 * (1 - sky) + 30 * Math.sin((nx + ny) * 5 + t);
            if (ny > 0.68) {
              const ripple = Math.sin((ny - 0.68) * 95 - t * 2 + nx * 8) * 14;
              r = r * 0.65 + ripple; g = g * 0.62 + ripple * 0.6; b = b * 0.85 + 22;
            }
            const i = (y * W + x) * 4;
            d[i] = clamp(r, 0, 255); d[i + 1] = clamp(g, 0, 255); d[i + 2] = clamp(b, 0, 255); d[i + 3] = 255;
          }
        }
        ctx.putImageData(img, 0, 0);
        for (let k = 0; k < 3; k++) {
          const cx = W * (0.25 + k * 0.25) + Math.cos(t + k * 2.1) * 16;
          const cy = H * (0.36 + (k % 2) * 0.14) + Math.sin(t + k * 1.7) * 10;
          const rad = 18 + k * 5;
          const g2 = ctx.createRadialGradient(cx - 5, cy - 5, 2, cx, cy, rad);
          g2.addColorStop(0, '#ffffff');
          g2.addColorStop(0.45, k === 1 ? '#38bdf8' : k === 2 ? '#f472b6' : '#fbbf24');
          g2.addColorStop(1, 'rgba(15,23,42,0.15)');
          ctx.fillStyle = g2; ctx.beginPath(); ctx.arc(cx, cy, rad, 0, Math.PI * 2); ctx.fill();
        }
      } else if (scene === 'arcade') {
        const bg = ctx.createLinearGradient(0, 0, 0, H);
        bg.addColorStop(0, '#09071f'); bg.addColorStop(0.55, '#2b1055'); bg.addColorStop(0.56, '#140b2e'); bg.addColorStop(1, '#080416');
        ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
        const sunY = H * 0.42;
        const sg = ctx.createLinearGradient(0, sunY - 34, 0, sunY + 34);
        sg.addColorStop(0, '#fde047'); sg.addColorStop(0.55, '#fb7185'); sg.addColorStop(1, '#c026d3');
        ctx.fillStyle = sg; ctx.beginPath(); ctx.arc(W * 0.5, sunY, 34, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#2b1055';
        for (let sy = sunY + 4; sy < sunY + 34; sy += 6) ctx.fillRect(W * 0.5 - 36, sy, 72, 2);
        ctx.strokeStyle = '#22d3ee'; ctx.lineWidth = 1;
        const hor = H * 0.56;
        for (let i = -8; i <= 8; i++) {
          ctx.beginPath(); ctx.moveTo(W * 0.5 + i * 7, hor); ctx.lineTo(W * 0.5 + i * 36, H); ctx.stroke();
        }
        for (let r = 0; r < 7; r++) {
          const p = ((r + (f / count)) / 7);
          const y = hor + p * p * (H - hor);
          ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
        }
        const sx = W * 0.22 + ((f / count) * W * 0.56);
        const sy = H * 0.72 + Math.sin(t) * 6;
        ctx.fillStyle = '#f8fafc'; ctx.fillRect(sx - 10, sy - 4, 20, 8);
        ctx.fillStyle = '#38bdf8'; ctx.fillRect(sx - 4, sy - 7, 10, 4);
        ctx.fillStyle = '#f43f5e'; ctx.fillRect(sx - 14, sy - 2, 5, 4);
        ctx.fillStyle = '#1e293b'; ctx.fillRect(8, 8, 68, 12);
        ctx.fillStyle = '#34d399'; ctx.fillRect(10, 10, 40 + (f % 4) * 6, 8);
      } else if (scene === 'plasma') {
        for (let y = 0; y < H; y++) {
          for (let x = 0; x < W; x++) {
            const v1 = Math.sin(x * 0.055 + t);
            const v2 = Math.sin(y * 0.065 - t * 0.8);
            const v3 = Math.sin((x + y) * 0.04 + t);
            const dx = x - W * 0.5, dy = y - H * 0.5;
            const v4 = Math.sin(Math.sqrt(dx * dx + dy * dy) * 0.09 - t * 1.4);
            const v = (v1 + v2 + v3 + v4) * 0.25;
            const i = (y * W + x) * 4;
            d[i] = clamp(128 + 127 * Math.sin(v * Math.PI * 2.1), 0, 255);
            d[i + 1] = clamp(128 + 127 * Math.sin(v * Math.PI * 2.1 + 2.05), 0, 255);
            d[i + 2] = clamp(128 + 127 * Math.sin(v * Math.PI * 2.1 + 4.15), 0, 255);
            d[i + 3] = 255;
          }
        }
        ctx.putImageData(img, 0, 0);
      } else {
        ctx.fillStyle = '#0f172a'; ctx.fillRect(0, 0, W, H);
        ctx.fillStyle = '#1e293b';
        for (let y = 16; y < H; y += 26) ctx.fillRect(14, y, W - 28, 10);
        ctx.save(); ctx.translate(W * 0.34, H * 0.5); ctx.rotate(t * 0.5);
        const cols = ['#38bdf8', '#f59e0b', '#f43f5e', '#34d399'];
        for (let k = 0; k < 4; k++) {
          ctx.fillStyle = cols[k]; ctx.fillRect(-34 + k * 8, -34 + k * 8, 68 - k * 16, 14);
          ctx.rotate(Math.PI * 0.5);
        }
        ctx.restore();
        for (let b = 0; b < 4; b++) {
          const bx = W * 0.62 + b * 18;
          const by = H * 0.5 + Math.sin(t + b * 0.9) * 34;
          ctx.fillStyle = cols[b]; ctx.beginPath(); ctx.arc(bx, by, 10, 0, Math.PI * 2); ctx.fill();
        }
      }
      frames.push(new Uint8ClampedArray(ctx.getImageData(0, 0, W, H).data));
    }
    return frames;
  }

  function setStatus(txt) {
    if (els.statusPill) els.statusPill.textContent = txt;
  }

  function encodeCurrent(updateBaseline = true) {
    if (!state.framesRGBA.length) return;
    const opts = {
      paletteSize: state.paletteSize,
      mode: state.mode,
      lambda: state.lambda,
      ditherStrength: state.ditherStrength,
      frameReuse: state.frameReuse,
      delayCs: 11
    };
    const res = window.ChromaLZW.encodeSequence(state.framesRGBA, state.width, state.height, opts);
    state.result = res;

    if (updateBaseline) {
      if (state.mode === 'floyd') {
        state.baselineBytes = res.byteLength;
      } else {
        const base = window.ChromaLZW.encodeSequence(state.framesRGBA, state.width, state.height, {
          ...opts, mode: 'floyd'
        });
        state.baselineBytes = base.byteLength;
      }
    }

    if (state.gifBlobUrl) URL.revokeObjectURL(state.gifBlobUrl);
    const blob = new Blob([res.gifBytes], { type: 'image/gif' });
    state.gifBlobUrl = URL.createObjectURL(blob);
    if (els.liveGifImg) els.liveGifImg.src = state.gifBlobUrl;

    updateUI();
    renderStage();
    drawRdChart();
  }

  function updateUI() {
    const res = state.result;
    if (!res) return;
    const m = res.metrics;
    setStatus(`${state.mode.toUpperCase()} · ${m.kb} KB · ${m.encodeMs} ms`);
    if (els.savingsPill && state.baselineBytes) {
      const pct = ((state.baselineBytes - m.bytes) / state.baselineBytes) * 100;
      const sign = pct >= 0 ? '−' : '+';
      els.savingsPill.textContent = `${sign}${Math.abs(pct).toFixed(1)}% vs Floyd`;
    }
    els.kpiBytes.textContent = `${m.kb} KB`;
    els.kpiBpp.textContent = `${m.bpp} bpp`;
    els.kpiPsnr.textContent = `${m.psnr} dB`;
    els.kpiMse.textContent = `MSE ${m.mse}`;
    els.kpiPhrase.textContent = `${m.avgPhraseLen} px`;
    els.kpiTotalPhrases.textContent = `${m.totalPhrases.toLocaleString()} phrases`;
    els.kpiClears.textContent = String(m.dictClears);
    els.kpiReuse.textContent = `${m.reusedPct}% reuse`;

    els.frameScrubber.max = String(Math.max(0, state.framesRGBA.length - 1));
    els.frameScrubber.value = String(state.frameIdx);
    els.frameLabel.textContent = `Frame ${state.frameIdx + 1} / ${state.framesRGBA.length}`;

    els.paletteCountMeta.textContent = `${res.activeColors} colors` + (res.transparentIdx >= 0 ? ` (+trans #${res.transparentIdx})` : '');
    els.paletteSwatches.innerHTML = '';
    const frag = document.createDocumentFragment();
    for (let i = 0; i < res.activeColors; i++) {
      const [r, g, b] = getPaletteRGB(res.palette, i);
      const sw = document.createElement('span');
      sw.className = 'swatch';
      sw.style.background = `rgb(${r},${g},${b})`;
      sw.title = `#${i} ${toHex(r, g, b)}`;
      frag.appendChild(sw);
    }
    els.paletteSwatches.appendChild(frag);
    renderPhrases();
  }

  function renderPhrases() {
    const res = state.result;
    if (!res) return;
    const fr = res.frames[state.frameIdx] || res.frames[0];
    const lzw = fr.lzwResult;
    els.dictMeta.textContent = `Max ${lzw.maxDictSize}/4096 · ${lzw.phrasesEmitted} codes · ${lzw.dictClears} clears`;
    els.phraseList.innerHTML = '';
    const frag = document.createDocumentFragment();
    (lzw.topPhrases || []).forEach((p) => {
      const row = document.createElement('div');
      row.className = 'phrase-item';
      const codeEl = document.createElement('span');
      codeEl.className = 'phrase-code';
      codeEl.textContent = `#${p.code}`;
      const seqEl = document.createElement('div');
      seqEl.className = 'phrase-seq';
      (p.seq || []).slice(0, 14).forEach((idx) => {
        const chip = document.createElement('span');
        chip.className = 'phrase-chip';
        if (idx === res.transparentIdx) {
          chip.style.background = 'repeating-linear-gradient(45deg,#334155,#334155 3px,#0f172a 3px,#0f172a 6px)';
        } else {
          const [r, g, b] = getPaletteRGB(res.palette, idx);
          chip.style.background = `rgb(${r},${g},${b})`;
        }
        seqEl.appendChild(chip);
      });
      const metaEl = document.createElement('span');
      metaEl.style.color = '#94a3b8';
      metaEl.textContent = `${p.len}px ×${p.uses}`;
      row.append(codeEl, seqEl, metaEl);
      frag.appendChild(row);
    });
    els.phraseList.appendChild(frag);
  }

  function heatColor(bpp) {
    const t = clamp(bpp / 9.5, 0, 1);
    if (t < 0.25) { const u = t / 0.25; return [14 + u * 16, 30 + u * 130, 88 + u * 132]; }
    if (t < 0.55) { const u = (t - 0.25) / 0.3; return [30 + u * 210, 160 + u * 60, 220 - u * 160]; }
    const u = (t - 0.55) / 0.45; return [240 + u * 15, 220 - u * 175, 60 - u * 40];
  }

  function hslToRgb(h, s, l) {
    const c = (1 - Math.abs(2 * l - 1)) * s;
    const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
    const m = l - c / 2;
    let r = 0, g = 0, b = 0;
    if (h < 60) [r, g, b] = [c, x, 0];
    else if (h < 120) [r, g, b] = [x, c, 0];
    else if (h < 180) [r, g, b] = [0, c, x];
    else if (h < 240) [r, g, b] = [0, x, c];
    else if (h < 300) [r, g, b] = [x, 0, c];
    else [r, g, b] = [c, 0, x];
    return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
  }

  function renderStage() {
    const res = state.result;
    if (!res) return;
    const W = state.width, H = state.height;
    const fi = clamp(state.frameIdx, 0, res.frames.length - 1);
    const orig = state.framesRGBA[fi];
    const fr = res.frames[fi];
    const lzw = fr.lzwResult;

    if (state.view === 'gif') {
      els.stageCanvas.classList.add('hidden');
      els.splitHandle.classList.add('hidden');
      els.liveGifImg.classList.remove('hidden');
      els.stageLegend.textContent = 'Native GIF89a blob playback (browser decoder)';
      return;
    }

    els.liveGifImg.classList.add('hidden');
    els.stageCanvas.classList.remove('hidden');
    els.splitHandle.classList.toggle('hidden', state.view !== 'split');
    if (state.view === 'split') els.splitHandle.style.left = `${state.splitPos * 100}%`;

    offCanvas.width = W; offCanvas.height = H;
    const out = offCtx.createImageData(W, H);
    const dst = out.data;
    const splitX = Math.round(W * state.splitPos);

    if (state.view === 'split') {
      els.stageLegend.textContent = `Left: Original 24-bit · Right: ${state.mode.toUpperCase()} (${state.paletteSize} colors)`;
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          const p = (y * W + x) * 4;
          const src = x < splitX ? orig : fr.rendered;
          dst[p] = src[p]; dst[p + 1] = src[p + 1]; dst[p + 2] = src[p + 2]; dst[p + 3] = 255;
        }
      }
    } else if (state.view === 'heatmap') {
      els.stageLegend.textContent = 'LZW Bit-Cost Heatmap: Blue <1 bpp (reused runs) → Gold → Red >8 bpp (high entropy)';
      for (let i = 0; i < W * H; i++) {
        const [r, g, b] = heatColor(lzw.pixelBitCost[i]);
        const p = i * 4;
        dst[p] = r; dst[p + 1] = g; dst[p + 2] = b; dst[p + 3] = 255;
      }
    } else {
      els.stageLegend.textContent = 'LZW Phrase Segmentation: Each colored horizontal span is one emitted dictionary token';
      for (let i = 0; i < W * H; i++) {
        const pid = lzw.pixelPhraseId[i];
        const plen = lzw.pixelPhraseLen[i] || 1;
        const hue = (pid * 137.508) % 360;
        const light = clamp(0.32 + Math.min(plen, 14) * 0.032, 0.3, 0.78);
        const [r, g, b] = hslToRgb(hue, 0.78, light);
        const p = i * 4;
        dst[p] = r; dst[p + 1] = g; dst[p + 2] = b; dst[p + 3] = 255;
      }
    }
    offCtx.putImageData(out, 0, 0);

    const scale = 2;
    els.stageCanvas.width = W * scale; els.stageCanvas.height = H * scale;
    const ctx = els.stageCanvas.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(offCanvas, 0, 0, W * scale, H * scale);

    if (state.view === 'split') {
      const sx = splitX * scale;
      ctx.fillStyle = 'rgba(15,23,42,0.72)';
      ctx.fillRect(8, 8, 72, 20);
      ctx.fillRect(W * scale - 98, 8, 90, 20);
      ctx.fillStyle = '#e2e8f0'; ctx.font = 'bold 11px monospace';
      ctx.fillText('ORIGINAL', 16, 22);
      ctx.fillText(state.mode.toUpperCase(), W * scale - 90, 22);
      ctx.strokeStyle = '#38bdf8'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(sx, 0); ctx.lineTo(sx, H * scale); ctx.stroke();
    }
  }

  function runRdSweep() {
    if (!state.framesRGBA.length) return;
    const lambdas = [0.2, 0.6, 1.2, 2.2, 3.6, 5.5];
    const pts = [];
    const baseOpts = {
      paletteSize: state.paletteSize,
      ditherStrength: state.ditherStrength,
      frameReuse: state.frameReuse,
      delayCs: 11
    };
    for (const lam of lambdas) {
      const r = window.ChromaLZW.encodeSequence(state.framesRGBA, state.width, state.height, { ...baseOpts, mode: 'rd-lzw', lambda: lam });
      pts.push({ mode: 'rd-lzw', lambda: lam, kb: r.metrics.kb, psnr: r.metrics.psnr, avgPhraseLen: r.metrics.avgPhraseLen });
    }
    for (const m of ['floyd', 'bayer', 'nearest']) {
      const r = window.ChromaLZW.encodeSequence(state.framesRGBA, state.width, state.height, { ...baseOpts, mode: m, lambda: state.lambda });
      pts.push({ mode: m, lambda: null, kb: r.metrics.kb, psnr: r.metrics.psnr, avgPhraseLen: r.metrics.avgPhraseLen });
    }
    state.sweepData = pts;
    drawRdChart();
  }

  function drawRdChart() {
    const canvas = els.rdChart;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    const W = Math.max(240, Math.round(rect.width || 320));
    const H = Math.max(150, Math.round(rect.height || 170));
    canvas.width = W * dpr; canvas.height = H * dpr;
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, W, H);

    const pts = state.sweepData.slice();
    if (state.result) {
      pts.push({ mode: state.mode, lambda: state.lambda, kb: state.result.metrics.kb, psnr: state.result.metrics.psnr, current: true });
    }
    if (!pts.length) return;

    const pad = { l: 38, r: 14, t: 14, b: 26 };
    const pw = W - pad.l - pad.r, ph = H - pad.t - pad.b;
    const xs = pts.map((p) => p.kb), ys = pts.map((p) => p.psnr);
    const minX = Math.max(0, Math.min(...xs) * 0.88), maxX = Math.max(...xs) * 1.08 + 0.5;
    const minY = Math.min(...ys) - 1.2, maxY = Math.max(...ys) + 1.2;
    const sx = (v) => pad.l + ((v - minX) / Math.max(0.01, maxX - minX)) * pw;
    const sy = (v) => pad.t + ph - ((v - minY) / Math.max(0.01, maxY - minY)) * ph;

    ctx.strokeStyle = 'rgba(148,163,184,0.16)'; ctx.lineWidth = 1;
    for (let i = 0; i <= 4; i++) {
      const y = pad.t + (ph * i) / 4;
      ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(W - pad.r, y); ctx.stroke();
      const val = maxY - ((maxY - minY) * i) / 4;
      ctx.fillStyle = '#94a3b8'; ctx.font = '10px monospace';
      ctx.fillText(val.toFixed(1), 4, y + 3);
    }
    ctx.fillStyle = '#94a3b8'; ctx.font = '10px monospace';
    ctx.fillText(`${minX.toFixed(1)} KB`, pad.l, H - 7);
    ctx.fillText(`${maxX.toFixed(1)} KB`, W - pad.r - 44, H - 7);
    ctx.fillText('PSNR ↑ / Size →', pad.l + pw * 0.3, H - 7);

    const rdPts = state.sweepData.filter((p) => p.mode === 'rd-lzw').sort((a, b) => a.kb - b.kb);
    if (rdPts.length > 1) {
      ctx.strokeStyle = '#38bdf8'; ctx.lineWidth = 2; ctx.beginPath();
      rdPts.forEach((p, i) => (i === 0 ? ctx.moveTo(sx(p.kb), sy(p.psnr)) : ctx.lineTo(sx(p.kb), sy(p.psnr))));
      ctx.stroke();
    }

    const colors = { 'rd-lzw': '#38bdf8', floyd: '#f59e0b', bayer: '#a78bfa', nearest: '#94a3b8' };
    state.sweepData.forEach((p) => {
      ctx.fillStyle = colors[p.mode] || '#fff';
      ctx.beginPath(); ctx.arc(sx(p.kb), sy(p.psnr), p.mode === 'rd-lzw' ? 3.5 : 4.5, 0, Math.PI * 2); ctx.fill();
      if (p.mode !== 'rd-lzw') {
        ctx.fillStyle = '#cbd5e1'; ctx.font = '9px monospace';
        const lbl = p.mode; const tw = ctx.measureText(lbl).width; const lx = sx(p.kb) + 6 + tw > W - 4 ? sx(p.kb) - tw - 6 : sx(p.kb) + 6; ctx.fillText(lbl, lx, sy(p.psnr) + 3);
      }
    });

    if (state.result) {
      const cx = sx(state.result.metrics.kb), cy = sy(state.result.metrics.psnr);
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(cx, cy, 6.5, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = colors[state.mode] || '#38bdf8';
      ctx.beginPath(); ctx.arc(cx, cy, 3.5, 0, Math.PI * 2); ctx.fill();
    }
    if (els.rdLegend) {
      els.rdLegend.innerHTML = '<span style="color:#38bdf8">● RD-LZW</span> <span style="color:#f59e0b">● Floyd</span> <span style="color:#a78bfa">● Bayer</span> <span style="color:#94a3b8">● Nearest</span>';
    }
  }

  async function loadExperiments() {
    try {
      const r = await fetch('/api/experiments');
      const data = await r.json();
      const list = data.experiments || [];
      els.expCount.textContent = `${list.length} saved`;
      els.experimentsList.innerHTML = '';
      list.forEach((exp) => {
        const item = document.createElement('div');
        item.className = 'exp-item';
        const info = document.createElement('div');
        info.className = 'exp-info';
        const name = document.createElement('div');
        name.className = 'exp-name';
        name.textContent = exp.name;
        const meta = document.createElement('div');
        meta.style.cssText = 'font-size:10px;color:#94a3b8;font-family:monospace;';
        const m = exp.metrics || {};
        meta.textContent = `${exp.scene} · ${exp.mode} · ${exp.paletteSize}c · λ=${exp.lambda} · ${m.kb ?? '?'}KB / ${m.psnr ?? '?'}dB`;
        info.append(name, meta);
        info.addEventListener('click', () => applyExperiment(exp));
        const del = document.createElement('button');
        del.textContent = '×';
        del.style.cssText = 'background:transparent;border:none;color:#94a3b8;cursor:pointer;font-size:15px;padding:0 4px;';
        del.title = 'Delete experiment';
        del.addEventListener('click', async (e) => {
          e.stopPropagation();
          await fetch(`/api/experiments/${encodeURIComponent(exp.id)}`, { method: 'DELETE' });
          loadExperiments();
        });
        item.append(info, del);
        els.experimentsList.appendChild(item);
      });
    } catch (err) {
      console.error('Failed to load experiments:', err);
    }
  }

  function applyExperiment(exp) {
    if (['prism', 'arcade', 'plasma', 'kinetic'].includes(exp.scene)) {
      state.scene = exp.scene;
      state.width = 240; state.height = 150;
      state.framesRGBA = generateSceneFrames(state.scene, state.width, state.height, 8);
      state.frameIdx = 0;
      syncActiveButtons(els.sceneButtons, 'scene', state.scene);
    }
    state.mode = exp.mode || 'rd-lzw';
    state.paletteSize = exp.paletteSize || 64;
    state.lambda = exp.lambda !== undefined ? exp.lambda : 1.2;
    state.ditherStrength = exp.ditherStrength !== undefined ? exp.ditherStrength : 0.75;
    state.frameReuse = exp.frameReuse !== undefined ? !!exp.frameReuse : true;

    syncActiveButtons(els.modeButtons, 'mode', state.mode);
    els.lambdaSlider.value = state.lambda;
    els.lambdaVal.textContent = Number(state.lambda).toFixed(2);
    writePalette(state.paletteSize);
    writeDither(state.ditherStrength);
    els.reuseCheck.checked = state.frameReuse;
    encodeCurrent(true);
    setTimeout(runRdSweep, 30);
  }

  function syncActiveButtons(container, attr, val) {
    if (!container) return;
    container.querySelectorAll('button').forEach((b) => {
      b.classList.toggle('active', b.dataset[attr] === val);
    });
  }

  function wireEvents() {
    els.sceneButtons.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-scene]');
      if (!btn) return;
      state.scene = btn.dataset.scene;
      state.width = 240; state.height = 150;
      state.framesRGBA = generateSceneFrames(state.scene, state.width, state.height, 8);
      state.frameIdx = 0;
      syncActiveButtons(els.sceneButtons, 'scene', state.scene);
      encodeCurrent(true);
      setTimeout(runRdSweep, 40);
    });

    els.modeButtons.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-mode]');
      if (!btn) return;
      state.mode = btn.dataset.mode;
      syncActiveButtons(els.modeButtons, 'mode', state.mode);
      encodeCurrent(false);
    });

    els.viewTabs.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-view]');
      if (!btn) return;
      state.view = btn.dataset.view;
      syncActiveButtons(els.viewTabs, 'view', state.view);
      renderStage();
    });

    let sliderTimer = null;
    const scheduleEncode = (recomputeBase) => {
      clearTimeout(sliderTimer);
      sliderTimer = setTimeout(() => encodeCurrent(recomputeBase), 35);
    };

    els.lambdaSlider.addEventListener('input', () => {
      state.lambda = parseFloat(els.lambdaSlider.value);
      els.lambdaVal.textContent = state.lambda.toFixed(2);
      scheduleEncode(false);
    });
    els.paletteSlider.addEventListener('input', () => {
      state.paletteSize = readPalette();
      els.paletteVal.textContent = String(state.paletteSize);
      scheduleEncode(true);
    });
    els.ditherSlider.addEventListener('input', () => {
      state.ditherStrength = readDither();
      els.ditherVal.textContent = Math.round(state.ditherStrength * 100) + '%';
      scheduleEncode(true);
    });
    els.reuseCheck.addEventListener('change', () => {
      state.frameReuse = els.reuseCheck.checked;
      encodeCurrent(true);
    });

    els.btnPlay.addEventListener('click', () => {
      state.playing = !state.playing;
      els.btnPlay.textContent = state.playing ? 'Pause' : 'Play';
    });
    els.frameScrubber.addEventListener('input', () => {
      state.playing = false;
      els.btnPlay.textContent = 'Play';
      state.frameIdx = parseInt(els.frameScrubber.value, 10) || 0;
      els.frameLabel.textContent = `Frame ${state.frameIdx + 1} / ${state.framesRGBA.length}`;
      renderStage();
      renderPhrases();
    });

    els.btnSweep.addEventListener('click', () => {
      setStatus('Running RD sweep...');
      setTimeout(() => { runRdSweep(); updateUI(); }, 20);
    });

    els.btnExportGif.addEventListener('click', () => {
      if (!state.gifBlobUrl) return;
      const a = document.createElement('a');
      a.href = state.gifBlobUrl;
      a.download = `chromalzw-${state.scene}-${state.mode}-${state.paletteSize}c.gif`;
      a.click();
    });

    els.fileUpload.addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const img = new Image();
      img.onload = () => {
        const maxW = 240, maxH = 160;
        const ratio = Math.min(maxW / img.width, maxH / img.height, 1);
        state.width = Math.max(48, Math.round(img.width * ratio));
        state.height = Math.max(48, Math.round(img.height * ratio));
        const c = document.createElement('canvas');
        c.width = state.width; c.height = state.height;
        c.getContext('2d').drawImage(img, 0, 0, state.width, state.height);
        state.scene = 'upload';
        state.framesRGBA = [new Uint8ClampedArray(c.getContext('2d').getImageData(0, 0, state.width, state.height).data)];
        state.frameIdx = 0;
        syncActiveButtons(els.sceneButtons, 'scene', '');
        encodeCurrent(true);
        setTimeout(runRdSweep, 40);
      };
      img.src = URL.createObjectURL(file);
    });

    const updateSplitFromClientX = (clientX) => {
      const rect = els.stageCanvas.getBoundingClientRect();
      if (!rect.width) return;
      state.splitPos = clamp((clientX - rect.left) / rect.width, 0.05, 0.95);
      renderStage();
    };
    els.splitHandle.addEventListener('pointerdown', (e) => {
      state.draggingSplit = true; e.preventDefault();
    });
    window.addEventListener('pointermove', (e) => {
      if (state.draggingSplit) updateSplitFromClientX(e.clientX);
    });
    window.addEventListener('pointerup', () => { state.draggingSplit = false; });

    els.stageCanvas.addEventListener('mousemove', (e) => {
      if (!state.result) return;
      const rect = els.stageCanvas.getBoundingClientRect();
      const px = clamp(Math.floor(((e.clientX - rect.left) / rect.width) * state.width), 0, state.width - 1);
      const py = clamp(Math.floor(((e.clientY - rect.top) / rect.height) * state.height), 0, state.height - 1);
      const idxPos = py * state.width + px;
      const fr = state.result.frames[state.frameIdx] || state.result.frames[0];
      const palIdx = fr.indices[idxPos];
      const [r, g, b] = getPaletteRGB(state.result.palette, palIdx);
      const code = fr.lzwResult.pixelCode[idxPos];
      const plen = fr.lzwResult.pixelPhraseLen[idxPos];
      const cost = fr.lzwResult.pixelBitCost[idxPos];
      els.hoverReadout.textContent = `(${px},${py}) · pal #${palIdx} ${toHex(r, g, b)} · LZW #${code} · len ${plen} · ${cost.toFixed(2)} bpp`;
    });

    els.saveForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!state.result) return;
      const name = (els.expNameInput.value || '').trim() || `${state.scene} ${state.mode} λ=${state.lambda}`;
      await fetch('/api/experiments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          scene: state.scene,
          mode: state.mode,
          paletteSize: state.paletteSize,
          lambda: state.lambda,
          ditherStrength: state.ditherStrength,
          frameReuse: state.frameReuse,
          metrics: state.result.metrics
        })
      });
      els.expNameInput.value = '';
      loadExperiments();
    });
  }

  function startPlaybackLoop() {
    setInterval(() => {
      if (!state.playing || state.framesRGBA.length <= 1 || state.view === 'gif') return;
      state.frameIdx = (state.frameIdx + 1) % state.framesRGBA.length;
      els.frameScrubber.value = String(state.frameIdx);
      els.frameLabel.textContent = `Frame ${state.frameIdx + 1} / ${state.framesRGBA.length}`;
      renderStage();
      renderPhrases();
    }, 180);
  }

  function init() {
    els.lambdaVal.textContent = state.lambda.toFixed(2);
    writePalette(state.paletteSize);
    writeDither(state.ditherStrength);
    state.framesRGBA = generateSceneFrames(state.scene, state.width, state.height, 8);
    wireEvents();
    encodeCurrent(true);
    loadExperiments();
    startPlaybackLoop();
    setTimeout(runRdSweep, 120);
  }

  window.addEventListener('DOMContentLoaded', init);
})();
