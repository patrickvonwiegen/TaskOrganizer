const _v = new URLSearchParams(import.meta.url.split('?')[1]).get('v') || Date.now();
const { localize } = await import(`../utils/i18n.js?v=${_v}`);

/**
 * Particle representing a single piece of animated confetti.
 */
class ConfettiParticle {
  /**
   * Initializes a confetti particle with position, velocity, and style.
   * @param {number} canvasWidth - Width of the rendering canvas.
   * @param {number} canvasHeight - Height of the rendering canvas.
   * @param {number} [originX] - Center X origin.
   * @param {number} [originY] - Center Y origin.
   */
  constructor(canvasWidth, canvasHeight, originX, originY) {
    this.x = originX !== undefined ? originX : canvasWidth / 2;
    this.y = originY !== undefined ? originY : canvasHeight / 2 - 30;
    const angle = Math.random() * Math.PI * 2;
    const speed = 4 + Math.random() * 8;
    this.vx = Math.cos(angle) * speed;
    this.vy = Math.sin(angle) * speed - 2.5;
    this.gravity = 0.16 + Math.random() * 0.08;
    this.drag = 0.96;
    this.rotation = Math.random() * 360;
    this.rotationSpeed = (Math.random() - 0.5) * 12;
    this.size = 6 + Math.random() * 7;
    const shapes = ['rect', 'circle', 'star'];
    this.shape = shapes[Math.floor(Math.random() * shapes.length)];
    const colors = [
      '#4CAF50', '#8BC34A', '#FFC107', '#FF9800', '#FF5722',
      '#2196F3', '#00BCD4', '#9C27B0', '#E91E63', '#00E676'
    ];
    this.color = colors[Math.floor(Math.random() * colors.length)];
    this.alpha = 1;
    this.decay = 0.005 + Math.random() * 0.008;
  }

  /**
   * Updates physics and life cycle of the particle.
   * @returns {boolean} True if particle is still active.
   */
  update() {
    this.vx *= this.drag;
    this.vy = this.vy * this.drag + this.gravity;
    this.x += this.vx;
    this.y += this.vy;
    this.rotation += this.rotationSpeed;
    this.alpha -= this.decay;
    return this.alpha > 0;
  }

