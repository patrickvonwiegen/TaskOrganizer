# TaskOrganizer for Home Assistant

TaskOrganizer is a integration for Home Assistant designed to manage household tasks in a gamified way. It allows you to create tasks with intervals and complexity points, assign them to roommates, and crown a "Roommate of the Month".

Suggestions for improvement or bug reports are welcome.

## Features
* **Task Management**: Show, search, create, edit, and delete tasks directly in your dashboard. Assign tasks to specific areas and give them a unique icon. Break down complex tasks into smaller sub-steps. Supports  recurring tasks with an interval and one-time tasks that are deleted upon completion. 
* **Task Templates**: Create and manage templates to quickly add frequently used tasks.
* **Points System**: Each task has a complexity level (1-10); points can be distributed flexibly upon completion. For 3+ participants, an interactive spider chart allows shifting the point tendency by dragging a center point. 
* **Interval Management**: Tasks can be paused until a specific date or have their next due date manually set to any chosen date. You can also restrict tasks to specific active months (seasonal tasks) and override the global overdue setting for individual tasks.
* **Roommate of the Month**: A podium system visualizes current standings. At the end of the month, points are archived, and a long-term history is maintained.
* **History Protocol**: A history log allows you to view the history and modify the points and the assignee afterwards.
* **Advanced Reports**: Graphical visualization of your progress. Includes a "Completed Tasks" view with trend analysis, a "Goal Setting" burndown chart to track your monthly point targets, and a "Heatmap" view to track activity over time.
* **Monthly Point Goals**: Set personal point goals for each roommate in the settings. If a user reaches their goal, a checkered flag icon appears in the leaderboard and a progress bar is shown in the log when filtering by that user.
* **File Attachments**: Attach files and images directly to your tasks. 
* **Calendar View**: A Home Assistant calendar entity (`calendar.task_organizer_calendar`) that displays upcoming, overdue, and completed tasks as full-day events.
* **Audit Log per Task (History)**: Keep track of every change with a detailed audit log.
* **Adaptive Task Learning & Suggestions**: Automatically detects deviations between configured intervals, points, or assignees and actual completion history, suggesting optimizations with one click.
* **Household Rewards**: Redeem accumulated points for custom rewards. Supports individual rewards and family rewards , single or limited redemptions, cooldown periods, allowed weekdays, active time-of-day windows, and seasonal expiration dates. The reward type can be chosen explicitly when configuring rewards.
* **Kids Mode**: Users configured with "Kids Mode" cannot independently complete tasks without confirmation from an adult household member. Only non-kids members can approve tasks.
* **Configuration**: Manage global settings, colors, overdue thresholds, suggestion preferences, user point balances, monthly point goals, kids mode flags per user, and task templates. Secure your data by exporting all tasks to a JSON file or importing them back.
* **Kanban Board**: Keep track of all your tasks at a glance.

## Installation
### Option 1: Marketplace (Recommended)
- Search for "TaskOrganizer" under "Integrations".
- Install the integration.
- Restart Home Assistant.
### Option 2: Manual
- Open the directory for your HA configuration (where you find configuration.yaml).
- If you do not have a custom_components directory (folder) there, you need to create it.
- In the custom_components directory create a new folder called task_organizer.
- Download all the files from the custom_components/task_organizer/ directory in this repository.
- Place the files you downloaded in the new directory (folder) you created.
- Restart Home Assistant.
  
## Dashboard Cards
The integration includes specialized cards for the Lovelace dashboard.

### 1. Household Tasks (`task-organizer-card`)
The main card for viewing and completing tasks.

<img width="381" height="579" alt="image" src="https://github.com/user-attachments/assets/f8fa36ed-233c-4784-99bb-535cfb788205" />


