const _v = new URLSearchParams(import.meta.url.split('?')[1]).get('v') || Date.now();
const { localize, renderCheckbox } = await import(`./utils/i18n.js?v=${_v}`);
await import(`./modals/choice-modal.js?v=${_v}`);
await import(`./modals/subtask-modal.js?v=${_v}`);
await import(`./modals/task-modal.js?v=${_v}`);
await import(`./modals/celebration-modal.js?v=${_v}`);

/**
 * Register card in the Home Assistant Card Picker.
 */
window.customCards = window.customCards || [];
window.customCards.push({
  type: "task-organizer-card",
  name: "Task Organizer: Task List",
  description: "A custom list card to display and manage household tasks.",
  preview: true,
});

class TaskOrganizerCard extends HTMLElement {
  /**
   * Initializes the TaskOrganizerCard element and its internal state.
   */
  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
    this.tasks = {}; 
    this.templates = {};
    this.users = {};
    
    // Default colors: Green, Yellow/Orange, Red
    this.settings = { 
        color_done: 'var(--success-color, #4CAF50)', 
        color_due: 'var(--warning-color, #FFC107)', 
        color_overdue: 'var(--error-color, #F44336)', 
        overdue_days: 5 
    };
    
    this._dataLoaded = false; 
    this._skeletonBuilt = false;
    this._unsubEvents = null;
    this.currentPage = 1;
    this._searchTerm = "";
    this._searchVisible = false;
    this._subtasks = [];
    this._currentTaskId = null;
    this._completionSubtasks = [];
    this._distribution = {};
    this.addEventListener('click', (ev) => this._handleCardClick(ev));
    this.addEventListener('task-saved', (e) => this._onTaskSaved(e));
    this.addEventListener('ignore-deviation', (e) => this._onIgnoreDeviation(e));
    this.addEventListener('reset-task-ignored-deviations', (e) => this._onResetTaskIgnoredDeviations(e));
    this.addEventListener('task-deleted', (e) => this._deleteTask(e.detail.taskId, e.detail.confirmed));
    this.addEventListener('proceed-to-assignee', (e) => this._proceedToAssigneeCheck(e.detail.taskId));
    this.addEventListener('subtasks-saved', (e) => this._fetchData());
    this.addEventListener('task-complete', (e) => this._onTaskComplete(e));
    this.addEventListener('assign-to', (e) => this._onAssignTo(e));
    this.addEventListener('show-toast', (e) => this._showToast(e.detail.message));
  }

  /**
   * Statically translates a key. Helper for getStubConfig.
   * @param {object} hass - The Home Assistant object.
   * @param {string} key - The translation key.
   * @param {object} replace - Object with parameters to replace in string.
   * @returns {string} - The translated text.
   */
  static _localize(hass, key, replace = null) {
    return localize(hass, key, replace, false);
  }

  /**
   * Translates a given key based on the Home Assistant language.
   * * @param {string} key - The translation key.
   * @param {object} replace - Object with parameters to replace in string.
   * @returns {string} - The translated text.
   */
  localize(key, replace = null) {
    return TaskOrganizerCard._localize(this._hass, key, replace);
  }

  static getLayoutOptions() { 
      return { grid_columns: 4, grid_rows: "auto", grid_min_columns: 1, grid_max_columns: 4 }; 
  }

  /**
   * Generate stub configuration for the Card Picker.
   */
  static getStubConfig(hass) { 
      return { 
          type: "custom:task-organizer-card", 
          title: this._localize(hass, 'title'),
          sort_by: "due_date", 
          sort_order: "default", 
          filter_by: "none",
          items_per_page: 10,
          show_delete: true,
          show_edit: true,
          show_search: true,
          show_add: true
      }; 
  }

  /**
   * Normalizes a string for comparison (lowercase and replaces German umlauts).
   * @param {string} str - The string to normalize.
   * @returns {string} - The normalized string.
   */
  _normalize(str) {
    if (str === null || str === undefined) return "";
    return str.toString().normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
      .replace(/ä/g, 'ae')
      .replace(/ö/g, 'oe')
      .replace(/ü/g, 'ue')
      .replace(/ß/g, 'ss');
  }

  /**
   * Checks whether a filter name matches approval tasks.
   * @param {string} filterName - The name of the filter to test.
   * @returns {boolean} True if the filter targets approval tasks.
   */
  _isApprovalFilter(filterName) {
    const f = (filterName || '').toLowerCase().trim();
    return f === 'approvements' || f === 'approvement' ||
           f === 'approvals' || f === 'approval' ||
           f === 'zustimmungen' || f === 'zustimmung' ||
           f === 'pending_approval';
  }

  /**
   * Returns the editor element for GUI configuration.
   * @returns {HTMLElement}
   */
  static getConfigElement() {
    return document.createElement("task-organizer-card-editor");
  }

  /**
   * Sets the configuration from Home Assistant.
   * @param {object} config - The card configuration.
   */
  setConfig(config) { 
      if (!config) throw new Error("Invalid configuration");
      this._config = config; 
      this._skeletonBuilt = false; 
      if (this._hass) this._render();
  }

  /**
   * Called when the element is added to the DOM. Starts subscriptions.
   */
  connectedCallback() { 
      if (this._hass && !this._unsubEvents) { 
          this._subscribeToUpdates(); 
      } 
  }

  /**
   * Called when the element is removed from the DOM. Cleans up subscriptions.
   */
  disconnectedCallback() { 
      if (this._unsubEvents) { 
          this._unsubEvents.then(unsub => unsub()); 
          this._unsubEvents = null; 
      } 
  }

  /**
   * Subscribes to backend updates via websockets.
   * @returns {Promise<void>}
   */
  async _subscribeToUpdates() { 
      if (!this._hass) return;
      this._unsubEvents = this._hass.connection.subscribeEvents(
          () => this._fetchData(), 
          "task_organizer_updated"
      ); 
  }

  /**
   * Sets the Home Assistant object and triggers data fetching.
   * @param {object} hass - The Home Assistant object.
   */
  set hass(hass) {
    this._hass = hass;
    if (!hass) return;
    
    if (this.shadowRoot) {
        const iconPicker = this.shadowRoot.getElementById('f-icon-picker');
        if (iconPicker) iconPicker.hass = hass;
        
        const areaPicker = this.shadowRoot.getElementById('f-area');
        if (areaPicker) areaPicker.hass = hass;
    }

    if (!this._dataLoaded) { 
        this._mapUsers(); 
        this._fetchData(); 
        this._dataLoaded = true; 
    }
    if (!this._unsubEvents) { 
        this._subscribeToUpdates(); 
    }
  }

  /**
   * Checks whether the currently logged-in user is configured in Kids Mode.
   * @returns {boolean} True if the user is in Kids Mode.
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
   * Fetches the current task and settings data from the backend.
   */
  _fetchData() {
    this._hass.callWS({ type: 'task_organizer/get_data' }).then((data) => {
      this.tasks = data.tasks || {};
      this.templates = data.templates || {};
      this.history = data.history || [];
      if (data.settings) {
          this.settings = { ...this.settings, ...data.settings };
      }
      this._render();
    });
  }

  /**
   * Central click handler for the card. Dispatches actions based on target ID or class.
   * @param {Event} ev - The click event.
   */
  _handleCardClick(ev) {
    const path = ev.composedPath();
    const target = path.find(el =>
        (el.id && (el.id.startsWith('btn-') || el.id.startsWith('toggle-'))) ||
        (el.classList && (
            el.classList.contains('action-btn') ||
            el.classList.contains('suggestion-item') ||
            el.classList.contains('subtask-check') ||
            el.classList.contains('sub-complete-check') ||
            el.classList.contains('btn-select-approver') ||
            el.classList.contains('dist-btn')))
    );
    
    if (!target) return;
    
    ev.stopPropagation();
    const taskId = target.dataset?.id;
    const isKid = this._isKid();

    if (target.id === 'btn-add-task') {
        if (isKid) {
            this._showToast(this.localize('kids_mode_task_edit_blocked'));
            return;
        }
        this.shadowRoot.getElementById('modal-task').open(null, null, this.templates, this.users, this._hass, this.settings, this.history);
    }
    else if (target.id === 'btn-search-toggle') {
        this._searchVisible = !this._searchVisible;
        if (!this._searchVisible) {
            this._searchTerm = "";
            this.currentPage = 1;
            this._renderTaskList();
        }
        this._updateSearchVisibility();
    } 
    else if (target.id === 'btn-search-clear') {
        this._searchTerm = "";
        this.currentPage = 1;
        const searchField = this.shadowRoot.getElementById('search-field');
        if (searchField) {
            searchField.value = "";
            searchField.focus();
        }
        this._renderTaskList();
    } 
    else if (target.classList?.contains('btn-complete')) this._checkCompleteAction(taskId);
    else if (target.classList?.contains('btn-approve')) this._approveTask(taskId);
    else if (target.classList?.contains('btn-reject')) this._rejectTask(taskId);
    else if (target.id === 'btn-close-approval-modal') this._closeApprovalModal();
    else if (target.classList?.contains('btn-select-approver')) {
        if (isKid) return;
        const uid = target.dataset.uid;
        if (this._approvalModalTaskId && uid) {
            this._sendApproveTaskWS(this._approvalModalTaskId, uid);
            this._closeApprovalModal();
        }
    }
    else if (target.classList?.contains('btn-edit')) {
        if (isKid) {
            this._showToast(this.localize('kids_mode_task_edit_blocked'));
            return;
        }
        this.shadowRoot.getElementById('modal-task').open(taskId, this.tasks[taskId], this.templates, this.users, this._hass, this.settings, this.history);
    }
    else if (target.classList?.contains('btn-delete')) {
        if (isKid) {
            this._showToast(this.localize('kids_mode_task_edit_blocked'));
            return;
        }
        this._deleteTask(taskId);
    }
    else if (target.classList?.contains('suggestion-item')) {
        if (isKid) {
            this._showToast(this.localize('kids_mode_task_edit_blocked'));
            return;
        }
        this._applyTemplate(target.dataset.id);
    }
    else if (target.id === 'btn-prev-page') {
        this.currentPage = Math.max(1, this.currentPage - 1);
        this._renderTaskList();
    } 
    else if (target.id === 'btn-next-page') {
        this.currentPage++;
        this._renderTaskList();
    }
    // Subtask Handlers
    else if (target.id === 'scroll-left') {
        const tabs = this.shadowRoot.getElementById('tabs-scroll');
        if (tabs) tabs.scrollBy({ left: -100, behavior: 'smooth' });
    }
    else if (target.id === 'scroll-right') {
        const tabs = this.shadowRoot.getElementById('tabs-scroll');
        if (tabs) tabs.scrollBy({ left: 100, behavior: 'smooth' });
    }
  }

  _updateTabScrollIndicators() {
      const tabs = this.shadowRoot.getElementById('tabs-scroll');
      const leftBtn = this.shadowRoot.getElementById('scroll-left');
      const rightBtn = this.shadowRoot.getElementById('scroll-right');
      if (!tabs || !leftBtn || !rightBtn) return;
      
      const isScrollable = tabs.scrollWidth > tabs.clientWidth;
      const isAtStart = tabs.scrollLeft <= 0;
      const isAtEnd = tabs.scrollLeft + tabs.clientWidth >= tabs.scrollWidth - 1;
      
      if (isScrollable) {
          leftBtn.style.display = isAtStart ? 'none' : 'block';
          rightBtn.style.display = isAtEnd ? 'none' : 'block';
      } else {
          leftBtn.style.display = 'none';
          rightBtn.style.display = 'none';
      }
  }

  /**
   * Toggles the visibility of a UI section.
   * @param {string} id - The ID of the section to toggle.
   */
  _toggleSection(id) {
    const content = this.shadowRoot.getElementById(id);
    if (!content) return;

    const headerId = "toggle-" + id.replace("-content", "");
    const icon = this.shadowRoot.querySelector(`#${headerId} ha-icon`);
    
    // Prüfe den aktuellen Zustand (inline oder via CSS)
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
   * Explicitly sets the visibility state of a UI section.
   * @param {string} id - The ID of the section.
   * @param {boolean} open - Whether the section should be open.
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

  _onTaskSaved(e) {
    const { payload, editingTaskId, completeAfterSave } = e.detail;
    const type = editingTaskId ? 'task_organizer/edit_task' : 'task_organizer/add_task';
    if (editingTaskId) payload.task_id = editingTaskId;
    this._hass.callWS({ type, ...payload }).then(() => {
        this._showToast(this.localize('saved'));
        this._fetchData();
        if (completeAfterSave && editingTaskId) {
            this._checkCompleteAction(editingTaskId);
        }
    }).catch(err => {
        console.error("TaskOrganizer: Fehler beim Speichern", err);
        this._showToast("Fehler: " + (err.message || "Unbekannter Fehler"));
    });
  }

  /**
   * Handles ignoring a task learning deviation recommendation.
   * @param {CustomEvent} e - The custom event containing taskId and type.
   */
  _onIgnoreDeviation(e) {
    const { taskId, type } = e.detail;
    if (!this.settings) this.settings = {};
    if (!this.settings.ignored_deviations) this.settings.ignored_deviations = {};
    if (!this.settings.ignored_deviations[taskId]) this.settings.ignored_deviations[taskId] = {};
    this.settings.ignored_deviations[taskId][type] = true;

    this._hass.callWS({
      type: 'task_organizer/update_settings',
      settings: { ignored_deviations: { ...this.settings.ignored_deviations } }
    });
  }

  /**
   * Handles restoring ignored learning suggestions for a specific task.
   * @param {CustomEvent} e - The custom event containing taskId.
   */
  _onResetTaskIgnoredDeviations(e) {
    const { taskId } = e.detail;
    if (!this.settings) this.settings = {};
    if (!this.settings.ignored_deviations) this.settings.ignored_deviations = {};
    delete this.settings.ignored_deviations[taskId];
    this._hass.callWS({
      type: 'task_organizer/update_settings',
      settings: { ignored_deviations: { ...this.settings.ignored_deviations } }
    });
  }

  _onTaskComplete(e) {
    const { taskId, userPoints } = e.detail;
    const completedBy = Object.keys(userPoints);
    this._completeTask(taskId, completedBy, userPoints);
  }

  _onAssignTo(e) {
    const { taskId, userId } = e.detail;
    const task = this.tasks ? this.tasks[taskId] : null;
    this._hass.callWS({
        type: 'task_organizer/complete_task',
        task_id: taskId,
        completed_by: [userId]
    }).then((res) => {
        this._fetchData();
        if (res && res.pending_approval) {
            this._showToast(this.localize('approval_submitted_toast'));
            return;
        }
        this._showToast(this.localize('done'));
        if (this.settings.show_completion_animation !== false && task) {
          const earned = task.complexity || task.points || 1;
          const celebrationModal = this.shadowRoot.getElementById('modal-celebration');
          if (celebrationModal) {
            celebrationModal.open({
              title: this.localize('celebration_title'),
              subtitle: this.localize('celebration_task_completed'),
              name: task.name,
              description: task.description || this.localize('celebration_task_completed'),
              icon: task.icon || 'mdi:checkbox-marked-circle-outline',
              points: `+${earned} ${this.localize('points') || 'Pkt.'}`,
              isNegative: false,
              hass: this._hass
            });
          }
        }
    });
  }

  /**
   * Determines if a task can be completed directly or requires subtask interaction.
   * @param {string} taskId - The unique identifier of the task.
   */
  _checkCompleteAction(taskId) {
    const task = this.tasks[taskId];
    if (!task) return;

    // Wenn Unteraufgaben vorhanden sind, öffne den neuen Teildialog
    if (task.subtasks && task.subtasks.length > 0) {
        this.shadowRoot.getElementById('modal-subtask').open(taskId, this.tasks[taskId], this._hass);
    } else {
        this._proceedToAssigneeCheck(taskId);
    }
  }

  /**
   * Opens the modal to manage subtask completion before finishing a main task.
   * @param {string} taskId - The unique identifier of the task.
   */
  _openSubtaskCompletionModal(taskId) {
    this._currentTaskId = taskId;
    const task = this.tasks[taskId];
    this._completionSubtasks = JSON.parse(JSON.stringify(task.subtasks));
    
    const modal = this.shadowRoot.getElementById('subtask-completion-modal');
    const titleEl = this.shadowRoot.getElementById('sub-completion-title');
    if (titleEl) {
        titleEl.textContent = `${task.name} - ${this.localize('complete_subtasks')}`;
    }
    
    this._renderSubtaskCompletionList();
    modal.classList.add('open');
  }

  /**
   * Renders the list of subtasks in the completion modal.
   */
  _renderSubtaskCompletionList() {
    const container = this.shadowRoot.getElementById('sub-completion-list');
    if (!container) return;
    container.innerHTML = this._completionSubtasks.map((st, index) => 
        renderCheckbox({ label: st.title, className: 'sub-complete-check', data: { index }, checked: st.done })
    ).join('');
  }

  /**
   * Toggles the completion status of a subtask in the local temporary state.
   * @param {number} index - The index of the subtask in the list.
   */
  _toggleCompletionSubtask(index) {
    this._completionSubtasks[index].done = !this._completionSubtasks[index].done;
    this._renderSubtaskCompletionList();
  }

  /**
   * Closes the subtask completion modal.
   */
  _closeSubtaskCompletionModal() {
    this.shadowRoot.getElementById('subtask-completion-modal').classList.remove('open');
    this._currentTaskId = null;
  }

  /**
   * Saves the current subtask progress to the backend.
   * @returns {Promise<void>}
   */
  async _saveSubtaskProgress() {
    const task = this.tasks[this._currentTaskId];
    if (!task) return;

    // Read the current state of checkboxes directly from the DOM before saving
    const checkboxes = this.shadowRoot.querySelectorAll('.sub-complete-check');
    checkboxes.forEach(cb => {
        const index = parseInt(cb.dataset.index);
        if (this._completionSubtasks[index]) {
            this._completionSubtasks[index].done = cb.checked;
        }
    });

    const allDone = this._completionSubtasks.every(st => st.done);
    
    // Send only the subtasks list to the backend to ensure a partial update
    await this._hass.callWS({
        type: 'task_organizer/edit_task',
        task_id: this._currentTaskId,
        subtasks: this._completionSubtasks
    });

    if (allDone) {
        if (confirm(this.localize('confirm_task_complete'))) {
            this._closeSubtaskCompletionModal();
            this._proceedToAssigneeCheck(task.id);
        } else {
            this._closeSubtaskCompletionModal();
            this._fetchData();
        }
    } else {
        this._closeSubtaskCompletionModal();
        this._fetchData();
    }
  }

  /**
   * Marks all subtasks as done and proceeds to the main task completion workflow.
   * @returns {Promise<void>}
   */
  async _completeEverything() {
    const task = this.tasks[this._currentTaskId];
    const updatedSubtasks = this._completionSubtasks.map(st => ({ ...st, done: true }));

    // Erst alle Unteraufgaben auf erledigt setzen
    await this._hass.callWS({
        type: 'task_organizer/edit_task',
        task_id: this._currentTaskId,
        subtasks: updatedSubtasks
    });

    // Dann direkt zum Abschluss-Workflow (ohne weitere Abfrage der Unteraufgaben)
    this._closeSubtaskCompletionModal();
    this._proceedToAssigneeCheck(task.id);
  }

  /**
   * Logic to determine whether to show the assignee selection dialog or complete directly.
   * @param {string} taskId - The unique identifier of the task.
   */
  _proceedToAssigneeCheck(taskId) {
    const task = this.tasks[taskId];
    const currentUserId = this._hass.user?.id;
    let assignees = task.assignees || [];
    if (typeof assignees === 'string') assignees = [assignees];

    // Only skip the dialog if the task is assigned EXCLUSIVELY to the current user
    const isOnlyMe = assignees.length === 1 && assignees[0] === currentUserId;

    if (isOnlyMe) {
      this._completeTask(taskId, [currentUserId], { [currentUserId]: 100 });
    } else {
      this.shadowRoot.getElementById('modal-choice').open(taskId, this.tasks[taskId], this.users, this._hass, this.settings);
    }
  }

  /**
   * Opens the point distribution modal and initializes the state.
   * @param {string} taskId - The unique identifier of the task.
   */
  _openChoiceModal(taskId) {
    this._currentTaskId = taskId;
    const task = this.tasks[taskId];
    const currentUserId = this._hass.user?.id;
    
    // Calculate relevant users: assignees + current user
    const taskAssignees = Array.isArray(task.assignees) ? task.assignees : [];
    this._activeUids = Object.keys(this.users).filter(uid => 
        taskAssignees.length === 0 || taskAssignees.includes(uid) || uid === currentUserId
    );

    // Initial distribution: current user 100%, others 0%
    this._distribution = {}; // Reset distribution
    this._activeUids.forEach(uid => { this._distribution[uid] = (uid === currentUserId) ? 100 : 0; });

    this._renderChoiceModalContent();
    this.shadowRoot.getElementById('choice-modal').classList.add('open');
  }

  /**
   * Renders the point distribution UI inside the choice modal.
   */
  _renderChoiceModalContent() {
    const container = this.shadowRoot.getElementById('choice-assignees');
    if (!container) return;

    const uids = this._activeUids || [];
    const task = this.tasks[this._currentTaskId];
    let html = '';
    const pointStepPct = (0.5 / (task.complexity || 5)) * 100;

    // Render spider chart container only for 3+ users
    if (uids.length > 2) {
        html += `<div id="spider-container" style="display:flex; justify-content:center; margin-bottom: 0px;"></div>`;
    }

    // Distribute Fairly Button (Right-aligned closer to the diagram)
    html += `
        <div style="display:flex; justify-content:flex-end; margin-top: -10px; margin-bottom: 8px;">
            <ha-button appearance="plain" variant="brand" class="dist-btn" data-preset="equal" style="--mdc-typography-button-font-size: 10px; height: 26px;">${this.localize('distribute_fairly')}</ha-button>
        </div>`;

    // User distribution list
    html += `<div id="dist-list" style="display:flex; flex-direction:column; gap:12px;">`;
    uids.forEach(uid => {
        const pct = (this._distribution[uid] || 0).toFixed(1); // Keep one decimal for display
        const pts = ((pct / 100) * (task.complexity || 0)).toFixed(1); // Calculate points based on percentage
        html += `
            <div class="dist-row" style="display:flex; align-items:flex-start; gap:12px; padding: 8px 0; border-bottom: 1px solid var(--divider-color);">
                <div style="display:flex; flex-direction:column; flex:1; min-width:0;">
                    <span style="font-size: 13px; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${this.users[uid]}</span>
                    <span class="dist-pct-pts" style="font-size: 11px; color: var(--secondary-text-color);">${pts} ${this.localize('points')}</span>
                </div>
                <input type="range" class="user-dist-slider" data-uid="${uid}" min="0" max="100" step="${pointStepPct}" value="${pct}" style="flex:1.5; height:8px; cursor:pointer; margin-top: 6px;">
                <ha-button appearance="plain" variant="brand" class="dist-btn" data-preset="100" data-uid="${uid}" style="--mdc-typography-button-font-size: 9px; height: 22px; min-width: 90px; margin-top: -5px;">${this.localize('assign_all')}</ha-button>
            </div>
        `;
    });
    html += `</div>`;

    container.innerHTML = html;

    // Only initialize the spider chart if more than 2 users are involved
    if (uids.length > 2) {
        this._renderSpiderChart();
    }
    // Attach input listeners for individual user sliders
    this.shadowRoot.querySelectorAll('.user-dist-slider').forEach(slider => {
        slider.addEventListener('input', (e) => this._handleUserSliderChange(e.target.dataset.uid, parseFloat(e.target.value)));
    });
  }

  /**
   * Renders a spider chart for 3+ users.
   */
  _renderSpiderChart() {
    const container = this.shadowRoot.getElementById('spider-container');
    if (!container) return;
    
    const uids = this._activeUids || [];
    const n = uids.length;
    if (n < 3) return;

    const svgWidth = 200;
    const svgHeight = 200;
    const cx = svgWidth / 2, cy = svgHeight / 2;
    const r = 80; 

    const angleOffset = -Math.PI / 2;
    const vertices = uids.map((_, i) => ({
        x: cx + r * Math.cos(2 * Math.PI * i / n + angleOffset),
        y: cy + r * Math.sin(2 * Math.PI * i / n + angleOffset)
    }));

    // Current position of the handle based on current distribution
    let hx = cx, hy = cy;
    const currentUserId = this._hass.user?.id;
    if (this._distribution[currentUserId] === 100) {
        const idx = uids.indexOf(currentUserId);
        hx = vertices[idx].x; hy = vertices[idx].y;
    }

    const polyPath = vertices.map(v => `${v.x},${v.y}`).join(' ');

    container.innerHTML = ` 
        <svg width="${svgWidth}" height="${svgHeight}" style="overflow:visible; cursor:crosshair;" id="spider-svg">
            <polygon points="${polyPath}" fill="var(--secondary-background-color)" stroke="var(--divider-color)" stroke-width="1" />
            ${vertices.map((v, i) => {
                const anchor = "middle";
                const dx = 0;
                const dy = v.y < cy ? -10 : 20;
                const name = this.users[uids[i]].split(' ')[0];

                return `
                    <line x1="${cx}" y1="${cy}" x2="${v.x}" y2="${v.y}" stroke="var(--divider-color)" stroke-dasharray="2" />
                    <text x="${v.x}" y="${v.y}" dx="${dx}" dy="${dy}" text-anchor="${anchor}" font-size="10" fill="var(--primary-text-color)">${name}</text>
                    <circle cx="${v.x}" cy="${v.y}" r="3" fill="var(--divider-color)" />
                `;
            }).join('')}
            <circle id="spider-handle" cx="${hx}" cy="${hy}" r="8" fill="var(--primary-color)" stroke="white" stroke-width="2" style="cursor:grab; shadow: 0 2px 4px rgba(0,0,0,0.3);" />
        </svg>
    `;

    const svg = this.shadowRoot.getElementById('spider-svg');
    const handle = this.shadowRoot.getElementById('spider-handle');

    // Ensure svg and handle exist before attaching listeners
    if (!svg || !handle) return;

    const update = (e) => {
        const rect = svg.getBoundingClientRect();
        const x = (e.clientX || e.touches[0].clientX) - rect.left;
        const y = (e.clientY || e.touches[0].clientY) - rect.top;

        handle.setAttribute('cx', x);
        handle.setAttribute('cy', y);

        let totalWeight = 0;
        const rawWeights = {};
        uids.forEach((uid, i) => {
            const d = Math.sqrt((x - vertices[i].x)**2 + (y - vertices[i].y)**2);
            rawWeights[uid] = Math.pow(Math.max(0, (2 * r) - d), 3);
            totalWeight += rawWeights[uid];
        });

        uids.forEach(uid => {
            this._distribution[uid] = (rawWeights[uid] / totalWeight) * 100;
        });

        this._normalizeDistribution();
        this._updateDistributionUI();
    };

    const onMove = (e) => { if (e.buttons > 0 || e.type === 'touchmove') update(e); };
    svg.addEventListener('mousedown', update);
    svg.addEventListener('mousemove', onMove);
    svg.addEventListener('touchstart', update);
    svg.addEventListener('touchmove', onMove);
  }

  /**
   * Normalizes the current distribution to ensure the sum of points equals task complexity
   * and points are rounded to 0.5 steps. This prevents values from exceeding 100%.
   * @param {string|null} excludeUid - Optional UID to exclude from drift correction (keeps current slider stable).
   */
  _normalizeDistribution(excludeUid = null) {
    const uids = this._activeUids || [];
    const task = this.tasks[this._currentTaskId];
    const totalComplexity = task.complexity || 5;

    let currentPointSum = 0;
    const ptsMap = {};

    // 1. Initial rounding to 0.5 points
    uids.forEach(uid => {
        let pts = (this._distribution[uid] / 100) * totalComplexity;
        pts = Math.round(pts * 2) / 2;
        ptsMap[uid] = pts;
        currentPointSum += pts;
    });

    // 2. Correct sum if rounding caused drift (diff is always a multiple of 0.5)
    let diff = totalComplexity - currentPointSum;
    if (diff !== 0) {
        // Filter uids to avoid adjusting the one currently being moved by the user
        const eligibleUids = uids.filter(uid => uid !== excludeUid);
        const targetUids = eligibleUids.length > 0 ? eligibleUids : uids;
        
        // Adjust the user with the highest share (among eligible) to absorb the error
        const adjustUid = targetUids.sort((a, b) => ptsMap[b] - ptsMap[a])[0];
        ptsMap[adjustUid] = Math.max(0, ptsMap[adjustUid] + diff);
    }

    // 3. Update distribution percentages based on corrected points
    uids.forEach(uid => {
        this._distribution[uid] = (ptsMap[uid] / totalComplexity) * 100;
    });
  }

  /**
   * Updates only the labels in the distribution list for performance.
   */
  _updateDistributionUI() {
    const uids = this._activeUids || [];
    const task = this.tasks[this._currentTaskId];
    const listItems = this.shadowRoot.querySelectorAll('.dist-row');
    uids.forEach((uid, i) => {
        const pts = ((this._distribution[uid] / 100) * task.complexity).toFixed(1);
        const pct = this._distribution[uid].toFixed(1);
        
        const pctPtsSpan = listItems[i].querySelector('.dist-pct-pts');
        if (pctPtsSpan) pctPtsSpan.textContent = `${pts} ${this.localize('points')}`;

        const slider = listItems[i].querySelector('.user-dist-slider');
        if (slider) {
            slider.value = parseFloat(pct);
        }
    });
  }

  /**
   * Confirms the task completion for the selected users.
   */
  _confirmCompletion() {
    const selected = (this._activeUids || []).filter(uid => this._distribution[uid] > 0);
    if (selected.length === 0) { 
        alert(this.localize('select_one')); 
        return; 
    }

    // Round distribution values for the backend
    const roundedDist = {};
    const task = this.tasks[this._currentTaskId];
    (this._activeUids || []).forEach(uid => {
        if (this._distribution[uid] > 0) roundedDist[uid] = this._distribution[uid];
    });
    
    this._completeTask(this._currentTaskId, selected, roundedDist);
    this._closeChoiceModal();
  }

  /**
   * Handles preset distribution buttons (100% for one user, or equal distribution).
   * @param {string} preset - '100' or 'equal'.
   * @param {string} [targetUid] - The user ID for '100%' preset.
   */
  _handlePresetDistribution(preset, targetUid = null) {
    const uids = this._activeUids || [];
    if (preset === 'equal') {
        const share = 100 / uids.length;
        uids.forEach(uid => this._distribution[uid] = share);
    } else if (preset === '100' && targetUid) {
        uids.forEach(uid => this._distribution[uid] = (uid === targetUid) ? 100 : 0);
    }
  this._normalizeDistribution();
    this._updateDistributionUI();
    this._updateSpiderHandlePosition(); // Update spider handle after preset
  }

  /**
   * Handles changes from individual user sliders.
   * @param {string} changedUid - The user ID whose slider was moved.
   * @param {number} newValue - The new percentage value for that user.
   */
  _handleUserSliderChange(changedUid, newValue) {
    const uids = this._activeUids || [];
    const oldPct = this._distribution[changedUid];
    const newPct = newValue;
    const deltaPct = newPct - oldPct;

    this._distribution[changedUid] = newPct;

    // Redistribute delta among other users
    const otherUids = uids.filter(uid => uid !== changedUid);
    const totalOthersPct = otherUids.reduce((sum, uid) => sum + this._distribution[uid], 0);

    if (totalOthersPct > 0) {
        otherUids.forEach(uid => {
            const proportion = this._distribution[uid] / totalOthersPct;
            this._distribution[uid] = Math.max(0, this._distribution[uid] - (deltaPct * proportion));
        });
    } else if (otherUids.length > 0) { // If others are all 0, distribute delta evenly
        const share = Math.abs(deltaPct) / otherUids.length;
        otherUids.forEach(uid => {
            this._distribution[uid] = Math.max(0, this._distribution[uid] + (deltaPct < 0 ? share : -share));
        });
    }

    this._normalizeDistribution(changedUid); // Lock the slider the user is touching
    this._updateDistributionUI();
    this._updateSpiderHandlePosition(); // Update spider handle after slider change
  }

  /**
   * Closes the assignee choice modal.
   */
  _closeChoiceModal() { 
      this.shadowRoot.getElementById('choice-modal').classList.remove('open'); 
  }

  /**
   * Calls the backend service to complete a task.
   * @param {string} taskId - The task ID.
   * @param {string[]} completedBy - Array of user IDs who completed the task.
   */
  // Sends task completion data to the backend via WebSocket.
  /**
   * Sends task completion data to the backend via WebSocket.
   * @param {string} taskId - The ID of the task to complete.
   * @param {string[]} completedBy - List of user IDs who completed the task.
   * @param {object|null} pointsDistribution - Mapping of user ID to point values.
   */
  _completeTask(taskId, completedBy, pointsDistribution = null) { 
    const task = this.tasks ? this.tasks[taskId] : null;
    const payload = { 
      type: 'task_organizer/complete_task', 
      task_id: taskId, 
      completed_by: completedBy 
    };
    if (pointsDistribution) { 
      payload.points_distribution = pointsDistribution; 
    }
    this._hass.callWS(payload)
      .then((res) => {
        this._fetchData();
        if (res && res.pending_approval) {
          this._showToast(this.localize('approval_submitted_toast'));
          return;
        }
        this._showToast(this.localize('done'));
        if (this.settings.show_completion_animation !== false && task) {
          const currentUserId = this._hass?.user?.id;
          let earned = task.complexity || task.points || 1;
          if (pointsDistribution && currentUserId && pointsDistribution[currentUserId] !== undefined) {
            earned = Math.round((pointsDistribution[currentUserId] / 100 * earned) * 2) / 2;
          } else if (completedBy && completedBy.length > 1 && currentUserId && completedBy.includes(currentUserId)) {
            earned = Math.round((earned / completedBy.length) * 2) / 2;
          }
          const celebrationModal = this.shadowRoot.getElementById('modal-celebration');
          if (celebrationModal) {
            celebrationModal.open({
              title: this.localize('celebration_title'),
              subtitle: this.localize('celebration_task_completed'),
              name: task.name,
              description: task.description || this.localize('celebration_task_completed'),
              icon: task.icon || 'mdi:checkbox-marked-circle-outline',
              points: `+${earned} ${this.localize('points') || 'Pkt.'}`,
              isNegative: false,
              hass: this._hass
            });
          }
        }
      })
      .catch(err => {
        console.error("TaskOrganizer: Fehler beim Abschließen der Aufgabe", err);
        this._showToast("Fehler: " + (err.message || "Unbekannter Fehler beim Abschließen"));
      });
  }

  /**
   * Updates the position of the spider chart handle based on the current distribution.
   * This is called after preset buttons or individual sliders are used.
   */
  _updateSpiderHandlePosition() {
    const uids = this._activeUids || [];
    const n = uids.length;
    if (n < 3) return;

    const svg = this.shadowRoot.getElementById('spider-svg');
    const handle = this.shadowRoot.getElementById('spider-handle');
    if (!svg || !handle) return;

    const svgWidth = 200;
    const svgHeight = 200;
    const cx = svgWidth / 2, cy = svgHeight / 2;
    const r = 80; 

    const angleOffset = -Math.PI / 2;
    const vertices = uids.map((_, i) => ({
        x: cx + r * Math.cos(2 * Math.PI * i / n + angleOffset),
        y: cy + r * Math.sin(2 * Math.PI * i / n + angleOffset)
    }));

    let weightedX = 0;
    let weightedY = 0;
    let totalWeight = 0;

    uids.forEach((uid, i) => {
        const weight = this._distribution[uid] / 100; // Use current percentage as weight
        weightedX += vertices[i].x * weight;
        weightedY += vertices[i].y * weight;
        totalWeight += weight;
    });

    let finalCx = weightedX / totalWeight;
    let finalCy = weightedY / totalWeight;

    handle.setAttribute('cx', finalCx);
    handle.setAttribute('cy', finalCy);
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

  /**
   * Deletes a task after user confirmation.
   * @param {string} taskId - The ID of the task to delete.
   * @param {boolean} [confirmed=false] - Whether the deletion has already been confirmed.
   */
  _deleteTask(taskId, confirmed = false) { 
      const isKid = this._isKid();
      if (isKid) {
          this._showToast(this.localize('kids_mode_task_edit_blocked'));
          return;
      }
      if (confirmed || confirm(this.localize('confirm_delete'))) { 
          this._hass.callWS({ type: 'task_organizer/delete_task', task_id: taskId }).then(() => { 
              this._showToast(this.localize('deleted')); 
              this._fetchData(); 
          }); 
      } 
  }

  /**
   * Initiates the approval flow for a task completed by a kid.
   * Adults can approve directly; if multiple adults exist, a selection dialog is presented.
   * @param {string} taskId - The ID of the task to approve.
   */
  _approveTask(taskId) {
    if (this._isKid()) {
      this._showToast(this.localize('only_adults_can_approve'));
      return;
    }
    const currentUserId = this._hass.user?.id;
    const kidsMode = (this.settings && this.settings.kids_mode) || this._hass?.states?.['sensor.task_organizer_settings']?.attributes?.kids_mode || {};

    const adultUserIds = Object.keys(this.users || {}).filter(uid => kidsMode[uid] !== true);
    if (adultUserIds.includes(currentUserId)) {
      this._sendApproveTaskWS(taskId, currentUserId);
    } else if (adultUserIds.length === 1) {
      this._sendApproveTaskWS(taskId, adultUserIds[0]);
    } else if (adultUserIds.length > 1) {
      this._openApprovalModal(taskId);
    } else {
      this._sendApproveTaskWS(taskId, currentUserId);
    }
  }

  /**
   * Sends the websocket command to approve and finalize a task.
   * @param {string} taskId - The ID of the task to approve.
   * @param {string} approverId - The user ID of the adult approving the task.
   */
  _sendApproveTaskWS(taskId, approverId) {
    this._hass.callWS({
      type: 'task_organizer/approve_task',
      task_id: taskId,
      approver_id: approverId
    })
    .then(() => {
      this._showToast(this.localize('task_approved_toast'));
      this._fetchData();
    })
    .catch(err => {
      console.error("TaskOrganizer: Error approving task", err);
      this._showToast("Fehler: " + (err.message || err));
    });
  }

  /**
   * Rejects a pending task completion request after confirmation.
   * @param {string} taskId - The ID of the task to reject.
   */
  _rejectTask(taskId) {
    const isKid = this._isKid();
    const confirmMsg = isKid 
      ? (this.localize('confirm_cancel_approval_request') || this.localize('confirm_reject_task'))
      : this.localize('confirm_reject_task');

    if (confirm(confirmMsg)) {
      this._hass.callWS({
        type: 'task_organizer/reject_task',
        task_id: taskId
      })
      .then(() => {
        const toastMsg = isKid
          ? (this.localize('approval_cancelled_toast') || this.localize('task_rejected_toast'))
          : this.localize('task_rejected_toast');
        this._showToast(toastMsg);
        this._fetchData();
      })
      .catch(err => {
        console.error("TaskOrganizer: Error rejecting task", err);
        this._showToast("Fehler: " + (err.message || err));
      });
    }
  }

  /**
   * Opens the adult approver selection modal when multiple adults exist.
   * @param {string} taskId - The ID of the task to approve.
   */
  _openApprovalModal(taskId) {
    this._approvalModalTaskId = taskId;
    const modal = this.shadowRoot.getElementById('approval-modal');
    const container = this.shadowRoot.getElementById('approval-adults-list');
    if (!modal || !container) return;
    const kidsMode = this.settings?.kids_mode || {};
    const adultUserIds = Object.keys(this.users || {}).filter(uid => kidsMode[uid] !== true);

    container.innerHTML = adultUserIds.map(uid => `
      <ha-button class="btn-select-approver" data-uid="${uid}" style="width: 100%;">
        ${this.users[uid] || uid}
      </ha-button>
    `).join('');
    modal.classList.add('open');
  }

  /**
   * Closes the adult approver selection modal.
   */
  _closeApprovalModal() {
    const modal = this.shadowRoot.getElementById('approval-modal');
    if (modal) modal.classList.remove('open');
    this._approvalModalTaskId = null;
  }

  /**
   * Renders a task that is waiting for adult approval at the top of the list.
   * @param {Object} task - The task object.
   * @returns {string} - The HTML string for the approval task card.
   */
  _renderApprovalTaskItem(task) {
    const isKid = this._isKid();
    const approval = task.pending_approval || {};
    const completedBy = approval.completed_by || [];
    const kidsNames = completedBy.map(uid => this.users[uid] || this.localize('unknown')).join(', ');
    
    let areaName = task.area || "";
    if (task.area && this._hass.areas && this._hass.areas[task.area]) {
      areaName = this._hass.areas[task.area].name;
    }

    let subtaskTooltip = "";
    if (task.subtasks && task.subtasks.length > 0) {
      const subtaskList = task.subtasks.map(st => `${st.done ? '✓' : '○'} ${st.title}`).join('&#10;');
      subtaskTooltip = `${this.localize('subtasks')}:&#10;${subtaskList}`;
    }
    const descTooltip = task.description ? task.description.replace(/"/g, '&quot;') : "";
    
    const isDarkMode = this._hass && this._hass.themes && this._hass.themes.darkMode;
    const themeSuffix = isDarkMode ? 'dark' : 'light';
    const configColorInProgress = this.settings[`color_in_progress_${themeSuffix}`] || this.settings.color_in_progress || 'var(--info-color, #2196f3)';
    const transpInProgress = this.settings[`transparency_in_progress_${themeSuffix}`] !== undefined ? this.settings[`transparency_in_progress_${themeSuffix}`] : 8;
    const hoverTransparency = Math.min(100, transpInProgress + 7);
    const itemStyle = `--status-color: ${configColorInProgress}; --status-transparency: ${100 - transpInProgress}%; --status-transparency-hover: ${100 - hoverTransparency}%;`;

    return `
      <div class="task-item task-item-approval" style="${itemStyle}">
        <div class="task-info">
          <ha-icon icon="${task.icon || 'mdi:broom'}" style="flex-shrink: 0;"></ha-icon>
          <div class="task-text">
            <div class="task-title">
              <span ${descTooltip ? `title="${descTooltip}"` : 'style="cursor: default;"'}>${task.name}</span>
              ${task.subtasks?.length > 0 ? `<ha-icon icon="mdi:book-multiple-outline" style="--mdc-icon-size: 14px; flex-shrink: 0; opacity: 0.7;" title="${subtaskTooltip}"></ha-icon>` : ''}
              ${task.interval === 0 ? `<ha-icon icon="mdi:numeric-1-circle-outline" style="--mdc-icon-size: 14px; flex-shrink: 0; opacity: 0.7;" title="${this.localize('onetime')}"></ha-icon>` : ''}
              ${task.images?.length > 0 ? `<ha-icon icon="mdi:paperclip" style="--mdc-icon-size: 14px; flex-shrink: 0; opacity: 0.7;" title="Task beinhaltet ${task.images.length} Datei${task.images.length !== 1 ? 'en' : ''}"></ha-icon>` : ''}
            </div>
            <div class="task-meta">
              <span class="approval-badge">
                <ha-icon icon="mdi:clock-alert-outline" style="--mdc-icon-size: 13px;"></ha-icon>
                ${this.localize('approval_needed')}
              </span>
              ${kidsNames ? kidsNames + ' • ' : ''}${task.complexity || task.points || 1} ${this.localize('points')}${areaName ? ' • ' + areaName : ''}
            </div>
          </div>
        </div>
        <div class="actions">
          ${!isKid ? `
            <button class="action-btn btn-approve" data-id="${task.id}" title="${this.localize('approve_task')}">
              <ha-icon icon="mdi:check"></ha-icon>
            </button>
          ` : ''}
          <button class="action-btn btn-reject" data-id="${task.id}" title="${isKid ? (this.localize('cancel_approval_request') || this.localize('cancel')) : this.localize('reject_task')}">
            <ha-icon icon="mdi:close"></ha-icon>
          </button>
        </div>
      </div>
    `;
  }

  /**
   * Opens the modal to add or edit a task.
   * @param {string|null} taskId - The ID of the task to edit, or null for a new task.
   */
  _openModal(taskId = null) {
    console.log("Opening modal for task:", taskId);
    this._editingTaskId = taskId;
    const modal = this.shadowRoot.getElementById('task-modal');
    this._subtasks = [];
    this._currentTaskImages = [];
    
    if (taskId && this.tasks[taskId]) {
        const t = this.tasks[taskId];
        if (this.shadowRoot.getElementById('f-name')) this.shadowRoot.getElementById('f-name').value = t.name;
        if (this.shadowRoot.getElementById('f-description')) this.shadowRoot.getElementById('f-description').value = t.description || "";
        if (this.shadowRoot.getElementById('f-area')) this.shadowRoot.getElementById('f-area').value = t.area || "";
        if (this.shadowRoot.getElementById('f-interval')) {
            this.shadowRoot.getElementById('f-interval').value = (t.interval !== undefined) ? t.interval : 7;
        }
        if (this.shadowRoot.getElementById('f-complexity')) this.shadowRoot.getElementById('f-complexity').value = t.complexity;
        this._subtasks = t.subtasks ? [...t.subtasks] : [];
        this._currentTaskImages = t.images ? t.images.map(img => {
            if (typeof img === 'string') {
                return { url: img, name: img.split('/').pop() };
            }
            return img;
        }) : [];
        this._currentIcon = t.icon || "mdi:broom";
        
        this.shadowRoot.querySelectorAll('.assignee-cb').forEach(cb => {
            cb.checked = t.assignees && t.assignees.includes(cb.value);
        });
        
        const isOnetime = t.interval === 0;
        this._updateTaskTypeUI(isOnetime);
        this.shadowRoot.getElementById('template-suggestions').style.display = 'none';
        
        const now = new Date();
        now.setHours(0, 0, 0, 0); 

        if (t.paused_until && new Date(t.paused_until) >= now) {
            this.shadowRoot.getElementById('f-pause-cb').checked = true;
            this.shadowRoot.getElementById('f-pause-date').value = t.paused_until;
            this.shadowRoot.getElementById('f-pause-date').style.display = '';
        } else {
            this.shadowRoot.getElementById('f-pause-cb').checked = false;
            this.shadowRoot.getElementById('f-pause-date').value = "";
            this.shadowRoot.getElementById('f-pause-date').style.display = 'none';
        }

        if (t.active_months && t.active_months.length > 0) {
            this.shadowRoot.getElementById('f-restrict-months-cb').checked = true;
            this.shadowRoot.getElementById('f-months-band').style.display = 'flex';
            this.shadowRoot.querySelectorAll('#f-months-band .month-pill').forEach(p => {
                if (t.active_months.includes(parseInt(p.dataset.month))) {
                    p.classList.add('selected');
                    p.style.background = 'var(--primary-color)';
                    p.style.color = 'var(--text-primary-color)';
                } else {
                    p.classList.remove('selected');
                    p.style.background = 'var(--secondary-background-color, #e0e0e0)';
                    p.style.color = 'var(--primary-text-color)';
                }
            });
        } else {
            this.shadowRoot.getElementById('f-restrict-months-cb').checked = false;
            this.shadowRoot.getElementById('f-months-band').style.display = 'none';
            this.shadowRoot.querySelectorAll('#f-months-band .month-pill').forEach(p => {
                p.classList.remove('selected');
                p.style.background = 'var(--secondary-background-color, #e0e0e0)';
                p.style.color = 'var(--primary-text-color)';
            });
        }
    } else {
        this.shadowRoot.getElementById('f-name').value = ""; 
        this.shadowRoot.getElementById('f-description').value = "";
        this.shadowRoot.getElementById('f-area').value = "";
        this.shadowRoot.getElementById('f-interval').value = 7;
        this.shadowRoot.getElementById('f-complexity').value = 5; 
        this._currentIcon = "mdi:broom";
        this._subtasks = [];
        
        this._updateTaskTypeUI(false); // Default to recurring
        this.shadowRoot.getElementById('template-suggestions').style.display = 'block';
        this.shadowRoot.getElementById('template-suggestions').innerHTML = '';
        this.shadowRoot.querySelectorAll('.assignee-cb').forEach(cb => cb.checked = false);        

        this.shadowRoot.getElementById('f-pause-cb').checked = false;
        this.shadowRoot.getElementById('f-pause-date').value = "";
        this.shadowRoot.getElementById('f-pause-date').style.display = 'none';

        this.shadowRoot.getElementById('f-restrict-months-cb').checked = false;
        this.shadowRoot.getElementById('f-months-band').style.display = 'none';
        this.shadowRoot.querySelectorAll('#f-months-band .month-pill').forEach(p => {
            p.classList.remove('selected');
            p.style.background = 'var(--secondary-background-color, #e0e0e0)';
            p.style.color = 'var(--primary-text-color)';
        });

        this.shadowRoot.getElementById('f-override-overdue-cb').checked = false;
        this.shadowRoot.getElementById('f-override-overdue-days').value = "";
        this.shadowRoot.getElementById('f-override-overdue-days').style.display = 'none';

    }
    
    const setDueDateCb = this.shadowRoot.getElementById('f-set-due-date-cb');
    const customDueDateInput = this.shadowRoot.getElementById('f-custom-due-date');
    if (setDueDateCb && customDueDateInput) {
        setDueDateCb.checked = false;
        customDueDateInput.value = "";
        customDueDateInput.style.display = 'none';
    }

    const overrideOverdueCb = this.shadowRoot.getElementById('f-override-overdue-cb');
    const overrideOverdueDays = this.shadowRoot.getElementById('f-override-overdue-days');
    if (taskId && this.tasks[taskId]) {
        const t = this.tasks[taskId];
        if (t.override_overdue_days !== null && t.override_overdue_days !== undefined) {
            overrideOverdueCb.checked = true;
            overrideOverdueDays.value = t.override_overdue_days;
            overrideOverdueDays.style.display = '';
        } else {
            overrideOverdueCb.checked = false;
            overrideOverdueDays.style.display = 'none';
        }
    }

    // Reset active tab to General when opening
    this.shadowRoot.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
    this.shadowRoot.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
    const firstTab = this.shadowRoot.querySelector('.tab-btn[data-tab="tab-general"]');
    const firstContent = this.shadowRoot.querySelector('#tab-general');
    if (firstTab) firstTab.classList.add('active');
    if (firstContent) firstContent.classList.add('active');

    this._renderModalSubtasks();
    this._renderImageGallery();
    this._loadTaskHistory(taskId);

    const picker = this.shadowRoot.getElementById('f-icon-picker');
    if (picker) picker.value = this._currentIcon; 
    
    modal.classList.add('open');
    setTimeout(() => this._updateTabScrollIndicators(), 10);
  }

  /**
   * Adds a new subtask to the local temporary state of the task editor.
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
   * Removes a subtask from the local temporary state.
   * @param {number} index - The index of the subtask to remove.
   */
  _removeSubtask(index) {
    this._subtasks.splice(index, 1);
    this._renderModalSubtasks();
  }

  /**
   * Toggles the 'done' status of a subtask in the editor.
   * @param {number} index - The index of the subtask.
   */
  _toggleSubtaskStatus(index) {
    this._subtasks[index].done = !this._subtasks[index].done;
    this._renderModalSubtasks();
  }

  /**
   * Renders the list of subtasks in the task editor modal.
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
   * Fetches and renders the history timeline for the task editor modal.
   * @param {string|null} taskId - The ID of the task.
   */
  _loadTaskHistory(taskId) {
    const container = this.shadowRoot.getElementById('f-history-container');
    if (!container) return;
    
    if (!taskId) {
        container.innerHTML = `<div style="text-align: center; color: var(--secondary-text-color); padding: 16px;">${this.localize ? (this.localize('no_history') || 'Keine Historie vorhanden') : 'Keine Historie vorhanden'}</div>`;
        return;
    }
    
    // Set loading indicator
    container.innerHTML = `
        <div style="display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 24px; color: var(--secondary-text-color);">
            <ha-circular-progress active size="medium"></ha-circular-progress>
            <div style="margin-top: 8px; font-size: 14px;">Lade Historie...</div>
        </div>
    `;
    
    this._hass.callWS({
        type: 'task_organizer/get_task_audit_log',
        task_id: taskId
    }).then(response => {
        this._renderAuditLog(container, response.history || []);
    }).catch(err => {
        console.error("Error loading task history:", err);
        container.innerHTML = `<div style="text-align: center; color: var(--error-color); padding: 16px;">Fehler beim Laden der Historie</div>`;
    });
  }

  _renderAuditLog(container, taskHistory) {
    if (taskHistory.length === 0) {
        container.innerHTML = `<div style="text-align: center; color: var(--secondary-text-color); padding: 16px;">${this.localize ? (this.localize('no_history') || 'Noch keine Historie für diese Aufgabe') : 'Noch keine Historie für diese Aufgabe'}</div>`;
        return;
    }
    
    let html = '<div class="history-timeline">';
    taskHistory.forEach(entry => {
        const dateStr = entry.timestamp ? new Date(entry.timestamp).toLocaleString() : 'Unbekannt';
        const userName = entry.user_id && this.users ? (this.users[entry.user_id] || entry.user_id) : 'Unbekannt';
        
        let title = '';
        let detailsHtml = '';
        let icon = '';
        let color = '';
        
        if (entry.action === 'created') {
            title = 'Aufgabe erstellt';
            icon = 'mdi:plus-circle';
            color = 'var(--info-color, #2196f3)';
        } else if (entry.action === 'edited') {
            title = 'Aufgabe bearbeitet';
            icon = 'mdi:text-box-edit-outline';
            color = 'var(--primary-color, #03a9f4)';
            
            const keyMap = {
                'name': 'Name', 'description': 'Beschreibung', 'area': 'Bereich',
                'interval': 'Intervall', 'assignees': 'Bearbeiter', 'complexity': 'Punkte',
                'category': 'Kategorie', 'icon': 'Icon', 'subtasks': 'Unteraufgaben',
                'images': 'Bilder', 'due_date': 'Fälligkeitsdatum', 'paused_until': 'Pausiert bis',
                'override_overdue_days': 'Überfälligkeit (Tage)'
            };
            
            const changes = entry.details?.changes;
            if (changes && Object.keys(changes).length > 0) {
                detailsHtml = '<div style="margin-top: 8px; font-size: 12px; background: rgba(0,0,0,0.1); padding: 6px; border-radius: 4px;">';
                for (const [key, diff] of Object.entries(changes)) {
                    const translatedKey = keyMap[key] || key;
                    if (key === 'subtasks') {
                        const oldSubtasks = diff.old || [];
                        const newSubtasks = diff.new || [];
                        let completedSubtasks = [];
                        let addedSubtasks = [];
                        
                        newSubtasks.forEach(st => {
                            const oldSt = oldSubtasks.find(o => o.title === st.title);
                            if (oldSt) {
                                if (st.done && !oldSt.done) {
                                    completedSubtasks.push(st.title);
                                }
                            } else {
                                addedSubtasks.push(st.title);
                            }
                        });
                        
                        if (completedSubtasks.length > 0 || addedSubtasks.length > 0) {
                            if (completedSubtasks.length > 0) {
                                completedSubtasks.forEach(stTitle => {
                                    detailsHtml += `<div style="margin-bottom: 2px; color: var(--success-color, #4caf50);">• <b>Unteraufgabe:</b> <s>${stTitle}</s> abgeschlossen <ha-icon icon="mdi:check-circle" style="--mdc-icon-size: 12px; margin-left: 2px;"></ha-icon></div>`;
                                });
                                // If ONLY subtasks were completed, change the main timeline event to reflect this
                                if (Object.keys(changes).length === 1 && addedSubtasks.length === 0) {
                                    title = userName !== 'Unbekannt' ? `${userName} hat Unteraufgaben abgeschlossen` : 'Unteraufgaben abgeschlossen';
                                    icon = 'mdi:check-circle-outline';
                                    color = 'var(--success-color, #4caf50)';
                                }
                            }
                            if (addedSubtasks.length > 0) {
                                addedSubtasks.forEach(stTitle => {
                                    detailsHtml += `<div style="margin-bottom: 2px;">• <b>Unteraufgabe:</b> ${stTitle} hinzugefügt</div>`;
                                });
                            }
                        } else {
                            detailsHtml += `<div style="margin-bottom: 2px;">• <b>${translatedKey}</b> geändert</div>`;
                        }
                    } else if (key === 'images' || key === 'assignees') {
                        detailsHtml += `<div style="margin-bottom: 2px;">• <b>${translatedKey}</b> geändert</div>`;
                    } else {
                        const oldVal = diff.old !== null ? String(diff.old) : 'leer';
                        const newVal = diff.new !== null ? String(diff.new) : 'leer';
                        detailsHtml += `<div style="margin-bottom: 2px;">• <b>${translatedKey}</b>: <s>${oldVal}</s> → ${newVal}</div>`;
                    }
                }
                detailsHtml += '</div>';
            }
        } else if (entry.action === 'completed') {
            const usersWithPoints = entry.details?.users_with_points;
            
            if (usersWithPoints && Object.keys(usersWithPoints).length > 1) {
                title = 'Aufgabe gemeinsam abgeschlossen';
                let usersListHtml = '';
                for (const [uId, pts] of Object.entries(usersWithPoints)) {
                    const uName = this.users && this.users[uId] ? this.users[uId] : uId;
                    usersListHtml += `<div style="margin-bottom: 2px;">• <b>${uName}</b>: +${pts} Punkte</div>`;
                }
                detailsHtml = `<div style="margin-top: 8px; font-size: 12px; background: rgba(0,0,0,0.1); padding: 6px; border-radius: 4px;">${usersListHtml}</div>`;
            } else {
                title = userName !== 'Unbekannt' ? `${userName} hat die Aufgabe abgeschlossen` : 'Aufgabe abgeschlossen';
                if (entry.details?.points) {
                    detailsHtml = `<div class="timeline-points" style="color: var(--success-color, #4caf50)">+${entry.details.points} Punkte</div>`;
                }
            }
            icon = 'mdi:check-circle';
            color = 'var(--success-color, #4caf50)';
        } else {
            title = 'Aktion: ' + entry.action;
            icon = 'mdi:information';
            color = 'var(--secondary-text-color)';
        }
        
        html += `
            <div class="timeline-item">
                <div class="timeline-marker" style="background-color: ${color}; border-color: var(--card-background-color);">
                    <ha-icon icon="${icon}" style="--mdc-icon-size: 16px; color: white; display: flex; align-items: center; justify-content: center;"></ha-icon>
                </div>
                <div class="timeline-content">
                    <div class="timeline-date">${dateStr}${userName !== 'Unbekannt' ? ' • ' + userName : ''}</div>
                    <div class="timeline-title">${title}</div>
                    ${detailsHtml}
                </div>
            </div>
        `;
    });
    html += '</div>';
    container.innerHTML = html;
  }

  /**
   * Closes the task editor modal.
   */
  _closeModal() { 
      this.shadowRoot.getElementById('task-modal').classList.remove('open'); 
  }

  _renderImageGallery() {
      const gallery = this.shadowRoot.getElementById('f-images-gallery');
      const dropzoneText = this.shadowRoot.getElementById('f-image-dropzone-text');
      if (!gallery) return;
      if (!this._currentTaskImages || this._currentTaskImages.length === 0) {
          gallery.innerHTML = '';
          if (dropzoneText) dropzoneText.style.display = 'flex';
          return;
      }
      if (dropzoneText) dropzoneText.style.display = 'none';
      gallery.innerHTML = this._currentTaskImages.map((imgObj, index) => {
          const url = typeof imgObj === 'string' ? imgObj : imgObj.url;
          const name = typeof imgObj === 'string' ? url.split('/').pop() : (imgObj.name || url.split('/').pop());
          const isImage = /\.(jpeg|jpg|gif|png|webp|svg|bmp)$/i.test(url);
          
          if (isImage) {
              return `
                  <div class="image-preview" title="${name}">
                      <img src="${url}" onclick="event.stopPropagation(); window.open('${url}', '_blank')">
                      <button class="image-delete-btn" data-index="${index}" onclick="event.stopPropagation();"><ha-icon icon="mdi:close" style="--mdc-icon-size: 14px;"></ha-icon></button>
                  </div>
              `;
          } else {
              return `
                  <div class="image-preview file-preview" title="${name}" onclick="event.stopPropagation(); window.open('${url}', '_blank')">
                      <ha-icon icon="mdi:file-document-outline" style="--mdc-icon-size: 32px; color: var(--primary-color);"></ha-icon>
                      <span style="font-size: 10px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; width: 100%; text-align: center; margin-top: 4px;">${name}</span>
                      <button class="image-delete-btn" data-index="${index}" onclick="event.stopPropagation();"><ha-icon icon="mdi:close" style="--mdc-icon-size: 14px;"></ha-icon></button>
                  </div>
              `;
          }
      }).join('');
      
      gallery.querySelectorAll('.image-delete-btn').forEach(btn => {
          btn.addEventListener('click', (e) => {
              e.stopPropagation();
              const idx = e.currentTarget.dataset.index;
              this._currentTaskImages.splice(idx, 1);
              this._renderImageGallery();
          });
      });
  }

  async _handleImageSelection(e) {
      const targetInput = e.target;
      const files = Array.from(targetInput.files || []);
      if (!files.length) return;
      
      for (const file of files) {
          try {
              let blob = file;
              if (file.type.startsWith('image/')) {
                  blob = await this._resizeImage(file, 500);
              }
              const response = await this._uploadImage(blob, file.name);
              if (response && response.url) {
                  if (!this._currentTaskImages) this._currentTaskImages = [];
                  this._currentTaskImages.push({ url: response.url, name: response.name || file.name });
              }
          } catch (err) {
              console.error("TaskOrganizer: Image upload error", err);
              this._showToast("Fehler beim Hochladen: " + err.message);
          }
      }
      
      if (targetInput && targetInput.value !== undefined) {
          targetInput.value = ''; 
      }
      this._renderImageGallery();
  }

  _resizeImage(file, maxSize) {
      return new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = (e) => {
              const img = new Image();
              img.onload = () => {
                  let width = img.width;
                  let height = img.height;
                  if (width > maxSize || height > maxSize) {
                      if (width > height) {
                          height = Math.round((height * maxSize) / width);
                          width = maxSize;
                      } else {
                          width = Math.round((width * maxSize) / height);
                          height = maxSize;
                      }
                  }
                  const canvas = document.createElement('canvas');
                  canvas.width = width;
                  canvas.height = height;
                  const ctx = canvas.getContext('2d');
                  ctx.drawImage(img, 0, 0, width, height);
                  canvas.toBlob((blob) => {
                      resolve(blob);
                  }, 'image/jpeg', 0.85);
              };
              img.onerror = () => reject(new Error("Failed to load image for resizing"));
              img.src = e.target.result;
          };
          reader.onerror = () => reject(new Error("Failed to read file"));
          reader.readAsDataURL(file);
      });
  }

  async _uploadImage(blob, originalName) {
      const formData = new FormData();
      formData.append("image", blob, originalName || "upload.jpg");
      
      const response = await fetch("/api/task_organizer/upload", {
          method: "POST",
          headers: {
              authorization: `Bearer ${this._hass.auth.accessToken}`
          },
          body: formData
      });
      
      if (!response.ok) {
          throw new Error(`Upload failed with status ${response.status}`);
      }
      
      const data = await response.json();
      if (data.success && data.url) {
          return data;
      } else {
          throw new Error(data.message || "Unknown error from server");
      }
  }

  /**
   * Gathers data from the modal and saves the task to the backend.
   * @param {boolean} completeAfterSave - Whether to trigger the completion workflow immediately after saving.
   */
  _saveTask(completeAfterSave = false) {
    console.log("Saving task...");
    const name = this.shadowRoot.getElementById('f-name')?.value?.trim();
    if (!name) {
        this._showToast("Name ist erforderlich!");
        return;
    }

    let shouldComplete = completeAfterSave;
    if (!shouldComplete && this._subtasks.length > 0 && this._subtasks.every(st => st.done)) {
        if (confirm(this.localize('confirm_task_complete'))) {
            shouldComplete = true;
        }
    }

    const assignees = [];
    const isOnetime = this.shadowRoot.getElementById('btn-type-onetime')?.classList.contains('active') || false;
    this.shadowRoot.querySelectorAll('.assignee-cb').forEach(cb => {
        if (cb.checked) assignees.push(cb.value);
    });
    
    const setCustomDueDateCb = this.shadowRoot.getElementById('f-set-due-date-cb')?.checked || false;
    const customDueDateVal = this.shadowRoot.getElementById('f-custom-due-date')?.value;
    let customDueDate = null;
    if (setCustomDueDateCb) {
        if (customDueDateVal) customDueDate = customDueDateVal;
        else customDueDate = new Date().toISOString().split('T')[0];
    }

    const isPausedCb = this.shadowRoot.getElementById('f-pause-cb')?.checked || false;
    const pauseDateVal = this.shadowRoot.getElementById('f-pause-date')?.value;
    const pausedUntil = (isPausedCb && pauseDateVal) ? pauseDateVal : null;

    const isRestrictMonthsCb = this.shadowRoot.getElementById('f-restrict-months-cb')?.checked || false;
    let activeMonths = null;
    if (isRestrictMonthsCb) {
        activeMonths = [];
        this.shadowRoot.querySelectorAll('#f-months-band .month-pill.selected').forEach(p => {
            activeMonths.push(parseInt(p.dataset.month));
        });
        if (activeMonths.length === 0) activeMonths = null;
    }

    const isOverrideOverdueCb = this.shadowRoot.getElementById('f-override-overdue-cb')?.checked || false;
    const overrideOverdueDaysVal = this.shadowRoot.getElementById('f-override-overdue-days')?.value;
    const overrideOverdueDays = (isOverrideOverdueCb && overrideOverdueDaysVal) ? (parseInt(overrideOverdueDaysVal) || null) : null;

    const payload = {
      name: name, 
      description: this.shadowRoot.getElementById('f-description')?.value || "",
      area: this.shadowRoot.getElementById('f-area')?.value || "",
      interval: isOnetime ? 0 : parseInt(this.shadowRoot.getElementById('f-interval')?.value) || 7,
      complexity: Math.round((parseFloat(this.shadowRoot.getElementById('f-complexity')?.value) || 5) * 2) / 2, 
      icon: this.shadowRoot.getElementById('f-icon-picker')?.value || "mdi:broom",
      category: "Allgemein", 
      assignees: assignees,
      custom_due_date: customDueDate,
      paused_until: pausedUntil,
      active_months: activeMonths,
      override_overdue_days: overrideOverdueDays,
      subtasks: this._subtasks,
      images: this._currentTaskImages
    };
    
    const type = this._editingTaskId ? 'task_organizer/edit_task' : 'task_organizer/add_task';
    if (this._editingTaskId) payload.task_id = this._editingTaskId;
    
    this._hass.callWS({ type, ...payload })
      .then(() => { 
        this._showToast(this.localize('saved')); 
        this._closeModal(); 
        this._fetchData(); 
        if (shouldComplete) {
            const finalTaskId = this._editingTaskId || 
                               Object.values(this.tasks).find(t => t.name === payload.name)?.id;
            
            if (finalTaskId) {
                this._checkCompleteAction(finalTaskId);
            }
        }
      })
      .catch(err => {
        console.error("TaskOrganizer: Fehler beim Speichern", err);
        this._showToast("Fehler: " + (err.message || "Unbekannter Fehler"));
      });
  }

  /**
   * Returns the CSS styles for the card.
   * @returns {string} - The CSS style string.
   */
  _getStyles() {
      const height = this._config.card_height || '100%';
      const width = this._config.card_width || '100%';

      return `
        <style>
          :host { display: block; width: ${width}; margin: 0 auto; } 
          ha-card { width: 100%; height: ${height}; padding: 16px; display: flex; flex-direction: column; overflow-x: hidden; overflow-y: auto; position: relative; min-height: 100px; } 
          
          .header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 15px; } 
          .header span { font-size: 20px; font-weight: bold; color: var(--primary-text-color); } 
          .header-actions { display: flex; gap: 8px; align-items: center; }
          
          .icon-button { background: transparent; border: none; cursor: pointer; color: var(--primary-text-color); border-radius: 50%; display: flex; align-items: center; justify-content: center; width: 40px; height: 40px; transition: background-color 0.2s, transform 0.1s; }
          .icon-button:hover { background-color: var(--secondary-background-color); }
          
          .add-button { background: var(--primary-color, #2196F3) !important; color: white !important; box-shadow: 0 2px 4px rgba(0,0,0,0.2); }
          .add-button:hover { background: var(--dark-primary-color, #1976D2) !important; transform: scale(1.05); }
          
          .search-container { display: none; margin-bottom: 15px; position: relative; }
          .search-container.visible { display: flex; align-items: center; gap: 8px; }
          .clear-search { color: var(--secondary-text-color); transition: color 0.2s; }
          .clear-search:hover { color: var(--primary-text-color); }
          
          #task-list-wrapper { display: flex; flex-direction: column; flex-grow: 1; width: 100%; }
          .task-list { display: flex; flex-direction: column; gap: 10px; width: 100%; } 
          
          .task-item { display: flex; align-items: center; justify-content: space-between; padding: 12px; border-radius: 8px; border-left: 6px solid var(--status-color); border: 1px solid var(--divider-color); background-color: color-mix(in srgb, var(--status-color), transparent var(--status-transparency, 92%)); transition: transform 0.2s; min-height: 75px; box-sizing: border-box; } 
          .task-item:hover { background-color: color-mix(in srgb, var(--status-color), transparent var(--status-transparency-hover, 85%)); transform: translateX(2px); box-shadow: -2px 4px 8px rgba(0,0,0,0.1); } 
          .task-info { display: flex; align-items: center; gap: 12px; flex: 1; min-width: 0; color: var(--primary-text-color); } 
          .task-text { flex: 1; min-width: 0; word-break: break-word; text-align: left; } 
          .task-title { font-weight: bold; margin: 0; font-size: 15px; display: flex; align-items: center; gap: 4px; cursor: help; overflow: hidden; } 
          .task-title span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
          .task-meta { font-size: 12px; color: var(--secondary-text-color); margin-top: 2px; } 
          
          .assignees-icons { display: flex; margin-top: 6px; gap: 4px; } 
          .mini-avatar { width: 22px; height: 22px; border-radius: 50%; background: var(--secondary-text-color); color: white; display: flex; align-items: center; justify-content: center; font-size: 11px; font-weight: bold; text-transform: uppercase; box-shadow: 0 1px 3px rgba(0,0,0,0.2); cursor: help; } 
          
          .actions { display: flex; gap: 4px; flex-shrink: 0; } 
          .action-btn { background: transparent; border: none; padding: 8px; border-radius: 50%; cursor: pointer; color: var(--secondary-text-color); transition: background-color 0.2s, color 0.2s; display: flex; align-items: center; justify-content: center; width: 40px; height: 40px; }
          .action-btn:hover { background-color: var(--secondary-background-color); color: var(--primary-text-color); }
          .btn-complete { color: var(--success-color, #4CAF50); } 
          .btn-approve { color: var(--success-color, #4CAF50); }
          .btn-reject { color: var(--error-color, #F44336); }
          .btn-edit { color: var(--info-color, #2196F3); } 
          .btn-delete { color: var(--error-color, #F44336); } 
          .task-item-approval {
            border: 1px solid var(--divider-color) !important;
            border-left: 1px solid var(--divider-color) !important;
            background-color: color-mix(in srgb, var(--status-color, var(--info-color, #2196f3)), transparent var(--status-transparency, 92%)) !important;
          }
          .task-item-approval:hover {
            background-color: color-mix(in srgb, var(--status-color, var(--info-color, #2196f3)), transparent var(--status-transparency-hover, 85%)) !important;
          }
          .approval-badge {
            background: color-mix(in srgb, var(--info-color, #2196f3), transparent 82%);
            color: var(--info-color, #1976d2);
            font-size: 11px;
            font-weight: 600;
            padding: 2px 8px;
            border-radius: 12px;
            margin-right: 6px;
            display: inline-flex;
            align-items: center;
            gap: 4px;
            vertical-align: middle;
          } 
          
          .pagination { display: flex; justify-content: space-between; align-items: center; margin-top: 15px; }
          
          .modal { display: none; position: fixed; top: 0; left: 0; right: 0; bottom: 0; background: rgba(0,0,0,0.5); backdrop-filter: blur(2px); -webkit-backdrop-filter: blur(2px); z-index: 5000; justify-content: center; align-items: flex-start; padding-top: 120px; padding-bottom: 24px; box-sizing: border-box; overflow-y: auto; } 
          .modal.open { display: flex; } 
          .modal-content { background: var(--card-background-color); color: var(--primary-text-color); padding: 24px; border-radius: var(--ha-dialog-border-radius, 28px); width: fit-content; max-width: calc(100% - 32px); max-height: calc(100vh - 150px); overflow-y: auto; box-shadow: 0px 4px 16px rgba(0,0,0,0.5); margin: 0 16px; box-sizing: border-box; } 
          @media (max-width: 768px), (max-height: 768px) {
            .modal { padding-top: 16px; padding-bottom: 16px; }
            .modal-content { max-height: calc(100vh - 32px); }
          }
          @media (max-width: 768px) {
            .modal-content { padding: 16px; width: calc(100% - 32px); max-width: calc(100% - 32px); margin: 0 16px; border-radius: var(--ha-dialog-border-radius, 28px); }
          } 
          
          .form-label { font-size: 14px; font-weight: 500; color: var(--primary-text-color); margin-bottom: 4px; display: block; } 
          .task-type-selector { position: relative; display: grid; grid-template-columns: 1fr 1fr; background: var(--secondary-background-color); border-radius: 12px; border: 1px solid var(--divider-color); overflow: hidden; align-self: center; }
          .type-slider { position: absolute; top: 0; bottom: 0; left: 0; width: 50%; background: var(--primary-color); transition: transform 0.3s ease; z-index: 0; }
          .type-btn { display: flex; align-items: center; justify-content: center; gap: 4px; padding: 4px 8px; background: transparent; border: none; cursor: pointer; color: var(--secondary-text-color); font-size: 11px; font-weight: 500; transition: color 0.3s; z-index: 1; white-space: nowrap; }
          .type-btn ha-icon { --mdc-icon-size: 16px; }
          .type-btn.active { color: var(--text-primary-color, white); }
          .task-type-selector[data-active="onetime"] .type-slider { transform: translateX(100%); }
          .form-row { display: flex; gap: 16px; width: 100%; box-sizing: border-box; }
          .form-col { flex: 1; min-width: 0; width: 100%; }
          .template-suggestions { display: flex; flex-direction: column; gap: 4px; margin-top: 8px; }
          .suggestion-item { background: transparent; border: none; color: var(--primary-color); cursor: pointer; text-align: left; padding: 4px 0; font-size: 14px; }
          .suggestion-item:hover { text-decoration: underline; }

          .collapsible-header { display: flex; justify-content: space-between; align-items: center; padding: 12px 0; cursor: pointer; border-top: 1px solid var(--divider-color); margin-top: 8px; color: var(--primary-text-color); font-weight: 500; }
          .collapsible-content { display: none; flex-direction: column; gap: 16px; padding: 8px 0 16px 0; }
          .subtask-input-row { display: flex; gap: 8px; align-items: center; margin-bottom: 8px; }
          .subtask-list { display: flex; flex-direction: column; gap: 6px; }
          
          .tabs-container { position: relative; display: flex; align-items: center; margin-bottom: 16px; border-bottom: 1px solid var(--divider-color); }
          .tabs { display: flex; overflow-x: auto; scrollbar-width: none; -ms-overflow-style: none; gap: 8px; flex: 1; scroll-behavior: smooth; }
          .tabs::-webkit-scrollbar { display: none; }
          .tab-btn { display: flex; align-items: center; justify-content: center; gap: 4px; flex: 0 0 auto; min-width: max-content; padding: 12px 6px; background: transparent; border: none; border-bottom: 2px solid transparent; cursor: pointer; color: var(--secondary-text-color); font-size: 11px; font-weight: 500; transition: color 0.2s, border-color 0.2s; --mdc-icon-size: 16px; }
          .scroll-indicator { background: transparent; border: none; cursor: pointer; color: var(--secondary-text-color); font-weight: bold; font-size: 16px; padding: 0 4px; z-index: 2; user-select: none; }
          .scroll-indicator:hover { color: var(--primary-color); }
          .tab-btn span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
          .tab-btn:hover { color: var(--primary-text-color); }
          .tab-btn.active { color: var(--primary-color); border-bottom-color: var(--primary-color); }
          .tab-content { display: none; flex-direction: column; gap: 16px; }
          .tab-content.active { display: flex; }
          .assignees-container { display: flex; flex-direction: column; gap: 8px; padding-top: 8px; max-height: 200px; overflow-y: auto; }
          .image-dropzone { border: 2px dashed var(--divider-color); border-radius: 8px; padding: 24px; text-align: center; cursor: pointer; color: var(--secondary-text-color); transition: all 0.3s; margin-top: 8px; display: flex; flex-direction: column; align-items: center; gap: 8px; }
          .image-dropzone:hover, .image-dropzone.dragover { border-color: var(--primary-color); color: var(--primary-color); background: rgba(var(--rgb-primary-color), 0.05); }
          .image-dropzone ha-icon { --mdc-icon-size: 32px; }
          .image-gallery { display: flex; flex-wrap: wrap; gap: 8px; justify-content: flex-start; width: 100%; }
          .image-preview { position: relative; width: 60px; height: 60px; }
          .image-preview.file-preview { display: flex; flex-direction: column; align-items: center; justify-content: center; background: rgba(128,128,128,0.1); border-radius: 4px; border: 1px solid var(--divider-color); cursor: pointer; padding: 4px; box-sizing: border-box; }
          .image-preview img { width: 100%; height: 100%; object-fit: cover; cursor: pointer; border-radius: 4px; border: 1px solid var(--divider-color); }
          .image-delete-btn { position: absolute; top: -6px; right: -6px; background: #f44336; color: white; border: none; border-radius: 50%; width: 18px; height: 18px; display: flex; align-items: center; justify-content: center; cursor: pointer; font-size: 12px; line-height: 1; padding: 0; transition: background 0.3s; z-index: 2; box-shadow: 0 1px 3px rgba(0,0,0,0.3); }
          .image-delete-btn:hover { background: #d32f2f; }
          .history-timeline { position: relative; padding-left: 36px; margin-top: 10px; display: flex; flex-direction: column; gap: 16px; }
          .history-timeline::before { content: ''; position: absolute; left: 11px; top: 0; bottom: 0; width: 2px; background-color: var(--divider-color); }
          .timeline-item { position: relative; display: flex; flex-direction: column; }
          .timeline-marker { position: absolute; left: -36px; top: 0px; width: 24px; height: 24px; border-radius: 50%; border: 2px solid var(--card-background-color); box-sizing: border-box; z-index: 1; display: flex; align-items: center; justify-content: center; }
          .timeline-marker ha-icon { --mdc-icon-size: 16px; }
          .timeline-content { background: rgba(128,128,128,0.05); padding: 8px 12px; border-radius: 6px; border: 1px solid var(--divider-color); }
          .timeline-date { font-size: 12px; color: var(--secondary-text-color); margin-bottom: 4px; }
          .timeline-title { font-size: 14px; font-weight: 500; color: var(--primary-text-color); }
          .timeline-points { font-size: 12px; color: var(--primary-color); font-weight: bold; margin-top: 4px; }
          .task-images-preview { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 8px; }
          .task-images-preview img { width: 40px; height: 40px; border-radius: 4px; object-fit: cover; border: 1px solid var(--divider-color); cursor: pointer; }
        </style>
      `;
  }

  /**
   * Builds the basic HTML skeleton of the card.
   */
  _buildSkeleton() {
    const isKid = this._isKid();
    const displayTitle = this._config.title || this.localize('title');
    const showSearch = this._config.show_search !== false; 
    const showAdd = !isKid && (this._config.show_add !== false); 
    const showEdit = !isKid && (this._config.show_edit !== false); 

    let html = this._getStyles();
    html += `
      <ha-card>
        <div class="header">
            <span>${displayTitle}</span>
            <div class="header-actions">
                ${showSearch ? `<button class="icon-button" id="btn-search-toggle" title="${this.localize('search_btn')}"><ha-icon icon="mdi:magnify"></ha-icon></button>` : ''}
                ${showAdd ? `<button class="icon-button add-button" id="btn-add-task" title="${this.localize('add_task_btn')}"><ha-icon icon="mdi:plus"></ha-icon></button>` : ''}
            </div>
        </div>
        
        <div class="search-container" id="search-container">
            <ha-input class="search-input" id="search-field" placeholder="${this.localize('search_placeholder')}" style="width: 100%;">
                <ha-icon icon="mdi:magnify" slot="prefix"></ha-icon>
                <ha-icon-button slot="suffix" class="clear-search" id="btn-search-clear" title="${this.localize('clear_btn')}">
                    <ha-icon icon="mdi:close"></ha-icon>
                </ha-icon-button>
            </ha-input>
        </div>

        <div id="task-list-wrapper"></div>

        <div id="approval-modal" class="modal">
          <div class="modal-content" style="max-width: 400px; text-align: center;">
            <h3 style="margin-top: 0; margin-bottom: 12px;">${this.localize('who_is_approving')}</h3>
            <div id="approval-adults-list" style="display: flex; flex-direction: column; gap: 8px; margin-bottom: 16px;"></div>
            <ha-button id="btn-close-approval-modal">${this.localize('cancel')}</ha-button>
          </div>
        </div>

        <task-organizer-choice-modal id="modal-choice"></task-organizer-choice-modal>
        <task-organizer-subtask-modal id="modal-subtask"></task-organizer-subtask-modal>
        <task-organizer-task-modal id="modal-task"></task-organizer-task-modal>
        <task-organizer-celebration-modal id="modal-celebration"></task-organizer-celebration-modal>
      </ha-card>
    `;
    
    this.shadowRoot.innerHTML = html;

    const searchField = this.shadowRoot.getElementById('search-field');
    if (searchField) {
        searchField.addEventListener('input', (e) => {
            this._searchTerm = e.target.value;
            this.currentPage = 1; 
            this._renderTaskList();
        });
    }

    const nameField = this.shadowRoot.getElementById('f-name');
    if (nameField) {
        nameField.addEventListener('input', (e) => this._handleTemplateSuggestions(e));
    }
    
    const iconPicker = this.shadowRoot.getElementById('f-icon-picker');
    if (iconPicker) iconPicker.hass = this._hass; 
    
    const areaPicker = this.shadowRoot.getElementById('f-area');
    if (areaPicker) areaPicker.hass = this._hass;
    
    const pauseCb = this.shadowRoot.getElementById('f-pause-cb');
    const pauseDate = this.shadowRoot.getElementById('f-pause-date');
    if (pauseCb && pauseDate) {
        pauseCb.addEventListener('change', (e) => {
            pauseDate.style.display = e.target.checked ? '' : 'none';
            if (e.target.checked && !pauseDate.value) {
                const tomorrow = new Date();
                tomorrow.setDate(tomorrow.getDate() + 1);
                pauseDate.value = tomorrow.toISOString().split('T')[0];
            }
        });
    }

    const restrictMonthsCb = this.shadowRoot.getElementById('f-restrict-months-cb');
    const monthsBand = this.shadowRoot.getElementById('f-months-band');
    if (restrictMonthsCb && monthsBand) {
        restrictMonthsCb.addEventListener('change', (e) => {
            monthsBand.style.display = e.target.checked ? 'flex' : 'none';
            if (!e.target.checked) {
                monthsBand.querySelectorAll('.month-pill').forEach(p => {
                    p.style.background = 'var(--secondary-background-color, #e0e0e0)';
                    p.style.color = 'var(--primary-text-color)';
                    p.classList.remove('selected');
                });
            }
        });
        monthsBand.querySelectorAll('.month-pill').forEach(pill => {
            pill.addEventListener('click', (e) => {
                const p = e.target;
                p.classList.toggle('selected');
                if (p.classList.contains('selected')) {
                    p.style.background = 'var(--primary-color)';
                    p.style.color = 'var(--text-primary-color)';
                } else {
                    p.style.background = 'var(--secondary-background-color, #e0e0e0)';
                    p.style.color = 'var(--primary-text-color)';
                }
            });
        });
    }

    const setDueDateCb = this.shadowRoot.getElementById('f-set-due-date-cb');
    const customDueDateInput = this.shadowRoot.getElementById('f-custom-due-date');
    if (setDueDateCb && customDueDateInput) {
        setDueDateCb.addEventListener('change', (e) => {
            customDueDateInput.style.display = e.target.checked ? '' : 'none';
            if (e.target.checked && !customDueDateInput.value) {
                const today = new Date();
                customDueDateInput.value = today.toISOString().split('T')[0];
            }
        });
    }

    const overrideOverdueCb = this.shadowRoot.getElementById('f-override-overdue-cb');
    const overrideOverdueDays = this.shadowRoot.getElementById('f-override-overdue-days');
    if (overrideOverdueCb && overrideOverdueDays) {
        overrideOverdueCb.addEventListener('change', (e) => {
            overrideOverdueDays.style.display = e.target.checked ? '' : 'none';
            if (!e.target.checked) {
                overrideOverdueDays.value = "";
            }
        });
    }

    // Tab switching logic
    this.shadowRoot.querySelectorAll('.tab-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            this.shadowRoot.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
            this.shadowRoot.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
            const currentBtn = e.currentTarget;
            const tabId = currentBtn.getAttribute('data-tab');
            currentBtn.classList.add('active');
            this.shadowRoot.getElementById(tabId).classList.add('active');
        });
    });

    const tabsScroll = this.shadowRoot.getElementById('tabs-scroll');
    if (tabsScroll) {
        tabsScroll.addEventListener('scroll', () => this._updateTabScrollIndicators());
        window.addEventListener('resize', () => this._updateTabScrollIndicators());
    }

    // Image upload logic
    const dropzone = this.shadowRoot.getElementById('f-image-dropzone');
    const fileInput = this.shadowRoot.getElementById('f-images-upload');
    if (dropzone && fileInput) {
        dropzone.addEventListener('click', (e) => {
            if (e.target !== fileInput) {
                fileInput.click();
            }
        });
        fileInput.addEventListener('change', (e) => this._handleImageSelection(e));
        
        dropzone.addEventListener('dragover', (e) => {
            e.preventDefault();
            dropzone.classList.add('dragover');
        });
        dropzone.addEventListener('dragleave', (e) => {
            e.preventDefault();
            dropzone.classList.remove('dragover');
        });
        dropzone.addEventListener('drop', (e) => {
            e.preventDefault();
            dropzone.classList.remove('dragover');
            if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                this._handleImageSelection({ target: { files: e.dataTransfer.files } });
            }
        });
    }
  }

  /**
   * Updates the UI state when switching between recurring and one-time tasks.
   * @param {boolean} isOnetime - Whether the task is one-time.
   */
  _updateTaskTypeUI(isOnetime) {
    const intervalField = this.shadowRoot.getElementById('f-interval');
    const btnOnetime = this.shadowRoot.getElementById('btn-type-onetime');
    const btnRecurring = this.shadowRoot.getElementById('btn-type-recurring');
    const selector = this.shadowRoot.querySelector('.task-type-selector');

    if (isOnetime) {
        intervalField.disabled = true;
        intervalField.value = 0;
        btnOnetime.classList.add('active');
        btnRecurring.classList.remove('active');
        if (selector) selector.setAttribute('data-active', 'onetime');
    } else {
        intervalField.disabled = false;
        if (intervalField.value == 0) intervalField.value = 7;
        btnOnetime.classList.remove('active');
        btnRecurring.classList.add('active');
        if (selector) selector.setAttribute('data-active', 'recurring');
    }
  }

  /**
   * Searches for templates matching the current input name and displays suggestions.
   * @param {Event} e - The input event.
   */
  _handleTemplateSuggestions(e) {
    const input = e.target.value.toLowerCase();
    const suggestionsContainer = this.shadowRoot.getElementById('template-suggestions');
    suggestionsContainer.innerHTML = '';

    if (this._editingTaskId || input.length < 3) {
        return;
    }

    const matchingTemplates = Object.values(this.templates).filter(t => 
        t.name.toLowerCase().includes(input)
    );

    if (matchingTemplates.length > 0) {
        matchingTemplates.slice(0, 5).forEach(template => {
            const suggestionEl = document.createElement('button');
            suggestionEl.className = 'suggestion-item';
            suggestionEl.dataset.id = template.id;
            suggestionEl.textContent = this.localize('recreate_task_prompt', { taskName: template.name });
            suggestionsContainer.appendChild(suggestionEl);
        });
    }
  }

  /**
   * Populates the task editor with data from a template.
   * @param {string} templateId - The ID of the template to apply.
   */
  _applyTemplate(templateId) {
    if (templateId && this.templates[templateId]) {
        const t = this.templates[templateId];
        this.shadowRoot.getElementById('f-name').value = t.name;
        this.shadowRoot.getElementById('f-description').value = t.description || '';
        this.shadowRoot.getElementById('f-area').value = t.area || '';
        this.shadowRoot.getElementById('f-complexity').value = t.complexity || 5;
        this.shadowRoot.getElementById('f-icon-picker').value = t.icon || 'mdi:broom';
        this.shadowRoot.getElementById('template-suggestions').innerHTML = '';
        
        this._subtasks = t.subtasks ? JSON.parse(JSON.stringify(t.subtasks)) : [];
        this._renderModalSubtasks();

        const isOnetimeSelected = this.shadowRoot.getElementById('btn-type-onetime').classList.contains('active');
        if (isOnetimeSelected) {
            this.shadowRoot.getElementById('f-interval').value = 0;
        } else {
            this.shadowRoot.getElementById('f-interval').value = t.interval > 0 ? t.interval : 7;
        }

        this.shadowRoot.querySelectorAll('.assignee-cb').forEach(cb => {
            cb.checked = t.assignees && t.assignees.includes(cb.value);
        });
    }
  }

  /**
   * Updates the visibility of the search bar based on internal state.
   */
  _updateSearchVisibility() {
      const container = this.shadowRoot.getElementById('search-container');
      const searchField = this.shadowRoot.getElementById('search-field');
      if (!container) return;
      
      if (this._searchVisible) {
          container.classList.add('visible');
          if (searchField) setTimeout(() => searchField.focus(), 50); 
      } else {
          container.classList.remove('visible');
      }
  }

  /**
   * Main render function that ensures the skeleton is built and the list is updated.
   */
  _render() {
    if (!this._config || !this._hass) return;

    if (!this._skeletonBuilt) {
        this._buildSkeleton();
        this._skeletonBuilt = true;
    }

    this._updateSearchVisibility();
    this._renderTaskList();
  }

  /**
   * Filters, sorts, and renders the list of tasks.
   */
  _renderTaskList() {
    const wrapper = this.shadowRoot.getElementById('task-list-wrapper');
    if (!wrapper) return;

    let filters = [];
    if (Array.isArray(this._config.filter_by)) {
        filters = this._config.filter_by;
    } else if (typeof this._config.filter_by === 'string' && this._config.filter_by !== 'none') {
        filters = this._config.filter_by.split(',').map(s => s.trim()).filter(s => s.length > 0);
    }
    const sortBy = this._config.sort_by || 'due_date';
    const sortOrder = this._config.sort_order || 'default';
    const itemsPerPage = this._config.items_per_page;

    const nowForSort = new Date(); 
    nowForSort.setHours(0,0,0,0);
    const currentUserId = this._hass.user.id;
    const isKid = this._isKid();
    const showDelete = !isKid && (this._config.show_delete !== false);
    const showEdit = !isKid && (this._config.show_edit !== false);

    const addBtn = this.shadowRoot.getElementById('btn-add-task');
    if (addBtn) {
        addBtn.style.display = (isKid || this._config.show_add === false) ? 'none' : '';
    }

    const hasNegatedApprovalFilter = filters.some(f => f.startsWith('!') && this._isApprovalFilter(f.substring(1)));
    const hasPositiveApprovalFilter = filters.some(f => !f.startsWith('!') && this._isApprovalFilter(f));

    // Pending approval tasks:
    // If negated (!approvements), do not show approvals.
    // If positive (approvements), show only approvals (subject to other filters like room/search).
    // Otherwise, show approvals pinned at top.
    let pendingApprovalTasks = [];
    if (!hasNegatedApprovalFilter) {
      pendingApprovalTasks = Object.values(this.tasks).filter(task => {
        if (!task.pending_approval) return false;

        if (hasPositiveApprovalFilter) {
          for (const f of filters) {
            let negate = f.startsWith('!');
            let filterName = negate ? f.substring(1) : f;
            if (this._isApprovalFilter(filterName)) continue;

            let match = false;
            if (filterName === 'current_user') match = task.assignees && task.assignees.includes(currentUserId);
            else if (filterName === 'assigned') match = task.assignees && task.assignees.length > 0;
            else if (filterName.startsWith('room:')) {
              const targetArea = this._normalize(filterName.substring(5));
              match = (this._normalize(task.area) === targetArea);
            } else {
              match = true;
            }
            if (negate) match = !match;
            if (!match) return false;
          }
        }

        if (this._searchTerm) {
          const term = this._searchTerm.toLowerCase();
          const nameMatch = task.name?.toLowerCase().includes(term);
          const descMatch = task.description?.toLowerCase().includes(term);
          if (!nameMatch && !descMatch) return false;
        }

        return true;
      });
    }

    let taskArray = [];
    if (!hasPositiveApprovalFilter) {
      taskArray = Object.values(this.tasks).filter(task => {
        if (task.pending_approval) return false;
        const d = new Date(task.due_date); 
        d.setHours(0,0,0,0);
        
        const diff = Math.round((d - nowForSort) / (1000 * 60 * 60 * 24));
        let isPaused = task.paused_until && new Date(task.paused_until) > nowForSort;
        if (task.active_months && task.active_months.length > 0) {
            const currentMonth = nowForSort.getMonth() + 1;
            if (!task.active_months.includes(currentMonth)) {
                isPaused = true;
            }
        }
        const overdueThreshold = (task.override_overdue_days !== null && task.override_overdue_days !== undefined)
            ? task.override_overdue_days : this.settings.overdue_days;
        const overdueDiff = -overdueThreshold;

        const isCurrentUser = task.assignees && task.assignees.includes(currentUserId);
        const isAssigned = task.assignees && task.assignees.length > 0;
        const isDone = !isPaused && diff > 0;
        const isDue = !isPaused && diff <= 0 && diff > overdueDiff;
        const isOverdue = !isPaused && diff <= overdueDiff;
        const isPausedFilter = isPaused;
        const isOnetime = task.interval === 0;

        let keep = true;
        for (const f of filters) {
            let negate = f.startsWith('!');
            let filterName = negate ? f.substring(1) : f;
            if (this._isApprovalFilter(filterName)) continue;
            let match = false;

            if (filterName === 'current_user') match = isCurrentUser;
            else if (filterName === 'assigned') match = isAssigned;
            else if (filterName === 'done') match = isDone;
            else if (filterName === 'due') match = isDue;
            else if (filterName === 'overdue') match = isOverdue;
            else if (filterName === 'paused') match = isPausedFilter;
            else if (filterName === 'onetime') match = isOnetime;
            else if (filterName.startsWith('room:')) {
                // Normalize both target area from filter and task area for reliable matching
                const targetArea = this._normalize(filterName.substring(5));
                match = (this._normalize(task.area) === targetArea);
            } else match = true; // unknown filter, ignore

            if (negate) match = !match;

            if (!match) {
                keep = false;
                break;
            }
        }
        if (!keep) return false;

        if (this._searchTerm) {
            const term = this._searchTerm.toLowerCase();
            const nameMatch = task.name?.toLowerCase().includes(term);
            const descMatch = task.description?.toLowerCase().includes(term);
            if (!nameMatch && !descMatch) return false;
        }
        
        return true; 
      });
    }
    
    taskArray.sort((a, b) => {
      let aPaused = a.paused_until && new Date(a.paused_until) > nowForSort;
      if (!aPaused && a.active_months && a.active_months.length > 0) {
          aPaused = !a.active_months.includes(nowForSort.getMonth() + 1);
      }
      let bPaused = b.paused_until && new Date(b.paused_until) > nowForSort;
      if (!bPaused && b.active_months && b.active_months.length > 0) {
          bPaused = !b.active_months.includes(nowForSort.getMonth() + 1);
      }

      const isAPaused = !!aPaused;
      const isBPaused = !!bPaused;
      if (isAPaused !== isBPaused) {
          return isAPaused ? 1 : -1;
      }

      let cmp = 0;
      if (sortBy === 'points') cmp = a.complexity - b.complexity;
      else if (sortBy === 'assignee') {
          const aName = (a.assignees && a.assignees.length > 0) ? (this.users[a.assignees[0]] || 'z') : 'z';
          const bName = (b.assignees && b.assignees.length > 0) ? (this.users[b.assignees[0]] || 'z') : 'z';
          cmp = aName.localeCompare(bName);
      } 
      else if (sortBy === 'alphabet') cmp = a.name.localeCompare(b.name);
      else { 
          cmp = new Date(a.due_date) - new Date(b.due_date);
      }

      if (sortOrder === 'desc') return -cmp;
      if (sortOrder === 'asc') return cmp;
      return cmp;
    });

    let paginatedTasks = taskArray;
    let paginatedApprovals = pendingApprovalTasks;
    let totalPages = 1;

    if (hasPositiveApprovalFilter) {
      if (itemsPerPage && itemsPerPage > 0) {
        totalPages = Math.max(1, Math.ceil(pendingApprovalTasks.length / itemsPerPage));
        if (this.currentPage > totalPages) this.currentPage = Math.max(1, totalPages);
        
        const startIndex = (this.currentPage - 1) * itemsPerPage;
        paginatedApprovals = pendingApprovalTasks.slice(startIndex, startIndex + itemsPerPage);
      }
    } else {
      if (itemsPerPage && itemsPerPage > 0) {
        totalPages = Math.max(1, Math.ceil(taskArray.length / itemsPerPage));
        if (this.currentPage > totalPages) this.currentPage = Math.max(1, totalPages);
        
        const startIndex = (this.currentPage - 1) * itemsPerPage;
        paginatedTasks = taskArray.slice(startIndex, startIndex + itemsPerPage);
      }
    }

    let html = `<div class="task-list">`;

    if (paginatedApprovals.length > 0) {
      paginatedApprovals.forEach(task => {
        html += this._renderApprovalTaskItem(task);
      });
    }

    paginatedTasks.forEach(task => {
      const d = new Date(task.due_date); 
      d.setHours(0,0,0,0);
      const now = new Date(); 
      now.setHours(0,0,0,0);
      
      const diff = Math.round((d - now) / (1000 * 60 * 60 * 24));
      let isPaused = task.paused_until && new Date(task.paused_until) > nowForSort;
      if (task.active_months && task.active_months.length > 0) {
          const currentMonth = nowForSort.getMonth() + 1;
          if (!task.active_months.includes(currentMonth)) {
              isPaused = true;
          }
      }
      const overdueThreshold = (task.override_overdue_days !== null && task.override_overdue_days !== undefined)
        ? task.override_overdue_days
        : this.settings.overdue_days;
      
      const isDarkMode = this._hass && this._hass.themes && this._hass.themes.darkMode;
      const themeSuffix = isDarkMode ? 'dark' : 'light';
      
      const configColorDone = this.settings[`color_done_${themeSuffix}`] || this.settings.color_done || 'var(--success-color, #4CAF50)';
      const configColorDue = this.settings[`color_due_${themeSuffix}`] || this.settings.color_due || 'var(--warning-color, #FFC107)';
      const configColorOverdue = this.settings[`color_overdue_${themeSuffix}`] || this.settings.color_overdue || 'var(--error-color, #F44336)';
      const configColorPaused = this.settings[`color_paused_${themeSuffix}`] || this.settings.color_paused || 'var(--disabled-text-color, #9e9e9e)';
      const configColorInProgress = this.settings[`color_in_progress_${themeSuffix}`] || this.settings.color_in_progress || 'var(--info-color, #2196f3)';
      
      const transpDone = this.settings[`transparency_done_${themeSuffix}`] !== undefined ? this.settings[`transparency_done_${themeSuffix}`] : 8;
      const transpDue = this.settings[`transparency_due_${themeSuffix}`] !== undefined ? this.settings[`transparency_due_${themeSuffix}`] : 8;
      const transpOverdue = this.settings[`transparency_overdue_${themeSuffix}`] !== undefined ? this.settings[`transparency_overdue_${themeSuffix}`] : 8;
      const transpPaused = this.settings[`transparency_paused_${themeSuffix}`] !== undefined ? this.settings[`transparency_paused_${themeSuffix}`] : 8;
      const transpInProgress = this.settings[`transparency_in_progress_${themeSuffix}`] !== undefined ? this.settings[`transparency_in_progress_${themeSuffix}`] : 8;

      let borderColor = configColorDone;
      let transparency = transpDone;
      let timeText = this.localize('today');
      
      if (isPaused) {
        borderColor = configColorPaused; 
        transparency = transpPaused;
        let isPausedByDate = task.paused_until && new Date(task.paused_until) > nowForSort;
        if (isPausedByDate) {
            timeText = this.localize('paused', {date: new Date(task.paused_until).toLocaleDateString()});
        } else {
            timeText = this.localize('seasonal_pause');
        }
      } else {
        if (diff <= 0) { borderColor = configColorDue; transparency = transpDue; }
        if (diff <= -overdueThreshold) { borderColor = configColorOverdue; transparency = transpOverdue; }
        
        let someSubtasksDone = false;
        let allSubtasksDone = false;
        if (task.subtasks && task.subtasks.length > 0) {
            const total = task.subtasks.length;
            const completed = task.subtasks.filter(st => st.done).length;
            if (completed === total) allSubtasksDone = true;
            else if (completed > 0) someSubtasksDone = true;
        }
        if (someSubtasksDone && !allSubtasksDone) {
            borderColor = configColorInProgress; 
            transparency = transpInProgress;
        }
        
        if (diff > 0) timeText = this.localize('in_days', {days: diff});
        else if (diff < 0) timeText = this.localize('ago_days', {days: Math.abs(diff)});
      }

      let areaName = task.area || "";
      if (task.area && this._hass.areas && this._hass.areas[task.area]) {
          areaName = this._hass.areas[task.area].name;
      }
      
      let assigneesList = Array.isArray(task.assignees) ? task.assignees : (task.assignees ? [task.assignees] : []);
      const assigneeHtml = assigneesList.map(uid => `
          <div class="mini-avatar" title="${this.users[uid] || this.localize('unknown')}">
              ${(this.users[uid] || '?').charAt(0).toUpperCase()}
          </div>
      `).join('');

      // Subtask Progress Logic
      let progressText = "";
      let subtaskTooltip = "";
      if (task.subtasks && task.subtasks.length > 0) {
          const total = task.subtasks.length;
          const completed = task.subtasks.filter(st => st.done).length;
          if (completed > 0) {
              const percent = Math.round((completed / total) * 100);
              progressText = ` • ${this.localize('completed_percent', {percent: percent})}`;
          }
          const subtaskList = task.subtasks.map(st => `${st.done ? '✓' : '○'} ${st.title}`).join('&#10;');
          subtaskTooltip = `${this.localize('subtasks')}:&#10;${subtaskList}`;
      }

      const descTooltip = task.description ? task.description.replace(/"/g, '&quot;') : "";
      
      const hoverTransparency = Math.min(100, transparency + 7);
      let itemStyle = `--status-color: ${borderColor}; --status-transparency: ${100 - transparency}%; --status-transparency-hover: ${100 - hoverTransparency}%;`;
      if (isPaused) itemStyle += ` opacity: 0.6; filter: grayscale(0.8);`;

      html += `
        <div class="task-item" style="${itemStyle}">
            <div class="task-info">
                <ha-icon icon="${task.icon || 'mdi:broom'}" style="flex-shrink: 0;"></ha-icon>
                <div class="task-text">
                    <div class="task-title">
                        <span ${descTooltip ? `title="${descTooltip}"` : 'style="cursor: default;"'}>${task.name}</span>
                        ${task.subtasks?.length > 0 ? `<ha-icon icon="mdi:book-multiple-outline" style="--mdc-icon-size: 14px; flex-shrink: 0; opacity: 0.7;" title="${subtaskTooltip}"></ha-icon>` : ''}
                        ${task.interval === 0 ? `<ha-icon icon="mdi:numeric-1-circle-outline" style="--mdc-icon-size: 14px; flex-shrink: 0; opacity: 0.7;" title="${this.localize('onetime')}"></ha-icon>` : ''}
                        ${task.images?.length > 0 ? `<ha-icon icon="mdi:paperclip" style="--mdc-icon-size: 14px; flex-shrink: 0; opacity: 0.7;" title="Task beinhaltet ${task.images.length} Datei${task.images.length !== 1 ? 'en' : ''}"></ha-icon>` : ''}
                    </div>
                    <div class="task-meta">${areaName ? areaName + ' • ' : ''}${timeText} • ${task.complexity} ${this.localize('points')}${progressText}</div>
                    <div class="assignees-icons">${assigneeHtml}</div>
                </div>
            </div>
            <div class="actions">
                <button class="action-btn btn-complete" data-id="${task.id}"><ha-icon icon="mdi:check"></ha-icon></button>
                ${showEdit ? `<button class="action-btn btn-edit" data-id="${task.id}"><ha-icon icon="mdi:pencil"></ha-icon></button>` : ''}
                ${showDelete ? `<button class="action-btn btn-delete" data-id="${task.id}"><ha-icon icon="mdi:delete"></ha-icon></button>` : ''}
            </div>
        </div>
      `;
    });

    html += `</div>`;

    const totalCount = hasPositiveApprovalFilter ? pendingApprovalTasks.length : taskArray.length;
    if (itemsPerPage && itemsPerPage > 0 && totalCount > itemsPerPage) {
        html += `
            <div class="pagination">
                <ha-button id="btn-prev-page" ${this.currentPage === 1 ? 'disabled' : ''}>${this.localize('prev')}</ha-button>
                <span style="font-size: 14px; color: var(--secondary-text-color); font-weight: 500;">${this.localize('page')} ${this.currentPage} / ${totalPages}</span>
                <ha-button id="btn-next-page" ${this.currentPage === totalPages ? 'disabled' : ''}>${this.localize('next')}</ha-button>
            </div>
        `;
    }

    wrapper.innerHTML = html;
  }
}

