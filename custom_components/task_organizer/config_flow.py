"""Config flow for TaskOrganizer."""

from typing import Any
import voluptuous as vol

from homeassistant import config_entries
from homeassistant.core import callback
from homeassistant.data_entry_flow import FlowResult

from .const import (
    DOMAIN,
    DEFAULT_COLOR_DONE,
    DEFAULT_COLOR_DUE,
    DEFAULT_COLOR_OVERDUE,
    DEFAULT_OVERDUE_DAYS,
    DEFAULT_ENABLE_INTERVAL_SUGGESTIONS,
    DEFAULT_INTERVAL_DEVIATION_THRESHOLD,
    DEFAULT_ENABLE_POINTS_SUGGESTIONS,
    DEFAULT_POINTS_DEVIATION_THRESHOLD,
    DEFAULT_ENABLE_ASSIGNEES_SUGGESTIONS,
    DEFAULT_ASSIGNEES_DEVIATION_THRESHOLD,
)


class TaskOrganizerConfigFlow(config_entries.ConfigFlow, domain=DOMAIN):
    """Handle a config flow for the TaskOrganizer integration."""
    
    VERSION = 1

    async def async_step_user(self, user_input: dict[str, Any] | None = None) -> FlowResult:
        """
        Handle the initial step of the setup process.
        Only one single instance of TaskOrganizer is allowed.
        """
        if self._async_current_entries():
            return self.async_abort(reason="single_instance_allowed")

        if user_input is not None:
            return self.async_create_entry(title="TaskOrganizer", data=user_input)

        return self.async_show_form(
            step_id="user", 
            data_schema=vol.Schema({}), 
            errors={}
        )

    @staticmethod
    @callback
    def async_get_options_flow(config_entry: config_entries.ConfigEntry) -> config_entries.OptionsFlow:
        """Create the options flow."""
        return TaskOrganizerOptionsFlowHandler()


class TaskOrganizerOptionsFlowHandler(config_entries.OptionsFlow):
    """Handle options flow for TaskOrganizer."""

    async def async_step_init(self, user_input: dict[str, Any] | None = None) -> FlowResult:
        """Manage the options."""
        if user_input is not None:
            options = dict(self.config_entry.options)
            options.update(user_input)
            return self.async_create_entry(title="", data=options)

        options = self.config_entry.options
        data_schema = vol.Schema({
            vol.Optional("overdue_days", default=options.get("overdue_days", DEFAULT_OVERDUE_DAYS)): int,
            vol.Optional("color_done", default=options.get("color_done", DEFAULT_COLOR_DONE)): str,
            vol.Optional("color_due", default=options.get("color_due", DEFAULT_COLOR_DUE)): str,
            vol.Optional("color_overdue", default=options.get("color_overdue", DEFAULT_COLOR_OVERDUE)): str,
            vol.Optional("enable_interval_suggestions", default=options.get("enable_interval_suggestions", DEFAULT_ENABLE_INTERVAL_SUGGESTIONS)): bool,
            vol.Optional("interval_deviation_threshold", default=options.get("interval_deviation_threshold", DEFAULT_INTERVAL_DEVIATION_THRESHOLD)): int,
            vol.Optional("enable_points_suggestions", default=options.get("enable_points_suggestions", DEFAULT_ENABLE_POINTS_SUGGESTIONS)): bool,
            vol.Optional("points_deviation_threshold", default=options.get("points_deviation_threshold", DEFAULT_POINTS_DEVIATION_THRESHOLD)): int,
            vol.Optional("enable_assignees_suggestions", default=options.get("enable_assignees_suggestions", DEFAULT_ENABLE_ASSIGNEES_SUGGESTIONS)): bool,
            vol.Optional("assignees_deviation_threshold", default=options.get("assignees_deviation_threshold", DEFAULT_ASSIGNEES_DEVIATION_THRESHOLD)): int,
        })

        return self.async_show_form(step_id="init", data_schema=data_schema)