**YAML Configuration:**
```yaml
type: custom:task-organizer-card
title: "Household Tasks" # Custom title for the card (Default: Household Tasks)
sort_by: due_date        # Options: due_date, points, assignee, alphabet (default due_date)
sort_order: desc         # Options: default, asc, desc (default default)
filter_by: none          # Options: see filter options below
items_per_page: 10       # Number of displayed items
show_edit: true          # Shows the task edit symbol (Default true)
show_delete: true        # Shows the task delete symbol (Default true)
show_search: true        # Shows the search icon and bar (Default true)
show_add: true           # Shows the add task button (Default true)
```

#### Available Filters:
 Multiple filters are AND-linked.
 Supports comma-separated lists and negations (!), e.g. "!done, !paused". 
- `current_user`: Tasks assigned to the currently logged-in Home Assistant user.
- `assigned`: Tasks that have at least one assignee.
- `done`: Tasks where the next due date is in the future.
- `due`: Tasks that are due today or in the past, but not yet overdue.
- `overdue`: Tasks that have exceeded their overdue threshold.
- `paused`: Tasks that are currently paused until a specific date. You can use `!paused` to only show active tasks.
- `onetime`: Tasks that do not repeat.
- `room:[area_id]`: Tasks assigned to a specific area (e.g., `room:kitchen`, `room:living_room`).
- `approvements`: Tasks awaiting confirmation from an adult user in Kids Mode (aliases: `approvals`, `zustimmungen`, `pending_approval`). Can be negated with `!` (e.g., `!approvements` to hide approval tasks).

#### Filter Examples:
- `filter_by: "current_user, due"` (Only my due tasks)
- `filter_by: "overdue"` (All overdue tasks)
- `filter_by: "done"` (All completed tasks, where the next due date is in the future)
- `filter_by: "!due, !paused"` (All active tasks except due ones)
- `filter_by: "!assigned, !done"` (All unassigned tasks that are due or overdue)
- `filter_by: "!done, !paused"` (All active tasks that are due or overdue)
- `filter_by: "onetime, !done"` (All pending one-time tasks)
- `filter_by: "room:kitchen, overdue"` (All overdue tasks in the kitchen)
- `filter_by: "approvements"` (Only tasks awaiting adult approval)
- `filter_by: "!approvements, due"` (Due tasks excluding approval requests)

### 2. Roommate of the Month (task-organizer-leaderboard)
Displays the winner's podium and an optional history of previous months.

<img width="488" height="609" alt="image" src="https://github.com/user-attachments/assets/8860eb6b-1b92-436b-bbf1-9908bde8f7ec" />

**YAML Configuration:**
```yaml
type: custom:task-organizer-leaderboard
show_history: true      # Displays the table of previous winners (default: true)
```

### 3. Household Log (task-organizer-protocol)
A list of recently completed tasks with the option to correct or delete entries.

<img width="383" height="397" alt="image" src="https://github.com/user-attachments/assets/42ec21b7-3bfa-44da-899f-756b5520789e" />


**YAML Configuration:**
```yaml
type: custom:task-organizer-protocol
title: "Who did what?"
filter_by: all      # Options: all, tasks, rewards, mine, user:[name], !... (Default: all)
items_per_page: 10  # Number of displayed items
```

#### Filter Options for `filter_by`:
The filter options can be combined with commas and negated with `!`:
- `all` (default): Shows all completed tasks and redeemed rewards.
- `tasks`: Shows only completed tasks.
- `rewards`: Shows only redeemed rewards.
- `mine` or `current_user`: Shows only entries for the logged-in user.
- `user:[user_id or name]`: Shows only entries for the specified user (e.g., `user:patrick`).
- `!tasks`: All entries except tasks (shows only rewards).
- `!rewards`: All entries except rewards (shows only tasks).
- `!mine`: Shows entries from all users except the logged-in user.

