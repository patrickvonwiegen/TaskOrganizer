"""Initialization of the TaskOrganizer integration."""

import copy
import logging
import time
import uuid
from datetime import timedelta
from datetime import datetime
import voluptuous as vol

import os
from aiohttp import web
from homeassistant.components import websocket_api
from homeassistant.components.http import StaticPathConfig, HomeAssistantView
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import EVENT_HOMEASSISTANT_STARTED
from homeassistant.core import HomeAssistant, ServiceCall
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.event import async_track_time_change
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util

from .const import (
    DOMAIN,
    EVENT_TASK_UPDATED,
    EVENT_LEADERBOARD_CHANGED,
    EVENT_TASK_COMPLETED,
    EVENT_TASK_CREATED,
    EVENT_RESET,
    STORAGE_KEY,
    STORAGE_VERSION,
    STORAGE_KEY_AUDIT_LOG,
    DEFAULT_OVERDUE_DAYS,
    DEFAULT_ENABLE_INTERVAL_SUGGESTIONS,
    DEFAULT_INTERVAL_DEVIATION_THRESHOLD,
    DEFAULT_ENABLE_POINTS_SUGGESTIONS,
    DEFAULT_POINTS_DEVIATION_THRESHOLD,
    DEFAULT_ENABLE_ASSIGNEES_SUGGESTIONS,
    DEFAULT_ASSIGNEES_DEVIATION_THRESHOLD,
    WS_TYPE_GET_TASK_AUDIT_LOG,
    WS_TYPE_ADD_TASK,
    WS_TYPE_COMPLETE_TASK,
    WS_TYPE_DELETE_HISTORY_ITEM,
    WS_TYPE_DELETE_TASK,
    WS_TYPE_EDIT_HISTORY_ITEM,
    WS_TYPE_EDIT_TASK,
    WS_TYPE_FACTORY_RESET,
    WS_TYPE_GET_DATA,
    WS_TYPE_IMPORT_TASKS,
    WS_TYPE_PAUSE_TASK,
    WS_TYPE_UPDATE_POINTS,
    WS_TYPE_UPDATE_SETTINGS,
    WS_TYPE_ADD_TEMPLATE,
    WS_TYPE_EDIT_TEMPLATE,
    WS_TYPE_DELETE_TEMPLATE,
    WS_TYPE_CLEAR_AUDIT_LOG,
    SERVICE_ADD_TASK,
    SERVICE_COMPLETE_TASK_BY_NAME,
    SERVICE_RESET_MONTHLY_POINTS,
    SERVICE_FACTORY_RESET,
    SERVICE_SET_TASK_DUE_BY_NAME,
    SERVICE_PAUSE_TASK_BY_NAME,
    SERVICE_REMOVE_TASK_BY_NAME,
    SERVICE_EDIT_TASK_BY_NAME,
    SERVICE_ADD_TEMPLATE,
    SERVICE_REMOVE_TEMPLATE_BY_NAME,
    SERVICE_EDIT_TEMPLATE_BY_NAME,
)

# Global logger for the integration
_LOGGER = logging.getLogger(__name__)

# Supported platforms
PLATFORMS = ["sensor", "button", "calendar"]

class TaskOrganizerImageUploadView(HomeAssistantView):
    """View to handle image uploads for tasks."""
    url = "/api/task_organizer/upload"
    name = "api:task_organizer:upload"
    requires_auth = True

    def __init__(self, hass: HomeAssistant):
        """Initialize the view."""
        self.hass = hass

    async def post(self, request):
        """Handle image upload."""
        try:
            reader = await request.multipart()
            field = await reader.next()
            if field.name != "image":
                return self.json_message("Missing image field", status_code=400)
            
            filename = field.filename
            if not filename:
                return self.json_message("No filename provided", status_code=400)
                
            # Generate a unique filename
            ext = os.path.splitext(filename)[1]
            unique_filename = f"{uuid.uuid4()}{ext}"
            
            # Read all data asynchronously first
            data = await field.read()
            
            media_dir = self.hass.config.path("www", "task_organizer_media")
            filepath = os.path.join(media_dir, unique_filename)
            
            # Perform blocking I/O in an executor
            def _save_file(m_dir, f_path, file_data):
                if not os.path.exists(m_dir):
                    os.makedirs(m_dir, exist_ok=True)
                with open(f_path, "wb") as f:
                    f.write(file_data)
                    
            await self.hass.async_add_executor_job(_save_file, media_dir, filepath, data)
            
            url = f"/local/task_organizer_media/{unique_filename}"
            return self.json({"success": True, "url": url, "name": filename})
            
        except Exception as err:
            _LOGGER.error("Error uploading image: %s", err)
            return self.json_message(f"Error uploading image: {err}", status_code=500)



async def _log_audit_event(hass: HomeAssistant, task_id: str, action: str, user_id: str = None, details: dict = None):
    """Log an event to the task's audit log."""
    if "audit_data" not in hass.data.get(DOMAIN, {}):
        return
        
    audit_data = hass.data[DOMAIN]["audit_data"]
    audit_store = hass.data[DOMAIN]["audit_store"]
    
    if task_id not in audit_data:
        audit_data[task_id] = []
        
    event = {
        "id": str(uuid.uuid4()),
        "action": action,
        "timestamp": dt_util.utcnow().isoformat(),
        "user_id": user_id,
        "details": details or {}
    }
    
    audit_data[task_id].insert(0, event)
    await audit_store.async_save(audit_data)

async def _cleanup_audit_events(hass: HomeAssistant, task_id: str):
    """Remove all audit log events for a task."""
    if "audit_data" not in hass.data.get(DOMAIN, {}):
        return
        
    audit_data = hass.data[DOMAIN]["audit_data"]
    audit_store = hass.data[DOMAIN]["audit_store"]
    
    if task_id in audit_data:
        del audit_data[task_id]
        await audit_store.async_save(audit_data)

async def update_listener(hass: HomeAssistant, entry: ConfigEntry):
    """Called when options are changed via the UI gear icon."""
    # Update the settings in the main data structure
    settings = copy.deepcopy(dict(entry.options))
    settings.setdefault("ignored_deviations", {})
    hass.data[DOMAIN]["data"]["settings"] = settings

    hass.bus.async_fire(EVENT_TASK_UPDATED)


def _calculate_points_per_user(total_points: float, user_count: int) -> float:
    """
    Calculate the fair share of points per user.
    
    :param total_points: The total complexity/points of the task.
    :param user_count: The amount of users that completed the task.
    :return: The rounded points per user.
    """
    if user_count <= 0:
        return 0.0
    return round(total_points / user_count, 1)


def _get_user_id(hass: HomeAssistant, target: str) -> str | None:
    """
    Resolve a user ID from a given string target (which might be an entity_id).
    
    :param hass: The Home Assistant instance.
    :param target: The input string (entity_id or user_id).
    :return: The resolved user ID or the initial string if not an entity.
    """
    if not target:
        return None
        
    if target.startswith("person."):
        state = hass.states.get(target)
        if state and state.attributes.get("user_id"):
            return state.attributes.get("user_id")
            
    return target


