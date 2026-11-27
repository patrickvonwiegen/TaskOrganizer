"""Sensors for the TaskOrganizer integration."""
import json
import math
from datetime import datetime, timedelta

from homeassistant.components.sensor import SensorEntity, SensorStateClass
from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util

from .const import DEFAULT_OVERDUE_DAYS, DOMAIN, EVENT_TASK_UPDATED

def round_to_half(val: float) -> float:
    """
    Round a point value to the nearest 0.5 increment (e.g. 8.3 -> 8.5, 8.2 -> 8.0).
    
    :param val: Numeric value to round.
    :return: Float rounded to the nearest half-point.
    """
    return math.floor(float(val) * 2 + 0.5) / 2

async def async_setup_entry(hass: HomeAssistant, entry, async_add_entities):
    """
    Initialize all sensors for the TaskOrganizer integration.
    
    :param hass: The Home Assistant instance.
    :param entry: The config entry.
    :param async_add_entities: Callback to add entities to HA.
    """
    sensors = [
        TaskOrganizerAllTasksSensor(hass),
        TaskOrganizerDueTasksSensor(hass),
        TaskOrganizerOverdueTasksSensor(hass),
        TaskOrganizerDueAndOverdueTasksSensor(hass),
        TaskOrganizerSettingsSensor(hass),
        TaskOrganizerPointsSensor(hass),
        TaskOrganizerLeaderboardSensor(hass),
        TaskOrganizerTemplatesSensor(hass),
        TaskOrganizerRewardsSensor(hass),
    ]
    async_add_entities(sensors)


class TaskOrganizerBaseSensor(SensorEntity):
    """Base class representing a generic Task Organizer sensor."""
    
    _attr_has_entity_name = True

    def __init__(self, hass: HomeAssistant, unique_id: str, translation_key: str):
        """
        Initialize the base sensor.
        
        :param hass: The Home Assistant instance.
        :param unique_id: The unique identifier for this sensor.
        :param translation_key: The string key used for translations.
        """
        self.hass = hass
        self._attr_unique_id = unique_id
        self._attr_translation_key = translation_key
        self._data = hass.data[DOMAIN]["data"]

    async def async_added_to_hass(self):
        """Hook called when the entity is added to Home Assistant."""
        self.async_on_remove(
            self.hass.bus.async_listen(EVENT_TASK_UPDATED, self._handle_update)
        )

    async def _handle_update(self, event):
        """Callback to handle data updates from the event bus."""
        self._data = self.hass.data[DOMAIN]["data"]
        self.async_write_ha_state()


class TaskOrganizerAllTasksSensor(TaskOrganizerBaseSensor):
    """Sensor tracking the total number of tasks."""
    
    _attr_state_class = SensorStateClass.MEASUREMENT

    def __init__(self, hass: HomeAssistant):
        super().__init__(hass, "task_organizer_all_tasks", "all_tasks")
        self._attr_icon = "mdi:calendar-check-outline"

    @property
    def native_value(self) -> int:
        """Return the total amount of tasks."""
        return len(self._data.get("tasks", {}))

    @property
    def extra_state_attributes(self) -> dict:
        """Return task array as state attributes."""
        tasks_list = list(self._data.get("tasks", {}).values())
        return {
            "json_string": json.dumps(tasks_list), 
            "data": tasks_list
        }


