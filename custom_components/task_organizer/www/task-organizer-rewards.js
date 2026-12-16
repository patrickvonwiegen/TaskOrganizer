const _v = new URLSearchParams(import.meta.url.split('?')[1]).get('v') || Date.now();
const { localize, renderCheckbox } = await import(`./utils/i18n.js?v=${_v}`);
await import(`./modals/celebration-modal.js?v=${_v}`);

/**
 * Register card in the Home Assistant Card Picker.
 */
window.customCards = window.customCards || [];
if (!window.customCards.some(c => c.type === "task-organizer-rewards")) {
  window.customCards.push({
    type: "task-organizer-rewards",
    name: "Task Organizer: Rewards",
    description: "A custom card to display and redeem household rewards.",
    preview: true,
  });
}

/**
 * Custom element to display and redeem rewards.
 */
class TaskOrganizerRewards extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: 'open' });

    this.rewards = {};
    this.total_points = {};
    this.users = {};
    this.history = [];
    this.settings = {};

    this._filterType = 'all';
    this._filterBy = '';
    this._sortBy = 'progress';
    this._sortOrder = 'desc';

    this._userModalOpen = false;
    this._activeRewardToRedeem = null;
    this._approvalModalOpen = false;
    this._activeRewardForApproval = null;
    this._confirmModalOpen = false;
    this._confirmModalConfig = null;

    this.currentPage = 1;
    this._searchTerm = "";
    this._searchVisible = false;
    this._skeletonBuilt = false;

    this._unsubEvents = null;
    this._dataLoaded = false;

    this.addEventListener('click', (ev) => this._handleCardClick(ev));
  }

  /**
   * Handles click events dispatched from anywhere in the card, including shadow boundaries.
   * @param {Event} ev - Click event.
   */
  _handleCardClick(ev) {
    const path = ev.composedPath();
    const lockBtn = path.find(el => el && el.classList && el.classList.contains('btn-locked'));
    if (lockBtn) {
      ev.stopPropagation();
      const reason = lockBtn.getAttribute('data-lock-reason') || '';
      const rewardName = lockBtn.getAttribute('data-reward-name') || '';
      this._showLockReasonModal(rewardName, reason);
      return;
    }

    const tagRestriction = path.find(el => el && el.classList && el.classList.contains('tag-restriction'));
    if (tagRestriction) {
      ev.stopPropagation();
      const text = tagRestriction.getAttribute('data-tooltip') || tagRestriction.getAttribute('title');
      if (text) {
        this._showToast(text);
      }
      return;
    }

    const target = path.find(el => el && el.id && (el.id === 'btn-prev-page' || el.id === 'btn-next-page'));
    if (!target) return;

    ev.stopPropagation();
    if (target.id === 'btn-prev-page') {
      this.currentPage = Math.max(1, this.currentPage - 1);
      this._renderGrid();
    } else if (target.id === 'btn-next-page') {
      this.currentPage++;
      this._renderGrid();
    }
  }

  /**
   * Estimated height of the card in 50px units for Lovelace layout.
   * @returns {number} Card size.
   */
  getCardSize() {
    return 3;
  }

  /**
   * Statically translates a key for rewards.
   * @param {object} hass - Home Assistant instance.
   * @param {string} key - Translation key.
   * @param {object|null} replace - Replacement mapping.
   * @returns {string} Translated string.
   */
  static _localize(hass, key, replace = null) {
    return localize(hass, key, replace, 'rewards');
  }

  /**
   * Instance method to translate a key.
   * @param {string} key - Translation key.
   * @param {object|null} replace - Replacement mapping.
   * @returns {string} Translated string.
   */
  localize(key, replace = null) {
    return TaskOrganizerRewards._localize(this._hass, key, replace);
  }

  /**
   * Defines layout options for the Home Assistant dashboard grid.
   * @returns {object} Layout definition.
   */
  static getLayoutOptions() {
    return {
      grid_columns: 4,
      grid_rows: "auto",
      grid_min_columns: 1,
      grid_max_columns: 4
    };
  }

  /**
   * Generates default configuration for the card.
   * @param {object} hass - Home Assistant instance.
   * @returns {object} Default configuration.
   */
  static getStubConfig(hass) {
    return {
      type: "custom:task-organizer-rewards",
      title: this._localize(hass, 'title'),
      columns: 1,
      sort_by: 'progress',
      sort_order: 'desc',
      filter_by: '',
      items_per_page: 10,
      show_search: true,
      show_points: true,
      show_unaffordable: true
    };
  }

  /**
   * Returns the editor element for GUI configuration.
   * @returns {HTMLElement} Card editor element.
   */
  static getConfigElement() {
    return document.createElement("task-organizer-rewards-editor");
  }

  /**
   * Sets card configuration from Lovelace.
   * @param {object} config - Configuration object.
   */
  setConfig(config) {
    if (!config) throw new Error("Invalid configuration");
    this._config = config;
    this._filterType = config.reward_type || 'all';
    this._sortBy = config.sort_by || 'progress';
    this._sortOrder = config.sort_order || 'desc';
    this._filterBy = config.filter_by || '';
    this._skeletonBuilt = false;
    this.currentPage = 1;
    if (this._hass) this._render();
  }

  connectedCallback() {
    if (this._hass && !this._unsubEvents && this._hass?.connection?.subscribeEvents) {
      this._subscribeToUpdates();
    }
  }

  disconnectedCallback() {
    if (this._unsubEvents) {
      try {
        this._unsubEvents.then(unsub => { if (typeof unsub === 'function') unsub(); });
      } catch (e) {
        // Ignore unsubscribe error on teardown
      }
      this._unsubEvents = null;
    }
  }

  /**
   * Subscribes to backend update notifications.
   */
  async _subscribeToUpdates() {
    if (!this._hass || !this._hass.connection || !this._hass.connection.subscribeEvents) return;
    try {
      this._unsubEvents = this._hass.connection.subscribeEvents(() => {
        this._fetchData();
      }, "task_organizer_updated");
    } catch (e) {
      console.warn("TaskOrganizer rewards: subscribeEvents failed", e);
    }
  }

  /**
   * Updates Home Assistant object and loads initial data.
   * @param {object} hass - Home Assistant instance.
   */
  set hass(hass) {
    const firstSet = !this._hass && !!hass;
    this._hass = hass;
    if (!hass) return;

    if (!this._dataLoaded) {
      this._mapUsers();
      this._fetchData();
      this._dataLoaded = true;
    }
    if (!this._unsubEvents && this._hass?.connection?.subscribeEvents) {
      this._subscribeToUpdates();
    }
    if (firstSet && this._config) {
      this._render();
    }
  }

  /**
   * Maps Home Assistant person entities to local user mapping.
   */
  _mapUsers() {
    this.users = {};
    if (!this._hass || !this._hass.states) return;
    for (const entityId in this._hass.states) {
      if (entityId.startsWith('person.')) {
        const state = this._hass.states[entityId];
        if (state && state.attributes && state.attributes.user_id) {
          this.users[state.attributes.user_id] = {
            name: state.attributes.friendly_name || entityId,
            picture: state.attributes.entity_picture || ''
          };
        }
      }
    }
  }

  /**
   * Fetches latest integration data from backend.
   */
  _fetchData() {
    if (!this._hass || !this._hass.callWS) return;
    this._hass.callWS({ type: 'task_organizer/get_data' }).then((data) => {
      this.rewards = data.rewards || {};
      this.total_points = data.total_points || {};
      this.history = data.history || [];
      this.settings = data.settings || {};
      this._render();
    }).catch(err => {
      console.warn("TaskOrganizer rewards: failed to fetch data", err);
    });
  }

  /**
   * Returns current user ID from Home Assistant session if available.
   * @returns {string|null} Current user ID.
   */
  _getCurrentUserId() {
    const hassUid = this._hass?.user?.id;
    if (hassUid && this.users && this.users[hassUid]) return hassUid;
    const uids = Object.keys(this.users || {});
    return uids.length > 0 ? uids[0] : null;
  }

  /**
   * Returns user friendly name safely.
   * @param {string} uid - User ID.
   * @returns {string} User name.
   */
  _getUserName(uid) {
    const u = this.users ? this.users[uid] : null;
    if (!u) return uid;
    return (typeof u === 'object' ? u.name : u) || uid;
  }

  /**
   * Calculates combined points across all or assigned users for a reward.
   * @param {Array<string>|null} [assignees] - Optional subset of user IDs.
   * @returns {number} Sum of points.
   */
  _getCombinedPoints(assignees = null) {
    const targetUids = (assignees && assignees.length > 0) ? assignees : Object.keys(this.users || {});
    let total = 0;
    for (const uid of targetUids) {
      total += (this.total_points[uid] || 0);
    }
    return Math.max(0, Math.round(total * 2) / 2);
  }

  /**
   * Generates a tooltip breakdown string of points per participating user.
   * @param {Array<string>|null} [assignees] - Optional subset of user IDs.
   * @returns {string} Formatted breakdown.
   */
  _getCombinedBreakdown(assignees = null) {
    const targetUids = (assignees && assignees.length > 0) ? assignees : Object.keys(this.users || {});
    const parts = targetUids.map(uid => {
      const name = this._getUserName(uid);
      const pts = Math.round((this.total_points[uid] || 0) * 2) / 2;
      return `${name}: ${pts} ${this.localize('points')}`;
    });
    return parts.join(' | ');
  }

  /**
   * Evaluates a reward's eligibility, progress, equal share, and restrictions.
   * A reward is an individual reward if exactly 1 assignee is chosen; otherwise it is a family reward.
   * @param {object} reward - The reward definition.
   * @returns {object} Evaluation results.
   */
  _evaluateReward(reward) {
    if (!reward) return {};

    const now = new Date();
    const count = reward.redemption_count || 0;
    const maxRedemptions = reward.max_redemptions;
    const isSingle = reward.redemption_mode === 'single';

    // Check maximum redemptions / single use
    let maxReached = false;
    if (isSingle && count >= 1) {
      maxReached = true;
    } else if (maxRedemptions && count >= maxRedemptions) {
      maxReached = true;
    }

    // Check expiration
    let expired = false;
    if (reward.expires_at) {
      try {
        const expDate = new Date(reward.expires_at.includes('T') ? reward.expires_at : `${reward.expires_at}T23:59:59`);
        if (!isNaN(expDate.getTime()) && now > expDate) {
          expired = true;
        }
      } catch (e) {
        // Ignore date parse error
      }
    }

    // Check allowed weekdays (Python: 0=Mo..6=So. JS: getDay() 0=So, 1=Mo..6=Sa)
    let weekdayRestricted = false;
    if (reward.allowed_weekdays && reward.allowed_weekdays.length > 0 && reward.allowed_weekdays.length < 7) {
      const jsDay = now.getDay();
      const currentWeekday = jsDay === 0 ? 6 : jsDay - 1;
      if (!reward.allowed_weekdays.includes(currentWeekday)) {
        weekdayRestricted = true;
      }
    }

    // Check time window (HH:MM)
    let timeRestricted = false;
    const currentHHMM = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0');
    if (reward.start_time && reward.end_time) {
      if (reward.start_time <= reward.end_time) {
        if (currentHHMM < reward.start_time || currentHHMM > reward.end_time) timeRestricted = true;
      } else {
        if (currentHHMM < reward.start_time && currentHHMM > reward.end_time) timeRestricted = true;
      }
    } else if (reward.start_time && currentHHMM < reward.start_time) {
      timeRestricted = true;
    } else if (reward.end_time && currentHHMM > reward.end_time) {
      timeRestricted = true;
    }

    // Check cooldown
    let cooldownActive = false;
    let cooldownRemainingFormatted = "";
    const lastRedeemedAt = reward.last_redeemed || reward.last_redeemed_at;
    if (!isSingle && reward.cooldown_hours > 0 && lastRedeemedAt) {
      try {
        const lastRedeemed = new Date(lastRedeemedAt).getTime();
        const cooldownMs = reward.cooldown_hours * 3600 * 1000;
        const diffMs = (lastRedeemed + cooldownMs) - now.getTime();
        if (diffMs > 0) {
          cooldownActive = true;
          const remHours = Math.floor(diffMs / (3600 * 1000));
          const remMins = Math.floor((diffMs % (3600 * 1000)) / (60 * 1000));
          cooldownRemainingFormatted = remHours > 0
            ? `${remHours}${this.localize('hours_short')} ${remMins}m`
            : `${remMins}m`;
        }
      } catch (e) {
        // Ignore date parse error
      }
    }

    // Determine type: explicitly by reward_type, falling back to assignees count only if unset
    const isFamily = reward.reward_type ? (reward.reward_type === 'family') : (!reward.assignees || reward.assignees.length === 0 || reward.assignees.length > 1);
    const currentUid = this._getCurrentUserId();
    const requiredPoints = reward.points || 1;
    const participants = (reward.assignees && reward.assignees.length > 0) ? reward.assignees : Object.keys(this.users || {});
    const numParticipants = Math.max(1, participants.length);
    const equalShare = Math.round((requiredPoints / numParticipants) * 2) / 2;

    let availablePoints = 0;
    let ownPoints = 0;
    let othersPoints = 0;
    let allHaveEqualShare = true;

    let ownContributed = 0;
    let othersContributed = 0;
    let othersGoal = 0;
    let ownPercent = 0;
    let othersPercent = 0;
    let progressPoints = 0;
    let progressPercent = 0;

    if (isFamily) {
      availablePoints = this._getCombinedPoints(reward.assignees);
      ownPoints = currentUid ? Math.round((this.total_points[currentUid] || 0) * 2) / 2 : 0;
      othersPoints = Math.round(participants.filter(uid => uid !== currentUid).reduce((sum, uid) => sum + (this.total_points[uid] || 0), 0) * 2) / 2;
      allHaveEqualShare = participants.length > 0 && participants.every(uid => (this.total_points[uid] || 0) >= equalShare);

      // In family rewards, each participant's contribution is capped at equalShare.
      // The progress bar per participant is capped at (100% / numParticipants).
      const maxSharePercent = 100 / numParticipants;

      if (currentUid && participants.includes(currentUid)) {
        ownContributed = Math.min(ownPoints, equalShare);
        const otherParticipants = participants.filter(uid => uid !== currentUid);
        othersContributed = otherParticipants.reduce((sum, uid) => {
          const uPts = Math.round((this.total_points[uid] || 0) * 2) / 2;
          return sum + Math.min(uPts, equalShare);
        }, 0);
        othersGoal = Math.round(equalShare * otherParticipants.length * 2) / 2;

        const maxOthersPercent = 100 - maxSharePercent;
        ownPercent = equalShare > 0 ? Math.min(maxSharePercent, (ownContributed / equalShare) * maxSharePercent) : maxSharePercent;
        othersPercent = othersGoal > 0 ? Math.min(maxOthersPercent, (othersContributed / othersGoal) * maxOthersPercent) : 0;
      } else {
        ownContributed = 0;
        ownPercent = 0;
        othersContributed = participants.reduce((sum, uid) => {
          const uPts = Math.round((this.total_points[uid] || 0) * 2) / 2;
          return sum + Math.min(uPts, equalShare);
        }, 0);
        othersGoal = Math.round(equalShare * numParticipants * 2) / 2;
        othersPercent = othersGoal > 0 ? Math.min(100, (othersContributed / othersGoal) * 100) : 0;
      }

      progressPoints = Math.min(requiredPoints, Math.round((ownContributed + othersContributed) * 2) / 2);
      progressPercent = allHaveEqualShare ? 100 : Math.min(100, Math.round(ownPercent + othersPercent));
    } else {
      ownPoints = currentUid ? Math.round((this.total_points[currentUid] || 0) * 2) / 2 : 0;
      availablePoints = ownPoints;
      ownContributed = Math.min(ownPoints, requiredPoints);
      progressPoints = ownContributed;
      progressPercent = Math.min(100, Math.max(0, Math.round((availablePoints / requiredPoints) * 100)));
      ownPercent = progressPercent;
    }

    const enoughPoints = isFamily
      ? (availablePoints >= requiredPoints && allHaveEqualShare)
      : (availablePoints >= requiredPoints);

    const canRedeem = !maxReached && !expired && !weekdayRestricted && !timeRestricted && !cooldownActive && enoughPoints;

    return {
      maxReached,
      expired,
      weekdayRestricted,
      timeRestricted,
      cooldownActive,
      cooldownRemainingFormatted,
      availablePoints: Math.round(availablePoints * 2) / 2,
      progressPoints,
      ownPoints,
      othersPoints,
      ownContributed: Math.round(ownContributed * 2) / 2,
      othersContributed: Math.round(othersContributed * 2) / 2,
      othersGoal,
      ownPercent: Math.round(ownPercent * 10) / 10,
      othersPercent: Math.round(othersPercent * 10) / 10,
      requiredPoints,
      progressPercent,
      enoughPoints,
      equalShare,
      allHaveEqualShare,
      participants,
      isFamily,
      canRedeem,
      combinedBreakdown: isFamily ? this._getCombinedBreakdown(reward.assignees) : ""
    };
  }

  /**
   * Initiates redemption or approval for a given reward.
   * @param {string} rewardId - ID of reward to redeem.
   */
  _handleRedeemClick(rewardId) {
    const reward = this.rewards ? this.rewards[rewardId] : null;
    if (!reward) return;

    const evalRes = this._evaluateReward(reward);
    if (!evalRes.canRedeem && !reward.redemption_request) return;

    const currentUid = this._getCurrentUserId();
    const isFamily = evalRes.isFamily;

    if (isFamily) {
      const req = reward.redemption_request;
      if (req) {
        const approvals = req.approvals || [];
        if (currentUid && !approvals.includes(currentUid)) {
          this._callRedeemWS(reward.id, currentUid);
        } else {
          this._activeRewardForApproval = reward;
          this._approvalModalOpen = true;
          this._render();
        }
      } else {
        const msg = this.localize('redeem_family_confirm', {
          name: reward.name,
          count: evalRes.participants.length,
          share: evalRes.equalShare
        });
        this._showConfirmModal({
          title: this.localize('redeem_family_confirm_title'),
          icon: 'mdi:account-group',
          message: msg,
          confirmText: this.localize('confirm'),
          onConfirm: () => this._callRedeemWS(reward.id, currentUid)
        });
      }
      return;
    }

    // Individual reward: redeem directly for current user
    const msg = this.localize('redeem_confirm', { name: reward.name, points: reward.points });
    this._showConfirmModal({
      title: this.localize('redeem_confirm_title'),
      icon: 'mdi:gift-outline',
      message: msg,
      confirmText: this.localize('redeem'),
      onConfirm: () => this._callRedeemWS(reward.id, currentUid)
    });
  }

  /**
   * Calls the backend websocket to redeem reward or record approval.
   * @param {string} rewardId - Reward ID.
   * @param {string|null} userId - User ID.
   */
  _callRedeemWS(rewardId, userId) {
    const reward = this.rewards ? this.rewards[rewardId] : null;
    if (!this._hass || !this._hass.callWS) return;
    this._hass.callWS({
      type: 'task_organizer/redeem_reward',
      reward_id: rewardId,
      user_id: userId || undefined
    }).then((res) => {
      if (res && res.status === 'request_initiated') {
        this._showToast(this.localize('request_initiated_success', { name: reward?.name || '' }));
      } else if (res && res.status === 'approval_added') {
        this._showToast(this.localize('approved'));
      } else {
        const evalRes = reward ? this._evaluateReward(reward) : null;
        this._showCelebration(reward, evalRes);
      }
      this._userModalOpen = false;
      this._approvalModalOpen = false;
      this._activeRewardToRedeem = null;
      this._activeRewardForApproval = null;
      this._fetchData();
    }).catch(err => {
      alert(err.message || 'Error redeeming reward');
    });
  }

  /**
   * Calls the backend websocket to cancel a pending reward redemption request.
   * @param {string} rewardId - Reward ID.
   * @param {boolean} [skipConfirm=false] - Whether confirmation has already been approved.
   */
  _callCancelRequestWS(rewardId, skipConfirm = false) {
    if (!skipConfirm) {
      this._showConfirmModal({
        title: this.localize('cancel_request'),
        icon: 'mdi:alert-circle-outline',
        message: this.localize('cancel_request_confirm'),
        confirmText: this.localize('cancel_request'),
        confirmVariant: 'danger',
        onConfirm: () => this._callCancelRequestWS(rewardId, true)
      });
      return;
    }
    if (!this._hass || !this._hass.callWS) return;
    this._hass.callWS({
      type: 'task_organizer/cancel_reward_request',
      reward_id: rewardId
    }).then(() => {
      this._approvalModalOpen = false;
      this._activeRewardForApproval = null;
      this._fetchData();
    }).catch(err => {
      alert(err.message || 'Error canceling request');
    });
  }

  /**
   * Opens the Home Assistant-style confirmation modal with custom title, message, and action.
   * @param {object} options - Confirmation modal configuration options.
   * @param {string} options.title - Dialog title.
   * @param {string} [options.icon] - MDI icon for the title.
   * @param {string} options.message - Confirmation prompt message.
   * @param {string} [options.confirmText] - Label for the confirm button.
   * @param {string} [options.confirmVariant] - Variant style ('brand' or 'danger').
   * @param {function} options.onConfirm - Callback executed when user confirms.
   */
  _showConfirmModal(options) {
    this._confirmModalConfig = options;
    this._confirmModalOpen = true;
    this._updateModals();
  }

  /**
   * Closes the confirmation modal and cleans up configuration.
   */
  _closeConfirmModal() {
    this._confirmModalOpen = false;
    this._confirmModalConfig = null;
    this._updateModals();
  }

  /**
   * Displays a modal dialog with details about why a reward is locked.
   * @param {string} rewardName - Name of the reward.
   * @param {string} reason - Lock reason explanation.
   */
  _showLockReasonModal(rewardName, reason) {
    this._showConfirmModal({
      title: `${this.localize('locked')}: ${rewardName}`,
      icon: 'mdi:lock-alert-outline',
      message: reason,
      confirmText: 'OK',
      hideCancel: true,
      onConfirm: () => this._closeConfirmModal()
    });
    this._showToast(`${rewardName}: ${reason}`);
  }

  /**
   * Dispatches toast notification to Home Assistant.
   * @param {string} message - Notification message.
   */
  _showToast(message) {
    const event = new CustomEvent("hass-notification", {
      detail: { message: message, duration: 4000 },
      bubbles: true,
      composed: true
    });
    this.dispatchEvent(event);
  }

  /**
   * Resolves configured theme colors and transparencies from integration settings.
   * @returns {object} Map of resolved theme colors and transparencies.
   */
  _getThemeColors() {
    const isDarkMode = this._hass && this._hass.themes && this._hass.themes.darkMode;
    const themeSuffix = isDarkMode ? 'dark' : 'light';
    const s = this.settings || {};

    const colorDone = s[`color_done_${themeSuffix}`] || s.color_done || 'var(--success-color, #4CAF50)';
    const colorInProgress = s[`color_in_progress_${themeSuffix}`] || s.color_in_progress || 'var(--info-color, #2196F3)';
    const colorOverdue = s[`color_overdue_${themeSuffix}`] || s.color_overdue || 'var(--error-color, #F44336)';
    const colorDue = s[`color_due_${themeSuffix}`] || s.color_due || 'var(--warning-color, #FFC107)';

    const transpDone = s[`transparency_done_${themeSuffix}`] !== undefined ? s[`transparency_done_${themeSuffix}`] : (s.transparency_done !== undefined ? s.transparency_done : 8);
    const transpInProgress = s[`transparency_in_progress_${themeSuffix}`] !== undefined ? s[`transparency_in_progress_${themeSuffix}`] : (s.transparency_in_progress !== undefined ? s.transparency_in_progress : 8);
    const transpOverdue = s[`transparency_overdue_${themeSuffix}`] !== undefined ? s[`transparency_overdue_${themeSuffix}`] : (s.transparency_overdue !== undefined ? s.transparency_overdue : 8);
    const transpDue = s[`transparency_due_${themeSuffix}`] !== undefined ? s[`transparency_due_${themeSuffix}`] : (s.transparency_due !== undefined ? s.transparency_due : 8);

    return { colorDone, colorInProgress, colorOverdue, colorDue, transpDone, transpInProgress, transpOverdue, transpDue };
  }

  /**
   * Applies configured theme colors as CSS custom properties on host element.
   */
  _applyThemeColors() {
    const { colorDone, colorInProgress, colorOverdue, colorDue } = this._getThemeColors();
    this.style.setProperty('--status-color-done', colorDone);
    this.style.setProperty('--status-color-in-progress', colorInProgress);
    this.style.setProperty('--status-color-overdue', colorOverdue);
    this.style.setProperty('--status-color-due', colorDue);
  }

  /**
   * Generates component CSS styling.
   * @returns {string} CSS stylesheet block.
   */
  _getStyles() {
    const width = this._config?.card_width || '100%';
    const height = this._config?.card_height || 'auto';
    const columns = Math.min(4, Math.max(1, parseInt(this._config?.columns, 10) || 1));
    const { colorDone, colorInProgress, colorOverdue, colorDue } = this._getThemeColors();

    return `
      <style>
        :host {
          display: block;
          width: ${width};
          margin: 0 auto;
          box-sizing: border-box;
          --status-color-done: ${colorDone};
          --status-color-in-progress: ${colorInProgress};
          --status-color-overdue: ${colorOverdue};
          --status-color-due: ${colorDue};
        }
        * { box-sizing: border-box; }
        ha-card { padding: 16px; display: flex; flex-direction: column; gap: 14px; height: ${height}; overflow-y: auto; }
        .header-row { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px; }
        .title { font-size: 20px; font-weight: bold; color: var(--primary-text-color); }
        
        .balance-bar { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
        .balance-pill { display: inline-flex; align-items: center; gap: 6px; background: var(--secondary-background-color); border: 1px solid var(--divider-color); padding: 5px 12px; border-radius: 20px; font-size: 13px; font-weight: 500; color: var(--primary-text-color); box-shadow: 0 1px 2px rgba(0,0,0,0.05); }
        .balance-pill ha-icon { --mdc-icon-size: 16px; color: var(--status-color-in-progress); }
        .balance-pill.active-user { border-color: var(--status-color-in-progress); background: color-mix(in srgb, var(--status-color-in-progress) 10%, transparent); }
        .balance-pts { font-weight: bold; color: var(--status-color-in-progress); }

        .reward-list-wrapper { display: flex; flex-direction: column; flex-grow: 1; width: 100%; }
        .reward-list { display: flex; flex-direction: column; gap: 10px; width: 100%; }
        .reward-list.grid { display: grid; grid-template-columns: repeat(${columns}, minmax(0, 1fr)); gap: 10px; }
        @media (max-width: 768px) {
          .reward-list.grid { grid-template-columns: repeat(${Math.min(columns, 3)}, minmax(0, 1fr)); }
        }
        @media (max-width: 480px) {
          .reward-list.grid { grid-template-columns: repeat(${Math.min(columns, 2)}, minmax(0, 1fr)); }
        }
        @media (max-width: 400px) {
          .reward-list.grid { grid-template-columns: 1fr; }
        }

        .reward-item {
          display: flex;
          align-items: center;
          justify-content: space-between;
          padding: 12px;
          border-radius: 8px;
          border-left: 6px solid var(--status-color);
          border: 1px solid var(--divider-color);
          background-color: color-mix(in srgb, var(--status-color), transparent var(--status-transparency, 92%));
          transition: transform 0.2s ease, background-color 0.2s ease, box-shadow 0.2s ease, opacity 0.2s ease;
          min-height: 75px;
          box-sizing: border-box;
          container-type: inline-size;
          container-name: reward-card;
        }
        .reward-item:hover {
          background-color: color-mix(in srgb, var(--status-color), transparent var(--status-transparency-hover, 85%));
          transform: translateX(2px);
          box-shadow: -2px 4px 8px rgba(0,0,0,0.1);
        }
        .reward-item.unredeemable:hover {
          opacity: 1 !important;
        }

        .reward-info { display: flex; align-items: center; gap: 12px; flex: 1; min-width: 0; color: var(--primary-text-color); }
        .reward-main-icon { --mdc-icon-size: 24px; flex-shrink: 0; color: var(--primary-text-color); }
        .reward-text { flex: 1; min-width: 0; word-break: break-word; text-align: left; }
        .reward-title { font-weight: bold; margin: 0; font-size: 15px; display: flex; align-items: center; gap: 6px; overflow: hidden; }
        .reward-title span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .reward-meta { font-size: 12px; color: var(--secondary-text-color); margin-top: 2px; line-height: 1.3; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .reward-desc-text { color: var(--primary-text-color); opacity: 0.9; }

        .tag { font-size: 10px; padding: 1px 5px; border-radius: 4px; background: var(--secondary-background-color); color: var(--secondary-text-color); font-weight: 500; display: inline-flex; align-items: center; gap: 2px; line-height: 1; }
        .tag-warning { background: color-mix(in srgb, var(--status-color-due) 15%, transparent); color: var(--status-color-due); border: 1px solid color-mix(in srgb, var(--status-color-due) 35%, transparent); font-weight: 600; }
        .tag-danger { background: color-mix(in srgb, var(--status-color-overdue) 15%, transparent); color: var(--status-color-overdue); border: 1px solid color-mix(in srgb, var(--status-color-overdue) 35%, transparent); font-weight: 600; }
        .tag-restriction { cursor: pointer; touch-action: manipulation; user-select: none; -webkit-tap-highlight-color: transparent; transition: transform 0.1s ease, filter 0.2s ease; padding: 2px 4px; }
        .tag-restriction:hover { filter: brightness(1.15); }
        .tag-restriction:active { transform: scale(0.92); }
        .tag-pending { background: color-mix(in srgb, var(--status-color-due) 20%, transparent); color: var(--status-color-due); border: 1px solid color-mix(in srgb, var(--status-color-due) 40%, transparent); font-weight: bold; }

        .progress-track { width: 100%; height: 5px; background: rgba(127, 127, 127, 0.2); border-radius: 3px; overflow: hidden; margin-top: 5px; }
        .progress-track.stacked { display: flex; }
        .progress-fill { height: 100%; background: var(--status-color-in-progress); transition: width 0.3s ease; flex-shrink: 0; }
        .progress-fill.complete { background: var(--status-color-done); }
        .progress-fill.own { background: var(--status-color-done); }
        .progress-fill.others { background: var(--status-color-in-progress); }

        .pts-needed-text { font-size: 11px; color: var(--secondary-text-color); font-weight: 500; }
        .actions { display: flex; gap: 6px; flex-shrink: 0; align-items: center; margin-left: 10px; }
        .btn-redeem, .btn-locked {
          height: 29px;
          min-height: 29px;
          max-height: 29px;
          box-sizing: border-box;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 5px;
          border-radius: 6px;
          font-size: 12px;
          font-weight: 600;
          line-height: 1;
          cursor: pointer;
          flex-shrink: 0;
          white-space: nowrap;
          user-select: none;
          transition: background-color 0.2s ease, transform 0.1s ease;
        }
        .btn-redeem ha-icon, .btn-locked ha-icon {
          --mdc-icon-size: 15px;
          flex-shrink: 0;
        }
        .btn-redeem .redeem-text, .btn-locked .lock-text {
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
          line-height: 1;
        }
        .btn-redeem {
          background: var(--status-color-done);
          color: white;
          border: none;
          padding: 0 14px;
          box-shadow: 0 1px 3px color-mix(in srgb, var(--status-color-done) 40%, transparent);
        }
        .btn-redeem:hover {
          background: color-mix(in srgb, var(--status-color-done) 85%, black);
          transform: scale(1.02);
        }
        .btn-redeem:active {
          transform: scale(0.98);
        }
        .btn-locked {
          background: color-mix(in srgb, var(--status-color-overdue) 12%, transparent);
          color: var(--status-color-overdue);
          border: 1px solid color-mix(in srgb, var(--status-color-overdue) 35%, transparent);
          padding: 0 13px;
        }
        .btn-locked:hover {
          background: color-mix(in srgb, var(--status-color-overdue) 20%, transparent);
          transform: scale(1.02);
        }
        .btn-locked:active {
          transform: scale(0.98);
        }

        ${columns > 1 ? `
          .btn-locked, .btn-redeem {
            width: 29px;
            min-width: 29px;
            max-width: 29px;
            padding: 0;
          }
          .btn-locked .lock-text, .btn-redeem .redeem-text {
            display: none;
          }
        ` : ''}

        @container reward-card (max-width: 420px) {
          .btn-locked, .btn-redeem {
            width: 29px;
            min-width: 29px;
            max-width: 29px;
            padding: 0;
          }
          .btn-locked .lock-text, .btn-redeem .redeem-text {
            display: none;
          }
        }
        @media (max-width: 480px) {
          .btn-locked, .btn-redeem {
            width: 29px;
            min-width: 29px;
            max-width: 29px;
            padding: 0;
          }
          .btn-locked .lock-text, .btn-redeem .redeem-text {
            display: none;
          }
        }

        .btn-approve { background: var(--status-color-done); color: white; border: none; padding: 5px 10px; border-radius: 6px; font-weight: bold; font-size: 11.5px; cursor: pointer; display: inline-flex; align-items: center; gap: 4px; transition: background 0.2s; flex-shrink: 0; white-space: nowrap; height: 29px; box-sizing: border-box; }
        .btn-approve:hover { filter: brightness(0.9); }
        .btn-cancel-request { background: transparent; border: 1px solid var(--divider-color); color: var(--secondary-text-color); padding: 4px 8px; border-radius: 6px; font-size: 11px; cursor: pointer; transition: all 0.2s; flex-shrink: 0; white-space: nowrap; height: 29px; box-sizing: border-box; }
        .btn-cancel-request:hover { background: color-mix(in srgb, var(--status-color-overdue) 10%, transparent); color: var(--status-color-overdue); border-color: var(--status-color-overdue); }
        .btn-approval-details { background: color-mix(in srgb, var(--status-color-in-progress) 10%, transparent); border: 1px solid var(--status-color-in-progress); color: var(--status-color-in-progress); padding: 4px 8px; border-radius: 6px; font-size: 11px; font-weight: bold; cursor: pointer; display: inline-flex; align-items: center; gap: 4px; flex-shrink: 0; white-space: nowrap; height: 29px; box-sizing: border-box; }

        .empty-view { text-align: center; color: var(--secondary-text-color); padding: 40px 20px; font-size: 14px; }

        .icon-button { background: transparent; border: none; cursor: pointer; color: var(--primary-text-color); border-radius: 50%; display: flex; align-items: center; justify-content: center; width: 36px; height: 36px; transition: background-color 0.2s, transform 0.1s; flex-shrink: 0; }
        .icon-button:hover { background-color: var(--secondary-background-color); }
        .search-container { display: none; margin-bottom: 4px; position: relative; }
        .search-container.visible { display: flex; align-items: center; gap: 8px; }
        .clear-search { color: var(--secondary-text-color); transition: color 0.2s; }
        .clear-search:hover { color: var(--primary-text-color); }
        .pagination { display: flex; justify-content: space-between; align-items: center; margin-top: 15px; }

        .modal { display: none; position: fixed; top: 0; left: 0; right: 0; bottom: 0; background: rgba(0,0,0,0.7); z-index: 5000; justify-content: center; align-items: center; padding: 16px; }
        .modal.open { display: flex; }
        .modal#confirm-modal { z-index: 5100; }
        .modal-content { background: var(--card-background-color); color: var(--primary-text-color); padding: 24px; border-radius: 16px; width: 420px; max-width: calc(100% - 32px); box-shadow: 0 4px 20px rgba(0,0,0,0.5); display: flex; flex-direction: column; gap: 16px; }
        .btn-danger { color: var(--status-color-overdue) !important; --mdc-theme-primary: var(--status-color-overdue); }

        .approval-participant-row { display: flex; justify-content: space-between; align-items: center; padding: 10px 12px; border: 1px solid var(--divider-color); border-radius: 8px; background: var(--secondary-background-color); }
        .status-approved { color: var(--status-color-done); font-weight: bold; font-size: 12px; display: inline-flex; align-items: center; gap: 4px; }
        .status-insufficient { color: var(--status-color-overdue); font-size: 12px; display: inline-flex; align-items: center; gap: 4px; }
        .btn-modal-approve { background: var(--status-color-done); color: white; border: none; padding: 6px 12px; border-radius: 6px; font-weight: bold; font-size: 12px; cursor: pointer; display: inline-flex; align-items: center; gap: 4px; }
      </style>
    `;
  }

  /**
   * Normalizes a string for comparison (lowercase and removes diacritics).
   * @param {string} str - String to normalize.
   * @returns {string} Normalized lowercase string.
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
   * Main render function that ensures the skeleton is built and updates views.
   */
  _render() {
    if (!this._config || !this._hass) return;

    this._applyThemeColors();

    if (!this._skeletonBuilt) {
      this._buildSkeleton();
      this._skeletonBuilt = true;
    }

    this._updateHeader();
    this._updateSearchVisibility(false);
    this._renderGrid();
    this._updateModals();
  }

  /**
   * Builds the basic HTML skeleton of the card.
   */
  _buildSkeleton() {
    const showSearch = this._config?.show_search !== false;

    let html = this._getStyles();
    html += `
      <ha-card>
        <div class="header-row">
          <div class="title" id="card-title"></div>
          <div class="balance-bar" id="balance-bar">
            <div id="balance-pill-wrapper"></div>
            ${showSearch ? `
              <button class="icon-button" id="btn-search-toggle" title="${this.localize('search_btn')}">
                <ha-icon icon="mdi:magnify"></ha-icon>
              </button>
            ` : ''}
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

        <div id="rewards-grid-wrapper" class="reward-list-wrapper"></div>
        <div id="pagination-wrapper"></div>
      </ha-card>

      <!-- Multi-User Approval Modal (Shared tablet / household display) -->
      <div id="approval-modal" class="modal">
        <div class="modal-content" id="approval-modal-content"></div>
      </div>

      <!-- Confirmation Modal (Home Assistant style) -->
      <div id="confirm-modal" class="modal">
        <div class="modal-content" id="confirm-modal-content"></div>
      </div>

      <task-organizer-celebration-modal id="modal-celebration"></task-organizer-celebration-modal>
    `;

    this.shadowRoot.innerHTML = html;
    this._bindSkeletonEvents();
  }

  /**
   * Binds permanent events to the skeleton elements.
   */
  _bindSkeletonEvents() {
    const toggleBtn = this.shadowRoot.getElementById('btn-search-toggle');
    if (toggleBtn) {
      toggleBtn.addEventListener('click', () => {
        this._searchVisible = !this._searchVisible;
        if (!this._searchVisible) {
          this._searchTerm = "";
          this.currentPage = 1;
          const searchField = this.shadowRoot.getElementById('search-field');
          if (searchField) searchField.value = "";
        }
        this._updateSearchVisibility(this._searchVisible);
        this._renderGrid();
      });
    }

    const clearBtn = this.shadowRoot.getElementById('btn-search-clear');
    if (clearBtn) {
      clearBtn.addEventListener('click', () => {
        this._searchTerm = "";
        this.currentPage = 1;
        const searchField = this.shadowRoot.getElementById('search-field');
        if (searchField) {
          searchField.value = "";
          searchField.focus();
        }
        this._renderGrid();
      });
    }

    const searchField = this.shadowRoot.getElementById('search-field');
    if (searchField) {
      searchField.addEventListener('input', (e) => {
        this._searchTerm = e.target.value;
        this.currentPage = 1;
        this._renderGrid();
      });
    }

    const confirmModalEl = this.shadowRoot.getElementById('confirm-modal');
    if (confirmModalEl) {
      confirmModalEl.addEventListener('click', (ev) => {
        if (ev.target === confirmModalEl) {
          this._closeConfirmModal();
        }
      });
    }

    const approvalModalEl = this.shadowRoot.getElementById('approval-modal');
    if (approvalModalEl) {
      approvalModalEl.addEventListener('click', (ev) => {
        if (ev.target === approvalModalEl) {
          this._approvalModalOpen = false;
          this._activeRewardForApproval = null;
          this._updateModals();
        }
      });
    }
  }

  /**
   * Updates card title and points balance pill in the header.
   */
  _updateHeader() {
    const titleEl = this.shadowRoot.getElementById('card-title');
    if (titleEl) {
      titleEl.textContent = this._config?.title || this.localize('title');
    }

    const pillWrapper = this.shadowRoot.getElementById('balance-pill-wrapper');
    if (pillWrapper) {
      const showPoints = this._config?.show_points !== false && this._config?.show_balance !== false;
      const currentUid = this._getCurrentUserId();
      const currentUser = currentUid && this.users ? this.users[currentUid] : null;
      const currentName = currentUser ? (typeof currentUser === 'object' ? currentUser.name : currentUser) : '';
      const currentPts = currentUid ? (Math.round((this.total_points[currentUid] || 0) * 2) / 2) : 0;

      if (currentUid && showPoints) {
        pillWrapper.innerHTML = `
          <div class="balance-pill active-user" title="${currentName ? `${currentName}: ` : ''}${this.localize('points_balance', { points: currentPts })}">
            <ha-icon icon="mdi:star"></ha-icon>
            <span>${this.localize('points_balance', { points: `<span class="balance-pts">${currentPts}</span>` })}</span>
          </div>
        `;
      } else {
        pillWrapper.innerHTML = '';
      }
    }
  }

  /**
   * Updates visibility of the search input field.
   * @param {boolean} [focusInput=false] - Whether to focus the search input when visible.
   */
  _updateSearchVisibility(focusInput = false) {
    const container = this.shadowRoot.getElementById('search-container');
    const searchField = this.shadowRoot.getElementById('search-field');
    if (!container) return;

    if (this._searchVisible) {
      container.classList.add('visible');
      if (focusInput && searchField) setTimeout(() => searchField.focus(), 50);
    } else {
      container.classList.remove('visible');
    }
  }

  /**
   * Filters, sorts, paginates, and renders reward cards.
   */
  _renderGrid() {
    const gridWrapper = this.shadowRoot.getElementById('rewards-grid-wrapper');
    const paginationWrapper = this.shadowRoot.getElementById('pagination-wrapper');
    if (!gridWrapper) return;

    const currentUid = this._getCurrentUserId();
    let rewardList = Object.values(this.rewards || {});

    // Filter out already redeemed single-use rewards
    rewardList = rewardList.filter(r => !(r.redemption_mode === 'single' && (r.redemption_count || 0) >= 1));

    // Parse filter_by
    let filters = [];
    if (Array.isArray(this._config?.filter_by)) {
      filters = this._config.filter_by;
    } else if (typeof this._config?.filter_by === 'string' && this._config.filter_by !== 'all' && this._config.filter_by !== 'none' && this._config.filter_by.trim() !== '') {
      filters = this._config.filter_by.split(',').map(s => s.trim()).filter(s => s.length > 0);
    }

    // Check if an explicit user filter is defined in filter_by
    const hasUserFilter = filters.some(f => {
      const clean = f.startsWith('!') ? f.substring(1).trim().toLowerCase() : f.trim().toLowerCase();
      return clean === 'mine' || clean === 'current_user' || clean.startsWith('user:');
    });

    // Default relevance filter: if no user filter specified and current user is set, restrict to relevant rewards
    if (!hasUserFilter && currentUid) {
      rewardList = rewardList.filter(r => {
        return !r.assignees || r.assignees.length === 0 || r.assignees.includes(currentUid);
      });
    }

    // Fallback for reward_type if filter_by was not provided
    if (filters.length === 0 && this._filterType && this._filterType !== 'all') {
      if (this._filterType === 'individual') {
        filters.push('individual');
      } else if (this._filterType === 'family') {
        filters.push('family');
      }
    }

    // Evaluate rewards once for filtering & sorting
    let evaluated = rewardList.map(r => ({
      reward: r,
      eval: this._evaluateReward(r)
    }));

    // Filter out unaffordable (not enough points) if configured
    if (this._config?.show_unaffordable === false) {
      evaluated = evaluated.filter(item => item.eval.enoughPoints);
    }

    // Filter out already redeemed if configured
    if (this._config?.show_redeemed === false) {
      evaluated = evaluated.filter(item => !item.eval.maxReached);
    }

    // Apply variable multi-criteria filters
    if (filters.length > 0) {
      evaluated = evaluated.filter(item => {
        const r = item.reward;
        const ev = item.eval;

        let keep = true;
        for (const f of filters) {
          const negate = f.startsWith('!');
          const filterName = (negate ? f.substring(1) : f).toLowerCase().trim();
          let match = false;

          if (filterName === 'all') {
            match = true;
          } else if (filterName === 'individual') {
            match = !ev.isFamily;
          } else if (filterName === 'family') {
            match = ev.isFamily;
          } else if (filterName === 'affordable') {
            match = ev.enoughPoints;
          } else if (filterName === 'unaffordable') {
            match = !ev.enoughPoints;
          } else if (filterName === 'redeemable') {
            match = ev.canRedeem;
          } else if (filterName === 'locked') {
            match = !ev.canRedeem && !ev.maxReached && !ev.expired;
          } else if (filterName === 'pending') {
            match = !!r.redemption_request;
          } else if (filterName === 'mine' || filterName === 'current_user') {
            match = !!currentUid && (!r.assignees || r.assignees.length === 0 || r.assignees.includes(currentUid));
          } else if (filterName === 'single') {
            match = r.redemption_mode === 'single';
          } else if (filterName === 'multiple') {
            match = r.redemption_mode !== 'single';
          } else if (filterName === 'expired') {
            match = ev.expired;
          } else if (filterName.startsWith('user:')) {
            const targetUser = this._normalize(filterName.substring(5).trim());
            if (targetUser === 'all') {
              match = true;
            } else {
              const assignees = r.assignees || [];
              match = assignees.some(uid => {
                if (this._normalize(uid) === targetUser) return true;
                const userName = this.users && this.users[uid] ? this._normalize(this.users[uid].name) : '';
                return userName === targetUser || userName.includes(targetUser);
              });
            }
          } else {
            // Unknown filter ignored/passed
            match = true;
          }

          if (negate) match = !match;
          if (!match) {
            keep = false;
            break;
          }
        }
        return keep;
      });
    }

    // Filter by search term
    if (this._searchTerm && this._searchTerm.trim() !== '') {
      const term = this._normalize(this._searchTerm.trim());
      evaluated = evaluated.filter(item => {
        const name = this._normalize(item.reward.name || '');
        const desc = this._normalize(item.reward.description || '');
        return name.includes(term) || desc.includes(term);
      });
    }

    // Sort evaluated rewards
    const sortBy = (this._config?.sort_by || this._sortBy || 'progress').toLowerCase().trim();
    const sortOrder = (this._config?.sort_order || this._sortOrder || 'desc').toLowerCase().trim();
    const isAsc = sortOrder === 'asc';

    evaluated.sort((a, b) => {
      let comparison = 0;
      if (sortBy === 'progress') {
        const getTier = (ev) => {
          if (ev.canRedeem) return 1;
          if (ev.enoughPoints) return 2;
          return 3;
        };
        const tierA = getTier(a.eval);
        const tierB = getTier(b.eval);
        if (tierA !== tierB) {
          return tierA - tierB;
        }
        // Prioritize redeemable individual rewards over family rewards
        if (tierA === 1) {
          const aIsFamily = a.eval.isFamily ? 1 : 0;
          const bIsFamily = b.eval.isFamily ? 1 : 0;
          if (aIsFamily !== bIsFamily) {
            return aIsFamily - bIsFamily;
          }
        }
        const progressDiff = (a.eval.progressPercent || 0) - (b.eval.progressPercent || 0);
        if (progressDiff !== 0) {
          return isAsc ? progressDiff : -progressDiff;
        }
        const pointsDiff = (a.reward.points || 0) - (b.reward.points || 0);
        return isAsc ? pointsDiff : -pointsDiff;
      } else if (sortBy === 'redeemable') {
        const getTier = (ev) => {
          if (ev.canRedeem) return 1;
          if (ev.enoughPoints) return 2;
          return 3;
        };
        const tierA = getTier(a.eval);
        const tierB = getTier(b.eval);
        if (tierA !== tierB) {
          return tierA - tierB;
        }
        // Prioritize redeemable individual rewards over family rewards
        if (tierA === 1) {
          const aIsFamily = a.eval.isFamily ? 1 : 0;
          const bIsFamily = b.eval.isFamily ? 1 : 0;
          if (aIsFamily !== bIsFamily) {
            return aIsFamily - bIsFamily;
          }
        }
        comparison = (a.reward.name || '').localeCompare(b.reward.name || '');
      } else if (sortBy === 'name' || sortBy === 'alphabet') {
        comparison = (a.reward.name || '').localeCompare(b.reward.name || '');
      } else if (sortBy === 'due_date' || sortBy === 'expiration') {
        const dateA = a.reward.expires_at || '9999-12-31';
        const dateB = b.reward.expires_at || '9999-12-31';
        comparison = dateA.localeCompare(dateB);
      } else if (sortBy === 'points') {
        comparison = (a.reward.points || 0) - (b.reward.points || 0);
      } else {
        comparison = (a.reward.name || '').localeCompare(b.reward.name || '');
      }

      return isAsc ? comparison : -comparison;
    });

    const rawItemsPerPage = (this._config?.items_per_page !== undefined && this._config?.items_per_page !== null)
      ? (parseInt(this._config.items_per_page, 10) || 0)
      : 10;
    const columns = Math.min(4, Math.max(1, parseInt(this._config?.columns, 10) || 1));
    const itemsPerPage = (rawItemsPerPage > 0 && columns > 1)
      ? Math.ceil(rawItemsPerPage / columns) * columns
      : rawItemsPerPage;
    const totalItems = evaluated.length;
    let paginatedItems = evaluated;
    let paginationHtml = '';

    if (itemsPerPage > 0 && totalItems > 0) {
      const totalPages = Math.max(1, Math.ceil(totalItems / itemsPerPage));
      if (this.currentPage > totalPages) {
        this.currentPage = totalPages;
      }
      const startIndex = (this.currentPage - 1) * itemsPerPage;
      paginatedItems = evaluated.slice(startIndex, startIndex + itemsPerPage);

      if (totalItems > itemsPerPage) {
        paginationHtml = `
          <div class="pagination">
            <ha-button id="btn-prev-page" ${this.currentPage === 1 ? 'disabled' : ''}>${this.localize('prev')}</ha-button>
            <span style="font-size: 14px; color: var(--secondary-text-color); font-weight: 500;">${this.localize('page')} ${this.currentPage} / ${totalPages}</span>
            <ha-button id="btn-next-page" ${this.currentPage === totalPages ? 'disabled' : ''}>${this.localize('next')}</ha-button>
          </div>
        `;
      }
    }

    if (evaluated.length === 0) {
      gridWrapper.innerHTML = `<div class="empty-view">${this.localize('empty_filter')}</div>`;
    } else {
      gridWrapper.innerHTML = `
        <div class="reward-list ${columns > 1 ? 'grid' : ''}">
          ${paginatedItems.map(({ reward: r, eval: e }) => this._renderRewardCard(r, e, currentUid)).join('')}
        </div>
      `;
    }

    if (paginationWrapper) {
      paginationWrapper.innerHTML = paginationHtml;
    }

    this._bindGridEvents();
  }

  /**
   * Generates the HTML for a single reward card.
   * @param {object} r - Reward object.
   * @param {object} e - Evaluation result.
   * @param {string|null} currentUid - ID of the logged in user.
   * @returns {string} HTML markup for reward card.
   */
  _renderRewardCard(r, e, currentUid) {
    const {
      colorDone,
      colorInProgress,
      colorOverdue,
      colorDue,
      transpDone,
      transpInProgress,
      transpOverdue,
      transpDue
    } = this._getThemeColors();

    const isFamily = e.isFamily;
    const req = r.redemption_request;
    const hasReq = !!req;
    const approvals = req?.approvals || [];
    const hasUserApproved = currentUid ? approvals.includes(currentUid) : false;

    let lockReason = null;
    const lockReasons = [];

    if (e.cooldownActive && r.redemption_mode !== 'single' && r.cooldown_hours > 0) {
      const cooldownStr = this.localize('cooldown_active', { remaining: e.cooldownRemainingFormatted });
      lockReasons.push({ text: cooldownStr, icon: 'mdi:timer-sand', type: 'cooldown' });
    }

    if (e.timeRestricted && (r.start_time || r.end_time)) {
      let timeStr = "";
      if (r.start_time && r.end_time) {
        timeStr = this.localize('time_restriction', { start: r.start_time, end: r.end_time });
      } else if (r.end_time) {
        timeStr = this.localize('time_restriction_after', { end: r.end_time });
      } else if (r.start_time) {
        timeStr = this.localize('time_restriction_before', { start: r.start_time });
      }
      lockReasons.push({ text: timeStr, icon: 'mdi:clock-alert-outline', type: 'time' });
    }

    if (e.weekdayRestricted && r.allowed_weekdays && r.allowed_weekdays.length > 0 && r.allowed_weekdays.length < 7) {
      const daysStr = r.allowed_weekdays.map(d => this.localize(`weekday_${d}`) || '').join(', ');
      const weekdayStr = this.localize('weekday_restriction', { days: daysStr });
      lockReasons.push({ text: weekdayStr, icon: 'mdi:calendar-alert', type: 'weekday' });
    }

    if (e.expired && r.expires_at) {
      const expStr = this.localize('expires_in', { date: r.expires_at });
      lockReasons.push({ text: expStr, icon: 'mdi:calendar-remove', type: 'expiration' });
    }

    if (lockReasons.length > 0) {
      lockReason = lockReasons[0];
    }

    const isLocked = !e.canRedeem && (lockReason !== null);

    let borderColor = colorInProgress;
    let transparency = transpInProgress;
    let isUnredeemable = false;

    if (hasReq) {
      borderColor = colorDue;
      transparency = transpDue;
    } else if (e.canRedeem) {
      borderColor = colorDone;
      transparency = transpDone;
    } else if (isLocked) {
      borderColor = colorOverdue;
      transparency = transpOverdue;
    } else {
      borderColor = colorInProgress;
      transparency = transpInProgress;
      isUnredeemable = true;
    }

    const hoverTransparency = Math.min(100, transparency + 7);
    let itemStyle = `--status-color: ${borderColor}; --status-transparency: ${100 - transparency}%; --status-transparency-hover: ${100 - hoverTransparency}%;`;
    if (isUnredeemable) {
      itemStyle += ' opacity: 0.75;';
    }

    const tags = [];
    if (isFamily) {
      tags.push(`
        <ha-icon icon="mdi:account-group" style="--mdc-icon-size: 15px; opacity: 0.8; flex-shrink: 0;" title="${this.localize('family_reward')}"></ha-icon>
      `);
    }

    // Render active restriction icons into title tags with tooltip and mobile tap feedback
    lockReasons.forEach(lr => {
      tags.push(`
        <span class="tag tag-restriction tag-danger" title="${lr.text}" data-tooltip="${lr.text}">
          <ha-icon icon="${lr.icon}" style="--mdc-icon-size: 12px;"></ha-icon>
        </span>
      `);
    });

    if (hasReq) {
      tags.push(`
        <span class="tag tag-pending" data-approval-id="${r.id}" style="cursor: pointer;" title="${this.localize('approval_modal_title')}">
          <ha-icon icon="mdi:account-clock" style="--mdc-icon-size: 12px;"></ha-icon>
          ${approvals.length}/${req.participants.length}
        </span>
      `);
    }

    const tagsHtml = tags.join('');

    const cardStateClass = hasReq
      ? 'pending-approval'
      : (e.canRedeem ? 'redeemable' : (isLocked ? 'locked' : 'unredeemable'));

    let actionsHtml = '';
    if (hasReq) {
      if (hasUserApproved) {
        actionsHtml = `
          <button class="btn-cancel-request" data-cancel-id="${r.id}" title="${this.localize('cancel_request')}">
            ${this.localize('cancel_request')}
          </button>
          <button class="btn-approval-details" data-approval-id="${r.id}">
            <ha-icon icon="mdi:account-group" style="--mdc-icon-size: 14px;"></ha-icon>
            ${this.localize('approved')}
          </button>
        `;
      } else {
        actionsHtml = `
          <button class="btn-cancel-request" data-cancel-id="${r.id}">
            ${this.localize('decline')}
          </button>
          <button class="btn-approve" data-approve-id="${r.id}">
            <ha-icon icon="mdi:thumb-up" style="--mdc-icon-size: 14px;"></ha-icon>
            ${this.localize('approve', { share: req.required_share || e.equalShare })}
          </button>
        `;
      }
    } else if (e.canRedeem) {
      actionsHtml = `
        <button type="button" class="btn-redeem" data-id="${r.id}" title="${this.localize('redeem')}">
          <ha-icon icon="mdi:gift-outline" class="redeem-icon"></ha-icon>
          <span class="redeem-text">${this.localize('redeem')}</span>
        </button>
      `;
    } else if (isLocked) {
      actionsHtml = `
        <button type="button" class="btn-locked" data-lock-id="${r.id}" data-reward-name="${r.name}" data-lock-reason="${lockReasons.map(lr => lr.text).join(' | ')}" title="${lockReasons.map(lr => lr.text).join(' | ')}">
          <ha-icon icon="mdi:lock-outline" class="lock-icon"></ha-icon>
          <span class="lock-text">${this.localize('locked')}</span>
        </button>
      `;
    }

    return `
      <div class="reward-item ${cardStateClass}" style="${itemStyle}">
        <div class="reward-info">
          <ha-icon icon="${r.icon || 'mdi:gift'}" class="reward-main-icon" style="flex-shrink: 0;"></ha-icon>
          <div class="reward-text">
            <div class="reward-title">
              <span title="${r.name}">${r.name}</span>
              ${tagsHtml}
            </div>
            <div class="reward-meta">
              ${r.description ? `<span class="reward-desc-text" title="${r.description}">${r.description}</span> &bull; ` : ''}
              <span>${this.localize('points_needed', { current: e.progressPoints, required: e.requiredPoints })}</span>
              ${!e.enoughPoints ? ` &bull; <span class="pts-needed-text">${this.localize('not_enough_points', { needed: Math.round((e.requiredPoints - e.progressPoints) * 2) / 2 })}</span>` : ''}
            </div>
            <div class="progress-track ${isFamily && e.participants && e.participants.length > 1 ? 'stacked' : ''}" ${isFamily && e.participants && e.participants.length > 1 ? `title="${this.localize('combined_points_breakdown', { breakdown: e.combinedBreakdown })}"` : ''}>
              ${isFamily && e.participants && e.participants.length > 1 ? `
                <div class="progress-fill own" style="width: ${e.ownPercent}%;"></div>
                <div class="progress-fill others" style="width: ${e.othersPercent}%;"></div>
              ` : `
                <div class="progress-fill ${e.progressPercent >= 100 ? 'complete' : ''}" style="width: ${e.progressPercent}%;"></div>
              `}
            </div>
          </div>
        </div>

        ${(hasReq || e.canRedeem || isLocked) ? `
          <div class="actions">
            ${actionsHtml}
          </div>
        ` : ''}
      </div>
    `;
  }

  /**
   * Binds interaction events for reward cards and pagination controls.
   */
  _bindGridEvents() {
    const btnPrev = this.shadowRoot.getElementById('btn-prev-page');
    if (btnPrev) {
      btnPrev.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this.currentPage = Math.max(1, this.currentPage - 1);
        this._renderGrid();
      });
    }

    const btnNext = this.shadowRoot.getElementById('btn-next-page');
    if (btnNext) {
      btnNext.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this.currentPage++;
        this._renderGrid();
      });
    }

    this.shadowRoot.querySelectorAll('.btn-redeem').forEach(btn => {
      btn.addEventListener('click', (ev) => {
        const rewardId = ev.currentTarget.dataset.id;
        this._handleRedeemClick(rewardId);
      });
    });

    this.shadowRoot.querySelectorAll('.btn-approve').forEach(btn => {
      btn.addEventListener('click', (ev) => {
        const rewardId = ev.currentTarget.dataset.approveId;
        const currentUid = this._getCurrentUserId();
        this._callRedeemWS(rewardId, currentUid);
      });
    });

    this.shadowRoot.querySelectorAll('[data-cancel-id]').forEach(btn => {
      btn.addEventListener('click', (ev) => {
        const rewardId = ev.currentTarget.dataset.cancelId;
        this._callCancelRequestWS(rewardId);
      });
    });

    this.shadowRoot.querySelectorAll('[data-approval-id]').forEach(el => {
      el.addEventListener('click', (ev) => {
        const rewardId = ev.currentTarget.dataset.approvalId;
        this._activeRewardForApproval = this.rewards ? this.rewards[rewardId] : null;
        this._approvalModalOpen = true;
        this._updateModals();
      });
    });

    this.shadowRoot.querySelectorAll('.btn-locked').forEach(btn => {
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const reason = btn.getAttribute('data-lock-reason') || '';
        const rewardName = btn.getAttribute('data-reward-name') || '';
        this._showLockReasonModal(rewardName, reason);
      });
    });

    this.shadowRoot.querySelectorAll('.tag-restriction').forEach(tag => {
      tag.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const text = tag.getAttribute('data-tooltip') || tag.getAttribute('title');
        if (text) {
          this._showToast(text);
        }
      });
    });
  }

  /**
   * Updates state and inner HTML for approval and confirmation modals.
   */
  _updateModals() {
    const approvalModal = this.shadowRoot.getElementById('approval-modal');
    const approvalContent = this.shadowRoot.getElementById('approval-modal-content');
    if (approvalModal && approvalContent) {
      if (this._approvalModalOpen && this._activeRewardForApproval) {
        approvalModal.classList.add('open');
        approvalContent.innerHTML = this._getApprovalModalContent();
        this._bindApprovalModalEvents();
      } else {
        approvalModal.classList.remove('open');
        approvalContent.innerHTML = '';
      }
    }

    const confirmModal = this.shadowRoot.getElementById('confirm-modal');
    const confirmContent = this.shadowRoot.getElementById('confirm-modal-content');
    if (confirmModal && confirmContent) {
      if (this._confirmModalOpen && this._confirmModalConfig) {
        confirmModal.classList.add('open');
        confirmContent.innerHTML = `
          <h3 style="margin: 0; font-size: 18px; font-weight: 500; display: flex; align-items: center; gap: 10px;">
            <ha-icon icon="${this._confirmModalConfig.icon || 'mdi:gift-outline'}" style="color: ${this._confirmModalConfig.confirmVariant === 'danger' ? 'var(--status-color-overdue)' : 'var(--status-color-in-progress)'}; --mdc-icon-size: 22px;"></ha-icon>
            <span>${this._confirmModalConfig.title}</span>
          </h3>
          <p style="margin: 0; font-size: 14px; line-height: 1.5; color: var(--primary-text-color);">
            ${this._confirmModalConfig.message}
          </p>
          <div style="display: flex; justify-content: flex-end; align-items: center; gap: 10px; margin-top: 8px;">
            ${!this._confirmModalConfig.hideCancel ? `
              <ha-button appearance="plain" variant="brand" id="btn-confirm-cancel">
                ${this.localize('cancel') || 'Abbrechen'}
              </ha-button>
            ` : ''}
            <ha-button raised id="btn-confirm-ok" ${this._confirmModalConfig.confirmVariant === 'danger' ? 'variant="danger" class="btn-danger"' : ''}>
              ${this._confirmModalConfig.confirmText}
            </ha-button>
          </div>
        `;
        this._bindConfirmModalEvents();
      } else {
        confirmModal.classList.remove('open');
        confirmContent.innerHTML = '';
      }
    }

  }

  /**
   * Displays the celebratory confirmation modal with animations and confetti.
   * @param {object} reward - The redeemed reward object.
   * @param {object} [evalRes] - Evaluation results for points and participants.
   */
  _showCelebration(reward, evalRes) {
    const isFamily = evalRes?.isFamily || (reward.reward_type === 'family');
    const points = reward.points || 0;
    const share = evalRes?.equalShare || points;
    const participants = evalRes?.participants || [];

    let metaText = `-${points} ${this.localize('points') || 'Pkt.'}`;
    if (isFamily && participants.length > 1) {
      metaText = this.localize('celebration_family_share', { share, count: participants.length });
    }

    const modal = this.shadowRoot.getElementById('modal-celebration');
    if (modal) {
      modal.open({
        title: this.localize('celebration_title'),
        subtitle: this.localize('celebration_subtitle'),
        name: reward.name,
        description: reward.description || this.localize('celebration_enjoy'),
        icon: reward.icon || 'mdi:gift',
        points: metaText,
        isNegative: true,
        hass: this._hass
      });
    }
    this._showToast(this.localize('redeem_success', { name: reward?.name || '' }));
  }

  /**
   * Builds the inner HTML content for the multi-user approval modal.
   * @returns {string} Approval modal HTML.
   */
  _getApprovalModalContent() {
    if (!this._activeRewardForApproval) return '';
    const r = this._activeRewardForApproval;
    const req = r.redemption_request || {};
    const participants = req.participants || (r.assignees && r.assignees.length > 0 ? r.assignees : Object.keys(this.users || {}));
    const approvals = req.approvals || [];
    const share = req.required_share || (Math.round((r.points / Math.max(1, participants.length)) * 2) / 2);

    return `
      <h3 style="margin: 0;">${this.localize('approval_modal_title')}</h3>
      <p style="margin: 0; font-size: 13px; color: var(--secondary-text-color);">
        <strong>${r.name}</strong> &bull; ${this.localize('equal_share_info', { share })}
      </p>
      <div style="font-size: 12px; font-weight: bold; color: var(--status-color-in-progress); margin-top: -6px;">
        ${this.localize('approval_pending', { approved: approvals.length, total: participants.length })}
      </div>
      <div style="display: flex; flex-direction: column; gap: 8px; margin: 8px 0; max-height: 280px; overflow-y: auto;">
        ${participants.map(uid => {
      const name = this._getUserName(uid);
      const pts = Math.round((this.total_points[uid] || 0) * 2) / 2;
      const hasApproved = approvals.includes(uid);
      const hasEnough = pts >= share;
      return `
            <div class="approval-participant-row">
              <div style="display: flex; flex-direction: column; gap: 2px;">
                <span style="font-weight: 500; font-size: 13px;">${name}</span>
                <span style="font-size: 11px; color: var(--secondary-text-color);">${pts} / ${share} Pkt.</span>
              </div>
              <div>
                ${hasApproved ? `
                  <span class="status-approved">
                    <ha-icon icon="mdi:check-circle" style="--mdc-icon-size: 16px;"></ha-icon>
                    ${this.localize('approved')}
                  </span>
                ` : (hasEnough ? `
                  <button class="btn-modal-approve" data-id="${r.id}" data-uid="${uid}">
                    <ha-icon icon="mdi:thumb-up" style="--mdc-icon-size: 14px;"></ha-icon>
                    Als ${name} zustimmen
                  </button>
                ` : `
                  <span class="status-insufficient">
                    <ha-icon icon="mdi:alert-circle" style="--mdc-icon-size: 14px;"></ha-icon>
                    Zu wenig Punkte
                  </span>
                `)}
              </div>
            </div>
          `;
    }).join('')}
      </div>
      <div style="display: flex; justify-content: flex-end; align-items: center; margin-top: 10px;">
        <ha-button appearance="plain" variant="brand" id="btn-close-approval-modal">${this.localize('cancel') || 'Schließen'}</ha-button>
      </div>
    `;
  }

  /**
   * Binds action handlers inside the approval modal.
   */
  _bindApprovalModalEvents() {
    this.shadowRoot.querySelectorAll('.btn-modal-approve').forEach(btn => {
      btn.addEventListener('click', (ev) => {
        const rewardId = ev.currentTarget.dataset.id;
        const uid = ev.currentTarget.dataset.uid;
        this._callRedeemWS(rewardId, uid);
      });
    });

    const closeApprovalModal = this.shadowRoot.getElementById('btn-close-approval-modal');
    if (closeApprovalModal) {
      closeApprovalModal.addEventListener('click', () => {
        this._approvalModalOpen = false;
        this._activeRewardForApproval = null;
        this._updateModals();
      });
    }
  }

  /**
   * Binds action handlers inside the confirmation modal.
   */
  _bindConfirmModalEvents() {
    const btnConfirmOk = this.shadowRoot.getElementById('btn-confirm-ok');
    if (btnConfirmOk && this._confirmModalConfig && this._confirmModalConfig.onConfirm) {
      btnConfirmOk.addEventListener('click', () => {
        const action = this._confirmModalConfig?.onConfirm;
        this._closeConfirmModal();
        if (action) action();
      });
    }

    const btnConfirmCancel = this.shadowRoot.getElementById('btn-confirm-cancel');
    if (btnConfirmCancel) {
      btnConfirmCancel.addEventListener('click', () => {
        this._closeConfirmModal();
      });
    }
  }
}