#### Filter Examples:
- `filter_by: "tasks"` (Only completed tasks)
- `filter_by: "rewards"` (Only redeemed rewards)
- `filter_by: "mine, tasks"` (Only completed tasks by the current user)
- `filter_by: "mine, rewards"` (Only rewards redeemed by the current user)
- `filter_by: "!mine, rewards"` (Rewards redeemed by other household members)
- `filter_by: "user:patrick, tasks"` (Only tasks completed by Patrick)

### 4. Reports (task-organizer-stats)
Provides advanced reporting with different views like "Completed Tasks","Goal Setting" and "Heatmap", including monthly point charts and progress tracking.

<img width="24%" alt="image" src="https://github.com/user-attachments/assets/3f28e234-6ed6-406c-8577-9fd4e22de873" />
<img width="24%" alt="image" src="https://github.com/user-attachments/assets/c98534b9-3283-482e-a356-b35185c9c521" />
<img width="24%" alt="image" src="https://github.com/user-attachments/assets/e7e5587b-33fc-4cc1-b654-29f5d5a9f8c7" />


**YAML Configuration:**
```yaml
type: custom:task-organizer-stats
title: "Reports"
report_type: overview  # Options: overview, burndown, heatmap
show_user_select: true # Allows selecting a specific user
```

### 5. Settings (task-organizer-settings)
Allows customization of colors, task behavior (overdue thresholds, points distribution, completion celebration animation toggle), suggestions (deviation thresholds and toggles for intervals, points, and assignees, with separate reset options), data export, and factory resets. Note: Users with Kids Mode enabled cannot access the settings card.

<img width="306" height="784" alt="image" src="https://github.com/user-attachments/assets/712adebe-b78b-4843-a2a6-5cbbf2823a5f" />

**YAML Configuration:**
```yaml
type: custom:task-organizer-settings
show_advanced: false    # Unlocks the reset and factory reset area (Default: false)
```

### 6. Kanban Board (task-organizer-kanban)
Displays tasks in a drag & drop Kanban board with columns.

<img width="853" height="237" alt="image" src="https://github.com/user-attachments/assets/18b15306-b002-45a6-bb9e-50bfb5f0e9f8" />

**YAML Configuration:**
```yaml
type: custom:task-organizer-kanban
title: "Kanban Board"    # Custom title for the card (Default: Kanban Board)
sort_by: due_date        # Options: due_date, points, assignee, alphabet (default due_date)
sort_order: desc         # Options: default, asc, desc (default default)
filter_by: none          # Options: see filter options above
visible_columns: "due_and_overdue, in_progress, completed" # See below for options
show_edit: true          # Shows the task edit symbol (Default true)
show_delete: true        # Shows the task delete symbol (Default true)
show_add: true           # Shows the add task button (Default true)
zoom: 1.0                # Scales the size of the Kanban board (Default 1.0)
```

#### Visible Columns
You can control exactly which columns are displayed and their display order from left to right by providing a comma-separated list to the `visible_columns` parameter. 
Available options: `due_and_overdue`, `overdue`, `due`, `in_progress`, `paused`, `completed`.

### 7. Rewards (task-organizer-rewards)
Displays available rewards tailored to the current user, featuring point balances, segmented progress bars, eligibility indicators, and multi-user redemption workflows

**YAML Configuration:**
```yaml
type: custom:task-organizer-rewards
title: "Rewards"            # Custom title for the card (Default: Rewards)
columns: 1                  # Number of columns for rewards grid: 1-4 (Default: 1)
items_per_page: 10          # Number of rewards per page (Default: 10, 0 to disable pagination)
show_points: true           # Shows personal points balance in header (Default: true)
show_search: true           # Show search icon in header (Default: true)
sort_by: progress           # Options: progress, redeemable, points, name, due_date (Default: progress)
sort_order: desc            # Options: desc, asc (Default: desc)
filter_by: all              # Options: all, individual, family, affordable, unaffordable, redeemable, locked, pending, mine, single, multiple, user:[name], !... (comma-separated, Default: all)
reward_type: all            # Deprecated fallback: all, individual, family (Default: all)
show_unaffordable: true     # Shows rewards that cannot yet be afforded (Default: true)
```

