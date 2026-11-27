# Changelog

## [3.0.0]

### 🚀 New Features
- **Task Completion Celebration Animation (`task-organizer-card`, `task-organizer-kanban`):** Added a celebratory confirmation dialog. Added a new toggle under settings board.
- **Household Rewards System:** Introduce a comprehensive rewards system allowing users to redeem accumulated points for custom household rewards
- **Combined Users Settings:** Redesigned "Benutzer" (Users) settings section consolidating user lifetime point balances and monthly point goals in a unified view.
- **Rewards Sensor Entity (`sensor.task_organizer_rewards`):** Tracks total, affordable, and redeemable rewards with rich attributes including equal share and approval state.
- **Services & Events:** Added `redeem_reward` (with `auto_approve` support), `add_reward`, `edit_reward_by_name`, and `remove_reward_by_name` services, alongside `task_organizer_reward_created`, `task_organizer_reward_redeemed`, and `task_organizer_reward_available` events.

### 🐛 Bug Fixes


## [2.1.0]

### 🚀 New Features
- **Adaptive Task Learning & Suggestions (Interval, Points & Assignees):** Displays recommendation banners in the task edit popup between title and navigation tabs when the actual historical completion interval, awarded points, or assignees deviate from the configured values. Fully responsive with mobile-optimized stacked layout to avoid text squishing and button overflow.

### 🐛 Bug Fixes
- **Due Date Change Detection & Timezone Handling:** Fixed an issue where editing and saving a task without modifying its properties incorrectly logged a due date change in the audit history. Due dates are now compared by their calendar date, preventing false change detections and unwanted date shifting caused by time and timezone offsets.

## [2.0.1]

### 🐛 Bug Fixes
- **Live Point Goals Indicator:** The point goals indicator in the settings card now updates immediately when changing user goals in real-time, without requiring the settings to be saved first.
- **Task Type Toggle:** Renamed task type toggle options to prevent text truncation on mobile displays, and ensured that the interval value is preserved when toggling between recurring and one-time tasks.
- **Delete Buttons & Translations in Edit Modals:** Added a left-aligned red delete button to the task edit modal, history log entry edit modal, and template edit modal, with localized labels ("Löschen") and confirmation dialogs.
- **Modal Dynamic Sizing & Responsive Positioning:** All popup modals dynamically adjust to the width needed by their content, provide a wider desktop view for templates, and are positioned approx. 120px from the top on standard desktop displays. In mobile or low-height views, popups start near the top with an even margin (16px) and expand usable vertical space, while retaining their rounded corner design and comfortable margins.

## [2.0.0]
### 🚀 New Features
- **Point Goals Indicator:** Added a visual indicator to the settings card that helps evaluate if the configured point goals are sufficient to cover the recurring tasks.
- **Kanban Board:** Added a new card (`task-organizer-kanban`) to display and manage tasks in a Kanban board style layout.
- **Redesigned Task Modal:** The task creation and editing modal has been completely redesigned with a new tabbed interface for better organization.
- **File Attachments:** Added support for file attachments and image uploads to tasks.
- **Task-History:** Added a detailed audit log and the ability to clear it or include it in JSON exports and imports.
- **Seasonal Tasks:** Added the ability to restrict tasks to specific months (e.g., mowing the lawn only from April to October). Tasks will automatically be treated as paused during inactive months.
- **Task Behavior Settings:** Added a new "Complete points distribution" option which, when disabled, allows assigning fewer total points in the "Who did it?" modal without adjusting other users' sliders.
- **Reports:** Added a new Heatmap chart to track user activity over time.
- **Calendar View:** Added a Home Assistant calendar entity (`calendar.task_organizer_calendar`) to display upcoming, overdue, and completed tasks as full-day events.
- **Extended configurable colors:** Added configuration options for the colors of the "Paused" and "In Progress" statuses across card and kanban card.

### 🐛 Bug Fixes
- **HA Component Compatibility:** Fixed missing labels on checkboxes and toggle switches across dialogs and card editors (such as Export modal, Task edit assignees, and Time settings toggles) caused by the removal of `ha-formfield` in Home Assistant 2026.11.
- **Task Modal Tab Navigation:** Fixed tab scroll indicators and navigation scrolling in the Task edit modal, adding click event handlers for the left and right scroll buttons and horizontal mouse wheel support.
- **Architecture & Translations:** The modals have been outsourced into separate components and the translations have been centralized to improve maintainability.
- **Scrollable Assignees:** The assignee list now features a scrollbar if you have more than 5 users.
- **Scrollable History:** The history in the leaderboard card now features a scrollbar if you have more entries.

## [1.7.0]
### ⚠️ Breaking Changes
- **Transparency Settings:** The transparency configuration scale has been inverted. 100% now represents full opacity (solid color), and 0% represents full transparency. The default value has been updated to 8% to match the previous highly transparent look.

### 🚀 New Features
- **Configurable Colors:** The settings card now allows for independent configuration of colors and transparency for Light and Dark Mode. 
- **Settings Redesign:** UI redesign of the settings card with collapsible section cards for better navigation.
- **Export & Import Settings:** The export function has been expanded so that all task organizer general settings can now be saved into backups. Additionally, a new Import Assistant with a dedicated modal and progress tracking has been added to safely guide you through restoring your backups.

## [1.6.3]
### 🐛 Bug Fixes
- Optimized and removed duplicated brand assets to significantly reduce the integration's installation size.
- Removed the unused `filename` key from `hacs.json`.