/**
 * GUI configuration editor for TaskOrganizerRewards card.
 */
class TaskOrganizerRewardsEditor extends HTMLElement {
  setConfig(config) {
    this._config = config;
    this._render();
  }

  set hass(hass) {
    this._hass = hass;
    this._render();
  }

  /**
   * Helper to localize keys using card dictionary.
   * @param {string} key - Translation key.
   * @returns {string} Translated string.
   */
  localize(key) {
    return TaskOrganizerRewards._localize(this._hass, key);
  }

  _render() {
    if (!this._config || !this._hass) return;
    if (this._rendered) {
      this._updateUI();
      return;
    }

    const columns = Math.min(4, Math.max(1, parseInt(this._config?.columns, 10) || 1));
    const rawItemsPerPage = this._config?.items_per_page !== undefined ? parseInt(this._config.items_per_page, 10) : 10;
    const effectiveItemsPerPage = (rawItemsPerPage > 0 && columns > 1)
      ? Math.ceil(rawItemsPerPage / columns) * columns
      : rawItemsPerPage;

    this.innerHTML = `
      <div class="card-config">
        <div style="margin-bottom: 16px; display: flex; align-items: center; gap: 8px; padding: 12px; background: var(--secondary-background-color); border-radius: 8px; border: 1px solid var(--divider-color);">
          <ha-icon icon="mdi:help-circle-outline" style="color: var(--primary-color);"></ha-icon>
          <a href="https://github.com/PatrickvonWiegen/TaskOrganizer/blob/main/README.md#7-rewards-task-organizer-rewards" target="_blank" rel="noreferrer" style="color: var(--primary-color); text-decoration: none; font-weight: 500;">
            ${this.localize('help_link')}
          </a>
        </div>

        <ha-input label="${this.localize('title_lbl')}" value="${this._config.title || this.localize('title')}" configValue="title"></ha-input>

        <div style="display: flex; gap: 8px;">
          <ha-input label="${this.localize('height_lbl')}" placeholder="auto" value="${this._config.card_height || ''}" configValue="card_height" style="flex:1"></ha-input>
          <ha-input label="${this.localize('width_lbl')}" placeholder="100%" value="${this._config.card_width || ''}" configValue="card_width" style="flex:1"></ha-input>
        </div>

        <ha-input id="input-items-per-page" label="${this.localize('items_per_page_lbl')}" type="number" min="${columns}" step="${columns}" value="${effectiveItemsPerPage}" configValue="items_per_page"></ha-input>

        <div class="slider-field">
          <div class="slider-label-row">
            <span>${this.localize('columns_lbl')}</span>
            <span class="slider-val" id="columns-val">${columns}</span>
          </div>
          <ha-slider
            id="slider-columns"
            pin
            labeled
            min="1"
            max="4"
            step="1"
            value="${columns}"
            configValue="columns"
          ></ha-slider>
        </div>

        <div class="checkbox-container">
          ${renderCheckbox({ label: this.localize('show_search_lbl'), checked: this._config.show_search !== false, configValue: 'show_search' })}
          ${renderCheckbox({ label: this.localize('show_points_lbl'), checked: this._config.show_points !== false && this._config.show_balance !== false, configValue: 'show_points' })}
          ${renderCheckbox({ label: this.localize('show_unaffordable_lbl'), checked: this._config.show_unaffordable !== false, configValue: 'show_unaffordable' })}
        </div>

        <ha-input label="${this.localize('sort_by_lbl')}" placeholder="${this.localize('sort_by_placeholder')}" value="${this._config.sort_by || 'progress'}" configValue="sort_by" style="width: 100%; margin-top: 8px;"></ha-input>
        <ha-input label="${this.localize('sort_order_lbl')}" placeholder="${this.localize('sort_order_placeholder')}" value="${this._config.sort_order || 'desc'}" configValue="sort_order" style="width: 100%;"></ha-input>
        <ha-input label="${this.localize('filter_by_lbl')}" placeholder="${this.localize('filter_by_placeholder')}" helper="${this.localize('filter_by_helper')}" value="${this._config.filter_by || ''}" configValue="filter_by" style="width: 100%;"></ha-input>
      </div>
      <style>
        .card-config { display: flex; flex-direction: column; gap: 12px; }
        .card-config ha-input { display: block; width: 100%; }
        .slider-field {
          display: flex;
          flex-direction: column;
          gap: 4px;
          margin-top: 4px;
        }
        .slider-label-row {
          display: flex;
          justify-content: space-between;
          align-items: center;
          font-size: 14px;
          color: var(--primary-text-color);
        }
        .slider-val {
          font-weight: 600;
          color: var(--primary-color);
        }
        ha-slider {
          width: 100%;
        }
        .checkbox-container {
          display: flex;
          flex-direction: column;
          gap: 10px;
          margin-top: 4px;
          align-items: flex-start;
          justify-content: flex-start;
          width: 100%;
        }
        ha-formfield, ha-checkbox {
          display: flex;
          align-items: center;
          justify-content: flex-start;
          align-self: flex-start;
          margin: 0;
          padding: 0;
          text-align: left;
          width: auto;
        }
      </style>
    `;

    this._rendered = true;
    this.querySelectorAll('ha-input').forEach(el => el.addEventListener('input', ev => this._valueChanged(ev)));
    this.querySelectorAll('ha-checkbox').forEach(el => el.addEventListener('change', ev => this._valueChanged(ev)));
    this.querySelectorAll('ha-slider').forEach(el => {
      el.addEventListener('change', ev => this._valueChanged(ev));
      el.addEventListener('input', ev => this._valueChanged(ev));
      el.addEventListener('value-changed', ev => this._valueChanged(ev));
    });
    const sliderCol = this.querySelector('#slider-columns');
    if (sliderCol) {
      sliderCol.value = Math.min(4, Math.max(1, parseInt(this._config.columns, 10) || 1));
    }
    this._updateUI();
  }

