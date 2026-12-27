# Connectors

A connector links Confetti to another service, such as a code host. Confetti knows nothing about that service: the connector describes its own pages in JSON, and Confetti checks and draws them. Confetti ships with one connector, [GitHub](github.md).

Connectors are part of the Confetti build. You cannot install one while Confetti runs.

## Add a connector

1. Create `server/connectors/<id>/` and export an object that implements `Connector` from `server/connectors/index.ts`. Everything about the service stays in that folder.
2. Add it to the `connectors` list in `server/connectors/index.ts`. This is the only file outside the folder that may name a connector; a unit test checks that.

`test/connectors/index.ts` is a complete example. It replaces the list in the end-to-end tests and uses every building block.

| Property | Meaning |
| --- | --- |
| `id` | Used in addresses and in the database. Lowercase, and never changed afterwards. |
| `name`, `icon` | Shown to people. The icon is a Tabler icon, such as `i-tabler-plug`. |
| `scopes` | `admin` adds a page to **Administration**, `project` adds a tab to the settings of every project. |
| `pullRequestExample` | The address of a made-up pull request, shown in the empty field for a link on a card. |

## What Confetti calls

Every function gets plain JSON and returns plain JSON.

| Function | Called when | Returns |
| --- | --- | --- |
| `page` | Someone opens the page | `{ description?, children, openDialog? }` |
| `action` | Someone presses a button or picks an option | `{ secrets?, repositories?, redirect?, error? }` |
| `callback` | Someone comes back from the other service | The same. The `fields` of a redirect are ignored here. |
| `webhook` | The other service sends a message | `{ status, secrets?, delivery?, disconnect?, pullRequest?, refresh? }` |
| `pullRequest` | Someone pastes a link on a card | `{ pullRequest?, problem? }` |
| `sync` | A repository is connected, the app starts, and every hour | `{ pullRequests?, next? }` |

`page`, `action` and `callback` get the `scope`, the `project` (`null` in Administration), the `id` and `name` of the `user`, `canEdit`, the `locale` to answer in, the `publicUrl` of this Confetti, the connected `repositories` of the project and the connector's `secrets`. An action also gets its `params`, the `values` of the fields and a `state`.

- **`error`** is shown to the person after an action, and what they typed stays. After a callback, Confetti shows its own text instead.
- **`redirect`** sends the person to an `https` address. With `fields`, Confetti sends them there with a POST form.
- After an action without either, Confetti asks for the page again.

### Who may do what

Confetti checks this before it calls the connector. Only administrators open the page in Administration. Every member of a project can open its tab, and only an owner of a project that is not archived can run actions. API tokens and connected apps cannot reach these pages.

### Send someone to the other service and back

Put the `state` of the action in the redirect, and let the service send the person back to `<publicUrl>/api/connectors/<id>/callback` with the same `state` in the query. Confetti signs the state. It accepts it for one hour, only from the person who started, and only while they still have the role. The connector does not have to check any of that.

To let the person finish something right after they come back, such as making a choice, return a button with a `dialog` as `openDialog` of the page. Confetti does not draw that button; it opens the dialog once, on return. Keep what the dialog needs in a secret.

### Repositories

Confetti keeps which repositories a project uses. An action or a callback changes them by returning `repositories`:

- **`connect`** is a list of `{ id, name, url }`. The `id` is the one of the service, which stays the same when the repository is renamed.
- **`disconnect`** is a list of those ids, or `all` for every repository of this connector. From the page in Administration only `all` is allowed, and it covers every project.

Every request for a project page has the connected ones in `repositories`, each with `connectedAt` and the name of the person in `connectedBy`. A disconnected repository stays in the database, so what points to it is kept, and connecting it again brings it back. People can also list and disconnect repositories through the REST API, without the connector being called.

### Webhooks

The service sends webhooks to `<publicUrl>/api/connectors/<id>/webhook`, up to 5 MB. **Anyone can call this address, so the connector has to check the signature.** It gets the headers and the exact text of the body.

Besides the `status` to answer with, the connector says what the message means:

- **`delivery`** is the ID of the message. Confetti ignores the changes of a message it handled in the past week. When handling fails, the ID is forgotten, so the service can send the message again.
- **`disconnect`** is a list of IDs of repositories the connector can no longer read. They are disconnected in every project.
- **`pullRequest`** is a pull request as it is now: `{ repositoryId, id, number, url, title, description, branch, base, defaultBranch, state, head, checks?, review?, fork, mergedAt?, updatedAt }`. The `state` is `draft`, `open`, `merged` or `closed`. `base` is the branch it merges into and `defaultBranch` that of its repository. `fork` is true when the branch is in another repository. Give `mergedAt` for a merged one: a merge of more than 24 hours ago moves no card.

- **`refresh`** is `{ repositoryId, targets }`: up to 20 strings of the connector's own that name what to read again in that repository. When a project has connected it, Confetti answers the message first, then passes each target to `refresh({ target, secrets })`, one at a time, which returns `{ pullRequests? }`. `head` is the id of the latest commit. `checks` (`none`, `passing`, `failing`, `running`) and `review` (`none`, `approved`, `changes_requested`) stay as they are when left out, except that a new `head` resets `checks`.

### Pull requests

