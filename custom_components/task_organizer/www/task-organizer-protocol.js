const _v = new URLSearchParams(import.meta.url.split('?')[1]).get('v') || Date.now();
const { localize } = await import(`./utils/i18n.js?v=${_v}`);
await import(`./modals/history-modal.js?v=${_v}`);

/**
 * Register card in the Home Assistant Card Picker.
 */
window.customCards = window.customCards || [];
if (!window.customCards.some(c => c.type === "task-organizer-protocol")) {
  window.customCards.push({
    type: "task-organizer-protocol",
    name: "Task Organizer: Protocol",
    description: "Displays a protocol of recently completed tasks.",
    preview: true,
  });
}

class TaskOrganizerProtocol extends HTMLElement {
  /**
   * Initializes the TaskOrganizerProtocol element.
   */
  constructor() {
    super(); 
    this.attachShadow({ mode: 'open' });
    this.history = []; 
    this.users = {}; 
    this.settings = {};
    this.editingEntryId = null; 
    this._unsubEvents = null;
    this.dataLoaded = false;
    this.currentPage = 1;
    this.addEventListener('click', (ev) => this._handleClick(ev));
    this.addEventListener('history-saved', (e) => this._onHistorySaved(e));
    this.addEventListener('history-deleted', (e) => this._deleteEntry(e.detail.entryId, e.detail.confirmed));
  }

  static _localize(hass, key) {
    return localize(hass, key, null, 'protocol');
  }

  localize(key) { return TaskOrganizerProtocol._localize(this._hass, key); }

  static getStubConfig(hass) { 
    return { type: "custom:task-organizer-protocol", title: this._localize(hass, 'title'), items_per_page: 10, filter_by: "all" }; 
  }

  static getConfigElement() { return document.createElement("task-organizer-protocol-editor"); }

  setConfig(config) { this.config = config; if (this._hass) this.render(); }

  connectedCallback() { 
    if (this._hass && !this._unsubEvents) { 
      this._subscribeToUpdates(); 
    } 
  }

  disconnectedCallback() { 
    if (this._unsubEvents) { 
      this._unsubEvents.then(unsub => unsub()); 
      this._unsubEvents = null; 
    } 
  }

  async _subscribeToUpdates() { 
    if (!this._hass) return;
    this._unsubEvents = this._hass.connection.subscribeEvents(() => this._fetchData(), "task_organizer_updated"); 
  }

  set hass(hass) {
    const oldHass = this._hass;
    this._hass = hass;
    if (!this.dataLoaded && hass) { 
      this._mapUsers(); 
      this._fetchData(); 
      this.dataLoaded = true; 
    }
    const oldSensor = oldHass?.states?.['sensor.task_organizer_settings'];
    const newSensor = hass?.states?.['sensor.task_organizer_settings'];
    if (newSensor && newSensor !== oldSensor) {
      this.render();
    }
    if (!this._unsubEvents) { 
      this._subscribeToUpdates(); 
    }
  }

  /**
   * Retrieves the current settings dictionary from local cache or the HA sensor state.
   * @returns {Object} Settings dictionary.
   */
  _getSettings() {
    if (this.settings && Object.keys(this.settings).length > 0) {
      return this.settings;
    }
    const sensorAttrs = this._hass?.states?.['sensor.task_organizer_settings']?.attributes;
    if (sensorAttrs && Object.keys(sensorAttrs).length > 0) {
      return sensorAttrs;
    }
    return this.settings || {};
  }

  /**
   * Checks whether the currently logged-in user is configured in Kids Mode.
   * @returns {boolean} True if the user is in Kids Mode, false otherwise.
   */
  _isKid() {
    const currentUserId = this._hass?.user?.id;
    if (!currentUserId) return false;
    const settings = this._getSettings();
    return settings?.kids_mode?.[currentUserId] === true;
  }

  _mapUsers() { 
    for (const entityId in this._hass.states) { 
      if (entityId.startsWith('person.')) { 
        const state = this._hass.states[entityId]; 
        if (state.attributes.user_id) this.users[state.attributes.user_id] = state.attributes.friendly_name || entityId; 
      } 
    } 
  }

  _fetchData() { 
    this._hass.callWS({ type: 'task_organizer/get_data' }).then((data) => { 
      this.history = data.history || [];
      this.settings = data.settings || {};
      this.render(); 
    }); 
  }

