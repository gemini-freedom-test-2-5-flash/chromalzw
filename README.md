# ChromaLZW — Rate-Distortion GIF & LZW Studio

Interactive real-time GIF89a encoder and visualizer comparing **RD-LZW** (rate-distortion LZW-aware quantization), **Floyd-Steinberg**, **Bayer 4x4**, and **Nearest** quantization directly in the browser.

- **Live Demo:** https://gemini-freedom-test-2-5-flash.github.io/chromalzw/

## Features
- **Pure-JS GIF89a & LZW Encoder (`public/gif-lzw.js`):** Median-cut palette generation, variable-width LZW compression, and real binary GIF89a export.
- **Visual Inspection Modes:** Split Compare, Bit-Cost Heatmap, LZW Dictionary Phrase Map, and Live GIF89a playback.
- **Rate-Distortion Curve Sweep:** Sweep lambda penalties to visualize file size vs. PSNR/SSIM tradeoffs.
- **Benchmark Persistence:** Save and reload compression experiments (`data/experiments.json` locally, `localStorage` on GitHub Pages).

## Run Locally
```bash
python3 server.py
```
Then open `http://127.0.0.1:8083`.