def _parse_to_date(val):
    """
    Parse a datetime or date string into a datetime.date object.

    If the string is timezone-aware, converts to local time first before extracting the date.
    :param val: The string or datetime to parse.
    :return: A datetime.date object, or None if parsing fails.
    """
    if not val:
        return None
    try:
        dt = dt_util.parse_datetime(str(val))
        if dt:
            if dt.tzinfo is not None:
                return dt_util.as_local(dt).date()
            return dt.date()
        return datetime.fromisoformat(str(val)).date()
    except (ValueError, TypeError):
        return None


def _fire_leaderboard_event_if_changed(hass: HomeAssistant, old_points: dict, new_points: dict):
    """
    Compares the old and new points. Fires an event if the top 3 user order changes.
    """
    # Sort by points (descending) and then by user_id (ascending) for stable tie-breaking
    old_sorted = sorted(old_points.items(), key=lambda item: (-item[1], item[0]))
    new_sorted = sorted(new_points.items(), key=lambda item: (-item[1], item[0]))
    
    # Get top 3
    old_top_3 = [{"user_id": uid, "points": pts} for uid, pts in old_sorted[:3]]
    new_top_3 = [{"user_id": uid, "points": pts} for uid, pts in new_sorted[:3]]
    
    # Check if the order of user_ids changed in the top 3
    old_order = [item["user_id"] for item in old_top_3]
    new_order = [item["user_id"] for item in new_top_3]
    
    if old_order != new_order:
        # Resolve friendly names for a better event payload experience
        for item in old_top_3 + new_top_3:
            name = item["user_id"]
            for state in hass.states.async_all("person"):
                if state.attributes.get("user_id") == item["user_id"]:
                    name = state.attributes.get("friendly_name", item["user_id"])
                    break
            item["name"] = name
            
        hass.bus.async_fire(EVENT_LEADERBOARD_CHANGED, {
            "old_leaderboard": old_top_3,
            "new_leaderboard": new_top_3,
        })


@websocket_api.websocket_command({vol.Required("type"): WS_TYPE_GET_DATA})
@websocket_api.async_response
async def ws_get_data(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict):
    """
    Handle the websocket request to get all task organizer data.
    
    :param hass: The Home Assistant instance.
    :param connection: The active websocket connection.
    :param msg: The incoming message payload.
    """
    data = hass.data[DOMAIN]["data"]
    
    # Get options from ConfigEntry and inject as 'settings'
    entry = hass.config_entries.async_entries(DOMAIN)[0]
    
    # Create a copy to avoid accidentally modifying the original dictionary
    response_data = dict(data)
    settings = copy.deepcopy(dict(entry.options))
    settings.setdefault("overdue_days", DEFAULT_OVERDUE_DAYS)
    settings.setdefault("enable_interval_suggestions", DEFAULT_ENABLE_INTERVAL_SUGGESTIONS)
    settings.setdefault("interval_deviation_threshold", DEFAULT_INTERVAL_DEVIATION_THRESHOLD)
    settings.setdefault("enable_points_suggestions", DEFAULT_ENABLE_POINTS_SUGGESTIONS)
    settings.setdefault("points_deviation_threshold", DEFAULT_POINTS_DEVIATION_THRESHOLD)
    settings.setdefault("enable_assignees_suggestions", DEFAULT_ENABLE_ASSIGNEES_SUGGESTIONS)
    settings.setdefault("assignees_deviation_threshold", DEFAULT_ASSIGNEES_DEVIATION_THRESHOLD)
    settings.setdefault("ignored_deviations", {})
    response_data["settings"] = settings
    response_data["audit_log"] = hass.data.get(DOMAIN, {}).get("audit_data", {}).get("audit_log", [])
    
    connection.send_result(msg["id"], response_data)


async def _async_complete_task_internal(hass: HomeAssistant, task_id: str, completed_by: list, points_distribution: dict = None):
    """
    Internal helper to process task completion logic, including points, history and recurring logic.
    
    :param hass: The Home Assistant instance.
    :param task_id: The unique ID of the task.
    :param completed_by: List of user IDs who completed the task.
    :param points_distribution: Mapping of user ID to percentage for point distribution.
    """
    data = hass.data[DOMAIN]["data"]
    if task_id not in data["tasks"]:
        return False

    task = data["tasks"][task_id]
    total_points = float(task.get("complexity", 1))
    
    old_points = data["points"].copy()

    # Create mapping for users receiving points (either from distribution or fair share)
    users_with_points = {}
    if points_distribution:
        for u_id, percentage in points_distribution.items():
            users_with_points[u_id] = round((percentage / 100) * total_points, 1)
    else:
        share = _calculate_points_per_user(total_points, len(completed_by))
        for u_id in completed_by:
            users_with_points[u_id] = share

    for u_id, pts in users_with_points.items():
        data["points"].setdefault(u_id, 0.0)
        data["points"][u_id] += pts

        history_entry = {
            "id": str(uuid.uuid4()),
            "task_id": task_id,
            "task_name": task.get("name", "Unknown task"),
            "user_id": u_id,
            "points": pts,
            "timestamp": dt_util.utcnow().isoformat()
        }
        data["history"].insert(0, history_entry)
    
    interval = task.get("interval", 7)
    
    if interval > 0:
        await _log_audit_event(hass, task_id, "completed", user_id=completed_by[0] if completed_by else None, details={"points": total_points, "users_with_points": users_with_points})
        
    # If recurring, update due date. If one-time, it will be deleted.
    if interval > 0:
        task["due_date"] = (dt_util.utcnow() + timedelta(days=interval)).isoformat()
        task["paused_until"] = None
        
        # Reset subtasks for recurring tasks
        if "subtasks" in task:
            for st in task["subtasks"]:
                st["done"] = False

    # Now, if it was a one-time task, delete it from the main dictionary
    if interval == 0:
        if "images" in task:
            for image in task["images"]:
                image_url = image["url"] if isinstance(image, dict) else image
                if image_url.startswith("/local/task_organizer_media/"):
                    filename = image_url.split("/")[-1]
                    filepath = hass.config.path("www", "task_organizer_media", filename)
                    if await hass.async_add_executor_job(os.path.exists, filepath):
                        try:
                            await hass.async_add_executor_job(os.remove, filepath)
                        except Exception as e:
                            _LOGGER.warning("Failed to delete image %s: %s", filepath, e)
        del data["tasks"][task_id]
        await _cleanup_audit_events(hass, task_id)

    # Trigger events
    _fire_leaderboard_event_if_changed(hass, old_points, data["points"])
    hass.bus.async_fire(EVENT_TASK_COMPLETED, {
        "task_id": task_id,
        "task_name": task.get("name"),
        "completed_by": list(users_with_points.keys()),
        "points_per_user": None if points_distribution else _calculate_points_per_user(total_points, len(completed_by)),
        "total_points": total_points
    })
    
    await hass.data[DOMAIN]["store"].async_save(data)
    hass.bus.async_fire(EVENT_TASK_UPDATED)
    return True