## [1.6.2]
### 🐛 Bug Fixes
- **Reports:** Fixed an issue where the report type selection dropdown was cut off on small screens.
- **Reports:** Tooltips now support mouse hover (desktop) and tap interactions (mobile) 

## [1.6.1]
### 🐛 Bug Fixes
- **Protocol Card:** Fixed an issue where assignees could not be changed in the edit dialog due to Home Assistant frontend component updates in 2026.6.x (replaced `ha-radio` with a native `select` dropdown).
- **Reports:** Added a blue dashed line representing the current day in the "Points per day" chart.
- **Sensors:** Set `state_class` to `MEASUREMENT` and replaced `state` with `native_value` for numeric sensors so they render as graphs instead of strings in the history.

## [1.6.0]
### ⚠️ Breaking Changes
- **New Protocol Card:** Separated the history log into its own dedicated card (`task-organizer-protocol`) for better organization.

### 🚀 New Features
- **Monthly Point Goals:** Settings-Cards user can now set monthly point goals in the settings. A flag icon appears in the leaderboard once a goal is reached. Target attributes are provided within the sensor entities.
- **Advanced Reporting:** The Stats card has been renamed to "Reports" and now offers two distinct views: "Completed Tasks" and "Goal Setting"
- **Reset Event:** Added `task_organizer_reset` event which is triggered when points are archived (end of month or manual). This enables automations for winner announcements.

## [1.5.2]
### 🐛 Bug Fixes
- **Frontend Component Migration:** Updated `ha-textfield` components to `ha-input` and adjusted icon slot names in all cards for compatibility with Home Assistant 2026.5.x

## [1.5.1]
### 🐛 Bug Fixes
- **Search Field Compatibility:** Fixed the search field and delete button display behavior in the Task Organizer Card for Home Assistant 2026.5.x and later.

## [1.5.0]
### 🚀 New Features
- **GUI Configuration Editor:** All Lovelace cards now support the Home Assistant Visual Editor. Parameters can be adjusted via the UI without manual YAML editing.
- **Flexible Point Distribution:** When completing a task with multiple assignees, users can now distribute points flexibly via a slider. If there are more than two assignees, a network diagram is also provided so that the tasks can be easily assigned.

### 🐛 Bug Fixes
- **Consistent Cancel Button Styling**: All "Cancel" buttons across the Lovelace cards now have a consistent style (blue text on a transparent background).

## [1.4.0]
### 🚀 New Features
- **Subtasks:** Tasks can now have subtasks. Added progress indicators, hover-text, and backend support for all relevant services and websocket commands.
- **UI Improvements:** Added a one-time task and subtask indicator icon next to the task name.
- **Area Filtering:** The `task-organizer-card` now supports filtering by area IDs using the `room:` prefix (e.g., `filter_by: "room:kitchen"`). Area filters also support negation (e.g., `!room:kitchen`).

### 🐛 Bug Fixes
- **Timestamps:** Fixed an issue where task completion timestamps in the history were stored as naive datetimes, causing an offset in the UI.
- **Sensors:** Updated due/overdue calculation to use Home Assistant's local time utilities for consistent task tracking.
- **Task-Card:** Changed cursor to help (question mark) when hovering over assignees for better UX.

## [1.3.0]
### ⚠️ Breaking Changes
- **task-organizer-card:** The `filter_by` configuration logic has been completely rewritten. It now supports multiple comma-separated filters and negations (e.g., `!due, !paused`). All applied filters are combined with a logical AND.
- The `active`, `due_and_overdue`, `inactive`, and `unassigned` filter options have been **removed**. If you used them in your Lovelace dashboard cards, you **must update** your configuration:
  - Replace `active` with `filter_by: "!paused"`.
  - Replace `due_and_overdue` with `filter_by: "!done, !paused"`.
  - Replace `inactive` with `filter_by: "paused"`.
  - Replace `unassigned` with `filter_by: "!assigned"`.

### 🚀 New Features
- New event `task_organizer_task_created` that is fired when a new task is created
- **task-organizer-card:** Added new `done`, `assigned`, `paused`, and `onetime` filter options.
- Added new services: `remove_task_by_name`, `edit_task_by_name`, `add_template`, `remove_template_by_name`, and `edit_template_by_name`.

### 🐛 Bug Fixes
- Dynamic and redesigned leaderboard

## [1.2.0]
### ⚠️ Breaking Changes
- Sensor `task_organizer_due_tasks` transfered into new sensor `task_organizer_due_and_overdue_tasks`

### 🚀 New Features
- Added yml configuration `show_add` and `show_edit` to `task-organizer-card`
- Possibility to set a specific due date
- Added area for task
- Task specific overdue threshold
- Added support for one-time tasks
- Added a template system to quickly create tasks
- service `task_organizer.create_task` now with template support
- New sensor `sensor.task_organizer_templates` to track available templates
- New sensors for differenciation  `task_organizer_due_tasks` and `task_organizer_overdue_tasks`
- New service `task_organizer.set_task_due_by_name` to set a task as due immediately.
- New service `task_organizer.pause_task_by_name` to pause a task until a specific date.

### 🐛 Bug Fixes
- All tooltips in the cards have been translated
- All cards now have a customizable title
- Design adapted to home assistant
- Replaced browser alerts with Home Assistant toast notifications for better user experience

## [1.1.0]
### 🚀 New Features
- Icon added
- Options flow (Integration Konfiguration) added
- Reset buttons added
- Reset services added
- Search for `task-organizer-card` added
- New events `task_organizer_task_completed` and `task_organizer_leaderboard_changed`

### 🐛 Bug Fixes
- Display options for task organizer card adjusted