class TaskOrganizerDueTasksSensor(TaskOrganizerBaseSensor):
    """Sensor tracking the number of currently due tasks."""
    
    _attr_state_class = SensorStateClass.MEASUREMENT

    def __init__(self, hass: HomeAssistant):
        """Initialize the sensor for due tasks."""
        super().__init__(hass, "task_organizer_due_tasks", "due_tasks")
        self._attr_icon = "mdi:calendar-check"

    def _get_due_tasks(self) -> list:
        """Helper to extract tasks that are due but not overdue."""
        now = dt_util.now().date()
        settings = self._data.get("settings", {})
        overdue_days = settings.get("overdue_days", DEFAULT_OVERDUE_DAYS)

        due_tasks = []
        for task in self._data.get("tasks", {}).values():
            if task.get("pending_approval"):
                continue
            if task.get("due_date"):
                paused_until_str = task.get("paused_until")
                is_paused = False
                if paused_until_str:
                    paused_date = dt_util.parse_datetime(paused_until_str).date()
                    if now <= paused_date:
                        is_paused = True
                
                active_months = task.get("active_months")
                if active_months and (now.month not in active_months):
                    is_paused = True

                due_date = dt_util.parse_datetime(task["due_date"]).date()
                task_overdue_days = task.get("override_overdue_days")
                if task_overdue_days is None:
                    task_overdue_days = overdue_days
                # A task is due if its due date is today or in the past, but not yet past the overdue threshold.
                if not is_paused and due_date <= now and due_date > (now - timedelta(days=task_overdue_days)):
                    due_tasks.append(task)
        return due_tasks

    @property
    def native_value(self) -> int:
        """Return the count of due tasks."""
        return len(self._get_due_tasks())

    @property
    def extra_state_attributes(self) -> dict:
        """Return due tasks array as state attributes."""
        due_tasks = self._get_due_tasks()
        return {
            "json_string": json.dumps(due_tasks), 
            "data": due_tasks
        }


class TaskOrganizerOverdueTasksSensor(TaskOrganizerBaseSensor):
    """Sensor tracking the number of overdue tasks."""

    _attr_state_class = SensorStateClass.MEASUREMENT

    def __init__(self, hass: HomeAssistant):
        """Initialize the sensor for overdue tasks."""
        super().__init__(hass, "task_organizer_overdue_tasks", "overdue_tasks")
        self._attr_icon = "mdi:calendar-alert"

    def _get_overdue_tasks(self) -> list:
        """Helper to extract tasks that are overdue."""
        now = dt_util.now().date()
        settings = self._data.get("settings", {})
        overdue_days = settings.get("overdue_days", DEFAULT_OVERDUE_DAYS)

        overdue_tasks = []
        for task in self._data.get("tasks", {}).values():
            if task.get("pending_approval"):
                continue
            if task.get("due_date"):
                paused_until_str = task.get("paused_until")
                is_paused = False
                if paused_until_str:
                    paused_date = dt_util.parse_datetime(paused_until_str).date()
                    if now <= paused_date:
                        is_paused = True
                
                active_months = task.get("active_months")
                if active_months and (now.month not in active_months):
                    is_paused = True

                due_date = dt_util.parse_datetime(task["due_date"]).date()
                task_overdue_days = task.get("override_overdue_days")
                if task_overdue_days is None:
                    task_overdue_days = overdue_days
                # A task is overdue if its due date is past the overdue threshold.
                if not is_paused and due_date <= (now - timedelta(days=task_overdue_days)):
                    overdue_tasks.append(task)
        return overdue_tasks

    @property
    def native_value(self) -> int:
        """Return the count of overdue tasks."""
        return len(self._get_overdue_tasks())

    @property
    def extra_state_attributes(self) -> dict:
        """Return overdue tasks array as state attributes."""
        overdue_tasks = self._get_overdue_tasks()
        return {"json_string": json.dumps(overdue_tasks), "data": overdue_tasks}