## Sensors & Entities
The integration provides the following sensors and entities:

| Sensor / Entity | Description |
| :--- | :--- |
| `calendar.task_organizer_calendar` | Displays upcoming, overdue, and completed tasks as full-day events. |
| `sensor.task_organizer_all_tasks` | Displays the total number of created tasks. The full task list (including subtasks) is available as JSON in the attributes. |
| `sensor.task_organizer_due_tasks` | Displays the number of tasks that are due but not yet overdue. |
| `sensor.task_organizer_overdue_tasks` | Displays the number of overdue tasks. |
| `sensor.task_organizer_due_and_overdue_tasks` | Displays the combined number of due and overdue tasks. |
| `sensor.task_organizer_points` | Shows the current point standings for all users. Perfect for custom visualizations. |
| `sensor.task_organizer_leaderboard` | Displays the name of the roommate currently in the lead. |
| `sensor.task_organizer_rewards` | Displays the total number of rewards. Attributes include counts and lists of affordable and redeemable rewards. |
| `sensor.task_organizer_templates` | Displays the number of available templates. The full template list (including subtasks) is available as JSON in the attributes. |
| `sensor.task_organizer_settings` | Provides the current configuration (colors, overdue thresholds). |

## Buttons
| Button | Description |
| :--- | :--- |
| `button.task_organizer_reset_month`| Triggers the monthly reset (archives points and starts a new period). |
| `button.task_organizer_factory_reset` | Performs a factory reset (deletes all data). |

## Services
TaskOrganizer offers services that can be used in automations or scripts:

### `task_organizer.add_task`
Creates a new recurring or one-time task, optionally from a template.
* **template**: (Optional) The name of a template to use. Fills in other fields if they are not provided.
* **name**: (Optional if template is used) What should the task be called?
* **description**: (Optional) Additional info.
* **area**: (Optional) The area/room where the task applies.
* **interval**: (Optional) How often does it need to be done? `0` for one-time tasks. If not set, taken from template or defaults to `7`.
* **complexity**: (Optional) Points (1-10).
* **icon**: (Optional) An mdi-icon for the task (e.g., `mdi:broom`).
* **assignees**: (Optional) List of user IDs or person entities.
* **override_overdue_days**: (Optional) Overrides the global setting for the number of days after which this task is considered overdue.
* **subtasks**: (Optional) A list of subtasks (objects with 'title' and 'done' keys).

### `task_organizer.complete_task_by_name`
Marks a task as completed by its exact name.
* **task_name**: The name of the task.
* **user_id**: (Optional) Who completed the task.

### `task_organizer.set_task_due_by_name`
Marks a task as due immediately by its exact name.
* **task_name**: The name of the task.

### `task_organizer.pause_task_by_name`
Pauses a task until a specific date.
* **task_name**: The name of the task.
* **pause_until**: The date until which the task should be paused (e.g., "2024-12-31").

### `task_organizer.remove_task_by_name`
Removes a task by its exact name.
* **task_name**: The exact name of the task.

### `task_organizer.edit_task_by_name`
Edits an existing task by its exact name.
* **task_name**: The exact name of the task to edit.
* **new_name**: (Optional) The new name for the task.
* **description**: (Optional) Additional info.
* **area**: (Optional) The area/room where the task applies.
* **interval**: (Optional) How often does it need to be done?
* **complexity**: (Optional) Points (1-10).
* **icon**: (Optional) An mdi-icon for the task.
* **assignees**: (Optional) List of user IDs or person entities.
* **override_overdue_days**: (Optional) Overrides the global setting.
* **subtasks**: (Optional) The updated list of subtasks.