@websocket_api.websocket_command({
    vol.Required("type"): WS_TYPE_COMPLETE_TASK,
    vol.Required("task_id"): str,
    vol.Optional("completed_by"): cv.ensure_list,
    vol.Optional("points_distribution"): dict, # Allow points_distribution from frontend
})
@websocket_api.async_response
async def ws_complete_task(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict):
    """
    Mark a specific task as completed via websocket.
    """
    task_id = msg["task_id"]
    completed_by = msg.get("completed_by")
    
    if not completed_by:
        completed_by = [connection.user.id]

    success = await _async_complete_task_internal(hass, task_id, completed_by, msg.get("points_distribution"))

    if not success:
        connection.send_error(msg["id"], "not_found", "Task not found")
        return

    connection.send_result(msg["id"], {"success": True})


@websocket_api.websocket_command({
    vol.Required("type"): WS_TYPE_ADD_TASK,
    vol.Required("name"): str, 
    vol.Optional("description", default=""): str,
    vol.Optional("area", default=""): str,
    vol.Required("interval"): int,
    vol.Optional("assignees"): cv.ensure_list,
    vol.Required("complexity"): vol.All(int, vol.Range(min=1, max=10)),
    vol.Required("category"): str, 
    vol.Required("icon"): str,
    vol.Optional("custom_due_date"): vol.Any(str, None),
    vol.Optional("paused_until"): vol.Any(str, None),
    vol.Optional("override_overdue_days"): vol.Any(vol.All(int, vol.Range(min=0, max=9999)), None),
    vol.Optional("active_months"): vol.Any([int], None),
    vol.Optional("subtasks"): cv.ensure_list,
    vol.Optional("images"): cv.ensure_list,
})
@websocket_api.async_response
async def ws_add_task(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict):
    """
    Create a new task via websocket.
    
    :param hass: The Home Assistant instance.
    :param connection: The active websocket connection.
    :param msg: The incoming message payload with task details.
    """
    data = hass.data[DOMAIN]["data"]
    task_id = str(uuid.uuid4())
    custom_due_date_str = msg.get("custom_due_date")
    if custom_due_date_str: # Ensure datetime is imported for fromisoformat
        due_date = datetime.fromisoformat(custom_due_date_str).isoformat() 
    else:
        due_date = dt_util.utcnow().isoformat() # Default if no custom date is provided
    
    new_task = {
        "id": task_id, 
        "name": msg["name"], 
        "description": msg.get("description", ""),
        "area": msg.get("area", ""),
        "interval": msg["interval"],
        "assignees": msg.get("assignees", []), 
        "complexity": msg["complexity"],
        "category": msg["category"], 
        "icon": msg["icon"],
        "due_date": due_date, 
        "paused_until": msg.get("paused_until"),
        "override_overdue_days": msg.get("override_overdue_days"),
        "active_months": msg.get("active_months"),
        "subtasks": msg.get("subtasks", []),
        "images": msg.get("images", [])
    }
    
    data["tasks"][task_id] = new_task
    hass.bus.async_fire(EVENT_TASK_CREATED, new_task)
    await _log_audit_event(hass, task_id, "created", user_id=connection.user.id)
    await hass.data[DOMAIN]["store"].async_save(data)
    hass.bus.async_fire(EVENT_TASK_UPDATED)
    connection.send_result(msg["id"], {"success": True, "task_id": task_id})


@websocket_api.websocket_command({
    vol.Required("type"): WS_TYPE_EDIT_TASK,
    vol.Required("task_id"): str, 
    vol.Optional("name"): str,
    vol.Optional("description"): str,
    vol.Optional("area"): str,
    vol.Optional("interval"): int, 
    vol.Optional("assignees"): cv.ensure_list,
    vol.Optional("complexity"): vol.All(int, vol.Range(min=1, max=10)),
    vol.Optional("category"): str, 
    vol.Optional("icon"): str,
    vol.Optional("custom_due_date"): vol.Any(str, None),
    vol.Optional("paused_until"): vol.Any(str, None),
    vol.Optional("override_overdue_days"): vol.Any(vol.All(int, vol.Range(min=0, max=9999)), None),
    vol.Optional("active_months"): vol.Any([int], None),
    vol.Optional("subtasks"): cv.ensure_list,
    vol.Optional("images"): cv.ensure_list,
})
@websocket_api.async_response
async def ws_edit_task(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict):
    """
    Edit an existing task via websocket.
    
    :param hass: The Home Assistant instance.
    :param connection: The active websocket connection.
    :param msg: The incoming message payload with updated task details.
    """
    data = hass.data[DOMAIN]["data"]
    task_id = msg["task_id"]
    
    if task_id not in data["tasks"]:
        connection.send_error(msg["id"], "not_found", "Task not found")
        return
        
    task_ref = data["tasks"][task_id]
    original_task = dict(task_ref)
    keys_to_update = ["name", "description", "area", "interval", "assignees", "complexity", "category", "icon", "subtasks", "images", "active_months"]
    
    for key in keys_to_update:
        if key in msg: 
            if key == "images":
                old_images = task_ref.get("images", [])
                new_images = msg["images"]
                
                def get_url(img): return img["url"] if isinstance(img, dict) else img
                old_urls = {get_url(img) for img in old_images}
                new_urls = {get_url(img) for img in new_images}
                
                removed_urls = old_urls - new_urls
                for r_url in removed_urls:
                    if r_url.startswith("/local/task_organizer_media/"):
                        filename = r_url.split("/")[-1]
                        filepath = hass.config.path("www", "task_organizer_media", filename)
                        if await hass.async_add_executor_job(os.path.exists, filepath):
                            try:
                                await hass.async_add_executor_job(os.remove, filepath)
                            except Exception as e:
                                _LOGGER.warning("Failed to delete removed image %s: %s", filepath, e)
                                
            task_ref[key] = msg[key]

    if msg.get("custom_due_date"):
        old_due_date = _parse_to_date(original_task.get("due_date"))
        new_due_date = _parse_to_date(msg["custom_due_date"])
        if old_due_date != new_due_date:
            try:
                task_ref["due_date"] = datetime.fromisoformat(msg["custom_due_date"]).isoformat()
            except (ValueError, TypeError):
                task_ref["due_date"] = dt_util.as_utc(dt_util.parse_datetime(msg["custom_due_date"])).isoformat()
        
    if "paused_until" in msg:
        task_ref["paused_until"] = msg["paused_until"]

    if "override_overdue_days" in msg:
        task_ref["override_overdue_days"] = msg["override_overdue_days"]
        
    changed_keys = {}
    
    def _is_equal(k_name, old_val, new_val):
        if old_val == new_val:
            return True
        # Treat None, empty string, and empty list as equivalent for change detection
        if old_val in (None, "", []) and new_val in (None, "", []):
            return True
        
        # Compare due_date by calendar date
        if k_name == "due_date":
            old_date = _parse_to_date(old_val)
            new_date = _parse_to_date(new_val)
            if old_date is not None and new_date is not None and old_date == new_date:
                return True

        # Normalize images for comparison (string vs dict)
        if k_name == "images" and isinstance(old_val, list) and isinstance(new_val, list):
            def _normalize_img(img):
                return img.get("url") if isinstance(img, dict) else img
            if all(isinstance(i, (str, dict)) for i in old_val) and all(isinstance(i, (str, dict)) for i in new_val):
                old_urls = [_normalize_img(i) for i in old_val]
                new_urls = [_normalize_img(i) for i in new_val]
                if old_urls == new_urls:
                    return True
                    
        return False

    for k, v in task_ref.items():
        old_v = original_task.get(k)
        if not _is_equal(k, old_v, v):
            if k == "paused_until" and old_v and v in (None, ""):
                today_str = dt_util.now().strftime("%Y-%m-%d")
                if isinstance(old_v, str) and old_v[:10] < today_str:
                    continue
            if k == "due_date":
                old_d = _parse_to_date(old_v)
                new_d = _parse_to_date(v)
                changed_keys[k] = {
                    "old": old_d.isoformat() if old_d else old_v,
                    "new": new_d.isoformat() if new_d else v,
                }
            else:
                changed_keys[k] = {"old": old_v, "new": v}

    if changed_keys:
        await _log_audit_event(hass, task_id, "edited", user_id=connection.user.id, details={"changes": changed_keys})
        
    await hass.data[DOMAIN]["store"].async_save(data)
    hass.bus.async_fire(EVENT_TASK_UPDATED)
    connection.send_result(msg["id"], {"success": True})