  _handleClick(ev) {
    const path = ev.composedPath();
    const target = path.find(el => el.classList?.contains('action-btn') || ['btn-edit-save', 'btn-edit-cancel', 'btn-prev-page', 'btn-next-page'].includes(el.id));
    if (!target) return;
    
    if (this._isKid() && (target.classList?.contains('btn-edit') || target.classList?.contains('btn-delete'))) {
      this._showToast(this.localize('kids_mode_protocol_edit_blocked'));
      return;
    }

    const id = target.dataset.id;
    if (target.classList?.contains('btn-edit')) {
      const item = this.history.find(h => h.id == id);
      if (item) this.shadowRoot.getElementById('modal-history').open(item.id, item, this.users, this._hass, this.settings);
    } else if (target.classList?.contains('btn-delete')) {
      this._deleteEntry(target.dataset.id);
    } else if (target.id === 'btn-prev-page') {
      this.currentPage = Math.max(1, this.currentPage - 1);
      this.render();
    } else if (target.id === 'btn-next-page') {
      this.currentPage++;
      this.render();
    }
  }

  _onHistorySaved(e) {
    if (this._isKid()) {
      this._showToast(this.localize('kids_mode_protocol_edit_blocked'));
      return;
    }
    const { entryId, points, userId, timestamp } = e.detail;
    this._hass.callWS({
        type: 'task_organizer/edit_history_item',
        entry_id: entryId,
        points: points,
        user_id: userId,
        timestamp: timestamp
    }).then(() => {
        this._fetchData();
        this._showToast(this.localize('entry_saved'));
    }).catch(err => {
        console.error("TaskOrganizer: Fehler beim Aktualisieren des Protokolls", err);
        this._showToast("Fehler: " + err.message);
    });
  }

  /**
   * Deletes a history entry from the backend.
   * @param {string} entryId - The entry ID to delete.
   * @param {boolean} [confirmed=false] - Whether deletion was already confirmed.
   */
  _deleteEntry(entryId, confirmed = false) { 
    if (this._isKid()) {
      this._showToast(this.localize('kids_mode_protocol_edit_blocked'));
      return;
    }
    if (confirmed || confirm(this.localize('confirm_delete'))) { 
      this._hass.callWS({ type: 'task_organizer/delete_history_item', entry_id: entryId }).then(() => this._fetchData());
    } 
  }

  /**
   * Displays a toast notification in the Home Assistant UI.
   * @param {string} message - The message to display.
   */
  _showToast(message) {
    const event = new CustomEvent("hass-notification", { 
        detail: { message: message, duration: 3000 }, 
        bubbles: true, 
        composed: true 
    });
    this.dispatchEvent(event);
  }