### `task_organizer.add_template`
Creates a new template.
* **name**: The name of the template.
* **description**: (Optional) Additional info.
* **area**: (Optional) The area/room where the task applies.
* **interval**: (Optional) How often does it need to be done?
* **complexity**: (Optional) Points (1-10).
* **icon**: (Optional) An mdi-icon for the task.
* **assignees**: (Optional) List of user IDs or person entities.
* **subtasks**: (Optional) A list of subtasks for this template.

### `task_organizer.remove_template_by_name`
Removes a template by its exact name.
* **template_name**: The exact name of the template.

### `task_organizer.edit_template_by_name`
Edits an existing template by its exact name.
* **template_name**: The exact name of the template to edit.
* **new_name**: (Optional) The new name for the template.
* **description**: (Optional) Additional info.
* **area**: (Optional) The area/room where the task applies.
* **interval**: (Optional) How often does it need to be done?
* **complexity**: (Optional) Points (1-10).
* **icon**: (Optional) An mdi-icon for the task.
* **assignees**: (Optional) List of user IDs or person entities.
* **subtasks**: (Optional) The updated list of subtasks.

### `task_organizer.redeem_reward`
Redeems a reward.
* **reward_name**: The exact name or ID of the reward to redeem.
* **user_id**: (Optional) The user ID or person entity of the redeeming user. Required for individual rewards with multiple eligible users.
* **auto_approve**: (Optional) If `true`, automatically approves redemption for all participants on family rewards without requiring interactive voting (default: `true` for service calls).

### `task_organizer.add_reward`
Creates a new reward that can be redeemed with earned points.
* **name**: Name of the reward.
* **points**: Required points to redeem (default: 10).
* **description**: (Optional) Additional info.
* **icon**: (Optional) An mdi-icon for the reward (e.g., `mdi:gift`).
* **assignees**: (Optional) List of eligible user IDs or person entities.
* **reward_type**: (Optional) `individual` (default) or `family`.
* **redemption_mode**: (Optional) `multiple` (default) or `single`.
* **max_redemptions**: (Optional) Maximum number of redemptions allowed.
* **cooldown_hours**: (Optional) Minimum hours to wait between redemptions.
* **allowed_weekdays**: (Optional) List of weekdays (0=Mon .. 6=Sun) when redeemable.
* **start_time**: (Optional) Earliest time of day redeemable (e.g., `14:00`).
* **end_time**: (Optional) Latest time of day redeemable (e.g., `20:00`).
* **expires_at**: (Optional) Date after which the reward is expired (e.g., `2026-12-31`).

### `task_organizer.edit_reward_by_name`
Edits an existing reward by its name or ID.
* **reward_name**: The exact name or ID of the reward to edit.
* **new_name**: (Optional) The updated name.
* **description**, **points**, **icon**, **assignees**, **reward_type**, **redemption_mode**, **max_redemptions**, **cooldown_hours**, **allowed_weekdays**, **start_time**, **end_time**, **expires_at**: (Optional) Updated properties.

### `task_organizer.remove_reward_by_name`
Removes a reward by its exact name or ID.
* **reward_name**: The exact name or ID of the reward to remove.

### `task_organizer.approve_task`
Approves a pending task completion request submitted by a user in Kids Mode.
* **task_id**: (Optional) The unique ID of the task to approve.
* **task_name**: (Optional) The name of the task to approve (used if `task_id` is not provided).
* **approved_by**: (Optional) User ID, username, or person entity of the approving adult. If omitted, uses the executing user.

### `task_organizer.reject_task`
Rejects or cancels a pending task completion request submitted by a user in Kids Mode.
* **task_id**: (Optional) The unique ID of the task to reject.
* **task_name**: (Optional) The name of the task to reject (used if `task_id` is not provided).
* **rejected_by**: (Optional) User ID, username, or person entity rejecting the request. If omitted, uses the executing user.

### `task_organizer.reset_monthly_points`
Manually resets all points to 0 and saves the current month to the history.

### `task_organizer.factory_reset`
Deletes all tasks, history, and points, returning the integration to its initial state.

