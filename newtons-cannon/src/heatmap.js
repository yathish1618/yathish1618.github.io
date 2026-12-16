/**
 * 2D Canvas orbit sweep heatmap visualization.
 * 
 * Renders the sweep results as a color-mapped grid:
 *   X-axis: RAAN (0°-360°)
 *   Y-axis: Inclination (0°-180°)
 *   Color: clearance margin (green=clear, yellow=tight, red=obstructed)
 */

export class Heatmap {
  /**
   * @param {HTMLCanvasElement} canvas - Canvas element to render on
   */
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.data = null;
    this.selectedCell = null;
    this.hoveredCell = null;
    this.onClick = null; // callback(incDeg, raanDeg, clearanceM)
    this.onHover = null; // callback(incDeg, raanDeg, clearanceM) or null for mouse leave

    this._setupEvents();
  }

  /**
   * Render sweep results.
   * @param {{ grid: Float32Array, incSteps: number, raanSteps: number, incStep: number, raanStep: number, clearCount: number, totalCount: number }} data
   */
  render(data) {
    this.data = data;
    this._draw();
  }

  _draw() {
    if (!this.data) return;

    const { grid, incSteps, raanSteps, incStep, raanStep } = this.data;
    const canvas = this.canvas;
    const ctx = this.ctx;

    // Layout: margins for labels
    const marginLeft = 55;
    const marginBottom = 40;
    const marginTop = 10;
    const marginRight = 80; // Space for colorbar

    const plotWidth = canvas.width - marginLeft - marginRight;
    const plotHeight = canvas.height - marginTop - marginBottom;
    const cellW = plotWidth / raanSteps;
    const cellH = plotHeight / incSteps;

    // Find data range for color mapping
    let minVal = Infinity, maxVal = -Infinity;
    for (let i = 0; i < grid.length; i++) {
      if (grid[i] < minVal) minVal = grid[i];
      if (grid[i] > maxVal) maxVal = grid[i];
    }

    // Clear canvas
    ctx.fillStyle = '#0a0a1a';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Draw cells
    for (let ii = 0; ii < incSteps; ii++) {
      for (let ri = 0; ri < raanSteps; ri++) {
        const idx = ii * raanSteps + ri;
        const clearance = grid[idx];
        const color = this._clearanceToColor(clearance, minVal, maxVal);

        const x = marginLeft + ri * cellW;
        const y = marginTop + ii * cellH;

        ctx.fillStyle = color;
        ctx.fillRect(x, y, cellW + 0.5, cellH + 0.5);
      }
    }

    // Draw selected cell highlight
    if (this.selectedCell) {
      const { ii, ri } = this.selectedCell;
      const x = marginLeft + ri * cellW;
      const y = marginTop + ii * cellH;
      ctx.strokeStyle = '#00f0ff';
      ctx.lineWidth = 2;
      ctx.strokeRect(x - 1, y - 1, cellW + 2, cellH + 2);

      // Glow effect
      ctx.shadowColor = '#00f0ff';
      ctx.shadowBlur = 8;
      ctx.strokeRect(x - 1, y - 1, cellW + 2, cellH + 2);
      ctx.shadowBlur = 0;
    }

    // Draw hovered cell highlight
    if (this.hoveredCell && (!this.selectedCell || 
        this.hoveredCell.ii !== this.selectedCell.ii || 
        this.hoveredCell.ri !== this.selectedCell.ri)) {
      const { ii, ri } = this.hoveredCell;
      const x = marginLeft + ri * cellW;
      const y = marginTop + ii * cellH;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.6)';
      ctx.lineWidth = 1;
      ctx.strokeRect(x, y, cellW, cellH);
    }

    // Axis labels
    ctx.fillStyle = '#94a3b8';
    ctx.font = '11px "Space Grotesk", "Inter", sans-serif';
    ctx.textAlign = 'center';

    // X-axis: RAAN
    for (let r = 0; r <= 360; r += 60) {
      const x = marginLeft + (r / raanStep / raanSteps) * plotWidth;
      ctx.fillText(`${r}°`, x, canvas.height - marginBottom + 18);
    }
    ctx.fillText('RAAN (Ω)', marginLeft + plotWidth / 2, canvas.height - 5);

    // Y-axis: Inclination
    ctx.textAlign = 'right';
    for (let inc = 0; inc <= 180; inc += 30) {
      const y = marginTop + (inc / incStep / incSteps) * plotHeight;
      ctx.fillText(`${inc}°`, marginLeft - 8, y + 4);
    }
    ctx.save();
    ctx.translate(12, marginTop + plotHeight / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.textAlign = 'center';
    ctx.fillText('Inclination (i)', 0, 0);
    ctx.restore();

    // Colorbar
    this._drawColorbar(canvas.width - marginRight + 15, marginTop, 18, plotHeight, minVal, maxVal);
  }

  _drawColorbar(x, y, w, h, minVal, maxVal) {
    const ctx = this.ctx;
    const steps = 100;

    for (let i = 0; i < steps; i++) {
      const frac = i / steps;
      const val = maxVal - frac * (maxVal - minVal); // Top = max, bottom = min
      const color = this._clearanceToColor(val, minVal, maxVal);
      ctx.fillStyle = color;
      ctx.fillRect(x, y + frac * h, w, h / steps + 1);
    }

    // Labels
    ctx.fillStyle = '#94a3b8';
    ctx.font = '10px "Space Grotesk", "Inter", sans-serif';
    ctx.textAlign = 'left';

    const labelX = x + w + 4;
    if (maxVal > 1000) {
      ctx.fillText(`${(maxVal / 1000).toFixed(1)}km`, labelX, y + 10);
    } else {
      ctx.fillText(`${maxVal.toFixed(0)}m`, labelX, y + 10);
    }
    ctx.fillText('0m', labelX, y + h * (maxVal / (maxVal - minVal)) + 4);
    if (minVal < -1000) {
      ctx.fillText(`${(minVal / 1000).toFixed(1)}km`, labelX, y + h + 4);
    } else {
      ctx.fillText(`${minVal.toFixed(0)}m`, labelX, y + h + 4);
    }

    // Border
    ctx.strokeStyle = 'rgba(255,255,255,0.15)';
    ctx.lineWidth = 1;
    ctx.strokeRect(x, y, w, h);
  }

  /**
   * Map clearance value to a color string.
   * Uses a diverging colormap: red → yellow → green
   */
  _clearanceToColor(clearance, minVal, maxVal) {
    if (clearance <= 0) {
      // Obstructed: red shades
      const t = Math.max(0, Math.min(1, clearance / Math.min(minVal, -1)));
      const r = Math.floor(180 + t * 75);
      const g = Math.floor(30 * (1 - t));
      const b = Math.floor(30 * (1 - t));
      return `rgb(${r},${g},${b})`;
    } else {
      // Clear: yellow → green
      const range = Math.max(maxVal, 1);
      const t = Math.min(1, clearance / range);
      
      if (t < 0.3) {
        // Tight: yellow-orange
        const r = 255;
        const g = Math.floor(160 + t / 0.3 * 95);
        const b = Math.floor(30);
        return `rgb(${r},${g},${b})`;
      } else {
        // Clear: yellow → green
        const tt = (t - 0.3) / 0.7;
        const r = Math.floor(255 * (1 - tt * 0.85));
        const g = Math.floor(220 + tt * 35);
        const b = Math.floor(30 + tt * 60);
        return `rgb(${r},${g},${b})`;
      }
    }
  }

  _setupEvents() {
    this.canvas.addEventListener('mousemove', (e) => {
      const cell = this._eventToCell(e);
      this.hoveredCell = cell;
      if (cell && this.onHover) {
        const { ii, ri } = cell;
        const idx = ii * this.data.raanSteps + ri;
        this.onHover(
          ii * this.data.incStep,
          ri * this.data.raanStep,
          this.data.grid[idx]
        );
      } else if (this.onHover) {
        this.onHover(null, null, null);
      }
      this._draw();
    });

    this.canvas.addEventListener('mouseleave', () => {
      this.hoveredCell = null;
      if (this.onHover) this.onHover(null, null, null);
      this._draw();
    });

    this.canvas.addEventListener('click', (e) => {
      const cell = this._eventToCell(e);
      if (cell && this.onClick) {
        this.selectedCell = cell;
        const { ii, ri } = cell;
        const idx = ii * this.data.raanSteps + ri;
        this.onClick(
          ii * this.data.incStep,
          ri * this.data.raanStep,
          this.data.grid[idx]
        );
        this._draw();
      }
    });
  }

  _eventToCell(e) {
    if (!this.data) return null;
    const rect = this.canvas.getBoundingClientRect();
    const scaleX = this.canvas.width / rect.width;
    const scaleY = this.canvas.height / rect.height;
    const mx = (e.clientX - rect.left) * scaleX;
    const my = (e.clientY - rect.top) * scaleY;

    const marginLeft = 55;
    const marginTop = 10;
    const marginRight = 80;
    const marginBottom = 40;
    const plotWidth = this.canvas.width - marginLeft - marginRight;
    const plotHeight = this.canvas.height - marginTop - marginBottom;

    const cellW = plotWidth / this.data.raanSteps;
    const cellH = plotHeight / this.data.incSteps;

    const ri = Math.floor((mx - marginLeft) / cellW);
    const ii = Math.floor((my - marginTop) / cellH);

    if (ri >= 0 && ri < this.data.raanSteps && ii >= 0 && ii < this.data.incSteps) {
      return { ii, ri };
    }
    return null;
  }

  /**
   * Resize the canvas to match its display size.
   */
  resize() {
    const rect = this.canvas.parentElement.getBoundingClientRect();
    this.canvas.width = rect.width * window.devicePixelRatio;
    this.canvas.height = rect.height * window.devicePixelRatio;
    if (this.data) this._draw();
  }
}