/**
 * Editor for the TaskOrganizerCard.
 */
class TaskOrganizerCardEditor extends HTMLElement {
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
    return TaskOrganizerCard._localize(this._hass, key);
  }

  _render() {
    if (!this._config || !this._hass) return;
    if (this._rendered) {
        this._updateUI();
        return;
    }
    this.innerHTML = `
      <div class="card-config">
        <div style="margin-bottom: 16px; display: flex; align-items: center; gap: 8px; padding: 12px; background: var(--secondary-background-color); border-radius: 8px; border: 1px solid var(--divider-color);">
          <ha-icon icon="mdi:help-circle-outline" style="color: var(--primary-color);"></ha-icon>
          <a href="https://github.com/PatrickvonWiegen/TaskOrganizer/blob/main/README.md#1-household-tasks-task-organizer-card" target="_blank" rel="noreferrer" style="color: var(--primary-color); text-decoration: none; font-weight: 500;">
            ${this.localize('help_link')}
          </a>
        </div>
        <ha-input label="${this.localize('title_lbl')}" value="${this._config.title || this.localize('title')}" configValue="title"></ha-input>
        <div style="display: flex; gap: 8px;">
          <ha-input label="${this.localize('height_lbl')}" placeholder="400px" value="${this._config.card_height || ''}" configValue="card_height" style="flex:1"></ha-input>
          <ha-input label="${this.localize('width_lbl')}" placeholder="100%" value="${this._config.card_width || ''}" configValue="card_width" style="flex:1"></ha-input>
        </div>
        <ha-input label="${this.localize('items_per_page_lbl')}" type="number" value="${this._config.items_per_page || 10}" configValue="items_per_page"></ha-input>
        
        <div style="margin-top: 16px; display: flex; flex-wrap: wrap; gap: 16px;">
          ${renderCheckbox({ label: this.localize('show_search_lbl'), checked: this._config.show_search !== false, configValue: 'show_search' })}
          ${renderCheckbox({ label: this.localize('show_add_lbl'), checked: this._config.show_add !== false, configValue: 'show_add' })}
          ${renderCheckbox({ label: this.localize('show_edit_lbl'), checked: this._config.show_edit !== false, configValue: 'show_edit' })}
          ${renderCheckbox({ label: this.localize('show_delete_lbl'), checked: this._config.show_delete !== false, configValue: 'show_delete' })}
        </div>

        <ha-input label="${this.localize('sort_by_lbl')}" placeholder="${this.localize('sort_by_placeholder')}" value="${this._config.sort_by || 'due_date'}" configValue="sort_by" style="width: 100%; margin-top: 16px;"></ha-input>
        <ha-input label="${this.localize('sort_order_lbl')}" placeholder="${this.localize('sort_order_placeholder')}" value="${this._config.sort_order || 'default'}" configValue="sort_order" style="width: 100%; margin-top: 8px;"></ha-input>
        <ha-input label="${this.localize('filter_by_lbl')}" placeholder="${this.localize('filter_by_placeholder')}" helper="${this.localize('filter_by_helper') || ''}" value="${this._config.filter_by || ''}" configValue="filter_by" style="width: 100%; margin-top: 16px;"></ha-input>
      </div>
      <style>
        .card-config ha-input, .card-config ha-select {
          display: block;
          margin-bottom: 8px;
        }
        ha-formfield, ha-checkbox {
          display: flex;
          align-items: center;
        }
      </style>
    `;

    this._rendered = true;
    this.querySelectorAll('ha-input').forEach(el => el.addEventListener('input', ev => this._valueChanged(ev)));
    this.querySelectorAll('ha-checkbox').forEach(el => el.addEventListener('change', ev => this._valueChanged(ev)));
    this._updateUI();
  }

  /**
   * Updates the UI elements with current config values without re-rendering the whole HTML.
   */
  _updateUI() {
    if (!this._rendered) return;
    this.querySelectorAll('[configValue]').forEach(el => {
        const key = el.getAttribute('configValue');
        const value = this._config[key];
        if (el.tagName === 'HA-CHECKBOX') {
            el.checked = value !== false;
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
    let newValue = (target.value !== undefined) ? target.value : target.getAttribute('value');

    if (target.tagName === 'HA-CHECKBOX') {
      newValue = target.checked;
    } else if (target.tagName === 'HA-INPUT' && (target.type === 'number' || target.getAttribute('type') === 'number' || target.hasAttribute('type') && target.getAttribute('type') === 'number')) {
      newValue = newValue === "" ? undefined : parseInt(newValue);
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

try { customElements.define('task-organizer-card-editor', TaskOrganizerCardEditor); } catch (e) { if (!e.message.includes('already been used')) { throw e; } }
try { customElements.define('task-organizer-card', TaskOrganizerCard); } catch (e) { if (!e.message.includes('already been used')) { throw e; } }