## Events
TaskOrganizer fires custom events to allow for advanced automations.

### task_organizer_task_completed
This event is fired whenever a task is marked as completed. It is useful for triggering notifications or other household automations.

#### Event Data:
- **task_id**: The unique ID of the task.
- **task_name**: The name of the task (e.g., "Take out the trash").
- **completed_by**: A list of user IDs who completed the task.
- **points_per_user**: Points awarded to each participant.
- **total_points**: Total complexity points of the task.

#### Example Automation:
Say "Thank you" via a media player when someone completes a specific task.

```yml
alias: "TaskOrganizer: Thank You Message"
trigger:
  - platform: event
    event_type: "task_organizer_task_completed"
condition:
  - condition: template
    value_template: "{{ trigger.event.data.task_name == 'Take out the trash' }}"
action:
  - service: tts.google_translate_say
    data:
      entity_id: media_player.living_room_speaker
      message: "Thank you for taking out the trash!"
```

### task_organizer_leaderboard_changed
This event is triggered whenever the ranking order within the Top 3 roommates changes. This can happen when a task is completed, points are manually edited, or the month is reset.

#### Event Data:

- **old_leaderboard**: A list of the top 3 users before the change.

- **new_leaderboard**: A list of the top 3 users after the change.

Each list entry contains user_id, name (friendly name), and points.

#### Example Automation:
Celebrate when a roommate takes the lead!

```yml
alias: "TaskOrganizer: New Leader Notification"
trigger:
  - platform: event
    event_type: "task_organizer_leaderboard_changed"
condition:
  # Only trigger if the person in 1st place (index 0) has changed
  - condition: template
    value_template: "{{ trigger.event.data.old_leaderboard[0].user_id != trigger.event.data.new_leaderboard[0].user_id }}"
action:
  - service: notify.mobile_app_your_phone
    data:
      title: "New Ranking Leader!"
      message: >
        {{ trigger.event.data.new_leaderboard[0].name }} just took the lead 
        with {{ trigger.event.data.new_leaderboard[0].points }} points!
```

### task_organizer_task_created
This event is fired whenever a new task is created. It is useful for notifying roommates about new tasks or triggering other automations.

#### Event Data:
- **id**: The unique ID of the newly created task.
- **name**: The name of the task.
- **description**: Additional info about the task.
- **area**: The area/room where the task applies.
- **interval**: The interval of the task in days (0 for one-time tasks).
- **assignees**: A list of user IDs or person entities assigned to the task.
- **complexity**: Points (1-10) for the task.
- **category**: The category of the task.
- **icon**: The mdi-icon for the task.
- **due_date**: The initial due date of the task.
- **paused_until**: Date until the task is paused (if applicable).
- **override_overdue_days**: Custom overdue threshold for the task (if applicable).
- **subtasks**: A list of subtasks for the task.

#### Example Automation:
Send a notification when a new high-complexity task is created.

```yml
alias: "TaskOrganizer: New High-Complexity Task Notification"
trigger:
  - platform: event
    event_type: "task_organizer_task_created"
condition:
  - condition: template
    value_template: "{{ trigger.event.data.complexity >= 8 }}"
action:
  - service: notify.notify
    data:
      title: "Important New Task!"
      message: "A new difficult task '{{ trigger.event.data.name }}' has been added."
```

### task_organizer_reset
This event is fired when the monthly points reset occurs (either automatically at the start of a month or manually via service).

#### Event Data:
- **month**: The month string (e.g., "2024-05").
- **winner_name**: Friendly name of the user with the most points.
- **winner_points**: Total points achieved by the winner.
- **all_scores**: List of all users with `user_id`, `name`, and `points`, sorted descending by points.

#### Example Automation:
Announce the winner and list the scores of all participants after a reset.