  render() {
    if (!this.config || !this._hass) return;
    const itemsPerPage = this.config.items_per_page || 10;

    let filters = [];
    if (Array.isArray(this.config.filter_by)) {
      filters = this.config.filter_by;
    } else if (typeof this.config.filter_by === 'string' && this.config.filter_by !== 'none' && this.config.filter_by !== 'all') {
      filters = this.config.filter_by.split(',').map(s => s.trim()).filter(s => s.length > 0);
    }

    const currentUserId = this._hass?.user?.id;
    const isKid = this._isKid();
    let filtered = (this.history || []).filter(entry => {
      const isReward = entry.type === 'reward' || !!entry.reward_id || (entry.points !== undefined && entry.points < 0);
      const isTask = entry.type === 'task' || (!isReward);
      const isCurrentUser = !!currentUserId && entry.user_id === currentUserId;

      let keep = true;
      for (const f of filters) {
        const negate = f.startsWith('!');
        const filterName = (negate ? f.substring(1) : f).toLowerCase().trim();
        let match = false;

        if (filterName === 'tasks' || filterName === 'task' || filterName === 'aufgaben' || filterName === 'aufgabe') {
          match = isTask;
        } else if (filterName === 'rewards' || filterName === 'reward' || filterName === 'belohnungen' || filterName === 'belohnung') {
          match = isReward;
        } else if (filterName === 'mine' || filterName === 'current_user' || filterName === 'ich') {
          match = isCurrentUser;
        } else if (filterName.startsWith('user:')) {
          const target = filterName.substring(5).trim();
          const userName = (this.users[entry.user_id] || '').toLowerCase();
          match = (entry.user_id?.toLowerCase() === target || userName === target);
        } else if (filterName === 'all' || filterName === 'none' || filterName === 'alle') {
          match = true;
        } else {
          match = true; // Unknown filter, ignore
        }

        if (negate) match = !match;

        if (!match) {
          keep = false;
          break;
        }
      }
      return keep;
    });

    const totalPages = Math.max(1, Math.ceil(filtered.length / itemsPerPage));
    if (this.currentPage > totalPages) {
      this.currentPage = totalPages;
    }
    const paginated = filtered.slice((this.currentPage - 1) * itemsPerPage, this.currentPage * itemsPerPage);

    this.shadowRoot.innerHTML = `
      <style>
        ha-card { padding: 16px; display: flex; flex-direction: column; height: ${this.config.card_height || 'auto'}; overflow-y: auto; }
        .header { font-size: 20px; font-weight: bold; margin-bottom: 10px; }
        .protocol-list { display: flex; flex-direction: column; gap: 10px; }
        .hist-item { display: flex; align-items: center; justify-content: space-between; padding: 12px; border-radius: 8px; border: 1px solid var(--divider-color); }
        .task-name { font-weight: bold; display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .meta { font-size: 12px; color: var(--secondary-text-color); }
        .actions { display: flex; align-items: center; gap: 4px; flex-shrink: 0; }
        .points-badge { font-weight: bold; color: var(--primary-color); margin-right: 8px; font-size: 14px; }
        .points-badge.positive { color: var(--success-color, #4CAF50); }
        .points-badge.negative { color: var(--error-color, #F44336); }
        .action-btn { background: transparent; border: none; cursor: pointer; color: var(--secondary-text-color); padding: 8px; border-radius: 50%; width: 40px; height: 40px; display: inline-flex; align-items: center; justify-content: center; }
        .action-btn:hover { background: var(--secondary-background-color); color: var(--primary-text-color); }
        .btn-edit { color: var(--info-color, #2196F3); } 
        .btn-delete { color: var(--error-color, #F44336); }
        .pagination { display: flex; justify-content: space-between; align-items: center; margin-top: 10px; }
        .modal { display: none; position: fixed; top: 0; left: 0; right: 0; bottom: 0; background: rgba(0,0,0,0.8); z-index: 5000; justify-content: center; align-items: flex-start; padding-top: 120px; padding-bottom: 24px; box-sizing: border-box; overflow-y: auto; }
        .modal.open { display: flex; }
        .modal-content { background: var(--card-background-color); padding: 24px; border-radius: 16px; width: fit-content; max-width: calc(100% - 32px); margin: 0 16px; box-sizing: border-box; display: flex; flex-direction: column; gap: 16px; max-height: calc(100vh - 150px); overflow-y: auto; box-shadow: 0px 4px 16px rgba(0,0,0,0.5); }
        @media (max-width: 768px), (max-height: 768px) {
          .modal { padding-top: 16px; padding-bottom: 16px; }
          .modal-content { max-height: calc(100vh - 32px); }
        }
        @media (max-width: 768px) {
          .modal-content { padding: 16px; width: calc(100% - 32px); max-width: calc(100% - 32px); margin: 0 16px; border-radius: 16px; }
        }
        select { width: 100%; padding: 10px; border-radius: 4px; border: 1px solid var(--divider-color); background: var(--card-background-color); color: var(--primary-text-color); font-family: inherit; font-size: 14px; }
        .form-label { font-size: 12px; color: var(--secondary-text-color); margin-bottom: 4px; display: block; }
      </style>
      <ha-card>
        <div class="header">${this.config.title || this.localize('title')}</div>
        <div class="protocol-list">
          ${paginated.length === 0 ? `<div style="text-align: center; color: var(--secondary-text-color); padding: 16px;">${this.localize('empty')}</div>` : ''}
          ${paginated.map(entry => {
            const isReward = entry.type === 'reward' || !!entry.reward_id || (entry.points !== undefined && entry.points < 0);
            const icon = entry.icon || (isReward ? 'mdi:gift-outline' : 'mdi:checkbox-marked-circle-outline');
            const iconColor = isReward ? 'var(--warning-color, #ff9800)' : 'var(--primary-color)';
            const title = entry.task_name || entry.reward_name || this.localize('unknown');
            const pointsVal = parseFloat(entry.points || 0);
            const pointsFormatted = pointsVal > 0 ? `+${pointsVal}` : `${pointsVal}`;
            const badgeClass = pointsVal < 0 ? 'points-badge negative' : (pointsVal > 0 ? 'points-badge positive' : 'points-badge');
            const dateStr = entry.timestamp ? new Date(entry.timestamp).toLocaleString() : '';
            const userName = this.users[entry.user_id] || this.localize('unknown');

            return `
              <div class="hist-item">
                <div style="flex:1; min-width:0; display:flex; align-items:center; gap:10px;">
                  <ha-icon icon="${icon}" style="--mdc-icon-size: 22px; color: ${iconColor}; flex-shrink:0;"></ha-icon>
                  <div style="min-width:0; flex:1;">
                    <span class="task-name">${title}</span>
                    <span class="meta">${dateStr} • ${userName}</span>
                  </div>
                </div>
                <div class="actions">
                  <span class="${badgeClass}">${pointsFormatted}</span>
                  ${!isKid ? `
                    <button class="action-btn btn-edit" data-id="${entry.id}" title="${this.localize('edit_hover')}"><ha-icon icon="mdi:pencil"></ha-icon></button>
                    <button class="action-btn btn-delete" data-id="${entry.id}" title="${this.localize('delete_hover')}"><ha-icon icon="mdi:delete"></ha-icon></button>
                  ` : ''}
                </div>
              </div>
            `;
          }).join('')}
        </div>
        <div class="pagination">
          <ha-button id="btn-prev-page" ${this.currentPage === 1 ? 'disabled' : ''}>${this.localize('prev')}</ha-button>
          <span>${this.currentPage} / ${totalPages}</span>
          <ha-button id="btn-next-page" ${this.currentPage >= totalPages ? 'disabled' : ''}>${this.localize('next')}</ha-button>
        </div>
        
        <task-organizer-history-modal id="modal-history"></task-organizer-history-modal>
      </ha-card>
    `;
  }
}