class TaskOrganizerDueAndOverdueTasksSensor(TaskOrganizerBaseSensor):
    """Sensor tracking the number of due and overdue tasks combined."""

    _attr_state_class = SensorStateClass.MEASUREMENT

    def __init__(self, hass: HomeAssistant):
        """Initialize the sensor for due and overdue tasks."""
        super().__init__(
            hass, "task_organizer_due_and_overdue_tasks", "due_and_overdue_tasks"
        )
        self._attr_icon = "mdi:calendar-multiple-check"

    def _get_due_and_overdue_tasks(self) -> list:
        """Helper to extract tasks that are due today or earlier."""
        now = dt_util.now().date()
        due_tasks = []
        for task in self._data.get("tasks", {}).values():
            if task.get("pending_approval"):
                continue
            if task.get("due_date"):
                paused_until_str = task.get("paused_until")
                is_paused = False
                if paused_until_str:
                    paused_date = dt_util.parse_datetime(paused_until_str).date()
                    if now <= paused_date:
                        is_paused = True
                
                active_months = task.get("active_months")
                if active_months and (now.month not in active_months):
                    is_paused = True

                due_date = dt_util.parse_datetime(task["due_date"]).date()
                if not is_paused and due_date <= now:
                    due_tasks.append(task)
        return due_tasks

    @property
    def native_value(self) -> int:
        """Return the count of due and overdue tasks."""
        return len(self._get_due_and_overdue_tasks())

    @property
    def extra_state_attributes(self) -> dict:
        """Return due and overdue tasks array as state attributes."""
        due_tasks = self._get_due_and_overdue_tasks()
        return {"json_string": json.dumps(due_tasks), "data": due_tasks}


class TaskOrganizerSettingsSensor(TaskOrganizerBaseSensor):
    """Sensor tracking the integration settings."""

    def __init__(self, hass: HomeAssistant):
        super().__init__(hass, "task_organizer_settings", "settings")
        self._attr_icon = "mdi:cog"

    @property
    def native_value(self) -> str:
        """Return a generic OK state."""
        return "OK"

    @property
    def extra_state_attributes(self) -> dict:
        """Return the settings as state attributes."""
        return self._data.get("settings", {})


class TaskOrganizerPointsSensor(TaskOrganizerBaseSensor):
    """Sensor tracking the points of all users."""

    _attr_state_class = SensorStateClass.MEASUREMENT

    def __init__(self, hass: HomeAssistant):
        super().__init__(hass, "task_organizer_points", "points")
        self._attr_icon = "mdi:star"

    @property
    def native_value(self) -> float:
        """Return the sum of all points."""
        return sum(self._data.get("points", {}).values())

    @property
    def extra_state_attributes(self) -> dict:
        """Return the points list as state attributes."""
        pts = self._data.get("points", {})
        point_goals = self._data.get("settings", {}).get("point_goals", {})

        points_list = []
        for uid, p in pts.items():
            name = uid
            for state in self.hass.states.async_all("person"):
                if state.attributes.get("user_id") == uid:
                    name = state.attributes.get("friendly_name", uid)
                    break
            
            goal = point_goals.get(uid, 0)
            entry = {"user_id": uid, "name": name, "points": p, "goal": goal}
            if goal > 0:
                entry["goal_percent"] = round((p / goal) * 100, 1)
                
            points_list.append(entry)
        return {
            "json_string": json.dumps(points_list), 
            "data": points_list,
            "history": self._data.get("history", [])
        }


class TaskOrganizerLeaderboardSensor(TaskOrganizerBaseSensor):
    """Sensor tracking the current leaderboard leader."""

    def __init__(self, hass: HomeAssistant):
        super().__init__(hass, "task_organizer_leaderboard", "leaderboard")
        self._attr_icon = "mdi:trophy"

    @property
    def native_value(self) -> str:
        """Return the name of the user with the most points."""
        points = self._data.get("points", {})
        if not points:
            return "Niemand"
        best_user_id = max(points, key=points.get)
        if points[best_user_id] == 0:
            return "Niemand"
        for state in self.hass.states.async_all("person"):
            if state.attributes.get("user_id") == best_user_id:
                return state.attributes.get("friendly_name", best_user_id)
        return best_user_id

    @property
    def extra_state_attributes(self) -> dict:
        """Return the sorted leaderboard as state attributes."""
        points = self._data.get("points", {})
        point_goals = self._data.get("settings", {}).get("point_goals", {})

        sorted_users = sorted(points.items(), key=lambda item: item[1], reverse=True)
        leaderboard = []
        for uid, pts in sorted_users:
            name = uid
            for state in self.hass.states.async_all("person"):
                if state.attributes.get("user_id") == uid:
                    name = state.attributes.get("friendly_name", uid)
                    break
            
            goal = point_goals.get(uid, 0)
            entry = {"user_id": uid, "name": name, "points": pts, "goal": goal}
            if goal > 0:
                entry["goal_percent"] = round((pts / goal) * 100, 1)
                
            leaderboard.append(entry)
        return {"json_string": json.dumps(leaderboard), "data": leaderboard}