  _updateUI() {
    if (!this._rendered) return;
    this.querySelectorAll('[configValue]').forEach(el => {
      const key = el.getAttribute('configValue');
      const value = this._config ? this._config[key] : undefined;
      if (el.tagName === 'HA-CHECKBOX') {
        if (key === 'show_points') {
          el.checked = this._config.show_points !== false && this._config.show_balance !== false;
        } else {
          el.checked = value !== false;
        }
      } else if (key === 'items_per_page') {
        const cols = Math.min(4, Math.max(1, parseInt(this._config?.columns, 10) || 1));
        let itemsVal = value !== undefined ? parseInt(value, 10) : 10;
        if (cols > 1 && itemsVal % cols !== 0) {
          itemsVal = Math.ceil(itemsVal / cols) * cols;
        }
        el.value = itemsVal;
        el.min = cols;
        el.step = cols;
      } else if (el.tagName === 'HA-SLIDER') {
        const colVal = Math.min(4, Math.max(1, parseInt(value, 10) || 1));
        el.value = colVal;
        const valLabel = this.querySelector('#columns-val');
        if (valLabel) valLabel.textContent = colVal;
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
    if (!configValue) return;
    let newValue = (target.value !== undefined) ? target.value : ev.detail?.value;

    if (ev.detail && ev.detail.value !== undefined) {
      newValue = ev.detail.value;
    }

    if (target.tagName === 'HA-CHECKBOX') {
      newValue = target.checked;
    } else if (configValue === 'items_per_page') {
      newValue = (newValue === '' || isNaN(newValue)) ? undefined : parseInt(newValue, 10);
      const cols = Math.min(4, Math.max(1, parseInt(this._config.columns, 10) || 1));
      if (newValue !== undefined && cols > 1 && newValue % cols !== 0) {
        newValue = Math.ceil(newValue / cols) * cols;
        target.value = newValue;
      }
    } else if (configValue === 'columns' || target.tagName === 'HA-SLIDER') {
      newValue = (newValue === '' || isNaN(newValue)) ? 1 : Math.min(4, Math.max(1, parseInt(newValue, 10)));
      const valLabel = this.querySelector('#columns-val');
      if (valLabel) valLabel.textContent = newValue;
      const itemsInput = this.querySelector('#input-items-per-page');
      if (itemsInput) {
        itemsInput.min = newValue;
        itemsInput.step = newValue;
        const curItems = parseInt(itemsInput.value, 10);
        if (curItems > 0 && newValue > 1 && curItems % newValue !== 0) {
          const adjustedItems = Math.ceil(curItems / newValue) * newValue;
          itemsInput.value = adjustedItems;
          this._config.items_per_page = adjustedItems;
        }
      }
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

try { customElements.define('task-organizer-rewards-editor', TaskOrganizerRewardsEditor); } catch (e) { if (!e.message.includes('already been used')) { throw e; } }
try { customElements.define('task-organizer-rewards', TaskOrganizerRewards); } catch (e) { if (!e.message.includes('already been used')) { throw e; } }