The connector only translates; Confetti finds the cards. It looks for the keys of every project that uses the repository, in upper or lower case:

| Where the key is | What it does |
| --- | --- |
| Title or branch | Links the card and drives its status |
| Description, after `Closes`, `Fixes` or `Resolves` | Links the card and drives its status |
| Elsewhere in the description | Only links the card |
| Anywhere, in a pull request from a fork | Only links the card |

A project owner chooses a status for "opened" and one for "merged"; both start as "Do nothing". The owner can limit each to cards in chosen "from" statuses. Confetti moves the cards that a pull request drives, so a connector only reports pull requests:

- "Opened" applies when a pull request is opened, reopened or marked ready, and when a card is newly named by one that is open. It never moves a done card.
- A merge counts when it goes into the repository's default branch, unless the owner picked any branch or named the branches.
- "Merged" applies once a card has a merged driving pull request and none that is open or a draft, also when the last open one is closed. Closing a card's only pull request moves nothing.
- Epics, archived cards and cards with an unfinished blocker stay as they are, and a done card in a completed sprint stays done.
- A link that a person adds or removes moves nothing at that moment.

The moves are made by the connector's user, so they show in the timeline and notify watchers. To show the two settings, put `{ "type": "cardMoves" }` in the connector's project page; Confetti draws them there.

When a key is gone, the link is removed, unless a person made it. An update that is older than the saved one is ignored, and so are archived cards, archived projects and HTML comments in the description. A pull request links at most 50 cards per project.

A member can also paste a link on a card. Confetti then calls `pullRequest` of each connector for projects with the `url` as it was typed, the connected `repositories` of the project and the `secrets`:

- For an address that is not one of its pull requests, the connector returns nothing.
- For one in a repository that is not in the list, it returns `problem: 'not_connected'`.
- For one that does not exist, it returns `problem: 'not_found'`.
- Otherwise it fetches the pull request once and returns it as `pullRequest`, in the same form as in a webhook.

A pasted link drives the status like a key in the title does, except from a fork. Pasting moves the other cards the pull request names, not the card pasted on; that one moves with the next report that names it or changes the state. A link that a person removes stays away, whatever later webhooks say, until someone pastes it again.

### Catching up

`sync({ repository, since, open, cursor?, secrets })` reads the pull requests of one connected repository, `{ id, name }`, that changed since `since`. With `open`, it returns every open and draft one too, however old. It returns up to 50 as `pullRequests`; when there are more, give `next`, which comes back as `cursor`.

Confetti first calls it with `open` and a `since` of 90 days ago. Those pull requests are linked but move no card. After that it asks every hour, and at startup, for what changed since the last read that succeeded; a card then moves only when the change is less than 24 hours old. A read that fails is repeated from its start. Each repository that a connector gets in its `page` request has `syncedAt`, null until the first read is done, and `syncFailed`.

Confetti draws the pull requests on a card itself, from what it saved, and does not call the connector for it. The connector only gives the example in the empty field, as its `pullRequestExample`.

The timeline of a card shows these changes under the name of the connector, with an "App" badge. That user has no account and cannot sign in. Links that a person makes or removes are under their own name.

### Secrets

Return `secrets` to save them; `null` deletes one. They belong to the connector, not to a project, so put the project ID in the name when a secret belongs to one. Confetti encrypts them with a key made from `CONFETTI_AUTH_SECRET` and never sends them to the browser. When `CONFETTI_AUTH_SECRET` changes, they can no longer be read: the connector gets none and should show its page as if it was never set up.

## Building blocks

| Type | Properties |
| --- | --- |
| `stack` | `children`, `boxed?` for a frame with a line between the children |
| `row` | `children`, next to each other |
| `heading` | `text` |
| `cardMoves` | none; Confetti draws its own card-move settings there, on project pages only |
| `text` | `text`, `tone?` |
| `icon` | `name`, `tone?` |
| `badge` | `text`, `tone?` |
| `link` | `text`, `href`: an `https` address or a path in Confetti |
| `notice` | `text`, `tone?` |
| `emptyState` | `title`, `text?`, `icon?` |
| `copyField` | `label`, `value`, with a button that copies the value |
| `textField` | `name`, `label`, `value?`, `placeholder?`, `hint?` |
| `select` | `name`, `label`, `options`, `value?`, `action?` that runs when another option is picked |
| `checkboxList` | `name`, `label`, `options`, each with `checked?` |
| `button` | `text`, `label?` for screen readers, `action`, `params?`, `tone?`, `icon?`, `disabled?`, and `confirm?` or `dialog?` |

A tone is `neutral`, `primary`, `success`, `warning` or `error`. An icon is the connector's own or one of `CONNECTOR_ICONS` in `shared/contracts/connectors.ts`.

A button sends the values of all fields on the page. With a `dialog`, it sends only the values of the fields in that dialog. After an action, a field keeps what was typed unless the connector returns another value than before.

## Limits

- A page has at most 500 blocks and 8 levels, and a text at most 2,000 characters.
- There is no HTML, CSS or script, and an unknown block or property is refused.
- A connector has 10 seconds to answer. When it is too late, fails or returns something that is not allowed, Confetti logs the reason and shows that the page or action failed. The rest of Confetti keeps working.