@websocket_api.websocket_command({
    vol.Required("type"): WS_TYPE_DELETE_TASK,
    vol.Required("task_id"): str,
})
@websocket_api.async_response
async def ws_delete_task(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict):
    """
    Delete a task via websocket.
    
    :param hass: The Home Assistant instance.
    :param connection: The active websocket connection.
    :param msg: The incoming message payload with task_id.
    """
    data = hass.data[DOMAIN]["data"]
    task_id = msg["task_id"]
    
    if task_id in data["tasks"]:
        task = data["tasks"][task_id]
        if "images" in task:
            for image in task["images"]:
                image_url = image["url"] if isinstance(image, dict) else image
                if image_url.startswith("/local/task_organizer_media/"):
                    filename = image_url.split("/")[-1]
                    filepath = hass.config.path("www", "task_organizer_media", filename)
                    if await hass.async_add_executor_job(os.path.exists, filepath):
                        try:
                            await hass.async_add_executor_job(os.remove, filepath)
                        except Exception as e:
                            _LOGGER.warning("Failed to delete image %s: %s", filepath, e)
        del data["tasks"][task_id]
        await _cleanup_audit_events(hass, task_id)
        await hass.data[DOMAIN]["store"].async_save(data)
        hass.bus.async_fire(EVENT_TASK_UPDATED)
        connection.send_result(msg["id"], {"success": True})


@websocket_api.websocket_command({
    vol.Required("type"): WS_TYPE_FACTORY_RESET,
})
@websocket_api.async_response
async def ws_factory_reset(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict):
    """
    Perform a complete factory reset of the integration data.
    
    :param hass: The Home Assistant instance.
    :param connection: The active websocket connection.
    :param msg: The incoming message payload.
    """
    await hass.services.async_call(DOMAIN, SERVICE_FACTORY_RESET)
    connection.send_result(msg["id"], {"success": True})


@websocket_api.websocket_command({
    vol.Required("type"): WS_TYPE_UPDATE_SETTINGS,
    vol.Required("settings"): dict,
})
@websocket_api.async_response
async def ws_update_settings(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict):
    """Saves the settings from the card directly into the Home Assistant OptionsFlow."""
    entry = hass.config_entries.async_entries(DOMAIN)[0]
    
    # Update the Entry-Options with the new settings from the card
    new_options = copy.deepcopy(dict(entry.options))
    new_options.update(msg["settings"])
    
    hass.config_entries.async_update_entry(entry, options=new_options)
    # The update event is triggered automatically by the update_listener
    connection.send_result(msg["id"], {"success": True})


@websocket_api.websocket_command({
    vol.Required("type"): WS_TYPE_DELETE_HISTORY_ITEM,
    vol.Required("entry_id"): str,
})
@websocket_api.async_response
async def ws_delete_history_item(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict):
    data = hass.data[DOMAIN]["data"]
    entry_id = msg["entry_id"]
    
    history = data["history"]
    entry_to_delete = next((item for item in history if item["id"] == entry_id), None)
    
    if entry_to_delete:
        old_points = data["points"].copy()
        u_id = entry_to_delete["user_id"]
        pts = float(entry_to_delete.get("points", 0))
        
        if u_id in data["points"]:
            data["points"][u_id] = max(0.0, float(data["points"][u_id]) - pts)
            
        data["history"] = [item for item in history if item["id"] != entry_id]
        
        _fire_leaderboard_event_if_changed(hass, old_points, data["points"])
        
        await hass.data[DOMAIN]["store"].async_save(data)
        hass.bus.async_fire(EVENT_TASK_UPDATED)
    
    connection.send_result(msg["id"], {"success": True})


@websocket_api.websocket_command({
    vol.Required("type"): WS_TYPE_EDIT_HISTORY_ITEM,
    vol.Required("entry_id"): str,
    vol.Required("points"): vol.Coerce(float),
    vol.Required("user_id"): str,
    vol.Optional("timestamp"): str,
})
@websocket_api.async_response
async def ws_edit_history_item(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict):
    data = hass.data[DOMAIN]["data"]
    entry_id = msg["entry_id"]
    new_points = msg["points"]
    new_user_id = msg["user_id"]
    
    history = data["history"]
    entry = next((item for item in history if item["id"] == entry_id), None)
    
    if entry:
        old_all_points = data["points"].copy()
        
        old_u_id = entry["user_id"]
        old_pts = float(entry.get("points", 0))
        
        if old_u_id in data["points"]:
            data["points"][old_u_id] = max(0.0, float(data["points"][old_u_id]) - old_pts)
            
        if new_user_id not in data["points"]:
            data["points"][new_user_id] = 0.0
        data["points"][new_user_id] += new_points
        
        entry["user_id"] = new_user_id
        entry["points"] = new_points
        if "timestamp" in msg:
            entry["timestamp"] = msg["timestamp"]
        
        _fire_leaderboard_event_if_changed(hass, old_all_points, data["points"])
        
        await hass.data[DOMAIN]["store"].async_save(data)
        hass.bus.async_fire(EVENT_TASK_UPDATED)
        
    connection.send_result(msg["id"], {"success": True})


