# Custom fields and future workflows

## MVP · CF-564

A project owner can track one job application per issue. Use two currency fields for the advertised minimum and maximum, another for the offer, a single-select field for application stage and a date for follow-up. The stage captures recruitment detail alongside the existing board status. The follow-up date records when to check for a response. Notifications come later.

All seven field types are optional and shared by issues in the same project. Follow this suggested order, aiming for one reviewable PR per issue with its own tests.

### Custom fields 1 — Settings & API

| Card | Scope |
| --- | --- |
| CF-565 | Store project custom field definitions. |
| CF-569 | Create, list and edit custom field definitions via REST. |
| CF-570 | Archive and reorder custom fields via REST. |
| CF-571 | Manage custom fields in project settings. |
| CF-566 | Store and validate issue custom field values via REST. |

### Custom fields 2 — Issue editing & board

| Card | Scope |
| --- | --- |
| CF-572 | Edit text, number and URL fields on issues. |
| CF-573 | Edit currency and date fields on issues. |
| CF-574 | Edit checkbox and single-select fields on issues. |
| CF-567 | Show custom field changes in the issue timeline. |
| CF-568 | Choose which custom fields appear on board cards. |

To verify the workflow, enter an offer, select a stage and set a follow-up date. Reload the issue, revise the offer and check both amounts in the timeline. Show only the stage and follow-up date on the board. Tasks, epics and projects without fields keep their current behaviour.

## Filtering · CF-587

`GET` backlog cards (the archived list too) and board cards take a repeatable `field=<field id>:<operator>:<value>`.

| Field type | Operator | Match |
| --- | --- | --- |
| Text | `contains` | Ignores case; `%` and `_` are plain characters. |
| Number, currency, date | `gte`, `lte` | Inclusive; both on one field make a range. |
| Range | `gte`, `lte` | Ranges that overlap from that value up, or up to it; both make the span to overlap. An open end has no limit. Values are of the range's data type. |
| Checkbox | `is:true`, `is:false` | `false` includes issues without a value. |
| Single select | `is:<option id>` | Repeat for any of the options. |

Filters on different fields, and the label, epic, status and assignee filters, must all match. Issues without a value never match, except checkbox `false`. A filter on an archived, deleted or unknown field is ignored, so an old link keeps working. A malformed filter, an operator or value that does not fit the field type, and any filter on a URL field return 400.

The filter menu on the backlog and board has a row per active field (URL fields excepted), with From and To for numbers, amounts and dates, Contains for text, Yes and No for checkboxes and a checkbox per select option. Typed values apply on Enter or on leaving the input. The filters live in the URL as the same `field=` entries. Cards do not carry every value, so the page asks these endpoints which cards match and narrows what it already shows.

## Table rows · CF-589

`GET /api/v1/projects/{id}/cards/table` lists every issue that is not archived, done ones too, with the values of every active field. It takes the filters above (not `archived`), plus:

- `q`: text to find in the key or title, ignoring case.
- `cardType`: the id of a Main card type (from the project's `cardTypes`), repeatable.
- `kind`: deprecated, `story`, `bug` or `unspecified`, repeatable.
- `section`: a backlog section key, repeatable.
- `sort`: `key` (default), `title`, `status`, `section` (backlog order), `priority`, `estimate`, `dueDate` or a field id. Status sorts in project status order, priority from low to urgent, a single select in option order, text ignoring case, a range by its from and then its to.
- `direction`: `asc` (default) or `desc`. Issues without a value come last either way; a checkbox without a value counts as unchecked. Equal values are in key order.
- `limit` (50, at most 100) and `cursor`: the response's `nextCursor`, left out on the last page. A cursor only fits the sort and direction it came from.

The response also has `matching`, the issues that match the filters and search on all pages, and `total`, the issues with none of them.

Sorting on an archived, deleted or unknown field leaves the issues in key order.

## Table view · CF-590

The Table view next to the backlog's List view (`/projects/{id}/table`) shows those rows with the key, title, status, section, priority, estimate, due date and every active field. Click a header to sort. Hidden columns and the sort are remembered per project in the browser, so a new field shows up by itself. The filter menu also filters on section, and a line under the rows counts those shown, matching and in total. A row opens the issue in the side panel.

## Later design decisions

These decisions guide future work. They do not change current lifecycle rules or expand CF-564.

### Projects and views

- Offer Simple (preselected) and Software Development starting configurations. Choose Kanban or sprints independently. Preserve existing project configurations. Add reusable templates and custom terminology later.
- Each saved view controls which types appear and which can be created there. Allow all by default. Support board, backlog, table, calendar and timeline views.
- Assign project fields to card types, control built-in field visibility and place fields in the main content or sidebar. Configure creation forms per type and always include required fields.
- Support independent and date-based reminders, including recurrence, and a personal Today page across projects.

### Card types and creation

- Start with three structural levels. Only the middle level is mandatory. Allow multiple types at every level. A card has at most one parent in the same project, exactly one level above. Allow all adjacent parent types by default.
- Configure allowed and required parents per type. Middle-level cards default to independent and bottom-level cards require a parent by default.
- Configure singular and plural names, icon, colour, description, Markdown description template, default priority and default status. Each type selects from project statuses.
- Keep project-wide keys stable across type changes. Allow changes across levels after validating parent and child links. Preserve field values. Archive and restore types, allowing permanent deletion only when unused.
- Users can override the project default type. Preselect configured child cards during creation and let users deselect individual children. Later support multiple named templates per type with an optional default.
- Let users choose what to duplicate. Exclude comments, history and reminders by default.

### Progress and lifecycle

- Enable child progress per type by default. When all children finish, allow manual completion (default), a prompt or automatic parent completion.
- When completing a parent with open children, prompt by default to finish them or leave them open. Types may instead block completion or leave children unchanged.
- Ask which children to archive with a parent, selecting all by default. On restore, preselect only those archived with it.
- On parent deletion, offer deletion, reassignment or detachment where allowed. Preselect no destructive action.
- Introduce project trash with configurable retention, initially 30 days, and early permanent deletion. Restore the original key, content, comments, attachments, history and valid relationships. Report any links that could not be restored.

### Transfers and relationships

- Map card types, statuses and fields when moving projects. Assign a destination key and retain old keys as redirects. Allow creating matching fields and keep unmapped values as read-only history.
- Preselect all children for transfer. Reassign or detach remaining children according to parent rules.
- Allow cross-project links with access to both projects. Hide inaccessible cards. Support project-specific directional or symmetric relationships with optional source and destination type restrictions.
- Include relates to, blocks, duplicates, causes, depends on and replaces, with corresponding reverse labels.
- Warn by default when starting or completing blocked work. Projects can instead show an indicator only or prevent those transitions.
