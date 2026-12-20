(function (root) {
  'use strict';

  const BAYER_4X4 = [
     0,  8,  2, 10,
    12,  4, 14,  6,
     3, 11,  1,  9,
    15,  7, 13,  5
  ];

  function clampByte(v) {
    return v < 0 ? 0 : (v > 255 ? 255 : v);
  }

  function perceptualDistSq(r1, g1, b1, r2, g2, b2) {
    const dr = r1 - r2;
    const dg = g1 - g2;
    const db = b1 - b2;
    return (2 * dr * dr + 4 * dg * dg + 3 * db * db) / 9;
  }

  function buildPaletteMedianCut(framesRGBA, maxColors) {
    // Sample pixels evenly across frames for fast median-cut palette generation
    const samples = [];
    const totalPixels = framesRGBA.reduce((acc, f) => acc + f.length / 4, 0);
    const stride = Math.max(1, Math.floor(totalPixels / 16000));
    for (let fi = 0; fi < framesRGBA.length; fi++) {
      const data = framesRGBA[fi];
      for (let p = 0; p < data.length; p += 4 * stride) {
        samples.push([data[p], data[p + 1], data[p + 2]]);
      }
    }
    if (samples.length === 0) {
      return new Uint8Array(maxColors * 3);
    }

    function makeBox(pts) {
      let rMin = 255, rMax = 0, gMin = 255, gMax = 0, bMin = 255, bMax = 0;
      for (let i = 0; i < pts.length; i++) {
        const c = pts[i];
        if (c[0] < rMin) rMin = c[0];
        if (c[0] > rMax) rMax = c[0];
        if (c[1] < gMin) gMin = c[1];
        if (c[1] > gMax) gMax = c[1];
        if (c[2] < bMin) bMin = c[2];
        if (c[2] > bMax) bMax = c[2];
      }
      const rRange = (rMax - rMin) * 1.0;
      const gRange = (gMax - gMin) * 1.35;
      const bRange = (bMax - bMin) * 1.15;
      let axis = 0;
      let maxRange = rRange;
      if (gRange > maxRange) { maxRange = gRange; axis = 1; }
      if (bRange > maxRange) { maxRange = bRange; axis = 2; }
      return { pts, axis, range: maxRange, priority: maxRange * Math.sqrt(pts.length) };
    }

    const boxes = [makeBox(samples)];
    while (boxes.length < maxColors) {
      let bestIdx = -1;
      let bestPri = -1;
      for (let i = 0; i < boxes.length; i++) {
        if (boxes[i].pts.length >= 2 && boxes[i].range > 0 && boxes[i].priority > bestPri) {
          bestPri = boxes[i].priority;
          bestIdx = i;
        }
      }
      if (bestIdx === -1) break;
      const box = boxes.splice(bestIdx, 1)[0];
      const axis = box.axis;
      box.pts.sort((a, b) => a[axis] - b[axis]);
      const mid = box.pts.length >> 1;
      boxes.push(makeBox(box.pts.slice(0, mid)));
      boxes.push(makeBox(box.pts.slice(mid)));
    }

    const palette = new Uint8Array(maxColors * 3);
    for (let i = 0; i < boxes.length; i++) {
      const pts = boxes[i].pts;
      let sr = 0, sg = 0, sb = 0;
      for (let j = 0; j < pts.length; j++) {
        sr += pts[j][0];
        sg += pts[j][1];
        sb += pts[j][2];
      }
      const n = pts.length || 1;
      palette[i * 3] = Math.round(sr / n);
      palette[i * 3 + 1] = Math.round(sg / n);
      palette[i * 3 + 2] = Math.round(sb / n);
    }
    return palette;
  }

  function findNearestColor(r, g, b, palette, numColors) {
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < numColors; i++) {
      const d = perceptualDistSq(r, g, b, palette[i * 3], palette[i * 3 + 1], palette[i * 3 + 2]);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    return bestIdx;
  }

  function findTopKColors(r, g, b, palette, numColors, k, outIdx, outDist) {
    let count = 0;
    for (let i = 0; i < numColors; i++) {
      const d = perceptualDistSq(r, g, b, palette[i * 3], palette[i * 3 + 1], palette[i * 3 + 2]);
      if (count < k) {
        let pos = count;
        while (pos > 0 && d < outDist[pos - 1]) {
          outDist[pos] = outDist[pos - 1];
          outIdx[pos] = outIdx[pos - 1];
          pos--;
        }
        outDist[pos] = d;
        outIdx[pos] = i;
        count++;
      } else if (d < outDist[k - 1]) {
        let pos = k - 1;
        while (pos > 0 && d < outDist[pos - 1]) {
          outDist[pos] = outDist[pos - 1];
          outIdx[pos] = outIdx[pos - 1];
          pos--;
        }
        outDist[pos] = d;
        outIdx[pos] = i;
      }
    }
    return count;
  }

  // Fast Trie-backed GIF89a LZW encoder with live phrase & per-pixel telemetry
  class LiveLZWEncoder {
    constructor(minCodeSize, pixelCount) {
      this.minCodeSize = Math.max(2, minCodeSize);
      this.clearCode = 1 << this.minCodeSize;
      this.eoiCode = this.clearCode + 1;
      this.firstChild = new Int32Array(4096);
      this.nextSibling = new Int32Array(4096);
      this.childByte = new Uint8Array(4096);
      this.parentCode = new Int32Array(4096);
      this.phraseLen = new Uint16Array(4096);
      this.usageCount = new Uint32Array(4096);

      this.bytes = [];
      this.bitBuf = 0;
      this.bitCount = 0;
      this.totalBits = 0;
      this.dictClears = 0;
      this.maxDictSize = this.eoiCode + 1;
      this.phrasesEmitted = 0;
      this.emittedHistory = []; // { code, startPixel, len, bits }

      this.pixelBitCost = new Float32Array(pixelCount);
      this.pixelPhraseId = new Int32Array(pixelCount);
      this.pixelPhraseLen = new Uint16Array(pixelCount);
      this.pixelCode = new Uint16Array(pixelCount);
      this.pixelCursor = 0;
      this.phraseStartPixel = 0;
      this.prefix = -1;

      this.resetTable();
      this.emitCode(this.clearCode);
    }

    resetTable() {
      this.firstChild.fill(-1);
      this.parentCode.fill(-1);
      this.phraseLen.fill(0);
      for (let i = 0; i < this.clearCode; i++) {
        this.phraseLen[i] = 1;
        this.childByte[i] = i;
      }
      this.nextCode = this.eoiCode + 1;
      this.codeSize = this.minCodeSize + 1;
    }

    findChild(prefix, sym) {
      if (prefix < 0) return sym;
      let c = this.firstChild[prefix];
      while (c !== -1) {
        if (this.childByte[c] === sym) return c;
        c = this.nextSibling[c];
      }
      return -1;
    }

    hasChildren(code) {
      return code >= 0 && this.firstChild[code] !== -1;
    }

    emitCode(code) {
      this.bitBuf |= (code << this.bitCount);
      this.bitCount += this.codeSize;
      this.totalBits += this.codeSize;
      while (this.bitCount >= 8) {
        this.bytes.push(this.bitBuf & 0xFF);
        this.bitBuf >>>= 8;
        this.bitCount -= 8;
      }
    }

    reconstructPhrase(code) {
      const seq = [];
      let cur = code;
      let guard = 0;
      while (cur >= 0 && guard < 128) {
        seq.push(this.childByte[cur]);
        cur = this.parentCode[cur];
        guard++;
      }
      seq.reverse();
      return seq;
    }

    recordEmittedPhrase(code, bitsUsed) {
      const start = this.phraseStartPixel;
      const end = this.pixelCursor;
      const len = Math.max(1, end - start);
      const bpp = bitsUsed / len;
      const pid = this.phrasesEmitted++;
      this.usageCount[code]++;
      for (let p = start; p < end; p++) {
        this.pixelBitCost[p] = bpp;
        this.pixelPhraseId[p] = pid;
        this.pixelPhraseLen[p] = len;
        this.pixelCode[p] = code;
      }
      if (this.emittedHistory.length < 40000) {
        this.emittedHistory.push({ pid, code, start, len, bits: bitsUsed });
      }
      this.phraseStartPixel = end;
    }

    pushSymbol(sym) {
      if (this.prefix === -1) {
        this.prefix = sym;
        this.phraseStartPixel = this.pixelCursor;
        this.pixelCursor++;
        return;
      }
      const existing = this.findChild(this.prefix, sym);
      if (existing !== -1) {
        this.prefix = existing;
        this.pixelCursor++;
        return;
      }
      // Phrase terminated: emit current prefix
      const emittedBits = this.codeSize;
      const emittedCode = this.prefix;
      this.emitCode(emittedCode);
      this.recordEmittedPhrase(emittedCode, emittedBits);

      if (this.nextCode < 4096) {
        const newCode = this.nextCode++;
        this.childByte[newCode] = sym;
        this.nextSibling[newCode] = this.firstChild[this.prefix];
        this.firstChild[this.prefix] = newCode;
        this.parentCode[newCode] = this.prefix;
        this.phraseLen[newCode] = this.phraseLen[this.prefix] + 1;
        if (this.nextCode > this.maxDictSize) this.maxDictSize = this.nextCode;
        if (this.nextCode > (1 << this.codeSize) && this.codeSize < 12) {
          this.codeSize++;
        }
      } else {
        this.emitCode(this.clearCode);
        this.dictClears++;
        this.resetTable();
      }
      this.prefix = sym;
      this.pixelCursor++;
    }

    finish() {
      if (this.prefix !== -1) {
        const emittedBits = this.codeSize;
        this.emitCode(this.prefix);
        this.recordEmittedPhrase(this.prefix, emittedBits);
      }
      this.emitCode(this.eoiCode);
      if (this.bitCount > 0) {
        this.bytes.push(this.bitBuf & 0xFF);
        this.bitBuf = 0;
        this.bitCount = 0;
      }
      // Extract top phrases by usage & length from final active dictionary
      const topPhrases = [];
      for (let c = this.eoiCode + 1; c < this.nextCode; c++) {
        if (this.usageCount[c] > 0 || this.phraseLen[c] >= 4) {
          topPhrases.push({
            code: c,
            len: this.phraseLen[c],
            uses: this.usageCount[c],
            seq: this.reconstructPhrase(c).slice(0, 24)
          });
        }
      }
      topPhrases.sort((a, b) => (b.uses * b.len) - (a.uses * a.len));
      return {
        lzwBytes: new Uint8Array(this.bytes),
        totalBits: this.totalBits,
        dictClears: this.dictClears,
        maxDictSize: this.maxDictSize,
        phrasesEmitted: this.phrasesEmitted,
        avgPhraseLen: this.pixelCursor / Math.max(1, this.phrasesEmitted),
        pixelBitCost: this.pixelBitCost,
        pixelPhraseId: this.pixelPhraseId,
        pixelPhraseLen: this.pixelPhraseLen,
        pixelCode: this.pixelCode,
        topPhrases: topPhrases.slice(0, 14)
      };
    }
  }

  function quantizeFrameStandard(rgba, width, height, palette, numColors, mode, ditherStrength, prevRendered, transparentIdx, reuseThresholdSq) {
    const n = width * height;
    const indices = new Uint8Array(n);
    const rendered = new Uint8ClampedArray(n * 4);
    const errBuf = mode === 'floyd' ? new Float32Array(n * 3) : null;

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const pi = y * width + x;
        const o4 = pi * 4;
        let r = rgba[o4];
        let g = rgba[o4 + 1];
        let b = rgba[o4 + 2];

        if (prevRendered && transparentIdx >= 0) {
          const pr = prevRendered[o4];
          const pg = prevRendered[o4 + 1];
          const pb = prevRendered[o4 + 2];
          if (perceptualDistSq(r, g, b, pr, pg, pb) <= reuseThresholdSq) {
            indices[pi] = transparentIdx;
            rendered[o4] = pr; rendered[o4 + 1] = pg; rendered[o4 + 2] = pb; rendered[o4 + 3] = 255;
            continue;
          }
        }

        if (mode === 'bayer') {
          const spread = 34 * ditherStrength;
          const threshold = (BAYER_4X4[(y & 3) * 4 + (x & 3)] / 16 - 0.46875) * spread;
          r = clampByte(r + threshold);
          g = clampByte(g + threshold);
          b = clampByte(b + threshold);
        } else if (mode === 'floyd') {
          const e3 = pi * 3;
          r = clampByte(r + errBuf[e3]);
          g = clampByte(g + errBuf[e3 + 1]);
          b = clampByte(b + errBuf[e3 + 2]);
        }

        const idx = findNearestColor(r, g, b, palette, numColors);
        indices[pi] = idx;
        const qr = palette[idx * 3];
        const qg = palette[idx * 3 + 1];
        const qb = palette[idx * 3 + 2];
        rendered[o4] = qr; rendered[o4 + 1] = qg; rendered[o4 + 2] = qb; rendered[o4 + 3] = 255;

        if (mode === 'floyd' && ditherStrength > 0) {
          const er = (r - qr) * ditherStrength;
          const eg = (g - qg) * ditherStrength;
          const eb = (b - qb) * ditherStrength;
          if (x + 1 < width) {
            const k = (pi + 1) * 3;
            errBuf[k] += er * 7 / 16; errBuf[k + 1] += eg * 7 / 16; errBuf[k + 2] += eb * 7 / 16;
          }
          if (y + 1 < height) {
            if (x > 0) {
              const k = (pi + width - 1) * 3;
              errBuf[k] += er * 3 / 16; errBuf[k + 1] += eg * 3 / 16; errBuf[k + 2] += eb * 3 / 16;
            }
            {
              const k = (pi + width) * 3;
              errBuf[k] += er * 5 / 16; errBuf[k + 1] += eg * 5 / 16; errBuf[k + 2] += eb * 5 / 16;
            }
            if (x + 1 < width) {
              const k = (pi + width + 1) * 3;
              errBuf[k] += er * 1 / 16; errBuf[k + 1] += eg * 1 / 16; errBuf[k + 2] += eb * 1 / 16;
            }
          }
        }
      }
    }
    return { indices, rendered };
  }

  // Supergif-inspired Rate-Distortion LZW Quantization
  function encodeFrameRDLZW(rgba, width, height, palette, numColors, minCodeSize, lambda, ditherStrength, prevRendered, transparentIdx) {
    const n = width * height;
    const indices = new Uint8Array(n);
    const rendered = new Uint8ClampedArray(n * 4);
    const errBuf = new Float32Array(n * 3);
    const lzw = new LiveLZWEncoder(minCodeSize, n);

    const topIdx = new Int32Array(8);
    const topDist = new Float64Array(8);
    const candSet = new Int32Array(32);
    const seenStamp = new Int32Array(256);
    let stamp = 1;

    // Scale lambda into perceptual MSE per bit
    const bitWeight = lambda * 58.0;
    // Gently damp error diffusion at high lambda so phrase coherence dominates cleanly
    const effDither = ditherStrength * Math.max(0.18, 1.0 - lambda * 0.22);
    const errClamp = 42;
    let prevSym = -1;

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const pi = y * width + x;
        const o4 = pi * 4;
        const e3 = pi * 3;
        const origR = rgba[o4];
        const origG = rgba[o4 + 1];
        const origB = rgba[o4 + 2];

        const tr = clampByte(origR + Math.max(-errClamp, Math.min(errClamp, errBuf[e3])));
        const tg = clampByte(origG + Math.max(-errClamp, Math.min(errClamp, errBuf[e3 + 1])));
        const tb = clampByte(origB + Math.max(-errClamp, Math.min(errClamp, errBuf[e3 + 2])));

        stamp++;
        let candCount = 0;

        // 1. Top-6 nearest palette colors to target
        const k = findTopKColors(tr, tg, tb, palette, numColors, Math.min(6, numColors), topIdx, topDist);
        for (let i = 0; i < k; i++) {
          const sym = topIdx[i];
          seenStamp[sym] = stamp;
          candSet[candCount++] = sym;
        }

        // 2. Existing LZW dictionary continuations from current prefix
        if (lzw.prefix >= 0 && lambda > 0) {
          let c = lzw.firstChild[lzw.prefix];
          let added = 0;
          while (c !== -1 && added < 16 && candCount < 28) {
            const sym = lzw.childByte[c];
            if ((sym < numColors || sym === transparentIdx) && seenStamp[sym] !== stamp) {
              seenStamp[sym] = stamp;
              candSet[candCount++] = sym;
              added++;
            }
            c = lzw.nextSibling[c];
          }
        }

        // 3. Previous pixel symbol (encourages smooth horizontal runs & dictionary building)
        if (prevSym >= 0 && prevSym < numColors && seenStamp[prevSym] !== stamp && candCount < 30) {
          seenStamp[prevSym] = stamp;
          candSet[candCount++] = prevSym;
        }

        // 4. Inter-frame transparency reuse candidate
        if (prevRendered && transparentIdx >= 0 && seenStamp[transparentIdx] !== stamp && candCount < 32) {
          seenStamp[transparentIdx] = stamp;
          candSet[candCount++] = transparentIdx;
        }

        let bestSym = topIdx[0];
        let bestCost = Infinity;
        let bestR = palette[bestSym * 3];
        let bestG = palette[bestSym * 3 + 1];
        let bestB = palette[bestSym * 3 + 2];

        for (let i = 0; i < candCount; i++) {
          const sym = candSet[i];
          let cr, cg, cb;
          if (sym === transparentIdx && prevRendered) {
            cr = prevRendered[o4];
            cg = prevRendered[o4 + 1];
            cb = prevRendered[o4 + 2];
          } else {
            cr = palette[sym * 3];
            cg = palette[sym * 3 + 1];
            cb = palette[sym * 3 + 2];
          }

          // Blend target distortion and raw pixel distortion to prevent blurry drift
          const dTarget = perceptualDistSq(tr, tg, tb, cr, cg, cb);
          const dOrig = perceptualDistSq(origR, origG, origB, cr, cg, cb);
          const distortion = 0.65 * dTarget + 0.35 * dOrig;

          let bitCost = 0;
          if (lzw.prefix >= 0) {
            const child = lzw.findChild(lzw.prefix, sym);
            if (child !== -1) {
              // Continuing an existing phrase emits 0 flush bits right now;
              // slight preference if child itself has outgoing continuations
              bitCost = lzw.hasChildren(child) ? -0.45 : 0.0;
            } else {
              // Breaking phrase flushes codeSize bits
              bitCost = lzw.codeSize;
              // Slight discount if repeating prevSym (helps seed new runs cleanly)
              if (sym === prevSym) bitCost *= 0.88;
            }
          }

          const totalCost = distortion + bitWeight * bitCost;
          if (totalCost < bestCost) {
            bestCost = totalCost;
            bestSym = sym;
            bestR = cr; bestG = cg; bestB = cb;
          }
        }

        indices[pi] = bestSym;
        rendered[o4] = bestR; rendered[o4 + 1] = bestG; rendered[o4 + 2] = bestB; rendered[o4 + 3] = 255;
        lzw.pushSymbol(bestSym);
        prevSym = bestSym;

        if (effDither > 0 && bestSym !== transparentIdx) {
          const er = (tr - bestR) * effDither;
          const eg = (tg - bestG) * effDither;
          const eb = (tb - bestB) * effDither;
          if (x + 1 < width) {
            const k = (pi + 1) * 3;
            errBuf[k] += er * 7 / 16; errBuf[k + 1] += eg * 7 / 16; errBuf[k + 2] += eb * 7 / 16;
          }
          if (y + 1 < height) {
            if (x > 0) {
              const k = (pi + width - 1) * 3;
              errBuf[k] += er * 3 / 16; errBuf[k + 1] += eg * 3 / 16; errBuf[k + 2] += eb * 3 / 16;
            }
            {
              const k = (pi + width) * 3;
              errBuf[k] += er * 5 / 16; errBuf[k + 1] += eg * 5 / 16; errBuf[k + 2] += eb * 5 / 16;
            }
            if (x + 1 < width) {
              const k = (pi + width + 1) * 3;
              errBuf[k] += er * 1 / 16; errBuf[k + 1] += eg * 1 / 16; errBuf[k + 2] += eb * 1 / 16;
            }
          }
        }
      }
    }

    return { indices, rendered, lzwResult: lzw.finish() };
  }

  function computeQualityMetrics(origFrames, renderedFrames) {
    let sumSq = 0;
    let count = 0;
    for (let fi = 0; fi < origFrames.length; fi++) {
      const a = origFrames[fi];
      const b = renderedFrames[fi];
      for (let i = 0; i < a.length; i += 4) {
        const dr = a[i] - b[i];
        const dg = a[i + 1] - b[i + 1];
        const db = a[i + 2] - b[i + 2];
        sumSq += dr * dr + dg * dg + db * db;
        count += 3;
      }
    }
    const mse = sumSq / Math.max(1, count);
    const psnr = mse < 1e-6 ? 99.0 : 10 * Math.log10((255 * 255) / mse);
    return { mse, psnr };
  }

  function packGIF89a(width, height, palette, paletteBits, frameLzwList, delayCs, transparentIdx) {
    const out = [];
    function pushU16(v) { out.push(v & 0xFF, (v >> 8) & 0xFF); }
    // Header GIF89a
    out.push(0x47, 0x49, 0x46, 0x38, 0x39, 0x61);
    // Logical Screen Descriptor
    pushU16(width);
    pushU16(height);
    const packedGCT = 0x80 | (7 << 4) | (paletteBits - 1);
    out.push(packedGCT, 0, 0);
    // Global Color Table
    const tableEntries = 1 << paletteBits;
    for (let i = 0; i < tableEntries * 3; i++) {
      out.push(i < palette.length ? palette[i] : 0);
    }
    // Netscape looping extension for animated GIFs
    if (frameLzwList.length > 1) {
      out.push(0x21, 0xFF, 0x0B);
      const tag = 'NETSCAPE2.0';
      for (let i = 0; i < tag.length; i++) out.push(tag.charCodeAt(i));
      out.push(0x03, 0x01, 0x00, 0x00, 0x00);
    }
    const minCodeSize = Math.max(2, paletteBits);
    for (let fi = 0; fi < frameLzwList.length; fi++) {
      const useTrans = fi > 0 && transparentIdx >= 0;
      // Graphic Control Extension
      out.push(0x21, 0xF9, 0x04);
      out.push((1 << 2) | (useTrans ? 1 : 0)); // disposal=1 (do not dispose)
      pushU16(delayCs);
      out.push(useTrans ? transparentIdx : 0);
      out.push(0x00);
      // Image Descriptor
      out.push(0x2C);
      pushU16(0); pushU16(0); pushU16(width); pushU16(height);
      out.push(0x00);
      // Image Data
      out.push(minCodeSize);
      const data = frameLzwList[fi];
      let offset = 0;
      while (offset < data.length) {
        const chunk = Math.min(255, data.length - offset);
        out.push(chunk);
        for (let k = 0; k < chunk; k++) out.push(data[offset + k]);
        offset += chunk;
      }
      out.push(0x00);
    }
    // Trailer
    out.push(0x3B);
    return new Uint8Array(out);
  }

  function encodeSequence(framesRGBA, width, height, options) {
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const paletteSize = options.paletteSize || 64;
    const paletteBits = Math.max(2, Math.min(8, Math.ceil(Math.log2(paletteSize))));
    const tableEntries = 1 << paletteBits;
    const mode = options.mode || 'rd-lzw';
    const lambda = options.lambda !== undefined ? options.lambda : 1.2;
    const ditherStrength = options.ditherStrength !== undefined ? options.ditherStrength : 0.75;
    const frameReuse = options.frameReuse !== undefined ? options.frameReuse : true;
    const delayCs = options.delayCs || 9;

    const allowTransparency = framesRGBA.length > 1 && frameReuse;
    const transparentIdx = allowTransparency ? tableEntries - 1 : -1;
    const activeColors = allowTransparency ? tableEntries - 1 : tableEntries;

    const palette = options.palette || buildPaletteMedianCut(framesRGBA, activeColors);
    const minCodeSize = Math.max(2, paletteBits);

    const frameResults = [];
    const renderedFrames = [];
    const lzwByteList = [];
    let prevRendered = null;
    let totalPhrases = 0;
    let totalClears = 0;
    let maxDict = 0;
    let totalReusedPixels = 0;
    const totalPixels = framesRGBA.length * width * height;

    for (let fi = 0; fi < framesRGBA.length; fi++) {
      let indices, rendered, lzwResult;
      if (mode === 'rd-lzw') {
        const r = encodeFrameRDLZW(
          framesRGBA[fi], width, height, palette, activeColors,
          minCodeSize, lambda, ditherStrength, prevRendered, transparentIdx
        );
        indices = r.indices;
        rendered = r.rendered;
        lzwResult = r.lzwResult;
      } else {
        const reuseThresh = allowTransparency ? 18 : -1;
        const q = quantizeFrameStandard(
          framesRGBA[fi], width, height, palette, activeColors,
          mode, ditherStrength, prevRendered, transparentIdx, reuseThresh
        );
        indices = q.indices;
        rendered = q.rendered;
        const enc = new LiveLZWEncoder(minCodeSize, width * height);
        for (let i = 0; i < indices.length; i++) enc.pushSymbol(indices[i]);
        lzwResult = enc.finish();
      }

      if (allowTransparency && fi > 0) {
        for (let i = 0; i < indices.length; i++) {
          if (indices[i] === transparentIdx) totalReusedPixels++;
        }
      }

      frameResults.push({ indices, rendered, lzwResult });
      renderedFrames.push(rendered);
      lzwByteList.push(lzwResult.lzwBytes);
      totalPhrases += lzwResult.phrasesEmitted;
      totalClears += lzwResult.dictClears;
      if (lzwResult.maxDictSize > maxDict) maxDict = lzwResult.maxDictSize;
      prevRendered = rendered;
    }

    const gifBytes = packGIF89a(width, height, palette, paletteBits, lzwByteList, delayCs, transparentIdx);
    const { mse, psnr } = computeQualityMetrics(framesRGBA, renderedFrames);
    const elapsedMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;

    return {
      gifBytes,
      byteLength: gifBytes.length,
      palette,
      activeColors,
      transparentIdx,
      frames: frameResults,
      metrics: {
        bytes: gifBytes.length,
        kb: +(gifBytes.length / 1024).toFixed(2),
        psnr: +psnr.toFixed(2),
        mse: +mse.toFixed(1),
        avgPhraseLen: +(totalPixels / Math.max(1, totalPhrases)).toFixed(2),
        totalPhrases,
        dictClears: totalClears,
        maxDictSize: maxDict,
        reusedPct: +(100 * totalReusedPixels / Math.max(1, totalPixels)).toFixed(1),
        bpp: +((gifBytes.length * 8) / Math.max(1, totalPixels)).toFixed(2),
        encodeMs: Math.round(elapsedMs)
      }
    };
  }

  const api = {
    buildPaletteMedianCut,
    encodeSequence,
    perceptualDistSq
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.ChromaLZW = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