  /**
   * Renders the particle onto the 2D canvas context.
   * @param {CanvasRenderingContext2D} ctx - Canvas rendering context.
   */
  draw(ctx) {
    ctx.save();
    ctx.globalAlpha = Math.max(0, this.alpha);
    ctx.fillStyle = this.color;
    ctx.translate(this.x, this.y);
    ctx.rotate((this.rotation * Math.PI) / 180);

    if (this.shape === 'circle') {
      ctx.beginPath();
      ctx.arc(0, 0, this.size / 2, 0, Math.PI * 2);
      ctx.fill();
    } else if (this.shape === 'rect') {
      ctx.fillRect(-this.size / 2, -this.size / 3, this.size, (this.size * 2) / 3);
    } else {
      ctx.beginPath();
      ctx.moveTo(0, -this.size / 2);
      ctx.lineTo(this.size / 3, 0);
      ctx.lineTo(0, this.size / 2);
      ctx.lineTo(-this.size / 3, 0);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }
}

/**
 * Presentational modal component to celebrate task completion and reward redemption.
 */
export class TaskOrganizerCelebrationModal extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
    this._hass = null;
    this._options = {};
    this._confettiParticles = [];
    this._confettiAnimId = null;
  }

  /**
   * Helper to localize strings using parent context.
   * @param {string} key - Translation key.
   * @param {object|null} replace - Variable replacements.
   * @returns {string} Localized text.
   */
  localize(key, replace = null) {
    return localize(this._hass, key, replace);
  }

  /**
   * Lifecycle cleanup when element is disconnected from DOM.
   */
  disconnectedCallback() {
    if (this._confettiAnimId) {
      cancelAnimationFrame(this._confettiAnimId);
      this._confettiAnimId = null;
    }
  }

  /**
   * Blurs the deepest active element across Shadow DOM boundaries so an active
   * input does not keep or re-open the mobile virtual keyboard when the modal opens.
   */
  _blurActiveElement() {
    let active = document.activeElement;
    while (active && active.shadowRoot && active.shadowRoot.activeElement) {
      active = active.shadowRoot.activeElement;
    }
    if (
      active &&
      active !== document.body &&
      active !== document.documentElement &&
      typeof active.blur === 'function'
    ) {
      active.blur();
    }
  }

  /**
   * Opens the celebration modal with given configuration options.
   * @param {object} options - Configuration options.
   * @param {string} [options.title] - Pill title at top (defaults to 'celebration_title').
   * @param {string} [options.subtitle] - Optional subtitle.
   * @param {string} [options.name] - Main title / item name.
   * @param {string} [options.description] - Description text.
   * @param {string} [options.icon] - MDI icon name.
   * @param {string|number} [options.points] - Formatted points string or numeric points.
   * @param {boolean} [options.isNegative=false] - True if points are deducted, false if earned.
   * @param {object} [options.hass] - Home Assistant instance.
   */
  open(options = {}) {
    this._blurActiveElement();
    this._options = options;
    if (options.hass) {
      this._hass = options.hass;
    }

    this._render();
    this._bindEvents();

    const modal = this.shadowRoot.getElementById('celebration-modal');
    if (modal) {
      modal.classList.add('open');
    }
    this._triggerConfetti();
  }

  /**
   * Closes the celebration modal and cleans up active animations.
   */
  _close() {
    const modal = this.shadowRoot.getElementById('celebration-modal');
    if (modal) {
      modal.classList.remove('open');
    }
    if (this._confettiAnimId) {
      cancelAnimationFrame(this._confettiAnimId);
      this._confettiAnimId = null;
    }
    const canvas = this.shadowRoot.getElementById('celebration-canvas');
    if (canvas) {
      const ctx = canvas.getContext('2d');
      if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    this._confettiParticles = [];
    this.dispatchEvent(new CustomEvent('celebration-closed', { bubbles: true, composed: true }));
  }

  /**
   * Spawns confetti particles on canvas and runs animation loop.
   * @param {number} [originX] - Center X origin.
   * @param {number} [originY] - Center Y origin.
   * @param {number} [count=90] - Particle count.
   */
  _triggerConfetti(originX, originY, count = 90) {
    const canvas = this.shadowRoot.getElementById('celebration-canvas');
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    canvas.width = rect.width || window.innerWidth;
    canvas.height = rect.height || window.innerHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    if (!this._confettiParticles) {
      this._confettiParticles = [];
    }

    const ox = originX !== undefined ? originX : canvas.width / 2;
    const oy = originY !== undefined ? originY : canvas.height / 2 - 40;

    for (let i = 0; i < count; i++) {
      this._confettiParticles.push(new ConfettiParticle(canvas.width, canvas.height, ox, oy));
    }

    if (this._confettiAnimId) return;

    const render = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      for (let i = this._confettiParticles.length - 1; i >= 0; i--) {
        const p = this._confettiParticles[i];
        if (p.update()) {
          p.draw(ctx);
        } else {
          this._confettiParticles.splice(i, 1);
        }
      }
      if (this._confettiParticles.length > 0) {
        this._confettiAnimId = requestAnimationFrame(render);
      } else {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        this._confettiAnimId = null;
      }
    };
    this._confettiAnimId = requestAnimationFrame(render);
  }

  /**
   * Binds interaction events for celebration modal.
   */
  _bindEvents() {
    const btnClose = this.shadowRoot.getElementById('btn-celebration-close');
    if (btnClose) {
      btnClose.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this._close();
      });
    }

    const modal = this.shadowRoot.getElementById('celebration-modal');
    if (modal) {
      modal.onclick = (ev) => {
        if (ev.target === modal) {
          this._close();
          return;
        }
        const rect = modal.getBoundingClientRect();
        this._triggerConfetti(ev.clientX - rect.left, ev.clientY - rect.top, 30);
      };
    }
  }

  /**
   * Renders the modal HTML and styles into Shadow DOM.
   */
  _render() {
    const opts = this._options || {};
    const titleText = opts.title || this.localize('celebration_title') || 'Glückwunsch!';
    const nameText = opts.name || '';
    const descText = opts.description || opts.subtitle || '';
    const iconName = opts.icon || (opts.isNegative ? 'mdi:gift' : 'mdi:checkbox-marked-circle-outline');
    const isNegative = Boolean(opts.isNegative);

    let pointsText = '';
    if (opts.points !== undefined && opts.points !== null) {
      if (typeof opts.points === 'number') {
        const pts = Math.abs(opts.points);
        pointsText = isNegative
          ? `-${pts} ${this.localize('points') || 'Pkt.'}`
          : `+${pts} ${this.localize('points') || 'Pkt.'}`;
      } else {
        pointsText = String(opts.points);
      }
    }

    const btnText = this.localize('celebration_btn') || 'Großartig!';

    this.shadowRoot.innerHTML = `
      <style>
        :host {
          display: block;
        }
        .celebration-modal {
          position: fixed;
          inset: 0;
          display: none;
          align-items: center;
          justify-content: center;
          background: rgba(0, 0, 0, 0.78);
          backdrop-filter: blur(8px);
          -webkit-backdrop-filter: blur(8px);
          z-index: 5200;
          padding: 16px;
          box-sizing: border-box;
          overflow: hidden;
        }
        .celebration-modal.open {
          display: flex;
          animation: fadeInCelebrationOverlay 0.3s ease forwards;
        }
        @keyframes fadeInCelebrationOverlay {
          from { opacity: 0; }
          to { opacity: 1; }
        }
        .celebration-canvas {
          position: absolute;
          inset: 0;
          width: 100%;
          height: 100%;
          pointer-events: none;
          z-index: 5201;
        }
        .celebration-card {
          position: relative;
          z-index: 5202;
          background: var(--ha-card-background, var(--card-background-color, #fff));
          color: var(--primary-text-color);
          border: 1px solid var(--divider-color, rgba(255, 255, 255, 0.15));
          border-radius: 24px;
          padding: 32px 24px 24px;
          max-width: 400px;
          width: 100%;
          box-sizing: border-box;
          text-align: center;
          box-shadow: 0 25px 60px rgba(0, 0, 0, 0.55);
          animation: popInCelebrationCard 0.45s cubic-bezier(0.34, 1.56, 0.64, 1) forwards;
        }
        @keyframes popInCelebrationCard {
          0% { transform: scale(0.6) translateY(30px); opacity: 0; }
          70% { transform: scale(1.05) translateY(-6px); opacity: 1; }
          100% { transform: scale(1) translateY(0); opacity: 1; }
        }
        .celebration-icon-wrapper {
          position: relative;
          width: 110px;
          height: 110px;
          margin: 0 auto 16px;
          display: flex;
          align-items: center;
          justify-content: center;
        }
        .celebration-sunburst {
          position: absolute;
          inset: -25px;
          border-radius: 50%;
          background: conic-gradient(
            from 0deg,
            rgba(255, 193, 7, 0.35) 0deg 20deg,
            transparent 20deg 40deg,
            rgba(255, 193, 7, 0.35) 40deg 60deg,
            transparent 60deg 80deg,
            rgba(255, 193, 7, 0.35) 80deg 100deg,
            transparent 100deg 120deg,
            rgba(255, 193, 7, 0.35) 120deg 140deg,
            transparent 140deg 160deg,
            rgba(255, 193, 7, 0.35) 160deg 180deg,
            transparent 180deg 200deg,
            rgba(255, 193, 7, 0.35) 200deg 220deg,
            transparent 220deg 240deg,
            rgba(255, 193, 7, 0.35) 240deg 260deg,
            transparent 260deg 280deg,
            rgba(255, 193, 7, 0.35) 280deg 300deg,
            transparent 300deg 320deg,
            rgba(255, 193, 7, 0.35) 320deg 340deg,
            transparent 340deg 360deg
          );
          animation: rotateCelebrationSunburst 18s linear infinite;
          pointer-events: none;
          mask-image: radial-gradient(circle, rgba(0, 0, 0, 1) 35%, rgba(0, 0, 0, 0) 70%);
          -webkit-mask-image: radial-gradient(circle, rgba(0, 0, 0, 1) 35%, rgba(0, 0, 0, 0) 70%);
        }
        @keyframes rotateCelebrationSunburst {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
        .celebration-badge {
          position: relative;
          z-index: 1;
          width: 86px;
          height: 86px;
          border-radius: 50%;
          background: linear-gradient(135deg, #ffd54f 0%, #ff9800 50%, #f57c00 100%);
          display: flex;
          align-items: center;
          justify-content: center;
          box-shadow: 0 8px 24px rgba(255, 152, 0, 0.45);
          animation: floatCelebrationBadge 3s ease-in-out infinite;
        }
        @keyframes floatCelebrationBadge {
          0%, 100% { transform: translateY(0); }
          50% { transform: translateY(-6px); }
        }
        .celebration-badge ha-icon {
          --mdc-icon-size: 44px;
          color: #ffffff;
        }
        .celebration-header-pill {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          padding: 4px 14px;
          background: color-mix(in srgb, var(--status-color-done, #4CAF50) 18%, transparent);
          color: var(--status-color-done, #4CAF50);
          border-radius: 20px;
          font-size: 13px;
          font-weight: 600;
          margin-bottom: 12px;
        }
        .celebration-item-name {
          font-size: 24px;
          font-weight: 700;
          color: var(--primary-text-color);
          margin: 0 0 8px;
          line-height: 1.25;
          word-break: break-word;
        }
        .celebration-desc {
          font-size: 14px;
          color: var(--secondary-text-color);
          margin: 0 0 16px;
          line-height: 1.4;
        }
        .celebration-meta-pill {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          padding: 6px 14px;
          border-radius: 12px;
          font-size: 15px;
          font-weight: 700;
          margin-bottom: 20px;
        }
        .celebration-meta-pill.positive {
          color: var(--status-color-done, #4CAF50);
          background: color-mix(in srgb, var(--status-color-done, #4CAF50) 15%, transparent);
        }
        .celebration-meta-pill.positive ha-icon {
          --mdc-icon-size: 18px;
          color: var(--status-color-done, #4CAF50);
        }
        .celebration-meta-pill.negative {
          color: var(--status-color-overdue, #F44336);
          background: color-mix(in srgb, var(--status-color-overdue, #F44336) 15%, transparent);
        }
        .celebration-meta-pill.negative ha-icon {
          --mdc-icon-size: 18px;
          color: var(--status-color-overdue, #F44336);
        }
        .celebration-btn {
          width: 100%;
          box-sizing: border-box;
        }
      </style>

      <div class="celebration-modal" id="celebration-modal">
        <canvas class="celebration-canvas" id="celebration-canvas"></canvas>
        <div class="celebration-card" id="celebration-card">
          <div class="celebration-icon-wrapper">
            <div class="celebration-sunburst"></div>
            <div class="celebration-badge">
              <ha-icon icon="${iconName}"></ha-icon>
            </div>
          </div>

          <div class="celebration-header-pill">
            <ha-icon icon="mdi:party-popper" style="--mdc-icon-size: 16px;"></ha-icon>
            <span>${titleText}</span>
          </div>

          <h2 class="celebration-item-name">${nameText}</h2>
          ${descText ? `<p class="celebration-desc">${descText}</p>` : ''}

          ${pointsText ? `
            <div class="celebration-meta-pill ${isNegative ? 'negative' : 'positive'}">
              <ha-icon icon="${isNegative ? 'mdi:minus-circle-outline' : 'mdi:plus-circle-outline'}"></ha-icon>
              <span>${pointsText}</span>
            </div>
          ` : ''}

          <div style="margin-top: 10px;">
            <ha-button raised variant="brand" id="btn-celebration-close" class="celebration-btn">
              ${btnText}
            </ha-button>
          </div>
        </div>
      </div>
    `;
  }
}

try {
  customElements.define('task-organizer-celebration-modal', TaskOrganizerCelebrationModal);
} catch (e) {
  if (!e.message.includes('already been used')) throw e;
}
