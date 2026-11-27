const _v = new URLSearchParams(import.meta.url.split('?')[1]).get('v') || Date.now();
const { localize, renderCheckbox, renderSwitch } = await import(`./utils/i18n.js?v=${_v}`);

/**
 * Register card in the Home Assistant Card Picker.
 */
window.customCards = window.customCards || [];
if (!window.customCards.some(c => c.type === "task-organizer-settings")) {
  window.customCards.push({
    type: "task-organizer-settings",
    name: "Task Organizer: Settings",
    description: "A custom card to manage settings, templates, and backups.",
    preview: true,
  });
}

class TaskOrganizerSettings extends HTMLElement {
  /**
   * Initializes the TaskOrganizerSettings element.
   */
  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
    this._themeView = 'light';

    // Global properties
    this.settings = {
      color_done: '#4CAF50',
      color_due: '#FFC107',
      color_overdue: '#F44336',
      color_in_progress: '#2196F3',
      color_paused: '#9E9E9E',
      overdue_days: 5,
      full_points_distribution: false,
      enable_interval_suggestions: true,
      interval_deviation_threshold: 20,
      enable_points_suggestions: true,
      points_deviation_threshold: 20,
      enable_assignees_suggestions: true,
      assignees_deviation_threshold: 50,
      show_completion_animation: true,
      ignored_deviations: {},
      kids_mode: {}
    };
    this.tasks = {};
    this.users = {};
    this.templates = {};
    this.rewards = {};
    this.total_points = {};
    this.history = [];
    this.points = {};
    this.monthly_history = {};
    this.current_month = null;
    this.current_period_start = null;
    this._subtasks = [];
    this._dataLoaded = false;
    this._advancedOpen = false;
    this._ieOpen = false;
    this._behaviorOpen = false;
    this._suggestionsOpen = false;
    this._templatesOpen = false;
    this._templateModalOpen = false;
    this._rewardsOpen = false;
    this._rewardModalOpen = false;
    this._editingRewardId = null;
    this._activeRewardTab = 'tab-reward-general';
    this._usersOpen = false;
    this._importModalOpen = false;
    this._exportModalOpen = false;
    this._importState = 'initial';
    this._importData = null;
    this._importProgress = 0;
    this._editingTemplateId = null;
    this._unsubEvents = null;
    this.addEventListener('click', (ev) => this._handleClick(ev));
  }

  /**
   * Statically translates a key. Helper for getStubConfig.
   * @param {object} hass - The Home Assistant object.
   * @param {string} key - The translation key.
   * @returns {string} - The translated text.
   */
  static _localize(hass, key, replace = null) {
    return localize(hass, key, replace, 'settings');
  }

  /**
   * Translates a given key based on the Home Assistant language.
   * * @param {string} key - The translation key.
   * @param {object} replace - Object with parameters to replace.
   * @returns {string} - The translated text.
   */
  localize(key, replace = null) {
    return TaskOrganizerSettings._localize(this._hass, key, replace);
  }

  /**
   * Defines layout options for the Home Assistant grid.
   */
  static getLayoutOptions() {
    return { grid_columns: 4, grid_rows: "auto", grid_min_columns: 1, grid_max_columns: 4 };
  }

  /**
   * Generates default configuration for the Card Picker.
   */
  static getStubConfig(hass) {
    return {
      type: "custom:task-organizer-settings",
      title: this._localize(hass, 'title'),
      show_advanced: false
    };
  }

  /**
   * Returns the editor element for GUI configuration.
   * @returns {HTMLElement}
   */
  static getConfigElement() {
    return document.createElement("task-organizer-settings-editor");
  }

  /**
   * Sets the configuration from Home Assistant.
   * * @param {object} config - The card configuration.
   */
  setConfig(config) {
    if (!config) throw new Error("Invalid configuration");
    this._config = config;
    if (this._hass) this._render();
  }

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

  /**
   * Subscribes to backend updates via websockets.
   */
  async _subscribeToUpdates() {
    if (!this._hass) {
      return;
    }
    this._unsubEvents = this._hass.connection.subscribeEvents(() => {
      this._fetchData();
    }, "task_organizer_updated");
  }

  /**
   * Sets the Home Assistant object.
   */
  set hass(hass) {
    this._hass = hass;
    if (!this._dataLoaded && this._hass) {
      this._mapUsers();
      this._fetchData();
      this._dataLoaded = true;
    }
    if (!this._unsubEvents) {
      this._subscribeToUpdates();
    }
  }

  /**
   * Checks whether the current user is configured in Kids Mode.
   * @returns {boolean} True if the current user is in kids mode.
   */
  _isKid() {
    const currentUserId = this._hass?.user?.id;
    if (!currentUserId) return false;
    const settings = (this.settings && Object.keys(this.settings).length > 0)
      ? this.settings
      : (this._hass?.states?.['sensor.task_organizer_settings']?.attributes || {});
    return settings?.kids_mode?.[currentUserId] === true;
  }

  /**
   * Maps Home Assistant 'person' entities to the local users object.
   */
  _mapUsers() {
    const users = {};
    if (!this._hass) return;
    for (const entityId in this._hass.states) {
      if (entityId.startsWith('person.')) {
        const state = this._hass.states[entityId];
        if (state.attributes.user_id) {
          users[state.attributes.user_id] = state.attributes.friendly_name || entityId;
        }
      }
    }
    this.users = users;
  }

  /**
   * Fetches the current settings and tasks from the backend.
   */
  _fetchData() {
    this._hass.callWS({ type: 'task_organizer/get_data' }).then((data) => {
      if (data.settings && Object.keys(data.settings).length > 0) {
        this.settings = { ...this.settings, ...data.settings };
      }
      this.tasks = data.tasks || {};
      this.templates = data.templates || {};
      this.rewards = data.rewards || {};
      this.total_points = data.total_points || {};
      this.history = data.history || [];
      this.audit_log = data.audit_log || [];
      this.points = data.points || {};
      this.monthly_history = data.monthly_history || {};
      this.current_month = data.current_month;
      this.current_period_start = data.current_period_start;
      this._render();
    });
  }

  /**
   * Calculates the total required points per day based on configured recurring tasks.
   * @returns {number} The required points per day.
   */
  _getRequiredPoints() {
    let requiredPoints = 0;
    if (this.tasks) {
      Object.values(this.tasks).forEach(t => {
        if (t.interval > 0) {
          requiredPoints += (t.complexity || 0) / t.interval;
        }
      });
    }
    return requiredPoints;
  }

  /**
   * Updates the point goals indicator dynamically based on current input values.
   */
  _updateGoalIndicator() {
    const requiredPoints = this._getRequiredPoints();

    let currentGoals = 0;
    if (!this.settings.point_goals) this.settings.point_goals = {};
    this.shadowRoot.querySelectorAll('.user-goal-input').forEach(input => {
      const val = parseInt(input.value);
      if (!isNaN(val) && val > 0) {
        currentGoals += val;
        this.settings.point_goals[input.dataset.uid] = val;
      } else {
        delete this.settings.point_goals[input.dataset.uid];
      }
    });

    let indicatorPercent = 50;
    if (requiredPoints > 0) {
      indicatorPercent = (currentGoals / requiredPoints) * 50;
      indicatorPercent = Math.max(0, Math.min(100, indicatorPercent));
    }

    const wrapper = this.shadowRoot.getElementById('btn-distribute-goals');
    if (wrapper) {
      wrapper.title = this.localize('goal_indicator_tooltip', {
        ideal: requiredPoints.toFixed(1),
        current: currentGoals
      });
      const currentIndicator = wrapper.querySelector('.goal-indicator-current');
      if (currentIndicator) {
        currentIndicator.style.left = `${indicatorPercent}%`;
      }
    }
  }

  /**
   * Distributes the required points evenly across all users.
   */
  _distributeGoals() {
    const requiredPoints = this._getRequiredPoints();

    const userKeys = Object.keys(this.users);
    if (userKeys.length === 0 || requiredPoints === 0) return;

    const pointsPerUser = Math.ceil(requiredPoints / userKeys.length);

    if (!this.settings.point_goals) this.settings.point_goals = {};
    userKeys.forEach(uid => {
      this.settings.point_goals[uid] = pointsPerUser;
    });

    this._render();
  }

  /**
   * Gathers modified settings from the UI and saves them via websocket.
   */
  _saveSettings() {
    const pointGoals = {};
    this.shadowRoot.querySelectorAll('.user-goal-input').forEach(input => {
      const val = parseInt(input.value);
      if (!isNaN(val) && val > 0) pointGoals[input.dataset.uid] = val;
    });

    const totalPoints = {};
    this.shadowRoot.querySelectorAll('.user-total-points-input').forEach(input => {
      const val = parseFloat(input.value);
      totalPoints[input.dataset.uid] = !isNaN(val) ? Math.round(val * 2) / 2 : 0;
    });

    const kidsMode = {};
    this.shadowRoot.querySelectorAll('.user-kids-mode-cb').forEach(cb => {
      const uid = cb.dataset?.uid || cb.value;
      if (uid && cb.checked) {
        kidsMode[uid] = true;
      }
    });

    // We merge the currently visible values into this.settings first
    ['done', 'due', 'overdue', 'in_progress', 'paused'].forEach(status => {
      const cInput = this.shadowRoot.getElementById(`c-${status}`);
      if (cInput) this.settings[`color_${status}_${this._themeView}`] = cInput.value;
      const tInput = this.shadowRoot.getElementById(`t-${status}`);
      if (tInput) this.settings[`transparency_${status}_${this._themeView}`] = parseInt(tInput.value);
    });

    const newSettings = {
      ...this.settings,
      overdue_days: parseInt(this.shadowRoot.getElementById('num-overdue').value),
      full_points_distribution: this.shadowRoot.getElementById('full-points-toggle') ? this.shadowRoot.getElementById('full-points-toggle').checked : false,
      show_completion_animation: this.shadowRoot.getElementById('completion-animation-toggle') ? this.shadowRoot.getElementById('completion-animation-toggle').checked : (this.settings.show_completion_animation !== false),
      enable_interval_suggestions: this.shadowRoot.getElementById('cb-enable-interval-suggestions') ? this.shadowRoot.getElementById('cb-enable-interval-suggestions').checked : (this.settings.enable_interval_suggestions !== false),
      interval_deviation_threshold: parseInt(this.shadowRoot.getElementById('num-interval-threshold')?.value) || 20,
      enable_points_suggestions: this.shadowRoot.getElementById('cb-enable-points-suggestions') ? this.shadowRoot.getElementById('cb-enable-points-suggestions').checked : (this.settings.enable_points_suggestions !== false),
      points_deviation_threshold: parseInt(this.shadowRoot.getElementById('num-points-threshold')?.value) || 20,
      enable_assignees_suggestions: this.shadowRoot.getElementById('cb-enable-assignees-suggestions') ? this.shadowRoot.getElementById('cb-enable-assignees-suggestions').checked : (this.settings.enable_assignees_suggestions !== false),
      assignees_deviation_threshold: parseInt(this.shadowRoot.getElementById('num-assignees-threshold')?.value) || 50,
      point_goals: pointGoals,
      total_points: totalPoints,
      kids_mode: kidsMode
    };
    this.settings.kids_mode = kidsMode;

    this._hass.callWS({ type: 'task_organizer/update_settings', settings: newSettings }).then(() => {
      alert(this.localize('success'));
      this._fetchData();
    });
  }

  /**
   * Resets ignored task deviations of a given type ('interval', 'points', 'assignees', or all if null).
   * @param {string|null} type - The deviation type to reset.
   */
  _resetIgnoredDeviations(type = null) {
    if (!this.settings.ignored_deviations) {
      this.settings.ignored_deviations = {};
    }
    if (type) {
      Object.keys(this.settings.ignored_deviations).forEach(taskId => {
        if (this.settings.ignored_deviations[taskId]) {
          delete this.settings.ignored_deviations[taskId][type];
        }
      });
    } else {
      this.settings.ignored_deviations = {};
    }

    this._hass.callWS({
      type: 'task_organizer/update_settings',
      settings: { ...this.settings, ignored_deviations: this.settings.ignored_deviations }
    }).then(() => {
      let toastMsg = this.localize('reset_ignored_deviations_success');
      if (type === 'interval') toastMsg = this.localize('reset_ignored_interval_success');
      else if (type === 'points') toastMsg = this.localize('reset_ignored_points_success');
      else if (type === 'assignees') toastMsg = this.localize('reset_ignored_assignees_success');
      alert(toastMsg);
      this._fetchData();
    });
  }

  /**
   * Triggers a manual reset of the monthly points.
   */
  _triggerReset() {
    if (confirm(this.localize('confirm_reset'))) {
      this._hass.callService('task_organizer', 'reset_monthly_points', {}).then(() => {
        this._fetchData();
      });
    }
  }

  /**
   * Clears the audit log / task protocol history.
   */
  _clearHistory() {
    if (confirm(this.localize('confirm_clear_history'))) {
      this._hass.callWS({ type: 'task_organizer/clear_audit_log' }).then(() => {
        this._showToast(this.localize('success'));
        this._fetchData();
      });
    }
  }

  /**
   * Triggers a full factory reset of the integration.
   */
  _factoryReset() {
    if (confirm(this.localize('confirm_factory'))) {
      this._hass.callWS({ type: 'task_organizer/factory_reset' }).then(() => {
        location.reload();
      });
    }
  }

  /**
   * Toggles the visibility of the advanced settings section.
   */
  _toggleAdvanced() {
    this._advancedOpen = !this._advancedOpen;
    this._render();
  }

  /**
   * Central click handler for the settings card.
   */
  _handleClick(ev) {
    const path = ev.composedPath();

    // Handle reward modal tab navigation
    const tabBtn = path.find(el => el.classList && el.classList.contains('tab-btn'));
    if (tabBtn) {
      ev.stopPropagation();
      const tabId = tabBtn.getAttribute('data-tab');
      if (tabId) {
        this._activeRewardTab = tabId;
        this.shadowRoot.querySelectorAll('#reward-modal .tab-btn').forEach(b => {
          b.classList.toggle('active', b.getAttribute('data-tab') === tabId);
        });
        this.shadowRoot.querySelectorAll('#reward-modal .tab-content').forEach(c => {
          c.classList.toggle('active', c.id === tabId);
        });
      }
      return;
    }

    const target = path.find(el =>
      (el.id && (el.id.startsWith('btn-') || el.id.startsWith('toggle-') || el.id === 'theme-toggle' || el.id.endsWith('-toggle'))) ||
      (el.classList && (el.classList.contains('action-btn') || el.classList.contains('subtask-check')))
    );

    if (!target) return;
    ev.stopPropagation();

    const isKid = this._isKid();
    if (isKid) return;

    const id = target.id;
    if (id === 'btn-save') this._saveSettings();
    else if (id === 'btn-reset-ignored-interval') this._resetIgnoredDeviations('interval');
    else if (id === 'btn-reset-ignored-points') this._resetIgnoredDeviations('points');
    else if (id === 'btn-reset-ignored-assignees') this._resetIgnoredDeviations('assignees');
    else if (id === 'theme-toggle') {
      this._themeView = target.checked ? 'dark' : 'light';
      this._render();
    }
    else if (id === 'btn-default-colors') {
      ['done', 'due', 'overdue', 'in_progress', 'paused'].forEach(status => {
        delete this.settings[`color_${status}_light`];
        delete this.settings[`transparency_${status}_light`];
        delete this.settings[`color_${status}_dark`];
        delete this.settings[`transparency_${status}_dark`];
        delete this.settings[`color_${status}`];
      });
      this._render();
    }
    else if (id === 'color-toggle') { this._colorOpen = !this._colorOpen; this._render(); }
    else if (id === 'overdue-toggle') { this._overdueOpen = !this._overdueOpen; this._render(); }
    else if (id === 'behavior-toggle') { this._behaviorOpen = !this._behaviorOpen; this._render(); }
    else if (id === 'suggestions-toggle') { this._suggestionsOpen = !this._suggestionsOpen; this._render(); }
    else if (id === 'ie-toggle') { this._ieOpen = !this._ieOpen; this._render(); }
    else if (id === 'templates-toggle') { this._templatesOpen = !this._templatesOpen; this._render(); }
    else if (id === 'rewards-toggle') { this._rewardsOpen = !this._rewardsOpen; this._render(); }
    else if (id === 'users-toggle' || id === 'goals-toggle') { this._usersOpen = !this._usersOpen; this._render(); }
    else if (id === 'adv-toggle') { this._advancedOpen = !this._advancedOpen; this._render(); }
    else if (id === 'btn-distribute-goals') this._distributeGoals();
    else if (id === 'btn-export-trigger') { this._exportModalOpen = true; this._render(); }
    else if (id === 'btn-export-cancel') { this._exportModalOpen = false; this._render(); }
    else if (id === 'btn-export-start') { this._exportTasks(); this._exportModalOpen = false; this._render(); }
    else if (id === 'btn-import-trigger') this._openImportModal();
    else if (id === 'btn-import-cancel') this._closeImportModal();
    else if (id === 'btn-import-start') this._startImport();
    else if (id === 'btn-import-reload') location.reload();
    else if (id === 'btn-add-template') this._openTemplateModal();
    else if (target.classList.contains('btn-edit-template')) this._openTemplateModal(target.dataset.id);
    else if (target.classList.contains('btn-delete-template')) this._deleteTemplate(target.dataset.id);
    else if (id === 'btn-add-reward') this._openRewardModal();
    else if (target.classList.contains('btn-edit-reward')) this._openRewardModal(target.dataset.id);
    else if (target.classList.contains('btn-delete-reward')) this._deleteReward(target.dataset.id);
    else if (id === 'btn-reset') this._triggerReset();
    else if (id === 'btn-clear-history') this._clearHistory();
    else if (id === 'btn-factory') this._factoryReset();
    // Modal Handlers
    else if (id === 'btn-template-delete') {
      if (this._editingTemplateId) this._deleteTemplate(this._editingTemplateId);
    }
    else if (id === 'btn-modal-cancel') this._closeTemplateModal();
    else if (id === 'btn-modal-save') this._saveTemplate();
    else if (id === 'btn-reward-delete') {
      if (this._editingRewardId) this._deleteReward(this._editingRewardId);
    }
    else if (id === 'btn-reward-cancel') this._closeRewardModal();
    else if (id === 'btn-reward-save') this._saveReward();
    else if (id === 'toggle-subtasks') this._toggleSection('subtasks-content');
    else if (id === 'btn-add-subtask') this._addSubtask();
    else if (target.classList.contains('btn-del-subtask')) this._removeSubtask(target.dataset.index);
    else if (target.classList.contains('subtask-check')) this._toggleSubtaskStatus(target.dataset.index);
  }

  /**
   * Toggles the visibility of a settings section.
   * @param {string} id - The ID of the content element.
   */
  _toggleSection(id) {
    const content = this.shadowRoot.getElementById(id);
    if (!content) return;
    const headerId = "toggle-" + id.replace("-content", "");
    const icon = this.shadowRoot.querySelector(`#${headerId} ha-icon`);
    const isHidden = content.style.display === 'none' || getComputedStyle(content).display === 'none';
    if (isHidden) {
      content.style.display = 'flex';
      if (icon) icon.setAttribute('icon', 'mdi:chevron-up');
    } else {
      content.style.display = 'none';
      if (icon) icon.setAttribute('icon', 'mdi:chevron-down');
    }
  }

  /**
   * Sets the visibility state of a specific section.
   * @param {string} id - The content element ID.
   * @param {boolean} open - Whether it should be visible.
   */
  _setSectionState(id, open) {
    const content = this.shadowRoot.getElementById(id);
    if (!content) return;
    const headerId = "toggle-" + id.replace("-content", "");
    const icon = this.shadowRoot.querySelector(`#${headerId} ha-icon`);
    if (open) {
      content.style.display = 'flex';
      if (icon) icon.setAttribute('icon', 'mdi:chevron-up');
    } else {
      content.style.display = 'none';
      if (icon) icon.setAttribute('icon', 'mdi:chevron-down');
    }
  }

  /**
   * Adds a subtask to the local template editor.
   */
  _addSubtask() {
    const input = this.shadowRoot.getElementById('new-subtask-title');
    const title = input.value.trim();
    if (!title) return;
    this._subtasks.push({ title: title, done: false });
    input.value = '';
    this._renderModalSubtasks();
  }

  /**
   * Removes a subtask from the template editor.
   * @param {number} index - Index of the subtask.
   */
  _removeSubtask(index) {
    this._subtasks.splice(index, 1);
    this._renderModalSubtasks();
  }

  /**
   * Toggles completion status of a subtask in the template editor.
   * @param {number} index - Index of the subtask.
   */
  _toggleSubtaskStatus(index) {
    this._subtasks[index].done = !this._subtasks[index].done;
    this._renderModalSubtasks();
  }

  /**
   * Toggles the visibility of the import/export section.
   */
  _toggleIE() {
    this._ieOpen = !this._ieOpen;
    this._render();
  }

  /**
   * Toggles the template management section.
   */
  _toggleTemplates() {
    this._templatesOpen = !this._templatesOpen;
    this._render();
  }

  /**
   * Opens the modal for adding or editing a task template.
   * @param {string|null} id - The template ID to edit, or null for new.
   */
  _openTemplateModal(id = null) {
    this._editingTemplateId = id;
    this._templateModalOpen = true;
    this._subtasks = [];
    if (id && this.templates[id]) {
      this._subtasks = this.templates[id].subtasks ? JSON.parse(JSON.stringify(this.templates[id].subtasks)) : [];
    }
    this._render();
    this._setSectionState('subtasks-content', this._subtasks.length > 0);
    this._renderModalSubtasks();
  }

  /**
   * Closes the template editor modal.
   */
  _closeTemplateModal() {
    this._templateModalOpen = false;
    this._editingTemplateId = null;
    this._subtasks = [];
    this._render();
  }

  /**
   * Saves the current template data to the backend via websocket.
   */
  _saveTemplate() {
    const assignees = [];
    this.shadowRoot.querySelectorAll('.tmpl-assignee-cb').forEach(cb => {
      if (cb.checked) assignees.push(cb.value);
    });

    const payload = {
      name: this.shadowRoot.getElementById('tmpl-name').value,
      description: this.shadowRoot.getElementById('tmpl-desc').value,
      area: this.shadowRoot.getElementById('tmpl-area').value,
      complexity: Math.round((parseFloat(this.shadowRoot.getElementById('tmpl-complexity').value) || 5) * 2) / 2,
      icon: this.shadowRoot.getElementById('tmpl-icon').value,
      interval: parseInt(this.shadowRoot.getElementById('tmpl-interval').value),
      assignees: assignees,
      subtasks: this._subtasks
    };

    if (!payload.name || !payload.icon) {
      alert("Name and Icon are required.");
      return;
    }

    const type = this._editingTemplateId ? 'task_organizer/edit_template' : 'task_organizer/add_template';
    if (this._editingTemplateId) {
      payload.template_id = this._editingTemplateId;
    }

    this._hass.callWS({ type, ...payload }).then(() => {
      this._showToast(this.localize('template_saved'));
      this._closeTemplateModal();
      this._fetchData();
    });
  }

  /**
   * Renders the subtask list inside the template modal.
   */
  _renderModalSubtasks() {
    const container = this.shadowRoot.getElementById('subtask-list');
    if (!container) return;
    if (this._subtasks.length === 0) {
      container.innerHTML = '';
      return;
    }
    container.innerHTML = this._subtasks.map((st, index) => `
        <div style="display: flex; align-items: center; gap: 8px; background: var(--secondary-background-color); padding: 4px 8px; border-radius: 4px;">
            <ha-checkbox class="subtask-check" data-index="${index}" ${st.done ? 'checked' : ''}></ha-checkbox>
            <span style="flex: 1; font-size: 14px; ${st.done ? 'text-decoration: line-through; opacity: 0.6;' : ''}">${st.title}</span>
            <button class="action-btn btn-del-subtask" data-index="${index}" style="width: 30px; height: 30px;">
                <ha-icon icon="mdi:close" style="--mdc-icon-size: 18px;"></ha-icon>
            </button>
        </div>
    `).join('');
  }

  /**
   * Dispatches a notification to the Home Assistant toast system.
   * @param {string} message - Message to show.
   */
  _showToast(message) {
    const event = new CustomEvent("hass-notification", {
      detail: { message: message, duration: 3000 },
      bubbles: true,
      composed: true
    });
    this.dispatchEvent(event);
  }

  /**
   * Deletes a template from the backend.
   * @param {string} id - The ID of the template.
   */
  _deleteTemplate(id) {
    if (confirm(this.localize('confirm_delete_template'))) {
      if (this._templateModalOpen) {
        this._closeTemplateModal();
      }
      this._hass.callWS({ type: 'task_organizer/delete_template', template_id: id })
        .then(() => {
          this._showToast(this.localize('template_deleted'));
          this._fetchData();
        });
    }
  }

  /**
   * Opens the modal for adding or editing a reward.
   * @param {string|null} id - The reward ID to edit, or null for new.
   */
  _openRewardModal(id = null) {
    this._editingRewardId = id;
    this._rewardModalOpen = true;
    this._activeRewardTab = 'tab-reward-general';
    this._render();
  }

  /**
   * Closes the reward editor modal.
   */
  _closeRewardModal() {
    this._rewardModalOpen = false;
    this._editingRewardId = null;
    this._render();
  }

  /**
   * Saves the reward currently being created or edited via websocket.
   */
  _saveReward() {
    const nameInput = this.shadowRoot.getElementById('reward-name');
    const pointsInput = this.shadowRoot.getElementById('reward-points');
    const nameVal = (nameInput?.value ?? nameInput?.getAttribute('value') ?? '').trim();
    const rawPoints = pointsInput?.value ?? pointsInput?.getAttribute('value');
    const pointsVal = Math.round(parseFloat(rawPoints) * 2) / 2;

    if (!nameVal) {
      this._showToast(this.localize('name_lbl') + ' ' + (this.localize('required') || 'erforderlich'));
      const generalTabBtn = this.shadowRoot.querySelector('#reward-modal .tab-btn[data-tab="tab-reward-general"]');
      if (generalTabBtn) generalTabBtn.click();
      nameInput?.focus();
      return;
    }

    if (isNaN(pointsVal) || pointsVal <= 0) {
      this._showToast(this.localize('points_lbl') + ' ' + (this.localize('required') || 'erforderlich'));
      const generalTabBtn = this.shadowRoot.querySelector('#reward-modal .tab-btn[data-tab="tab-reward-general"]');
      if (generalTabBtn) generalTabBtn.click();
      pointsInput?.focus();
      return;
    }

    const assignees = [];
    this.shadowRoot.querySelectorAll('.reward-assignee-cb').forEach(cb => {
      if (cb.checked) assignees.push(cb.value);
    });

    const weekdaysSw = this.shadowRoot.getElementById('reward-restrict-weekdays-sw');
    let allowedWeekdays = null;
    if (weekdaysSw?.checked) {
      const checkedDays = [];
      this.shadowRoot.querySelectorAll('.reward-weekday-cb').forEach(cb => {
        if (cb.checked) {
          const rawVal = cb.dataset?.day ?? cb.getAttribute('value') ?? cb.value;
          const val = parseInt(rawVal);
          if (!isNaN(val)) {
            checkedDays.push(val);
          }
        }
      });
      if (checkedDays.length === 0) {
        this._showToast(this.localize('select_at_least_one_weekday'));
        const restrictionsTabBtn = this.shadowRoot.querySelector('#reward-modal .tab-btn[data-tab="tab-reward-restrictions"]');
        if (restrictionsTabBtn) restrictionsTabBtn.click();
        return;
      }
      allowedWeekdays = checkedDays;
    }

    const timeSw = this.shadowRoot.getElementById('reward-restrict-time-sw');
    let startTime = null;
    let endTime = null;
    if (timeSw?.checked) {
      startTime = this.shadowRoot.getElementById('reward-start-time')?.value || null;
      endTime = this.shadowRoot.getElementById('reward-end-time')?.value || null;
      if (!startTime && !endTime) {
        this._showToast(this.localize('specify_at_least_one_time'));
        const restrictionsTabBtn = this.shadowRoot.querySelector('#reward-modal .tab-btn[data-tab="tab-reward-restrictions"]');
        if (restrictionsTabBtn) restrictionsTabBtn.click();
        return;
      }
    }

    const expirationSw = this.shadowRoot.getElementById('reward-restrict-expiration-sw');
    let expiresAt = null;
    if (expirationSw?.checked) {
      expiresAt = this.shadowRoot.getElementById('reward-expires-at')?.value || null;
      if (!expiresAt) {
        this._showToast(this.localize('specify_expiration_date'));
        const restrictionsTabBtn = this.shadowRoot.querySelector('#reward-modal .tab-btn[data-tab="tab-reward-restrictions"]');
        if (restrictionsTabBtn) restrictionsTabBtn.click();
        return;
      }
    }

    const rewardType = this.shadowRoot.querySelector('input[name="reward-type"]:checked')?.value || ((assignees.length === 1) ? 'individual' : 'family');
    const redemptionMode = this.shadowRoot.querySelector('input[name="reward-mode"]:checked')?.value || 'multiple';
    const isSingle = redemptionMode === 'single';
    const maxRedemptionsVal = parseInt(this.shadowRoot.getElementById('reward-max-redemptions')?.value);
    const cooldownVal = parseFloat(this.shadowRoot.getElementById('reward-cooldown')?.value);
    const iconVal = this.shadowRoot.getElementById('reward-icon')?.value || 'mdi:gift';
    const descVal = (this.shadowRoot.getElementById('reward-desc')?.value ?? '').trim();

    const payload = {
      name: nameVal,
      description: descVal,
      points: pointsVal,
      icon: iconVal,
      assignees: assignees,
      reward_type: rewardType,
      redemption_mode: redemptionMode,
      max_redemptions: isSingle ? null : (isNaN(maxRedemptionsVal) || maxRedemptionsVal <= 0 ? null : maxRedemptionsVal),
      cooldown_hours: isSingle ? 0 : (isNaN(cooldownVal) || cooldownVal < 0 ? 0 : cooldownVal),
      allowed_weekdays: allowedWeekdays,
      start_time: startTime,
      end_time: endTime,
      expires_at: expiresAt,
    };

    const onSaveSuccess = () => {
      this._showToast(this.localize('reward_saved'));
      this._closeRewardModal();
      this._fetchData();
    };

    const onSaveError = (err) => {
      console.error("Failed to save reward:", err);
      const msg = err?.message || err?.error?.message || err?.code || JSON.stringify(err);
      this._showToast(`Fehler beim Speichern: ${msg}`);
    };

    if (this._editingRewardId) {
      this._hass.callWS({
        type: 'task_organizer/edit_reward',
        reward_id: this._editingRewardId,
        ...payload
      }).then(onSaveSuccess).catch(onSaveError);
    } else {
      this._hass.callWS({
        type: 'task_organizer/add_reward',
        ...payload
      }).then(onSaveSuccess).catch(onSaveError);
    }
  }

  /**
   * Deletes a reward from the backend.
   * @param {string} id - The ID of the reward.
   */
  _deleteReward(id) {
    if (confirm(this.localize('confirm_delete_reward'))) {
      if (this._rewardModalOpen) {
        this._closeRewardModal();
      }
      this._hass.callWS({ type: 'task_organizer/delete_reward', reward_id: id })
        .then(() => {
          this._showToast(this.localize('reward_deleted'));
          this._fetchData();
        });
    }
  }

  /**
   * Generates a JSON file containing all tasks and prompts a download.
   */
  _exportTasks() {
    const exportTasks = this.shadowRoot.getElementById('cb-export-tasks')?.checked;
    const exportTemplates = this.shadowRoot.getElementById('cb-export-templates')?.checked;
    const exportRewards = this.shadowRoot.getElementById('cb-export-rewards')?.checked;
    const exportHistory = this.shadowRoot.getElementById('cb-export-history')?.checked;
    const exportAuditLog = this.shadowRoot.getElementById('cb-export-audit-log')?.checked;
    const exportSettings = this.shadowRoot.getElementById('cb-export-settings')?.checked;

    let dataToExport = {};
    if (exportTasks) dataToExport.tasks = this.tasks;
    if (exportTemplates) dataToExport.templates = this.templates;
    if (exportRewards) dataToExport.rewards = this.rewards;
    if (exportAuditLog) dataToExport.audit_log = this.audit_log;
    if (exportHistory) {
      dataToExport.history = this.history;
      dataToExport.points = this.points;
      dataToExport.total_points = this.total_points;
      dataToExport.monthly_history = this.monthly_history;
      dataToExport.current_month = this.current_month;
      dataToExport.current_period_start = this.current_period_start;
    }
    if (exportSettings) dataToExport.settings = this.settings;

    const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(dataToExport, null, 2));
    const downloadAnchorNode = document.createElement('a');
    downloadAnchorNode.setAttribute("href", dataStr);
    downloadAnchorNode.setAttribute("download", "task_organizer_export.json");

    document.body.appendChild(downloadAnchorNode);
    downloadAnchorNode.click();
    downloadAnchorNode.remove();
  }

  _openImportModal() {
    this._importModalOpen = true;
    this._importState = 'initial';
    this._importData = null;
    this._importProgress = 0;
    this._render();
  }

  _closeImportModal() {
    this._importModalOpen = false;
    this._importState = 'initial';
    this._importData = null;
    this._importProgress = 0;
    this._render();
  }

  _handleImportFileChange(event) {
    const file = event.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const importedData = JSON.parse(e.target.result);

        let payload = { type: 'task_organizer/import_tasks' };

        if (importedData.tasks || importedData.templates || importedData.rewards || importedData.history || importedData.settings || importedData.audit_log) {
          if (importedData.tasks) payload.tasks = importedData.tasks;
          if (importedData.templates) payload.templates = importedData.templates;
          if (importedData.rewards) payload.rewards = importedData.rewards;
          if (importedData.total_points) payload.total_points = importedData.total_points;
          if (importedData.settings) payload.settings = importedData.settings;
          if (importedData.audit_log) payload.audit_log = importedData.audit_log;
          if (importedData.history) {
            payload.history = importedData.history;
            if (importedData.points) payload.points = importedData.points;
            if (importedData.total_points) payload.total_points = importedData.total_points;
            if (importedData.monthly_history) payload.monthly_history = importedData.monthly_history;
            if (importedData.current_month) payload.current_month = importedData.current_month;
            if (importedData.current_period_start) payload.current_period_start = importedData.current_period_start;
          }
        } else {
          payload.tasks = importedData;
        }

        this._importData = payload;
        this._importState = 'ready';
        this._render();
      } catch (err) {
        this._importState = 'error';
        this._render();
      }
    };

    reader.readAsText(file);
    event.target.value = '';
  }

  _startImport() {
    if (!this._importData) return;
    this._importState = 'importing';
    this._importProgress = 0;
    this._render();

    // Simulate progress
    const progressInterval = setInterval(() => {
      if (this._importProgress < 90) {
        this._importProgress += 10;
        this._render();
      }
    }, 100);

    this._hass.callWS(this._importData).then(() => {
      clearInterval(progressInterval);
      this._importProgress = 100;
      this._importState = 'done';
      this._fetchData();
      this._render();
    }).catch(() => {
      clearInterval(progressInterval);
      this._importState = 'error';
      this._render();
    });
  }

  /**
   * Generates the custom CSS for the card view.
   */
  _getStyles() {
    const width = this._config.card_width || '100%';
    const height = this._config.card_height || 'auto';

    return `
      <style> 
        :host { display: block; width: ${width}; margin: 0 auto; } * { box-sizing: border-box; } 
        ha-card { padding: 16px; display: flex; flex-direction: column; gap: 12px; height: ${height}; overflow-y: auto; } 
        .header { font-size: 20px; font-weight: bold; margin-bottom: 10px; } 
        .setting-row { display: flex; justify-content: space-between; align-items: center; padding: 12px; background: var(--card-background-color); border-radius: 8px; border: 1px solid var(--divider-color); box-shadow: var(--ha-card-box-shadow, 0 2px 2px rgba(0,0,0,0.1)); margin-bottom: 8px; } 
        .setting-label { font-weight: bold; font-size: 14px; color: var(--primary-text-color); } 
        .section-card { background: var(--card-background-color); border-radius: 8px; border: 1px solid var(--divider-color); box-shadow: var(--ha-card-box-shadow, 0 2px 2px rgba(0,0,0,0.1)); margin-bottom: 12px; padding: 12px; width: 100%; box-sizing: border-box; }
        .section-header { display: flex; align-items: center; justify-content: space-between; cursor: pointer; }
        .section-title { display: flex; align-items: center; gap: 8px; font-weight: 500; font-size: 14px; color: var(--primary-text-color); }
        .section-content { display: none; margin-top: 16px; flex-direction: column; gap: 10px; }
        .section-content.open { display: flex; }
        .color-group { display: flex; gap: 8px; }
        input[type="color"] { width: 35px; height: 35px; border: none; border-radius: 6px; cursor: pointer; background: none; padding: 0; } 
        input[type="number"] { width: 60px; padding: 6px; border: 1px solid var(--divider-color); border-radius: 6px; background: var(--primary-background-color); color: var(--primary-text-color); text-align: center; } 
        .btn { padding: 12px; border: none; border-radius: 8px; font-weight: bold; cursor: pointer; transition: opacity 0.2s; font-size: 14px; width: 100%; } 
        .btn:active { opacity: 0.7; } 
        .collapsible-header { display: flex; justify-content: space-between; align-items: center; padding: 10px 5px; cursor: pointer; margin-top: 5px; border-top: 1px solid var(--divider-color); color: var(--secondary-text-color); font-size: 13px; font-weight: bold; } 
        .collapsible-content { display: none; flex-direction: column; gap: 10px; padding-top: 5px; } 
        .collapsible-content.open { display: flex; }
        .modal { display: none; position: fixed; top: 0; left: 0; right: 0; bottom: 0; background: rgba(0,0,0,0.8); z-index: 5000; justify-content: center; align-items: flex-start; padding-top: 120px; padding-bottom: 24px; box-sizing: border-box; overflow-y: auto; } 
        .modal.open { display: flex; } 
        .modal-content { background: var(--card-background-color); color: var(--primary-text-color); padding: 24px; border-radius: 16px; width: fit-content; max-width: calc(100% - 32px); max-height: calc(100vh - 150px); overflow-y: auto; box-shadow: 0px 4px 16px rgba(0,0,0,0.5); display: flex; flex-direction: column; gap: 16px; margin: 0 16px; box-sizing: border-box; }
        #template-modal .modal-content, #reward-modal .modal-content { width: 550px; }
        .modal-footer { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 24px; }
        .modal-footer-left { display: flex; align-items: center; }
        .modal-footer-right { display: flex; align-items: center; gap: 8px; margin-left: auto; }
        .btn-danger { color: var(--error-color, #F44336) !important; --mdc-theme-primary: var(--error-color, #F44336); }
        .btn-danger ha-icon { --mdc-icon-size: 18px; margin-right: 4px; }
        @media (max-width: 768px), (max-height: 768px) {
          .modal { padding-top: 16px; padding-bottom: 16px; }
          .modal-content, #template-modal .modal-content, #reward-modal .modal-content { max-height: calc(100vh - 32px); }
        }
        @media (max-width: 768px) {
          .modal-content, #template-modal .modal-content, #reward-modal .modal-content { padding: 16px; width: calc(100% - 32px); max-width: calc(100% - 32px); margin: 0 16px; border-radius: 16px; }
        }
        .form-label { font-size: 14px; font-weight: 500; color: var(--primary-text-color); margin-bottom: 4px; display: block; } 
        .form-row { display: flex; gap: 16px; width: 100%; box-sizing: border-box; }
        .form-col, ha-icon-picker.form-col { flex: 1; min-width: 0; width: 100%; display: block; box-sizing: border-box; }
        .templates-header { display: flex; justify-content: space-between; align-items: center; }
        .scrollable-list { display: flex; flex-direction: column; gap: 8px; margin-top: 10px; max-height: 350px; overflow-y: auto; padding-right: 4px; }
        .template-card { display: flex; align-items: center; justify-content: space-between; background: var(--card-background-color); padding: 12px; border-radius: 8px; border: 1px solid var(--divider-color); }
        .template-info { display: flex; align-items: center; gap: 12px; flex: 1; min-width: 0; }
        .template-text { flex: 1; min-width: 0; }
        .template-name { font-weight: bold; font-size: 15px; display: flex; align-items: center; gap: 4px; cursor: help; overflow: hidden; }
        .template-name span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .template-meta { font-size: 12px; color: var(--secondary-text-color); }
        .template-actions { display: flex; gap: 0; align-items: center; }
        .templates-desc { font-size: 14px; color: var(--secondary-text-color); margin: 0; }
        .no-templates-msg { text-align: center; color: var(--secondary-text-color); padding: 10px; }
        .rewards-header { display: flex; justify-content: space-between; align-items: center; }
        .reward-card { display: flex; align-items: center; justify-content: space-between; background: var(--card-background-color); padding: 12px; border-radius: 8px; border: 1px solid var(--divider-color); gap: 12px; }
        .reward-info { display: flex; align-items: center; gap: 12px; flex: 1; min-width: 0; }
        .reward-text { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 4px; }
        .reward-name { font-weight: bold; font-size: 15px; display: flex; align-items: center; gap: 6px; overflow: hidden; }
        .reward-name span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .reward-badges { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
        .reward-badge { font-size: 11px; padding: 2px 8px; border-radius: 12px; background: var(--secondary-background-color); color: var(--secondary-text-color); font-weight: 500; display: inline-flex; align-items: center; gap: 4px; }
        .reward-badge-points { background: rgba(33, 150, 243, 0.15); color: var(--primary-color, #2196F3); font-weight: bold; }
        .reward-badge-family { background: rgba(76, 175, 80, 0.15); color: var(--success-color, #4CAF50); }
        .reward-badge-individual { background: rgba(156, 39, 176, 0.15); color: #9C27B0; }
        .reward-actions { display: flex; gap: 0; align-items: center; }
        .no-rewards-msg { text-align: center; color: var(--secondary-text-color); padding: 10px; }
        .user-grid { display: flex; flex-direction: column; gap: 8px; width: 100%; }
        .user-row { display: grid; grid-template-columns: 1fr 100px 100px 85px; align-items: center; gap: 12px; }
        .user-row-header { font-size: 12px; font-weight: bold; color: var(--secondary-text-color); padding-bottom: 4px; border-bottom: 1px solid var(--divider-color); }
        .user-row input[type="number"] { width: 100%; box-sizing: border-box; }
        .radio-group { display: flex; gap: 16px; align-items: center; flex-wrap: wrap; margin-top: 4px; }
        .radio-option { display: inline-flex; align-items: center; gap: 6px; cursor: pointer; font-size: 14px; color: var(--primary-text-color); }
        .radio-option input[type="radio"] { margin: 0; cursor: pointer; }
        .weekdays-grid { display: grid; grid-template-columns: repeat(7, 1fr); gap: 6px; }
        @media (max-width: 600px) {
          .user-row { grid-template-columns: 1fr 75px 75px 65px; gap: 6px; }
          .weekdays-grid { grid-template-columns: repeat(4, 1fr); }
        }
        .icon-button { padding: 0; background: transparent; border: none; cursor: pointer; color: var(--primary-text-color); border-radius: 50%; display: flex; align-items: center; justify-content: center; width: 40px; height: 40px; transition: background-color 0.2s, transform 0.1s; flex-shrink: 0; }
        .icon-button:hover { background-color: var(--secondary-background-color); }
        .add-button { background: var(--primary-color, #2196F3) !important; color: white !important; box-shadow: 0 2px 4px rgba(0,0,0,0.2); }
        .add-button:hover { background: var(--dark-primary-color, #1976D2) !important; transform: scale(1.05); }
        
        /* Ensure icons maintain aspect ratio and scale flexibly within their buttons */
        .icon-button ha-icon {
          width: auto;
          height: auto;
          max-width: 100%;
          max-height: 100%;
          font-size: 24px; /* Default size, will scale down if container shrinks */
          line-height: 1; /* Ensures proper vertical alignment for font icons */
          --mdc-icon-size: 24px; /* For consistency with Home Assistant's Material Design Icons */
        }
        .action-btn { background: transparent; border: none; padding: 8px; border-radius: 50%; cursor: pointer; color: var(--secondary-text-color); transition: background-color 0.2s, color 0.2s; display: flex; align-items: center; justify-content: center; width: 40px; height: 40px; }
        .action-btn:hover { background-color: var(--divider-color); color: var(--primary-text-color); }
        .btn-edit-template, .btn-edit-reward { color: var(--info-color, #2196F3); } 
        .btn-delete-template, .btn-delete-reward { color: var(--error-color, #F44336); } 
        /* Specific button colors */
        .collapsible-header { display: flex; justify-content: space-between; align-items: center; padding: 12px 0; cursor: pointer; border-top: 1px solid var(--divider-color); margin-top: 8px; color: var(--primary-text-color); font-weight: 500; }
        .collapsible-content { display: none; flex-direction: column; gap: 16px; padding: 8px 0 16px 0; }
        .subtask-input-row { display: flex; gap: 8px; align-items: center; margin-bottom: 8px; }
        .subtask-list { display: flex; flex-direction: column; gap: 6px; }
        .btn-save { background: #2196F3; color: white; margin-top: 8px; } 
        .btn-reset { background: #FF9800; color: white; } 
        .btn-factory { background: #F44336; color: white; } 
        .btn-export { background: #2196F3; color: white; }
        .btn-import { background: #2196F3; color: white; }
        .goal-indicator-wrapper { display: flex; align-items: center; width: 100px; height: 10px; background: linear-gradient(to right, #cc0000, red, orange 50%, green, #007300); border-radius: 5px; position: relative; margin-left: 10px; cursor: pointer; }
        .goal-indicator-ideal { position: absolute; left: 50%; top: -2px; bottom: -2px; width: 2px; background-color: var(--primary-text-color); transform: translateX(-50%); z-index: 1; }
        .goal-indicator-current { position: absolute; top: 50%; width: 8px; height: 8px; background-color: white; border: 1px solid var(--primary-text-color); border-radius: 50%; transform: translate(-50%, -50%); z-index: 2; box-shadow: 0 1px 2px rgba(0,0,0,0.5); transition: left 0.15s ease-out; }
        .tabs-nav-container { display: flex; align-items: center; border-bottom: 1px solid var(--divider-color); margin-bottom: 16px; position: relative; }
        .tabs-scroll { display: flex; overflow-x: auto; scrollbar-width: none; -ms-overflow-style: none; gap: 8px; width: 100%; }
        .tabs-scroll::-webkit-scrollbar { display: none; }
        .tab-btn { display: flex; align-items: center; justify-content: center; gap: 6px; flex: 1; padding: 10px 8px; background: transparent; border: none; border-bottom: 2px solid transparent; cursor: pointer; color: var(--secondary-text-color); font-size: 13px; font-weight: 500; transition: color 0.2s, border-color 0.2s; --mdc-icon-size: 18px; }
        .tab-btn:hover { color: var(--primary-text-color); }
        .tab-btn.active { color: var(--primary-color, #2196F3); border-bottom-color: var(--primary-color, #2196F3); font-weight: bold; }
        .tab-content { display: none; flex-direction: column; gap: 16px; }
        .tab-content.active { display: flex; }
        .assignees-container { display: flex; flex-direction: column; gap: 8px; max-height: 180px; overflow-y: auto; padding-top: 4px; }
      </style>
    `;
  }

  /**
   * Renders the HTML content.
   */
  _render() {
    if (!this._config || !this._hass) {
      return;
    }

    const isKid = this._isKid();
    const displayTitle = this._config.title || this.localize('title');

    if (isKid) {
      this.shadowRoot.innerHTML = `
        ${this._getStyles()}
        <ha-card>
          <div class="header">${displayTitle}</div>
          <div style="display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 48px 16px; text-align: center; gap: 12px;">
            <ha-icon icon="mdi:lock-outline" style="--mdc-icon-size: 56px; color: var(--warning-color, #ff9800);"></ha-icon>
            <div style="font-size: 18px; font-weight: bold; color: var(--primary-text-color);">${this.localize('access_denied')}</div>
            <div style="font-size: 14px; color: var(--secondary-text-color); max-width: 320px;">${this.localize('kids_no_settings_access')}</div>
          </div>
        </ha-card>
      `;
      return;
    }

    if (this._themeView === undefined) this._themeView = 'light';
    const showAdvanced = this._config.show_advanced === true;
    const template = this._editingTemplateId ? this.templates[this._editingTemplateId] : null;
    const reward = this._editingRewardId ? this.rewards[this._editingRewardId] : null;
    const hasWeekdayRestriction = Boolean(reward?.allowed_weekdays && Array.isArray(reward.allowed_weekdays) && reward.allowed_weekdays.length > 0);
    const hasTimeRestriction = Boolean(reward?.start_time || reward?.end_time);
    const hasExpiration = Boolean(reward?.expires_at);
    const currentRewardType = reward ? (reward.reward_type || ((!reward.assignees || reward.assignees.length === 0 || reward.assignees.length > 1) ? 'family' : 'individual')) : 'individual';

    const requiredPoints = this._getRequiredPoints();

    let currentGoals = 0;
    if (this.settings?.point_goals) {
      Object.values(this.settings.point_goals).forEach(g => currentGoals += (parseInt(g) || 0));
    }

    let indicatorPercent = 50;
    if (requiredPoints > 0) {
      indicatorPercent = (currentGoals / requiredPoints) * 50;
      indicatorPercent = Math.max(0, Math.min(100, indicatorPercent));
    }

    let html = this._getStyles();

    // Add Main Layout
    html += `
      <ha-card>
        <div class="header">${displayTitle}</div>
        
        <div class="section-card">
          <div class="section-header" id="color-toggle">
            <div class="section-title">
              <ha-icon icon="${this._colorOpen ? 'mdi:chevron-up' : 'mdi:chevron-right'}"></ha-icon>
              <span>${this.localize('color_adjustments')}</span>
            </div>
            <div style="display: ${this._colorOpen ? 'flex' : 'none'}; align-items: center; gap: 8px;" @click="ev => ev.stopPropagation()">
              <ha-icon icon="mdi:weather-sunny" style="color: ${this._themeView === 'light' ? 'var(--primary-color)' : 'var(--disabled-text-color)'};"></ha-icon>
              <ha-switch id="theme-toggle" ${this._themeView === 'dark' ? 'checked' : ''}></ha-switch>
              <ha-icon icon="mdi:weather-night" style="color: ${this._themeView === 'dark' ? 'var(--primary-color)' : 'var(--disabled-text-color)'};"></ha-icon>
            </div>
          </div>
          
          <div class="section-content ${this._colorOpen ? 'open' : ''}">
            <div style="display: flex; flex-direction: column; gap: 10px; margin-top: 8px;">
              ${['done', 'due', 'overdue', 'in_progress', 'paused'].map(status => {
      const colorKey = `color_${status}_${this._themeView}`;
      const transpKey = `transparency_${status}_${this._themeView}`;

      const colorVal = this.settings[colorKey] || this.settings[`color_${status}`] || (status === 'done' ? '#4CAF50' : status === 'due' ? '#FFC107' : status === 'overdue' ? '#F44336' : status === 'in_progress' ? '#2196F3' : '#9E9E9E');
      const transpVal = this.settings[transpKey] !== undefined ? this.settings[transpKey] : 8;

      return `
                <div style="display: grid; grid-template-columns: 35px 80px 1fr 35px; align-items: center; gap: 8px;">
                  <input type="color" id="c-${status}" value="${colorVal}" title="${this.localize(`color_${status}_lbl`)}" style="justify-self: center;">
                  <span style="font-size: 14px;">${this.localize(`c_${status}`)}</span>
                  <input type="range" min="0" max="100" value="${transpVal}" class="transparency-slider" id="t-${status}" style="width: 100%; cursor: pointer;">
                  <span style="font-size: 13px; color: var(--secondary-text-color); text-align: right;" id="tl-${status}">${transpVal}%</span>
                </div>
                `;
    }).join('')}
            </div>
            
            <div style="display: flex; justify-content: flex-end; margin-top: -8px;">
              <ha-button appearance="plain" id="btn-default-colors">${this.localize('set_default')}</ha-button>
            </div>
          </div>
        </div>
        
        <div class="section-card">
          <div class="section-header" id="behavior-toggle">
            <div class="section-title">
              <ha-icon icon="${this._behaviorOpen ? 'mdi:chevron-up' : 'mdi:chevron-right'}"></ha-icon>
              <span>${this.localize('task_behavior')}</span>
            </div>
          </div>
          <div class="section-content ${this._behaviorOpen ? 'open' : ''}">
            <div style="display: flex; flex-direction: column; gap: 16px; margin-top: 8px;">
              <div style="display: flex; justify-content: space-between; align-items: center;">
                <span style="font-size: 14px; color: var(--primary-text-color);">${this.localize('days_overdue')}</span>
                <input type="number" id="num-overdue" min="1" value="${this.settings.overdue_days}">
              </div>
              <div style="display: flex; justify-content: space-between; align-items: center;">
                <span style="font-size: 14px; color: var(--primary-text-color);">${this.localize('full_points_distribution')}</span>
                <ha-switch id="full-points-toggle" ${this.settings.full_points_distribution === true ? 'checked' : ''}></ha-switch>
              </div>
              <div style="display: flex; justify-content: space-between; align-items: center;">
                <span style="font-size: 14px; color: var(--primary-text-color);">${this.localize('show_completion_animation')}</span>
                <ha-switch id="completion-animation-toggle" ${this.settings.show_completion_animation !== false ? 'checked' : ''}></ha-switch>
              </div>
            </div>
          </div>
        </div>
        
        <div class="section-card">
          <div class="section-header" id="suggestions-toggle">
            <div class="section-title">
              <ha-icon icon="${this._suggestionsOpen ? 'mdi:chevron-up' : 'mdi:chevron-right'}"></ha-icon>
              <span>${this.localize('suggestions')}</span>
            </div>
          </div>
          <div class="section-content ${this._suggestionsOpen ? 'open' : ''}">
            <div style="display: flex; flex-direction: column; gap: 16px; margin-top: 8px;">
              <!-- Interval Suggestions -->
              <div style="display: flex; flex-direction: column; gap: 8px;">
                <div style="display: flex; align-items: center; gap: 8px;">
                  <span style="font-size: 14px; font-weight: 500; color: var(--primary-text-color);">${this.localize('interval_suggestions')}</span>
                  ${renderCheckbox({ id: 'cb-enable-interval-suggestions', checked: this.settings.enable_interval_suggestions !== false })}
                </div>
                <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap;">
                  <div style="display: flex; align-items: center; gap: 6px;">
                    <span style="font-size: 13px; color: var(--secondary-text-color);">${this.localize('deviation_from')}</span>
                    <input type="number" id="num-interval-threshold" min="1" max="500" value="${this.settings.interval_deviation_threshold !== undefined ? this.settings.interval_deviation_threshold : 20}">
                    <span style="font-size: 13px; color: var(--secondary-text-color);">%</span>
                  </div>
                  <ha-button appearance="plain" size="small" id="btn-reset-ignored-interval" title="${this.localize('reset_ignored_interval')}">
                    ${this.localize('reset_ignored')}
                  </ha-button>
                </div>
              </div>

              <div style="border-top: 1px solid var(--divider-color); margin: 4px 0;"></div>

              <!-- Points Suggestions -->
              <div style="display: flex; flex-direction: column; gap: 8px; ${this.settings.full_points_distribution === true ? 'opacity: 0.5;' : ''}">
                <div style="display: flex; align-items: center; gap: 8px;">
                  <span style="font-size: 14px; font-weight: 500; color: var(--primary-text-color);">${this.localize('points_suggestions')}</span>
                  ${renderCheckbox({ id: 'cb-enable-points-suggestions', checked: this.settings.enable_points_suggestions !== false })}
                </div>
                <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap;">
                  <div style="display: flex; align-items: center; gap: 6px;">
                    <span style="font-size: 13px; color: var(--secondary-text-color);">${this.localize('deviation_from')}</span>
                    <input type="number" id="num-points-threshold" min="1" max="500" value="${this.settings.points_deviation_threshold !== undefined ? this.settings.points_deviation_threshold : 20}">
                    <span style="font-size: 13px; color: var(--secondary-text-color);">%</span>
                  </div>
                  <ha-button appearance="plain" size="small" id="btn-reset-ignored-points" title="${this.localize('reset_ignored_points')}">
                    ${this.localize('reset_ignored')}
                  </ha-button>
                </div>
              </div>

              <div style="border-top: 1px solid var(--divider-color); margin: 4px 0;"></div>

              <!-- Assignees Suggestions -->
              <div style="display: flex; flex-direction: column; gap: 8px;">
                <div style="display: flex; align-items: center; gap: 8px;">
                  <span style="font-size: 14px; font-weight: 500; color: var(--primary-text-color);">${this.localize('assignees_suggestions')}</span>
                  ${renderCheckbox({ id: 'cb-enable-assignees-suggestions', checked: this.settings.enable_assignees_suggestions !== false })}
                </div>
                <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap;">
                  <div style="display: flex; align-items: center; gap: 6px;">
                    <span style="font-size: 13px; color: var(--secondary-text-color);">${this.localize('deviation_from')}</span>
                    <input type="number" id="num-assignees-threshold" min="1" max="100" value="${this.settings.assignees_deviation_threshold !== undefined ? this.settings.assignees_deviation_threshold : 50}">
                    <span style="font-size: 13px; color: var(--secondary-text-color);">%</span>
                  </div>
                  <ha-button appearance="plain" size="small" id="btn-reset-ignored-assignees" title="${this.localize('reset_ignored_assignees')}">
                    ${this.localize('reset_ignored')}
                  </ha-button>
                </div>
              </div>
            </div>
          </div>
        </div>
        
        <div class="section-card">
          <div class="section-header" id="ie-toggle">
            <div class="section-title">
              <ha-icon icon="${this._ieOpen ? 'mdi:chevron-up' : 'mdi:chevron-right'}"></ha-icon>
              <span>${this.localize('import_export')}</span>
            </div>
          </div>
          <div class="section-content ${this._ieOpen ? 'open' : ''}">
            <div style="display: flex; gap: 10px; width: 100%;">
              <button class="btn btn-export" id="btn-export-trigger" title="${this.localize('export_hover')}">${this.localize('export_btn')}</button>
              <button class="btn btn-import" id="btn-import-trigger" title="${this.localize('import_hover')}">${this.localize('import_btn')}</button>
            </div>
          </div>
        </div>

        <div class="section-card">
          <div class="section-header" id="templates-toggle">
            <div class="section-title">
              <ha-icon icon="${this._templatesOpen ? 'mdi:chevron-up' : 'mdi:chevron-right'}"></ha-icon>
              <span>${this.localize('templates')}</span>
            </div>
          </div>
          <div class="section-content ${this._templatesOpen ? 'open' : ''}" id="templates-content">
            <div class="templates-header">
              <p class="templates-desc">${this.localize('templates_desc')}</p>
              <button class="icon-button add-button" id="btn-add-template" title="${this.localize('add_template')}">
                <ha-icon icon="mdi:plus"></ha-icon>
              </button>
            </div>
            <div id="template-list" class="scrollable-list">
              ${Object.values(this.templates).length > 0 ? Object.values(this.templates).map(t => {
      const descTooltip = t.description ? t.description.replace(/"/g, '&quot;') : "";
      let subtaskTooltip = "";
      if (t.subtasks && t.subtasks.length > 0) {
        const subtaskList = t.subtasks.map(st => `${st.done ? '✓' : '○'} ${st.title}`).join('&#10;');
        subtaskTooltip = `${this.localize('subtasks')}:&#10;${subtaskList}`;
      }
      return `
                <div class="template-card">
                  <div class="template-info">
                    <ha-icon icon="${t.icon || 'mdi:label-outline'}"></ha-icon>
                    <div class="template-text">
                      <div class="template-name">
                          <span ${descTooltip ? `title="${descTooltip}"` : 'style="cursor: default;"'}>${t.name}</span>
                          ${t.subtasks?.length > 0 ? `
                              <ha-icon icon="mdi:book-multiple-outline" style="--mdc-icon-size: 14px; opacity: 0.7; flex-shrink: 0;" title="${subtaskTooltip}"></ha-icon>
                          ` : ''}
                          ${t.interval === 0 ? `
                              <ha-icon icon="mdi:numeric-1-circle-outline" style="--mdc-icon-size: 14px; opacity: 0.7; flex-shrink: 0;" title="${this.localize('onetime')}"></ha-icon>
                          ` : ''}
                      </div>
                      <div class="template-meta">${t.area || ''}</div>
                    </div>
                  </div>
                  <div class="template-actions">
                    <button class="action-btn btn-edit-template" data-id="${t.id}" title="${this.localize('edit_template_hover')}"><ha-icon icon="mdi:pencil"></ha-icon></button>
                    <button class="action-btn btn-delete-template" data-id="${t.id}" title="${this.localize('delete_template_hover')}"><ha-icon icon="mdi:delete"></ha-icon></button>
                  </div>
                </div>
              `}).join('') : `<div class="no-templates-msg">${this.localize('no_templates')}</div>`}
            </div>
          </div>
        </div>

        <div class="section-card">
          <div class="section-header" id="rewards-toggle">
            <div class="section-title">
              <ha-icon icon="${this._rewardsOpen ? 'mdi:chevron-up' : 'mdi:chevron-right'}"></ha-icon>
              <span>${this.localize('rewards')}</span>
            </div>
          </div>
          <div class="section-content ${this._rewardsOpen ? 'open' : ''}" id="rewards-content">
            <div class="rewards-header">
              <p class="templates-desc">${this.localize('rewards_desc')}</p>
              <button class="icon-button add-button" id="btn-add-reward" title="${this.localize('add_reward')}">
                <ha-icon icon="mdi:plus"></ha-icon>
              </button>
            </div>
            <div id="reward-list" class="scrollable-list">
              ${(() => {
                const activeRewards = Object.values(this.rewards).filter(r => !(r.redemption_mode === 'single' && (r.redemption_count || 0) >= 1));
                if (activeRewards.length === 0) return `<div class="no-rewards-msg">${this.localize('no_rewards')}</div>`;
                return activeRewards.map(r => {
                  const descTooltip = r.description ? r.description.replace(/"/g, '&quot;') : "";
                  const isFamily = r.reward_type === 'family';
                  const assigneeNames = r.assignees && r.assignees.length > 0
                    ? r.assignees.map(uid => this.users[uid] || uid).join(', ')
                    : '';
                  return `
                  <div class="reward-card">
                    <div class="reward-info">
                      <ha-icon icon="${r.icon || 'mdi:gift'}"></ha-icon>
                      <div class="reward-text">
                        <div class="reward-name">
                          <span ${descTooltip ? `title="${descTooltip}"` : 'style="cursor: default;"'}>${r.name}</span>
                        </div>
                        <div class="reward-badges">
                          <span class="reward-badge reward-badge-points">
                            <ha-icon icon="mdi:star" style="--mdc-icon-size: 12px;"></ha-icon>
                            ${r.points} ${this.localize('points_lbl')}
                          </span>
                          <span class="reward-badge ${isFamily ? 'reward-badge-family' : 'reward-badge-individual'}">
                            <ha-icon icon="${isFamily ? 'mdi:account-group' : 'mdi:account'}" style="--mdc-icon-size: 12px;"></ha-icon>
                            ${isFamily ? this.localize('reward_type_family') : this.localize('reward_type_individual')}
                          </span>
                          ${assigneeNames ? `
                            <span class="reward-badge" title="${assigneeNames}">
                              <ha-icon icon="mdi:account-multiple-outline" style="--mdc-icon-size: 12px;"></ha-icon>
                              ${assigneeNames}
                            </span>
                          ` : ''}
                          ${r.redemption_mode === 'single' ? `
                            <span class="reward-badge">
                              <ha-icon icon="mdi:numeric-1-circle-outline" style="--mdc-icon-size: 12px;"></ha-icon>
                              ${this.localize('redemption_mode_single')}
                            </span>
                          ` : ''}
                          ${r.redemption_mode !== 'single' && r.max_redemptions ? `
                            <span class="reward-badge">
                              ${this.localize('redeemed_count', { count: `${r.redemption_count || 0}/${r.max_redemptions}` })}
                            </span>
                          ` : ''}
                          ${r.redemption_mode !== 'single' && r.cooldown_hours > 0 ? `
                            <span class="reward-badge">
                              <ha-icon icon="mdi:timer-sand" style="--mdc-icon-size: 12px;"></ha-icon>
                              ${r.cooldown_hours}h
                            </span>
                          ` : ''}
                          ${r.allowed_weekdays && r.allowed_weekdays.length > 0 && r.allowed_weekdays.length < 7 ? `
                            <span class="reward-badge">
                              <ha-icon icon="mdi:calendar-week" style="--mdc-icon-size: 12px;"></ha-icon>
                              ${r.allowed_weekdays.map(d => this.localize(['weekday_mon', 'weekday_tue', 'weekday_wed', 'weekday_thu', 'weekday_fri', 'weekday_sat', 'weekday_sun'][d])).join(', ')}
                            </span>
                          ` : ''}
                          ${r.start_time || r.end_time ? `
                            <span class="reward-badge">
                              <ha-icon icon="mdi:clock-outline" style="--mdc-icon-size: 12px;"></ha-icon>
                              ${r.start_time || ''} - ${r.end_time || ''}
                            </span>
                          ` : ''}
                          ${r.expires_at ? `
                            <span class="reward-badge">
                              <ha-icon icon="mdi:calendar-clock" style="--mdc-icon-size: 12px;"></ha-icon>
                              ${r.expires_at}
                            </span>
                          ` : ''}
                        </div>
                      </div>
                    </div>
                    <div class="reward-actions">
                      <button class="action-btn btn-edit-reward" data-id="${r.id}" title="${this.localize('edit_reward_hover')}"><ha-icon icon="mdi:pencil"></ha-icon></button>
                      <button class="action-btn btn-delete-reward" data-id="${r.id}" title="${this.localize('delete_reward_hover')}"><ha-icon icon="mdi:delete"></ha-icon></button>
                    </div>
                  </div>
                `;}).join('');
              })()}
            </div>
          </div>
        </div>

        <div class="section-card">
          <div class="section-header" id="users-toggle">
            <div class="section-title">
              <ha-icon icon="${this._usersOpen ? 'mdi:chevron-up' : 'mdi:chevron-right'}"></ha-icon>
              <span>${this.localize('users')}</span>
            </div>
            <div style="display: ${this._usersOpen ? 'flex' : 'none'}; align-items: center;" @click="ev => ev.stopPropagation()">
              <div id="btn-distribute-goals" class="goal-indicator-wrapper" title="${this.localize('goal_indicator_tooltip', { ideal: requiredPoints.toFixed(1), current: currentGoals })}">
                <div class="goal-indicator-ideal"></div>
                <div class="goal-indicator-current" style="left: ${indicatorPercent}%;"></div>
              </div>
            </div>
          </div>
          <div class="section-content ${this._usersOpen ? 'open' : ''}" id="users-content">
            <p class="templates-desc" style="margin-bottom: 8px;">${this.localize('users_desc')}</p>
            <div class="user-grid">
              <div class="user-row user-row-header">
                <span>${this.localize('user')}</span>
                <span style="text-align: center;">${this.localize('total_points')}</span>
                <span style="text-align: center;">${this.localize('point_goals')}</span>
                <span style="text-align: center;">${this.localize('kids_mode')}</span>
              </div>
              ${Object.entries(this.users).map(([uid, name]) => `
                <div class="user-row">
                  <span style="font-weight: 500; font-size: 14px; color: var(--primary-text-color); overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${name}</span>
                  <input type="number" class="user-total-points-input" data-uid="${uid}" min="0" step="0.5"
                         value="${this.total_points?.[uid] ?? 0}" placeholder="0" title="${this.localize('total_points')}">
                  <input type="number" class="user-goal-input" data-uid="${uid}" min="0" 
                         value="${this.settings.point_goals?.[uid] || ''}" placeholder="0" title="${this.localize('point_goals')}">
                  <div style="display: flex; justify-content: center; align-items: center;" title="${this.localize('kids_mode')}">
                    ${renderCheckbox({ className: 'user-kids-mode-cb', value: uid, data: { uid }, checked: !!this.settings.kids_mode?.[uid] })}
                  </div>
                </div>
              `).join('')}
            </div>
          </div>
        </div>

        ${showAdvanced ? `
          <div class="section-card">
            <div class="section-header" id="adv-toggle">
              <div class="section-title">
                <ha-icon icon="${this._advancedOpen ? 'mdi:chevron-up' : 'mdi:chevron-right'}"></ha-icon>
                <span>${this.localize('advanced')}</span>
              </div>
            </div>
            <div class="section-content ${this._advancedOpen ? 'open' : ''}">
              <button class="btn btn-reset" id="btn-reset" title="${this.localize('confirm_reset')}">${this.localize('archive_btn')}</button>
              <button class="btn btn-clear-history" id="btn-clear-history" title="${this.localize('confirm_clear_history')}" style="background-color: var(--warning-color, #ff9800); color: white;">${this.localize('clear_history_btn')}</button>
              <button class="btn btn-factory" id="btn-factory" title="${this.localize('confirm_factory')}">${this.localize('factory_btn')}</button>
            </div>
          </div>
        ` : ''}
        
        <button class="btn btn-save" id="btn-save" title="${this.localize('save_hover')}" style="margin-top: 12px;">${this.localize('save')}</button>
        
      </ha-card>

      <div id="template-modal" class="modal ${this._templateModalOpen ? 'open' : ''}">
        <div class="modal-content">
            <h2>${this._editingTemplateId ? this.localize('edit_template') : this.localize('add_template')}</h2>
            <div style="display:flex; flex-direction:column; gap:16px;">
              <ha-input id="tmpl-name" label="${this.localize('template_name')}" value="${template?.name || ''}" required></ha-input>
              <ha-input id="tmpl-desc" label="${this.localize('desc_lbl')}" value="${template?.description || ''}"></ha-input>
              
              <div class="form-row">
                  <ha-input id="tmpl-interval" type="number" label="${this.localize('interval_lbl')}" class="form-col" value="${template?.interval ?? 7}"></ha-input>
                  <ha-input id="tmpl-complexity" type="number" label="${this.localize('points_lbl')}" min="0.5" step="0.5" value="${template?.complexity || 5}" class="form-col"></ha-input>
              </div>

              <div class="form-row">
                  <div class="form-col">
                      <label class="form-label">${this.localize('icon_lbl')}</label>
                      <ha-icon-picker id="tmpl-icon" value="${template?.icon || 'mdi:label'}" required></ha-icon-picker>
                  </div>
                  <div class="form-col">
                      <label class="form-label">${this.localize('area_lbl')}</label>
                      <ha-area-picker id="tmpl-area" value="${template?.area || ''}"></ha-area-picker>
                  </div>
              </div>

              <div>
                  <label class="form-label">${this.localize('assignees_lbl')}</label>
                  <div style="display:flex; flex-direction:column; gap:8px; padding-top:8px;">
                      ${Object.entries(this.users).map(([uid, name]) => {
        const isChecked = template?.assignees?.includes(uid) || false;
        return renderCheckbox({ label: name, className: 'tmpl-assignee-cb', value: uid, checked: isChecked });
      }).join('')}
                  </div>
              </div>

              <div id="toggle-subtasks" class="collapsible-header">
                  <span>${this.localize('subtasks')}</span>
                  <ha-icon icon="mdi:chevron-down"></ha-icon>
              </div>
              <div id="subtasks-content" class="collapsible-content">
                  <div class="subtask-input-row">
                      <ha-input id="new-subtask-title" placeholder="${this.localize('subtask_placeholder')}" style="flex: 1;"></ha-input>
                      <ha-button id="btn-add-subtask">${this.localize('confirm')}</ha-button>
                  </div>
                  <div id="subtask-list" class="subtask-list"></div>
              </div>
            </div>
            <div class="modal-footer">
                <div class="modal-footer-left">
                    ${this._editingTemplateId ? `
                        <ha-button appearance="plain" variant="danger" id="btn-template-delete" class="btn-danger">
                            <ha-icon icon="mdi:delete" slot="icon"></ha-icon>
                            ${this.localize('delete')}
                        </ha-button>
                    ` : ''}
                </div>
                <div class="modal-footer-right">
                    <ha-button appearance="plain" variant="brand" id="btn-modal-cancel">${this.localize('cancel')}</ha-button>
                    <ha-button raised id="btn-modal-save">${this.localize('save')}</ha-button>
                </div>
            </div>
        </div>
      </div>

      <div id="reward-modal" class="modal ${this._rewardModalOpen ? 'open' : ''}">
        <div class="modal-content">
            <h2>${this._editingRewardId ? this.localize('edit_reward') : this.localize('add_reward')}</h2>
            
            <div class="tabs-nav-container">
              <div class="tabs-scroll" id="reward-tabs-scroll">
                <button class="tab-btn ${(this._activeRewardTab || 'tab-reward-general') === 'tab-reward-general' ? 'active' : ''}" data-tab="tab-reward-general">
                  <ha-icon icon="mdi:information-outline"></ha-icon>
                  <span>${this.localize('tab_general')}</span>
                </button>
                <button class="tab-btn ${this._activeRewardTab === 'tab-reward-redemption' ? 'active' : ''}" data-tab="tab-reward-redemption">
                  <ha-icon icon="mdi:gift-outline"></ha-icon>
                  <span>${this.localize('tab_redemption')}</span>
                </button>
                <button class="tab-btn ${this._activeRewardTab === 'tab-reward-restrictions' ? 'active' : ''}" data-tab="tab-reward-restrictions">
                  <ha-icon icon="mdi:clock-alert-outline"></ha-icon>
                  <span>${this.localize('tab_restrictions')}</span>
                </button>
              </div>
            </div>

            <!-- Tab 1: Allgemein (Name, Beschreibung, Punkte, Icon, Bearbeiter) -->
            <div class="tab-content ${(this._activeRewardTab || 'tab-reward-general') === 'tab-reward-general' ? 'active' : ''}" id="tab-reward-general">
              <div style="display: flex; flex-direction: column; gap: 8px;">
                <ha-input id="reward-name" label="${this.localize('reward_name')}" value="${reward?.name || ''}"></ha-input>
                <ha-input id="reward-desc" label="${this.localize('desc_lbl')}" value="${reward?.description || ''}"></ha-input>
              </div>
              
              <div class="form-row">
                  <ha-input id="reward-points" type="number" label="${this.localize('points_lbl')}" min="0.5" step="0.5" value="${reward?.points ?? 10}" class="form-col"></ha-input>
                  <ha-icon-picker id="reward-icon" label="${this.localize('icon_lbl')}" value="${reward?.icon || 'mdi:gift'}" class="form-col" required></ha-icon-picker>
              </div>

              <div>
                <label class="form-label">${this.localize('reward_type_lbl')}</label>
                <div class="radio-group" style="margin-bottom: 8px;">
                  <label class="radio-option">
                    <input type="radio" name="reward-type" value="individual" ${currentRewardType === 'individual' ? 'checked' : ''}>
                    <span><strong>${this.localize('reward_type_individual')}</strong> <span style="font-size: 12px; color: var(--secondary-text-color);">(${this.localize('reward_type_individual_desc')})</span></span>
                  </label>
                  <label class="radio-option">
                    <input type="radio" name="reward-type" value="family" ${currentRewardType === 'family' ? 'checked' : ''}>
                    <span><strong>${this.localize('reward_type_family')}</strong> <span style="font-size: 12px; color: var(--secondary-text-color);">(${this.localize('reward_type_family_desc')})</span></span>
                  </label>
                </div>
              </div>

              <div>
                  <label class="form-label">${this.localize('assignees_lbl')}</label>
                  <div style="font-size: 11px; color: var(--secondary-text-color); margin-bottom: 6px;">
                    ${this.localize('reward_assignees_hint')}
                  </div>
                  <div class="assignees-container">
                      ${Object.entries(this.users).map(([uid, name]) => {
                        const isChecked = reward?.assignees?.includes(uid) || false;
                        return renderCheckbox({ label: name, className: 'reward-assignee-cb', value: uid, checked: isChecked });
                      }).join('')}
                  </div>
              </div>
            </div>

            <!-- Tab 2: Einlösen (Einlösbarkeit, Maximale Einlösungen, Cooldown) -->
            <div class="tab-content ${this._activeRewardTab === 'tab-reward-redemption' ? 'active' : ''}" id="tab-reward-redemption">
              <div>
                  <label class="form-label">${this.localize('redemption_mode_lbl')}</label>
                  <div class="radio-group">
                    <label class="radio-option">
                      <input type="radio" name="reward-mode" value="multiple" ${(!reward || reward.redemption_mode !== 'single') ? 'checked' : ''}>
                      <span>${this.localize('redemption_mode_multiple')}</span>
                    </label>
                    <label class="radio-option">
                      <input type="radio" name="reward-mode" value="single" ${reward?.redemption_mode === 'single' ? 'checked' : ''}>
                      <span>${this.localize('redemption_mode_single')}</span>
                    </label>
                  </div>
              </div>

              <div class="form-row" id="reward-multiple-options" style="display: ${reward?.redemption_mode === 'single' ? 'none' : 'flex'};">
                  <ha-input id="reward-max-redemptions" type="number" min="1" label="${this.localize('max_redemptions_lbl')}" placeholder=" " value="${reward?.max_redemptions || ''}" class="form-col"></ha-input>
                  <ha-input id="reward-cooldown" type="number" min="0" step="any" label="${this.localize('cooldown_hours_lbl')}" value="${reward?.cooldown_hours ?? 0}" class="form-col"></ha-input>
              </div>
            </div>

            <!-- Tab 3: Einschränkungen (Erlaubte Wochentage, Zeitfenster, Ablaufdatum) -->
            <div class="tab-content ${this._activeRewardTab === 'tab-reward-restrictions' ? 'active' : ''}" id="tab-reward-restrictions">
              <div style="display: flex; flex-direction: column; gap: 8px;">
                ${renderSwitch({ id: 'reward-restrict-weekdays-sw', label: this.localize('restrict_weekdays_lbl'), checked: hasWeekdayRestriction })}
                <div id="reward-weekdays-container" style="display: ${hasWeekdayRestriction ? 'block' : 'none'}; padding-top: 4px;">
                  <div class="weekdays-grid">
                      ${[
                        { id: 0, key: 'weekday_mon' },
                        { id: 1, key: 'weekday_tue' },
                        { id: 2, key: 'weekday_wed' },
                        { id: 3, key: 'weekday_thu' },
                        { id: 4, key: 'weekday_fri' },
                        { id: 5, key: 'weekday_sat' },
                        { id: 6, key: 'weekday_sun' }
                      ].map(d => {
                        const isChecked = reward?.allowed_weekdays ? reward.allowed_weekdays.includes(d.id) : true;
                        return renderCheckbox({ label: this.localize(d.key), className: 'reward-weekday-cb', value: d.id, data: { day: d.id }, checked: isChecked });
                      }).join('')}
                  </div>
                </div>
              </div>

              <div style="display: flex; flex-direction: column; gap: 8px;">
                ${renderSwitch({ id: 'reward-restrict-time-sw', label: this.localize('restrict_time_window_lbl'), checked: hasTimeRestriction })}
                <div id="reward-time-container" style="display: ${hasTimeRestriction ? 'flex' : 'none'}; padding-top: 4px;" class="form-row">
                  <ha-input id="reward-start-time" type="time" label="${this.localize('start_time_lbl')}" value="${reward?.start_time || ''}" class="form-col"></ha-input>
                  <ha-input id="reward-end-time" type="time" label="${this.localize('end_time_lbl')}" value="${reward?.end_time || ''}" class="form-col"></ha-input>
                </div>
              </div>

              <div style="display: flex; flex-direction: column; gap: 8px;">
                ${renderSwitch({ id: 'reward-restrict-expiration-sw', label: this.localize('restrict_expiration_lbl'), checked: hasExpiration })}
                <div id="reward-expiration-container" style="display: ${hasExpiration ? 'block' : 'none'}; padding-top: 4px;">
                  <ha-input id="reward-expires-at" type="date" label="${this.localize('expires_at_lbl')}" value="${reward?.expires_at ? reward.expires_at.substring(0, 10) : ''}"></ha-input>
                </div>
              </div>
            </div>
            <div class="modal-footer">
                <div class="modal-footer-left">
                    ${this._editingRewardId ? `
                        <ha-button appearance="plain" variant="danger" id="btn-reward-delete" class="btn-danger">
                            <ha-icon icon="mdi:delete" slot="icon"></ha-icon>
                            ${this.localize('delete')}
                        </ha-button>
                    ` : ''}
                </div>
                <div class="modal-footer-right">
                    <ha-button appearance="plain" variant="brand" id="btn-reward-cancel">${this.localize('cancel')}</ha-button>
                    <ha-button raised id="btn-reward-save">${this.localize('save')}</ha-button>
                </div>
            </div>
        </div>
      </div>

      <div id="export-modal" class="modal ${this._exportModalOpen ? 'open' : ''}">
        <div class="modal-content">
            <h2>${this.localize('export_btn')}</h2>
            
            <div style="display: flex; flex-direction: column; gap: 16px; margin-bottom: 24px;">
              ${renderCheckbox({ id: 'cb-export-tasks', label: this.localize('export_tasks_cb'), checked: true })}
              ${renderCheckbox({ id: 'cb-export-templates', label: this.localize('export_templates_cb'), checked: true })}
              ${renderCheckbox({ id: 'cb-export-rewards', label: this.localize('export_rewards_cb'), checked: true })}
              ${renderCheckbox({ id: 'cb-export-audit-log', label: this.localize('export_audit_log_cb'), checked: true })}
              ${renderCheckbox({ id: 'cb-export-history', label: this.localize('export_history_cb'), checked: true })}
              ${renderCheckbox({ id: 'cb-export-settings', label: this.localize('export_settings_cb'), checked: true })}
              
              <div title="${this.localize('export_images_info')}" style="cursor: help; width: max-content;">
                ${renderCheckbox({ id: 'cb-export-images', label: this.localize('export_images_lbl'), disabled: true, style: 'opacity: 0.5;' })}
              </div>
            </div>
            
            <div style="display: flex; justify-content: flex-end; gap: 8px;">
              <ha-button appearance="plain" variant="brand" id="btn-export-cancel">${this.localize('cancel')}</ha-button>
              <ha-button raised id="btn-export-start">${this.localize('export_btn')}</ha-button>
            </div>
        </div>
      </div>

      <div id="import-modal" class="modal ${this._importModalOpen ? 'open' : ''}">
        <div class="modal-content">
            <h2>${this.localize('import_tasks_title')}</h2>
            
            ${this._importState === 'initial' || this._importState === 'ready' || this._importState === 'error' ? `
              <input type="file" id="modal-file-import" accept=".json">
              ${this._importState === 'error' ? `<div style="color: var(--error-color, red); margin-top: 8px;">${this.localize('import_error')}</div>` : ''}
            ` : ''}
            
            ${this._importState === 'ready' && this._importData ? `
              <div style="background: var(--secondary-background-color); padding: 16px; border-radius: 8px; margin-top: 16px;">
                 <h4 style="margin: 0 0 8px 0;">${this.localize('metadata_title')}</h4>
                 <div style="display: flex; justify-content: space-between;"><span>${this.localize('tasks_lbl')}:</span> <span>${this._importData.tasks ? Object.keys(this._importData.tasks).length : 0}</span></div>
                 <div style="display: flex; justify-content: space-between;"><span>${this.localize('templates_lbl')}:</span> <span>${this._importData.templates ? Object.keys(this._importData.templates).length : 0}</span></div>
                 <div style="display: flex; justify-content: space-between;"><span>${this.localize('audit_log_lbl')}:</span> <span>${this._importData.audit_log ? this._importData.audit_log.length : 0}</span></div>
                 <div style="display: flex; justify-content: space-between;"><span>${this.localize('history_lbl')}:</span> <span>${this._importData.history ? this._importData.history.length : 0}</span></div>
                 <div style="display: flex; justify-content: space-between;"><span>${this.localize('settings_included')}:</span> <span>${this._importData.settings ? this.localize('yes') : this.localize('no')}</span></div>
              </div>
            ` : ''}
            
            ${this._importState === 'importing' || this._importState === 'done' ? `
               <div style="width: 100%; background: var(--divider-color); border-radius: 4px; height: 16px; overflow: hidden; margin: 16px 0;">
                  <div style="width: ${this._importProgress}%; height: 100%; background: var(--primary-color, #2196F3); transition: width 0.3s;"></div>
               </div>
               <div style="text-align: center; font-size: 14px; color: var(--secondary-text-color);">${this._importProgress}%</div>
               ${this._importState === 'done' ? `<div style="text-align: center; color: var(--success-color, green); font-weight: bold; margin-top: 8px;">${this.localize('import_success')}</div>` : ''}
            ` : ''}
            
            <div style="display: flex; justify-content: flex-end; gap: 8px; margin-top: 24px;">
              ${this._importState !== 'done' ? `<ha-button appearance="plain" variant="brand" id="btn-import-cancel">${this.localize('cancel')}</ha-button>` : ''}
              ${this._importState === 'ready' ? `<ha-button raised id="btn-import-start">${this.localize('start_import')}</ha-button>` : ''}
              ${this._importState === 'done' ? `<ha-button raised id="btn-import-reload">${this.localize('confirm_reload')}</ha-button>` : ''}
            </div>
        </div>
      </div>
    `;

    this.shadowRoot.innerHTML = html;

    // Bind click events
    this.shadowRoot.querySelector('ha-card').addEventListener('click', (ev) => this._handleClick(ev));
    this.shadowRoot.querySelector('#template-modal').addEventListener('click', (ev) => this._handleClick(ev));
    this.shadowRoot.querySelector('#reward-modal')?.addEventListener('click', (ev) => this._handleClick(ev));
    this.shadowRoot.querySelector('#export-modal').addEventListener('click', (ev) => this._handleClick(ev));
    this.shadowRoot.querySelector('#import-modal').addEventListener('click', (ev) => this._handleClick(ev));

    // Bind File Import
    const importFileInput = this.shadowRoot.getElementById('modal-file-import');
    if (importFileInput) {
      importFileInput.addEventListener('change', (ev) => this._handleImportFileChange(ev));
    }

    // Bind slider events
    this.shadowRoot.querySelectorAll('.transparency-slider').forEach(el => {
      el.addEventListener('input', (ev) => {
        const status = ev.target.id.substring(2);
        this.shadowRoot.getElementById(`tl-${status}`).innerText = `${ev.target.value}%`;
        this.settings[`transparency_${status}_${this._themeView}`] = parseInt(ev.target.value);
      });
    });
    this.shadowRoot.querySelectorAll('input[type="color"]').forEach(el => {
      el.addEventListener('input', (ev) => {
        const status = ev.target.id.substring(2);
        this.settings[`color_${status}_${this._themeView}`] = ev.target.value;
      });
    });

    // Bind goal input live updates
    this.shadowRoot.querySelectorAll('.user-goal-input').forEach(el => {
      el.addEventListener('input', () => this._updateGoalIndicator());
      el.addEventListener('change', () => this._updateGoalIndicator());
    });

    // Bind total points input live updates
    this.shadowRoot.querySelectorAll('.user-total-points-input').forEach(el => {
      el.addEventListener('input', (ev) => {
        if (!this.total_points) this.total_points = {};
        const val = parseFloat(ev.target.value);
        this.total_points[ev.target.dataset.uid] = !isNaN(val) ? Math.round(val * 2) / 2 : 0;
      });
    });

    // Bind kids mode checkbox changes
    this.shadowRoot.querySelectorAll('.user-kids-mode-cb').forEach(el => {
      el.addEventListener('change', (ev) => {
        if (!this.settings.kids_mode) this.settings.kids_mode = {};
        const uid = ev.target.dataset?.uid || ev.target.value;
        if (uid) {
          if (ev.target.checked) {
            this.settings.kids_mode[uid] = true;
          } else {
            delete this.settings.kids_mode[uid];
          }
        }
      });
    });

    if (this._templateModalOpen) {
      const iconPicker = this.shadowRoot.getElementById('tmpl-icon');
      if (iconPicker) iconPicker.hass = this._hass;

      const areaPicker = this.shadowRoot.getElementById('tmpl-area');
      if (areaPicker) areaPicker.hass = this._hass;
    }

    if (this._rewardModalOpen) {
      const rewardIconPicker = this.shadowRoot.getElementById('reward-icon');
      if (rewardIconPicker) {
        rewardIconPicker.hass = this._hass;
        rewardIconPicker.label = this.localize('icon_lbl');
      }

      const reward = this._editingRewardId ? this.rewards[this._editingRewardId] : null;
      const nameInput = this.shadowRoot.getElementById('reward-name');
      if (nameInput && reward && !nameInput.value) {
        nameInput.value = reward.name || '';
      }
      const pointsInput = this.shadowRoot.getElementById('reward-points');
      if (pointsInput && (!pointsInput.value || pointsInput.value === '')) {
        pointsInput.value = (reward && reward.points !== undefined) ? reward.points : 10;
      }
      const maxRedemptionsInput = this.shadowRoot.getElementById('reward-max-redemptions');
      if (maxRedemptionsInput) {
        maxRedemptionsInput.placeholder = ' ';
      }

      // Bind redemption mode toggle (hide max redemptions and cooldown for single)
      const modeRadios = this.shadowRoot.querySelectorAll('input[name="reward-mode"]');
      const multipleOptions = this.shadowRoot.getElementById('reward-multiple-options');
      if (modeRadios && multipleOptions) {
        modeRadios.forEach(radio => {
          radio.addEventListener('change', (e) => {
            multipleOptions.style.display = (e.target.value === 'single') ? 'none' : 'flex';
          });
        });
      }

      // Bind restriction toggles
      const weekdaysSw = this.shadowRoot.getElementById('reward-restrict-weekdays-sw');
      const weekdaysContainer = this.shadowRoot.getElementById('reward-weekdays-container');
      if (weekdaysSw && weekdaysContainer) {
        weekdaysSw.addEventListener('change', (e) => {
          weekdaysContainer.style.display = e.target.checked ? 'block' : 'none';
        });
      }

      const timeSw = this.shadowRoot.getElementById('reward-restrict-time-sw');
      const timeContainer = this.shadowRoot.getElementById('reward-time-container');
      if (timeSw && timeContainer) {
        timeSw.addEventListener('change', (e) => {
          timeContainer.style.display = e.target.checked ? 'flex' : 'none';
        });
      }

      const expirationSw = this.shadowRoot.getElementById('reward-restrict-expiration-sw');
      const expirationContainer = this.shadowRoot.getElementById('reward-expiration-container');
      if (expirationSw && expirationContainer) {
        expirationSw.addEventListener('change', (e) => {
          expirationContainer.style.display = e.target.checked ? 'block' : 'none';
        });
      }

      // Bind direct click events for the reward modal actions
      this.shadowRoot.getElementById('btn-reward-save')?.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this._saveReward();
      });
      this.shadowRoot.getElementById('btn-reward-cancel')?.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this._closeRewardModal();
      });
      this.shadowRoot.getElementById('btn-reward-delete')?.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (this._editingRewardId) this._deleteReward(this._editingRewardId);
      });
    }
  }
}

/**
 * Editor for TaskOrganizerSettings.
 */
class TaskOrganizerSettingsEditor extends HTMLElement {
  setConfig(config) {
    this._config = config;
    this._render();
  }

  set hass(hass) {
    this._hass = hass;
    this._render();
  }

  /**
   * Translates a key using the static helper of the card.
   * @param {string} key - The translation key.
   * @returns {string} - The translated text.
   */
  localize(key) {
    return TaskOrganizerSettings._localize(this._hass, key);
  }

  _render() {
    if (!this._config || !this._hass) return;
    if (this._rendered) {
      this._updateUI();
      return;
    }
    this.innerHTML = `
      <div class="card-config">
        <ha-input label="${this.localize('title_lbl')}" value="${this._config.title || this.localize('title')}" configValue="title"></ha-input>
        <div style="display: flex; gap: 8px;">
          <ha-input label="${this.localize('height_lbl')}" placeholder="400px" value="${this._config.card_height || ''}" configValue="card_height" style="flex:1"></ha-input>
          <ha-input label="${this.localize('width_lbl')}" placeholder="100%" value="${this._config.card_width || ''}" configValue="card_width" style="flex:1"></ha-input>
        </div>
        ${renderCheckbox({ label: this.localize('show_advanced_lbl'), checked: this._config.show_advanced === true, configValue: 'show_advanced' })}
      </div>
      <style>
        .card-config ha-input { display: block; margin-bottom: 8px; }
      </style>
    `;

    this._rendered = true;
    this.querySelectorAll('ha-input').forEach(el => el.addEventListener('input', ev => this._valueChanged(ev)));
    this.querySelectorAll('ha-checkbox').forEach(el => el.addEventListener('change', ev => this._valueChanged(ev)));
    this._updateUI();
  }

  _updateUI() {
    if (!this._rendered) return;
    this.querySelectorAll('[configValue]').forEach(el => {
      const key = el.getAttribute('configValue');
      const value = this._config[key];
      if (el.tagName === 'HA-CHECKBOX') {
        el.checked = value === true;
      } else if (value !== undefined) {
        el.value = value;
      }
    });
  }

  _valueChanged(ev) {
    if (!this._config || !this._hass) return;
    ev.stopPropagation();
    const target = ev.target;
    const configValue = target.configValue || target.getAttribute('configValue');
    let newValue = target.value;

    if (target.tagName === 'HA-CHECKBOX') {
      newValue = target.checked;
    }

    if (this._config[configValue] === newValue) return;

    const event = new CustomEvent("config-changed", {
      detail: { config: { ...this._config, [configValue]: newValue } },
      bubbles: true,
      composed: true,
    });
    this.dispatchEvent(event);
  }
}

try { customElements.define('task-organizer-settings-editor', TaskOrganizerSettingsEditor); } catch (e) { if (!e.message.includes('already been used')) { throw e; } }
try { customElements.define('task-organizer-settings', TaskOrganizerSettings); } catch (e) { if (!e.message.includes('already been used')) { throw e; } }