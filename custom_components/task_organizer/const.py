"""Konstanten für die TaskOrganizer Integration."""

# Domain of the integration
DOMAIN = "task_organizer"

# Configuration keys
CONF_NAME = "name"

# Storage Constants
STORAGE_KEY = f"{DOMAIN}.storage"
STORAGE_VERSION = 1
STORAGE_KEY_AUDIT_LOG = f"{DOMAIN}.audit_log"

# Default colors for the frontend
DEFAULT_COLOR_DONE = "#4CAF50"     # Green
DEFAULT_COLOR_DUE = "#FFC107"      # Yellow/Orange
DEFAULT_COLOR_OVERDUE = "#F44336"  # Red
DEFAULT_OVERDUE_DAYS = 5
DEFAULT_ENABLE_INTERVAL_SUGGESTIONS = True
DEFAULT_INTERVAL_DEVIATION_THRESHOLD = 20
DEFAULT_ENABLE_POINTS_SUGGESTIONS = True
DEFAULT_POINTS_DEVIATION_THRESHOLD = 20
DEFAULT_ENABLE_ASSIGNEES_SUGGESTIONS = True
DEFAULT_ASSIGNEES_DEVIATION_THRESHOLD = 50
DEFAULT_SHOW_COMPLETION_ANIMATION = True

# Event names
EVENT_TASK_UPDATED = "task_organizer_updated"
EVENT_LEADERBOARD_CHANGED = "task_organizer_leaderboard_changed"
EVENT_TASK_COMPLETED = "task_organizer_task_completed"
EVENT_TASK_CREATED = "task_organizer_task_created"
EVENT_RESET = "task_organizer_reset"
EVENT_REWARD_CREATED = "task_organizer_reward_created"
EVENT_REWARD_REDEEMED = "task_organizer_reward_redeemed"
EVENT_REWARD_AVAILABLE = "task_organizer_reward_available"
EVENT_TASK_APPROVAL_REQUESTED = "task_organizer_task_approval_requested"
EVENT_TASK_APPROVAL_RESOLVED = "task_organizer_task_approval_resolved"

# WebSocket Command Types
WS_TYPE_GET_DATA = "task_organizer/get_data"
WS_TYPE_COMPLETE_TASK = "task_organizer/complete_task"
WS_TYPE_ADD_TASK = "task_organizer/add_task"
WS_TYPE_EDIT_TASK = "task_organizer/edit_task"
WS_TYPE_DELETE_TASK = "task_organizer/delete_task"
WS_TYPE_PAUSE_TASK = "task_organizer/pause_task"
WS_TYPE_UPDATE_POINTS = "task_organizer/update_points"
WS_TYPE_FACTORY_RESET = "task_organizer/factory_reset"
WS_TYPE_UPDATE_SETTINGS = "task_organizer/update_settings"
WS_TYPE_DELETE_HISTORY_ITEM = "task_organizer/delete_history_item"
WS_TYPE_EDIT_HISTORY_ITEM = "task_organizer/edit_history_item"
WS_TYPE_IMPORT_TASKS = "task_organizer/import_tasks"
WS_TYPE_ADD_TEMPLATE = "task_organizer/add_template"
WS_TYPE_EDIT_TEMPLATE = "task_organizer/edit_template"
WS_TYPE_DELETE_TEMPLATE = "task_organizer/delete_template"
WS_TYPE_ADD_REWARD = "task_organizer/add_reward"
WS_TYPE_EDIT_REWARD = "task_organizer/edit_reward"
WS_TYPE_DELETE_REWARD = "task_organizer/delete_reward"
WS_TYPE_REDEEM_REWARD = "task_organizer/redeem_reward"
WS_TYPE_CANCEL_REWARD_REQUEST = "task_organizer/cancel_reward_request"
WS_TYPE_APPROVE_TASK = "task_organizer/approve_task"
WS_TYPE_REJECT_TASK = "task_organizer/reject_task"
WS_TYPE_GET_TASK_AUDIT_LOG = "task_organizer/get_task_audit_log"
WS_TYPE_CLEAR_AUDIT_LOG = "task_organizer/clear_audit_log"

# Service Names
SERVICE_RESET_MONTHLY_POINTS = "reset_monthly_points"
SERVICE_COMPLETE_TASK_BY_NAME = "complete_task_by_name"
SERVICE_ADD_TASK = "add_task"
SERVICE_FACTORY_RESET = "factory_reset"
SERVICE_SET_TASK_DUE_BY_NAME = "set_task_due_by_name"
SERVICE_PAUSE_TASK_BY_NAME = "pause_task_by_name"
SERVICE_REMOVE_TASK_BY_NAME = "remove_task_by_name"
SERVICE_EDIT_TASK_BY_NAME = "edit_task_by_name"
SERVICE_ADD_TEMPLATE = "add_template"
SERVICE_REMOVE_TEMPLATE_BY_NAME = "remove_template_by_name"
SERVICE_EDIT_TEMPLATE_BY_NAME = "edit_template_by_name"
SERVICE_REDEEM_REWARD = "redeem_reward"
SERVICE_ADD_REWARD = "add_reward"
SERVICE_EDIT_REWARD_BY_NAME = "edit_reward_by_name"
SERVICE_REMOVE_REWARD_BY_NAME = "remove_reward_by_name"
SERVICE_APPROVE_TASK = "approve_task"
SERVICE_REJECT_TASK = "reject_task"