@websocket_api.websocket_command({
    vol.Required("type"): WS_TYPE_IMPORT_TASKS,
    vol.Optional("tasks"): dict,
    vol.Optional("templates"): dict,
    vol.Optional("history"): list,
    vol.Optional("points"): dict,
    vol.Optional("monthly_history"): dict,
    vol.Optional("current_month"): str,
    vol.Optional("current_period_start"): str,
    vol.Optional("settings"): dict,
})
@websocket_api.async_response
async def ws_import_tasks(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict):
    data = hass.data[DOMAIN]["data"]
    
    if "settings" in msg:
        for k, v in msg["settings"].items():
            data.setdefault("settings", {})[k] = v
        entries = hass.config_entries.async_entries(DOMAIN)
        if entries:
            entry = entries[0]
            new_options = dict(entry.options)
            new_options.update(msg["settings"])
            hass.config_entries.async_update_entry(entry, options=new_options)

    if "tasks" in msg:
        imported = msg["tasks"]
        for tid, tdata in imported.items():
            data["tasks"][tid] = tdata
            
    if "templates" in msg:
        imported_templates = msg["templates"]
        for tid, tdata in imported_templates.items():
            data.setdefault("templates", {})[tid] = tdata
            
    if "history" in msg:
        existing_history_ids = {h["id"] for h in data.setdefault("history", [])}
        for h_entry in msg["history"]:
            if h_entry.get("id") not in existing_history_ids:
                data["history"].append(h_entry)
        data["history"].sort(key=lambda x: x.get("timestamp", ""), reverse=True)

    if "points" in msg:
        for uid, pts in msg["points"].items():
            data.setdefault("points", {})[uid] = pts

    if "monthly_history" in msg:
        for month, m_data in msg["monthly_history"].items():
            data.setdefault("monthly_history", {})[month] = m_data

    if "current_month" in msg:
        data["current_month"] = msg["current_month"]

    if "current_period_start" in msg:
        data["current_period_start"] = msg["current_period_start"]
            
    await hass.data[DOMAIN]["store"].async_save(data)
    
    if "audit_log" in msg and "audit_data" in hass.data.get(DOMAIN, {}):
        audit_data = hass.data[DOMAIN]["audit_data"]
        existing_audit_ids = {h["id"] for h in audit_data.get("audit_log", [])}
        for h_entry in msg["audit_log"]:
            if h_entry.get("id") not in existing_audit_ids:
                audit_data["audit_log"].append(h_entry)
        audit_data["audit_log"].sort(key=lambda x: x.get("timestamp", ""), reverse=True)
        await hass.data[DOMAIN]["audit_store"].async_save(audit_data)
        
    hass.bus.async_fire(EVENT_TASK_UPDATED)
    connection.send_result(msg["id"], {"success": True})

@websocket_api.websocket_command({
    vol.Required("type"): WS_TYPE_ADD_TEMPLATE,
    vol.Required("name"): str,
    vol.Optional("description", default=""): str,
    vol.Optional("area", default=""): str,
    vol.Required("complexity"): vol.All(int, vol.Range(min=1, max=10)),
    vol.Required("icon"): str,
    vol.Optional("interval", default=7): int,
    vol.Optional("assignees", default=[]): cv.ensure_list,
    vol.Optional("subtasks", default=[]): cv.ensure_list,
})
@websocket_api.async_response
async def ws_add_template(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict):
    """Create a new template via websocket."""
    data = hass.data[DOMAIN]["data"]
    template_id = str(uuid.uuid4())
    
    new_template = {
        "id": template_id, 
        "name": msg["name"], 
        "description": msg.get("description", ""),
        "area": msg.get("area", ""),
        "complexity": msg["complexity"],
        "icon": msg["icon"],
        "interval": msg.get("interval"),
        "assignees": msg.get("assignees"),
        "subtasks": msg.get("subtasks", []),
    }
    
    data["templates"][template_id] = new_template
    await hass.data[DOMAIN]["store"].async_save(data)
    hass.bus.async_fire(EVENT_TASK_UPDATED) # Fire update to sync clients
    connection.send_result(msg["id"], {"success": True, "template_id": template_id})

@websocket_api.websocket_command({
    vol.Required("type"): WS_TYPE_EDIT_TEMPLATE,
    vol.Required("template_id"): str, 
    vol.Optional("name"): str,
    vol.Optional("description"): str,
    vol.Optional("area"): str,
    vol.Optional("complexity"): vol.All(int, vol.Range(min=1, max=10)),
    vol.Optional("icon"): str,
    vol.Optional("interval"): int,
    vol.Optional("assignees"): cv.ensure_list,
    vol.Optional("subtasks"): cv.ensure_list,
})
@websocket_api.async_response
async def ws_edit_template(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict):
    """Edit an existing template via websocket."""
    data = hass.data[DOMAIN]["data"]
    template_id = msg["template_id"]
    
    if template_id not in data.get("templates", {}):
        connection.send_error(msg["id"], "not_found", "Template not found")
        return
        
    template_ref = data["templates"][template_id]
    keys_to_update = ["name", "description", "area", "complexity", "icon", "interval", "assignees", "subtasks"]
    
    for key in keys_to_update:
        if key in msg: 
            template_ref[key] = msg[key]
            
    await hass.data[DOMAIN]["store"].async_save(data)
    hass.bus.async_fire(EVENT_TASK_UPDATED)
    connection.send_result(msg["id"], {"success": True})

@websocket_api.websocket_command({
    vol.Required("type"): WS_TYPE_DELETE_TEMPLATE,
    vol.Required("template_id"): str,
})
@websocket_api.async_response
async def ws_delete_template(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict):
    """Delete a template via websocket."""
    data = hass.data[DOMAIN]["data"]
    template_id = msg["template_id"]
    
    if "templates" not in data:
        data["templates"] = {}

    if template_id in data.get("templates", {}):
        del data["templates"][template_id]
        await hass.data[DOMAIN]["store"].async_save(data)
        hass.bus.async_fire(EVENT_TASK_UPDATED)
    
    connection.send_result(msg["id"], {"success": True})