class TaskOrganizerProtocolEditor extends HTMLElement {
  setConfig(config) { this._config = config; this._render(); }
  set hass(hass) { this._hass = hass; this._render(); }
  localize(key) { return TaskOrganizerProtocol._localize(this._hass, key); }
  _render() {
    if (!this._config || !this._hass) return;
    if (this._rendered) { this._updateUI(); return; }
    this.innerHTML = `
      <div class="card-config">
        <ha-input label="${this.localize('title_lbl')}" value="${this._config.title || this.localize('title')}" configValue="title"></ha-input>
        <div style="display: flex; gap: 8px;">
          <ha-input label="${this.localize('height_lbl')}" placeholder="400px" value="${this._config.card_height || ''}" configValue="card_height" style="flex:1"></ha-input>
          <ha-input label="${this.localize('width_lbl')}" placeholder="100%" value="${this._config.card_width || ''}" configValue="card_width" style="flex:1"></ha-input>
        </div>
        <ha-input label="${this.localize('items_per_page_lbl')}" type="number" value="${this._config.items_per_page || 10}" configValue="items_per_page"></ha-input>
        <ha-input label="${this.localize('filter_by_lbl')}" placeholder="${this.localize('filter_by_placeholder') || 'all, tasks, rewards, mine'}" helper="${this.localize('filter_by_helper') || 'Optionen: all, tasks, rewards, mine, user:[name], !...'}" value="${this._config.filter_by || 'all'}" configValue="filter_by" style="width: 100%;"></ha-input>
      </div>
      <style>.card-config ha-input { display: block; margin-bottom: 8px; }</style>`;
    this._rendered = true;
    this.querySelectorAll('ha-input').forEach(el => el.addEventListener('input', ev => this._valueChanged(ev)));
    this._updateUI();
  }
  _updateUI() {
    this.querySelectorAll('[configValue]').forEach(el => {
      const val = this._config[el.getAttribute('configValue')];
      if (val !== undefined) el.value = val;
    });
  }
  _valueChanged(ev) {
    const cfg = ev.target.getAttribute('configValue');
    const val = ev.target.tagName === 'HA-INPUT' && ev.target.type === 'number' ? parseInt(ev.target.value) : ev.target.value;
    this.dispatchEvent(new CustomEvent("config-changed", { detail: { config: { ...this._config, [cfg]: val } }, bubbles: true, composed: true }));
  }
}

try { customElements.define('task-organizer-protocol-editor', TaskOrganizerProtocolEditor); } catch (e) { if (!e.message.includes('already been used')) { throw e; } }
try { customElements.define('task-organizer-protocol', TaskOrganizerProtocol); } catch (e) { if (!e.message.includes('already been used')) { throw e; } }