```yml
alias: "TaskOrganizer: Winner Announcement"
trigger:
  - platform: event
    event_type: "task_organizer_reset"
action:
  - action: notify.persistent_notification
    data:
      title: "Statistics Reset ({{ trigger.event.data.month }})"
      message: >
        Winner of the month: {{ trigger.event.data.winner_name }} with {{ trigger.event.data.winner_points }} points.
        Other scores: 
        {%- for entry in trigger.event.data.all_scores[1:] -%}
          {{ entry.name }} {{ entry.points }}{{ ", " if not loop.last else "" }}
        {%- endfor -%}
```

### task_organizer_reward_created
Fired when a new reward is created.
- **reward_id**: Unique ID of the reward.
- **name**: Name of the reward.
- **points**: Required points.
- **reward_type**: `individual` or `family`.
- **assignees**: List of assigned user IDs (or empty for all).

### task_organizer_reward_redeemed
Fired whenever a reward is successfully redeemed.
- **reward_id**: Unique ID of the redeemed reward.
- **reward_name**: Name of the reward.
- **user_id**: ID of the user who redeemed it (or `null` for family reward).
- **user_name**: Display name of the user.
- **points**: Points deducted.
- **reward_type**: `individual` or `family`.
- **redemption_count**: Total number of times this reward has been redeemed.

### task_organizer_reward_available
Fired when a completed task awards enough points to make a reward newly affordable.
- **reward_id**: Unique ID of the available reward.
- **reward_name**: Name of the reward.
- **points**: Required points.
- **reward_type**: `individual` or `family`.
- **user_id**: ID of the user who now qualifies (or `null` for family rewards with combined user points).

### task_organizer_task_approval_requested
Fired when a user in Kids Mode requests completion of a task that requires adult confirmation.
- **task_id**: Unique ID of the task.
- **task_name**: Name of the task.
- **completed_by**: List of user IDs who completed the task.
- **completed_by_names**: List of friendly display names for the completers.
- **points**: Complexity / points of the task.
- **requested_by**: User ID who initiated the request.
- **requested_at**: ISO timestamp of the request.

#### Example Automation (Actionable Notification for Parents):
Send an actionable push notification with "Approve" and "Reject" buttons to parent devices:
```yaml
alias: "TaskOrganizer: Kids Task Approval Notification"
trigger:
  - platform: event
    event_type: "task_organizer_task_approval_requested"
action:
  - action: notify.mobile_app_parents
    data:
      title: "Task Approval Requested"
      message: "{{ trigger.event.data.completed_by_names | join(', ') }} wants to complete '{{ trigger.event.data.task_name }}' ({{ trigger.event.data.points }} points)."
      data:
        actions:
          - action: "APPROVE_TASK_{{ trigger.event.data.task_id }}"
            title: "Approve"
          - action: "REJECT_TASK_{{ trigger.event.data.task_id }}"
            title: "Reject"
```

### task_organizer_task_approval_resolved
Fired when a pending Kids Mode task approval request is resolved (either approved or rejected).
- **task_id**: Unique ID of the task.
- **task_name**: Name of the task.
- **action**: `"approved"` or `"rejected"`.
- **approved_by** / **rejected_by**: User ID of the adult or kid who resolved the request.
- **completed_by**: List of user IDs for whom the task was requested.


## Data Storage
TaskOrganizer stores its configuration, state, and media across the following locations in your Home Assistant configuration directory (`/config`):

* **Task Metadata & Settings (`.storage/task_organizer.storage`):**
  All core integration data — including tasks, history logs, templates, rewards, user point balances, and global settings — is stored securely in Home Assistant's internal storage JSON file at `.storage/task_organizer.storage`.

* **File Attachments & Images (`www/task_organizer_media/`):**
  Uploaded file attachments and images attached to tasks are saved to `www/task_organizer_media/` (accessible in the frontend via `/local/task_organizer_media/`).
  * Unused and removed attachment files are automatically cleaned up when attachments or tasks are deleted.