async def _async_check_monthly_reset(hass: HomeAssistant, force: bool = False):
    """
    Check if a new month has started and perform the points reset.
    
    :param hass: The Home Assistant instance.
    :param force: If True, forces the reset regardless of the current month.
    """
    data = hass.data[DOMAIN]["data"]
    store = hass.data[DOMAIN]["store"]
    current_actual_month = dt_util.now().strftime("%Y-%m")
    saved_month = data.get("current_month")
    
    if saved_month != current_actual_month or force:
        old_points = data["points"].copy()
        
        if saved_month: 
            data["monthly_history"][saved_month] = data["points"].copy()
            
        # Fire monthly reset event with scores before clearing them
        # Resolve names and sort scores for the event payload
        sorted_scores = sorted(old_points.items(), key=lambda item: item[1], reverse=True)
        resolved_scores = []
        for u_id, pts in sorted_scores:
            name = u_id
            # Try to resolve friendly name from person entities
            for state in hass.states.async_all("person"):
                if state.attributes.get("user_id") == u_id:
                    name = state.attributes.get("friendly_name", u_id)
                    break
            resolved_scores.append({
                "user_id": u_id,
                "name": name,
                "points": pts
            })

        if resolved_scores:
            winner = resolved_scores[0]
            hass.bus.async_fire(EVENT_RESET, {
                "month": saved_month or current_actual_month,
                "winner_name": winner["name"],
                "winner_points": winner["points"],
                "all_scores": resolved_scores
            })

        for user in data["points"]: 
            data["points"][user] = 0
            
        data["current_month"] = current_actual_month
        data["current_period_start"] = dt_util.utcnow().isoformat()
        
        _fire_leaderboard_event_if_changed(hass, old_points, data["points"])
        
        await store.async_save(data)
        hass.bus.async_fire(EVENT_TASK_UPDATED)


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """
    Set up the TaskOrganizer integration from a config entry.
    
    :param hass: The Home Assistant instance.
    :param entry: The configuration entry to setup.
    :return: Boolean indicating successful setup.
    """
    hass.data.setdefault(DOMAIN, {})
    store = Store(hass, STORAGE_VERSION, STORAGE_KEY)
    data = await store.async_load()
    
    if data is None:
        data = {
            "tasks": {}, "points": {}, "history": [], "settings": {}, 
            "monthly_history": {}, "current_month": dt_util.now().strftime("%Y-%m"), 
            "current_period_start": dt_util.utcnow().replace(day=1, hour=0, minute=0, second=0, microsecond=0).isoformat(),
            "templates": {}
        }
    
    # Ensure all required keys exist
    data.setdefault("monthly_history", {})
    data.setdefault("current_month", dt_util.now().strftime("%Y-%m"))
    data.setdefault("current_period_start", dt_util.utcnow().replace(day=1, hour=0, minute=0, second=0, microsecond=0).isoformat())
    data.setdefault("templates", {})

    # IMPORTANT: Ensure settings from config entry options are always reflected in data
    settings = copy.deepcopy(dict(entry.options))
    settings.setdefault("overdue_days", DEFAULT_OVERDUE_DAYS)
    settings.setdefault("enable_interval_suggestions", DEFAULT_ENABLE_INTERVAL_SUGGESTIONS)
    settings.setdefault("interval_deviation_threshold", DEFAULT_INTERVAL_DEVIATION_THRESHOLD)
    settings.setdefault("enable_points_suggestions", DEFAULT_ENABLE_POINTS_SUGGESTIONS)
    settings.setdefault("points_deviation_threshold", DEFAULT_POINTS_DEVIATION_THRESHOLD)
    settings.setdefault("enable_assignees_suggestions", DEFAULT_ENABLE_ASSIGNEES_SUGGESTIONS)
    settings.setdefault("assignees_deviation_threshold", DEFAULT_ASSIGNEES_DEVIATION_THRESHOLD)
    settings.setdefault("ignored_deviations", {})
    data["settings"] = settings

    # Dangling file cleanup
    dirty = False
    referenced_filenames = set()
    for task_id, task in data.get("tasks", {}).items():
        if "images" in task:
            valid_images = []
            for image in task["images"]:
                image_url = image["url"] if isinstance(image, dict) else image
                if image_url.startswith("/local/task_organizer_media/"):
                    filename = image_url.split("/")[-1]
                    filepath = hass.config.path("www", "task_organizer_media", filename)
                    # Check existence without blocking event loop
                    if await hass.async_add_executor_job(os.path.exists, filepath):
                        valid_images.append(image)
                        referenced_filenames.add(filename)
                    else:
                        dirty = True
                else:
                    valid_images.append(image)
            task["images"] = valid_images
    if dirty:
        await store.async_save(data)

    # Delete unreferenced files in the media directory
    media_dir = hass.config.path("www", "task_organizer_media")
    if await hass.async_add_executor_job(os.path.exists, media_dir):
        def _cleanup_unreferenced_files():
            for filename in os.listdir(media_dir):
                if filename not in referenced_filenames:
                    filepath = os.path.join(media_dir, filename)
                    try:
                        os.remove(filepath)
                        _LOGGER.info("Cleaned up unreferenced file: %s", filepath)
                    except Exception as e:
                        _LOGGER.warning("Failed to clean up unreferenced file %s: %s", filepath, e)
        await hass.async_add_executor_job(_cleanup_unreferenced_files)

    audit_store = Store(hass, STORAGE_VERSION, STORAGE_KEY_AUDIT_LOG)
    audit_data = await audit_store.async_load()
    if audit_data is None:
        audit_data = {}
    hass.data[DOMAIN]["audit_store"] = audit_store
    hass.data[DOMAIN]["audit_data"] = audit_data

    hass.data[DOMAIN]["store"] = store
    hass.data[DOMAIN]["data"] = data

    # Register listener for the OptionsFlow (gear icon)
    entry.async_on_unload(entry.add_update_listener(update_listener))

    # Perform initial check on startup
    await _async_check_monthly_reset(hass)

    async def _timer_check(now):
        """Timer callback to check for month boundaries."""
        await _async_check_monthly_reset(hass)

    # Schedule daily check shortly after midnight
    async_track_time_change(hass, _timer_check, hour=0, minute=1, second=0)

    # ---------------- SERVICES ----------------

    async def handle_manual_reset(call: ServiceCall): 
        """Service handle to force reset monthly points."""
        await _async_check_monthly_reset(hass, force=True)

    async def handle_factory_reset(call: ServiceCall):
        """Service handle to perform a factory reset."""
        old_points = hass.data[DOMAIN]["data"].get("points", {}).copy()
        
        new_data = {
            "tasks": {}, "points": {}, "history": [], "settings": {}, 
            "monthly_history": {}, "current_month": dt_util.now().strftime("%Y-%m"), 
            "current_period_start": dt_util.utcnow().isoformat()
        }
        hass.data[DOMAIN]["data"] = new_data
        
        _fire_leaderboard_event_if_changed(hass, old_points, new_data["points"])
        
        await store.async_save(new_data)
        hass.bus.async_fire(EVENT_TASK_UPDATED)
        
    async def handle_complete_task_by_name(call: ServiceCall):
        """Service handle to complete a task by its string name."""
        task_name = call.data.get("task_name")
        user_input = call.data.get("user_id")
        target_uid = _get_user_id(hass, user_input) if user_input else call.context.user_id
        
        target_task_id = next(
            (tid for tid, t in data["tasks"].items() if t["name"].lower() == task_name.lower()), 
            None
        )
                
        if not target_task_id:
            _LOGGER.warning("Task '%s' not found.", task_name)
            return
            
        task = data["tasks"][target_task_id]
        completed_by = [target_uid] if target_uid else task.get("assignees", [])
        
        if not completed_by: 
            return
            
        total_points = float(task.get("complexity", 1))
        points_per_user = _calculate_points_per_user(total_points, len(completed_by))
        
        old_points = data["points"].copy()
        
        for u_id in completed_by:
            if u_id not in data["points"]: 
                data["points"][u_id] = 0
            data["points"][u_id] += points_per_user
            
            history_entry = {
                "id": str(uuid.uuid4()), 
                "task_id": target_task_id,
                "task_name": task.get("name", "Unknown task"),
                "user_id": u_id, 
                "points": points_per_user,
                "timestamp": dt_util.utcnow().isoformat()
            }
            data["history"].insert(0, history_entry)
        
        interval = task.get("interval", 1)
        task["due_date"] = (dt_util.utcnow() + timedelta(days=interval)).isoformat()
        task["paused_until"] = None 
        
        # Reset subtasks for recurring tasks
        if "subtasks" in task:
            for st in task["subtasks"]:
                st["done"] = False

        # Trigger events
        _fire_leaderboard_event_if_changed(hass, old_points, data["points"])
        hass.bus.async_fire(EVENT_TASK_COMPLETED, {
            "task_id": target_task_id,
            "task_name": task.get("name"),
            "completed_by": completed_by,
            "points_per_user": points_per_user,
            "total_points": total_points
        })
        
        await store.async_save(data)
        hass.bus.async_fire(EVENT_TASK_UPDATED)

    async def handle_add_task(call: ServiceCall):
        """Service handle to create a new task from an automation, with template support."""
        data = hass.data[DOMAIN]["data"]
        store = hass.data[DOMAIN]["store"]
        
        template_name = call.data.get("template")
        template = None
        
        if template_name:
            template = next(
                (t for t in data.get("templates", {}).values() if t["name"].lower() == template_name.lower()),
                None
            )
            if not template:
                _LOGGER.warning("Template '%s' not found.", template_name)
    
        # Use call data, fallback to template data, fallback to default
        name = call.data.get("name") or (template.get("name") if template else None)
        if not name:
            _LOGGER.error("Task name is required when not using a valid template.")
            return
            
        interval = call.data.get("interval")
        if interval is None:
            interval = template.get("interval") if template else 7
            
        assignees_input = call.data.get("assignees")
        if assignees_input is None and template:
            assignees_input = template.get("assignees", [])
        if assignees_input is None:
            assignees_input = []
            
        if isinstance(assignees_input, str):
            assignees_input = [x.strip() for x in assignees_input.split(",")]
            
        assignees = [_get_user_id(hass, assignee) for assignee in assignees_input if _get_user_id(hass, assignee)]
            
        if not assignees and call.context.user_id:
            assignees = [call.context.user_id]
            
        task_id = str(uuid.uuid4())
        new_task_data = {
            "id": task_id, 
            "name": name,
            "description": call.data.get("description") or (template.get("description", "") if template else ""),
            "area": call.data.get("area") or (template.get("area", "") if template else ""),
            "interval": interval,
            "assignees": assignees,
            "complexity": call.data.get("complexity") or (template.get("complexity", 5) if template else 5),
            "category": "General",
            "icon": call.data.get("icon") or (template.get("icon", "mdi:broom") if template else "mdi:broom"),
            "due_date": dt_util.utcnow().isoformat(), 
            "paused_until": None,
            "override_overdue_days": call.data.get("override_overdue_days"),
            "active_months": call.data.get("active_months"),
            "subtasks": call.data.get("subtasks") or (template.get("subtasks", []) if template else [])
        }
        data["tasks"][task_id] = new_task_data
        hass.bus.async_fire(EVENT_TASK_CREATED, new_task_data)
        await store.async_save(data)
        hass.bus.async_fire(EVENT_TASK_UPDATED)

    async def handle_set_task_due_by_name(call: ServiceCall):
        """Service handle to set a task as due immediately by its name."""
        task_name = call.data.get("task_name")
        
        target_task_id = next(
            (tid for tid, t in data["tasks"].items() if t["name"].lower() == task_name.lower()), 
            None
        )
                
        if not target_task_id:
            _LOGGER.warning("Task '%s' not found for setting due.", task_name)
            return
            
        task = data["tasks"][target_task_id]
        task["due_date"] = dt_util.utcnow().isoformat()
        task["paused_until"] = None
        
        await store.async_save(data)
        hass.bus.async_fire(EVENT_TASK_UPDATED)

    async def handle_pause_task_by_name(call: ServiceCall):
        """Service handle to pause a task by its name."""
        task_name = call.data.get("task_name")
        pause_until = call.data.get("pause_until")
        
        target_task_id = next(
            (tid for tid, t in data["tasks"].items() if t["name"].lower() == task_name.lower()), 
            None
        )
                
        if not target_task_id:
            _LOGGER.warning("Task '%s' not found for pausing.", task_name)
            return

        if not pause_until:
            _LOGGER.warning("Pause until date not provided for task '%s'.", task_name)
            return
            
        task = data["tasks"][target_task_id]
        task["paused_until"] = dt_util.parse_datetime(pause_until).isoformat()

        await store.async_save(data)
        hass.bus.async_fire(EVENT_TASK_UPDATED)

    async def handle_remove_task_by_name(call: ServiceCall):
        """Service handle to remove a task by its name."""
        task_name = call.data.get("task_name")
        
        target_task_id = next(
            (tid for tid, t in data["tasks"].items() if t["name"].lower() == task_name.lower()), 
            None
        )
                
        if not target_task_id:
            _LOGGER.warning("Task '%s' not found for removal.", task_name)
            return
            
        del data["tasks"][target_task_id]
        await store.async_save(data)
        hass.bus.async_fire(EVENT_TASK_UPDATED)

    async def handle_edit_task_by_name(call: ServiceCall):
        """Service handle to edit an existing task by its name."""
        task_name = call.data.get("task_name")
        
        target_task_id = next(
            (tid for tid, t in data["tasks"].items() if t["name"].lower() == task_name.lower()), 
            None
        )
                
        if not target_task_id:
            _LOGGER.warning("Task '%s' not found for editing.", task_name)
            return
            
        task_ref = data["tasks"][target_task_id]
        
        if "new_name" in call.data:
            task_ref["name"] = call.data["new_name"]
        
        keys_to_update = ["description", "area", "interval", "complexity", "category", "icon", "subtasks", "active_months"]
        for key in keys_to_update:
            if key in call.data: 
                task_ref[key] = call.data[key]
                
        if "assignees" in call.data:
            assignees_input = call.data["assignees"]
            if isinstance(assignees_input, str):
                assignees_input = [x.strip() for x in assignees_input.split(",")]
            task_ref["assignees"] = [_get_user_id(hass, assignee) for assignee in assignees_input if _get_user_id(hass, assignee)]

        if "override_overdue_days" in call.data:
            task_ref["override_overdue_days"] = call.data["override_overdue_days"]

        await store.async_save(data)
        hass.bus.async_fire(EVENT_TASK_UPDATED)

    async def handle_add_template(call: ServiceCall):
        """Service handle to create a new template."""
        template_id = str(uuid.uuid4())
        
        assignees_input = call.data.get("assignees", [])
        if isinstance(assignees_input, str):
            assignees_input = [x.strip() for x in assignees_input.split(",")]
        assignees = [_get_user_id(hass, assignee) for assignee in assignees_input if _get_user_id(hass, assignee)]
        
        new_template = {
            "id": template_id, 
            "name": call.data.get("name"), 
            "description": call.data.get("description", ""),
            "area": call.data.get("area", ""),
            "complexity": call.data.get("complexity", 5),
            "icon": call.data.get("icon", "mdi:broom"),
            "interval": call.data.get("interval", 7),
            "assignees": assignees,
            "subtasks": call.data.get("subtasks", [])
        }
        
        data.setdefault("templates", {})[template_id] = new_template
        await store.async_save(data)
        hass.bus.async_fire(EVENT_TASK_UPDATED)

    async def handle_remove_template_by_name(call: ServiceCall):
        """Service handle to remove a template by its name."""
        template_name = call.data.get("template_name")
        
        target_template_id = next(
            (tid for tid, t in data.get("templates", {}).items() if t["name"].lower() == template_name.lower()), 
            None
        )
                
        if not target_template_id:
            _LOGGER.warning("Template '%s' not found for removal.", template_name)
            return
            
        del data["templates"][target_template_id]
        await store.async_save(data)
        hass.bus.async_fire(EVENT_TASK_UPDATED)

    async def handle_edit_template_by_name(call: ServiceCall):
        """Service handle to edit a template by its name."""
        template_name = call.data.get("template_name")
        
        target_template_id = next(
            (tid for tid, t in data.get("templates", {}).items() if t["name"].lower() == template_name.lower()), 
            None
        )
                
        if not target_template_id:
            _LOGGER.warning("Template '%s' not found for editing.", template_name)
            return
            
        template_ref = data["templates"][target_template_id]
        
        if "new_name" in call.data:
            template_ref["name"] = call.data["new_name"]
            
        keys_to_update = ["description", "area", "interval", "complexity", "icon", "subtasks"]
        for key in keys_to_update:
            if key in call.data: 
                template_ref[key] = call.data[key]
                
        if "assignees" in call.data:
            assignees_input = call.data["assignees"]
            if isinstance(assignees_input, str):
                assignees_input = [x.strip() for x in assignees_input.split(",")]
            template_ref["assignees"] = [_get_user_id(hass, assignee) for assignee in assignees_input if _get_user_id(hass, assignee)]
            
        await store.async_save(data)
        hass.bus.async_fire(EVENT_TASK_UPDATED)

    # Register services
    hass.services.async_register(DOMAIN, SERVICE_RESET_MONTHLY_POINTS, handle_manual_reset)
    hass.services.async_register(DOMAIN, SERVICE_FACTORY_RESET, handle_factory_reset)
    hass.services.async_register(DOMAIN, SERVICE_COMPLETE_TASK_BY_NAME, handle_complete_task_by_name)
    hass.services.async_register(DOMAIN, SERVICE_ADD_TASK, handle_add_task)
    hass.services.async_register(DOMAIN, SERVICE_SET_TASK_DUE_BY_NAME, handle_set_task_due_by_name)
    hass.services.async_register(DOMAIN, SERVICE_PAUSE_TASK_BY_NAME, handle_pause_task_by_name)
    hass.services.async_register(DOMAIN, SERVICE_REMOVE_TASK_BY_NAME, handle_remove_task_by_name)
    hass.services.async_register(DOMAIN, SERVICE_EDIT_TASK_BY_NAME, handle_edit_task_by_name)
    hass.services.async_register(DOMAIN, SERVICE_ADD_TEMPLATE, handle_add_template)
    hass.services.async_register(DOMAIN, SERVICE_REMOVE_TEMPLATE_BY_NAME, handle_remove_template_by_name)
    hass.services.async_register(DOMAIN, SERVICE_EDIT_TEMPLATE_BY_NAME, handle_edit_template_by_name)
    
    websocket_api.async_register_command(hass, ws_get_data)
    websocket_api.async_register_command(hass, ws_complete_task)
    websocket_api.async_register_command(hass, ws_add_task)
    websocket_api.async_register_command(hass, ws_edit_task)
    websocket_api.async_register_command(hass, ws_delete_task)
    websocket_api.async_register_command(hass, ws_factory_reset)
    websocket_api.async_register_command(hass, ws_update_settings)
    websocket_api.async_register_command(hass, ws_delete_history_item)
    websocket_api.async_register_command(hass, ws_edit_history_item)
    websocket_api.async_register_command(hass, ws_import_tasks)
    websocket_api.async_register_command(hass, ws_add_template)
    websocket_api.async_register_command(hass, ws_edit_template)
    websocket_api.async_register_command(hass, ws_delete_template)
    
    @websocket_api.websocket_command({
        vol.Required("type"): WS_TYPE_CLEAR_AUDIT_LOG,
    })
    @websocket_api.async_response
    async def ws_clear_audit_log(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict):
        if "audit_data" not in hass.data.get(DOMAIN, {}):
            connection.send_result(msg["id"], {"success": False, "error": "Audit store not initialized"})
            return
            
        audit_data = hass.data[DOMAIN]["audit_data"]
        audit_data["audit_log"] = []
        await hass.data[DOMAIN]["audit_store"].async_save(audit_data)
        
        connection.send_result(msg["id"], {"success": True})
    
    @websocket_api.websocket_command({
        vol.Required("type"): WS_TYPE_GET_TASK_AUDIT_LOG,
        vol.Required("task_id"): str,
    })
    @websocket_api.async_response
    async def ws_get_task_audit_log(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict):
        task_id = msg["task_id"]
        audit_data = hass.data.get(DOMAIN, {}).get("audit_data", {})
        history = audit_data.get(task_id, [])
        connection.send_result(msg["id"], {"history": history})
        
    websocket_api.async_register_command(hass, ws_clear_audit_log)
    websocket_api.async_register_command(hass, ws_get_task_audit_log)
    
    # Register static path for frontend cards
    frontend_path = hass.config.path(f"custom_components/{DOMAIN}/www")
    await hass.http.async_register_static_paths([
        StaticPathConfig("/task_organizer_frontend", frontend_path, False)
    ])
    
    # Register image upload view
    hass.http.register_view(TaskOrganizerImageUploadView(hass))

    async def register_lovelace_resources(event=None):
        """Register the custom cards in Lovelace resources."""
        lovelace = hass.data.get("lovelace")
        if not lovelace: 
            return
            
        resources = getattr(lovelace, "resources", None) or lovelace.get("resources")
        if not resources: 
            return
            
        if not resources.loaded: 
            await resources.async_load()
        
        cache_buster = f"{entry.version}_{int(time.time())}"
        base_path = "/task_organizer_frontend"
        needed_cards = [
            f"{base_path}/task-organizer-card.js", 
            f"{base_path}/task-organizer-leaderboard.js", 
            f"{base_path}/task-organizer-stats.js", 
            f"{base_path}/task-organizer-settings.js",
            f"{base_path}/task-organizer-protocol.js",
            f"{base_path}/task-organizer-kanban.js"
        ]
        
        current_resources = {
            (item.get("url") if isinstance(item, dict) else getattr(item, "url", None)): 
            (item.get("id") if isinstance(item, dict) else getattr(item, "id", None)) 
            for item in resources.async_items()
        }
        
        for card_base_url in needed_cards:
            versioned_url = f"{card_base_url}?v={cache_buster}"
            for url, res_id in list(current_resources.items()):
                if url and url.startswith(card_base_url): 
                    await resources.async_delete_item(res_id)
            await resources.async_create_item({"res_type": "module", "url": versioned_url})

    if hass.is_running: 
        hass.async_create_task(register_lovelace_resources())
    else: 
        hass.bus.async_listen_once(EVENT_HOMEASSISTANT_STARTED, register_lovelace_resources)
    
    # Initialize sensors and buttons
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    
    return True

async def async_unload_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """
    Unload the TaskOrganizer config entry.
    
    :param hass: The Home Assistant instance.
    :param entry: The configuration entry to unload.
    :return: Boolean indicating successful unload.
    """
    unload_ok = await hass.config_entries.async_unload_platforms(entry, PLATFORMS)
    if unload_ok:
        hass.data.pop(DOMAIN)
    return unload_ok