class TaskOrganizerTemplatesSensor(TaskOrganizerBaseSensor):
    """Sensor tracking the total number of templates."""

    _attr_state_class = SensorStateClass.MEASUREMENT

    def __init__(self, hass: HomeAssistant):
        """Initialize the sensor for templates."""
        super().__init__(hass, "task_organizer_templates", "templates")
        self._attr_icon = "mdi:file-document-multiple-outline"

    @property
    def native_value(self) -> int:
        """Return the total amount of templates."""
        return len(self._data.get("templates", {}))

    @property
    def extra_state_attributes(self) -> dict:
        """Return template array as state attributes."""
        templates_list = list(self._data.get("templates", {}).values())
        return {
            "json_string": json.dumps(templates_list),
            "data": templates_list
        }


class TaskOrganizerRewardsSensor(TaskOrganizerBaseSensor):
    """Sensor tracking rewards, affordability, and redeemability."""

    _attr_state_class = SensorStateClass.MEASUREMENT

    def __init__(self, hass: HomeAssistant):
        """Initialize the sensor for rewards."""
        super().__init__(hass, "task_organizer_rewards", "rewards")
        self._attr_icon = "mdi:gift-outline"

    def _get_household_users(self) -> list[str]:
        """Return all known household user IDs from total_points or person entities."""
        users = list(self._data.get("total_points", {}).keys())
        for state in self._hass.states.async_all("person"):
            uid = state.attributes.get("user_id")
            if uid and uid not in users:
                users.append(uid)
        return users

    def _evaluate_rewards(self) -> list:
        """Evaluate all rewards and determine affordability and redeemability."""
        now_dt = dt_util.now()
        now_date = now_dt.date()
        now_time = now_dt.strftime("%H:%M")
        now_weekday = now_dt.weekday()  # 0=Monday, 6=Sunday
        now_utc = dt_util.utcnow()

        rewards_data = self._data.get("rewards", {})
        total_points = self._data.get("total_points", {})

        evaluated = []
        for reward in rewards_data.values():
            if reward.get("redemption_mode") == "single" and int(reward.get("redemption_count", 0)) >= 1:
                continue
            r = dict(reward)
            required_pts = float(r.get("points", 0))
            assignees = r.get("assignees", [])
            reward_type = r.get("reward_type") or ("individual" if len(assignees) == 1 else "family")
            r["reward_type"] = reward_type
            unmet = []

            # 1. Expiration check
            expires_at = r.get("expires_at")
            if expires_at:
                try:
                    exp_date = dt_util.parse_datetime(str(expires_at))
                    if exp_date:
                        exp_date = exp_date.date()
                    else:
                        exp_date = datetime.fromisoformat(str(expires_at)).date()
                    if now_date > exp_date:
                        unmet.append("expired")
                except Exception:
                    pass

            # 2. Weekday check
            allowed_weekdays = r.get("allowed_weekdays")
            if allowed_weekdays is not None and len(allowed_weekdays) > 0:
                if now_weekday not in allowed_weekdays:
                    unmet.append("weekday_not_allowed")

            # 3. Time window check
            start_time = r.get("start_time")
            end_time = r.get("end_time")
            if start_time and now_time < start_time:
                unmet.append("time_not_started")
            if end_time and now_time > end_time:
                unmet.append("time_ended")

            # 4. Redemption limit check
            redemption_mode = r.get("redemption_mode", "multiple")
            redemption_count = int(r.get("redemption_count", 0))
            max_redemptions = r.get("max_redemptions")
            if redemption_mode == "single" and redemption_count >= 1:
                unmet.append("already_redeemed")
            elif max_redemptions and int(max_redemptions) > 0 and redemption_count >= int(max_redemptions):
                unmet.append("max_redemptions_reached")

            # 5. Cooldown check
            cooldown_hours = float(r.get("cooldown_hours", 0) or 0)
            last_redeemed = r.get("last_redeemed")
            if cooldown_hours > 0 and last_redeemed:
                try:
                    last_dt = dt_util.parse_datetime(last_redeemed)
                    if last_dt and now_utc < (last_dt + timedelta(hours=cooldown_hours)):
                        unmet.append("cooldown_active")
                except Exception:
                    pass

            # 6. Points check
            is_affordable = False
            affordable_by = []
            if reward_type == "family":
                users_to_pool = assignees if assignees else self._get_household_users()
                num_participants = max(1, len(users_to_pool))
                equal_share = round_to_half(required_pts / num_participants) if required_pts > 0 else 0.0
                r["equal_share"] = equal_share
                r["participants"] = users_to_pool

                pool_pts = sum(float(total_points.get(uid, 0.0)) for uid in users_to_pool)
                r["current_combined_points"] = pool_pts
                r["current_pool_points"] = pool_pts
                r["progress_percent"] = min(100.0, round((pool_pts / required_pts) * 100, 1)) if required_pts > 0 else 100.0

                # Check equal share requirement for each participant
                all_have_equal_share = bool(users_to_pool)
                for uid in users_to_pool:
                    if float(total_points.get(uid, 0.0)) < equal_share:
                        all_have_equal_share = False
                        break

                if pool_pts >= required_pts and all_have_equal_share:
                    is_affordable = True
                else:
                    if pool_pts < required_pts:
                        unmet.append("not_enough_points")
                    if not all_have_equal_share:
                        unmet.append("not_enough_points_equal_share")
            else:  # individual
                eligible_users = assignees if assignees else list(total_points.keys())
                user_progress = {}
                for uid in eligible_users:
                    u_pts = float(total_points.get(uid, 0.0))
                    prog = min(100.0, round((u_pts / required_pts) * 100, 1)) if required_pts > 0 else 100.0
                    user_progress[uid] = {"points": u_pts, "progress_percent": prog}
                    if u_pts >= required_pts:
                        affordable_by.append(uid)
                r["user_progress"] = user_progress
                r["affordable_by"] = affordable_by
                if affordable_by:
                    is_affordable = True
                else:
                    unmet.append("not_enough_points")

            r["is_affordable"] = is_affordable
            r["is_redeemable"] = len(unmet) == 0
            r["unmet_conditions"] = unmet
            evaluated.append(r)

        return evaluated

    @property
    def native_value(self) -> int:
        """Return the count of currently redeemable rewards."""
        evaluated = self._evaluate_rewards()
        return sum(1 for r in evaluated if r["is_redeemable"])

    @property
    def extra_state_attributes(self) -> dict:
        """Return rewards array and metadata as state attributes."""
        evaluated = self._evaluate_rewards()
        affordable = [r for r in evaluated if r["is_affordable"]]
        redeemable = [r for r in evaluated if r["is_redeemable"]]
        return {
            "total_rewards": len(evaluated),
            "affordable_count": len(affordable),
            "redeemable_count": len(redeemable),
            "affordable_rewards": affordable,
            "redeemable_rewards": redeemable,
            "rewards": evaluated,
            "data": evaluated,
            "json_string": json.dumps(evaluated),
        }