# GitHub

Confetti connects to GitHub through a GitHub App of its own. An administrator creates it from inside Confetti; there is nothing to copy and no environment variable to set.

## Set up

GitHub must be able to reach Confetti, so `CONFETTI_URL` has to be a public `https://` address.

1. Open **Administration > GitHub**. To make an organization the owner of the app, fill in its name.
2. Choose **Set up GitHub**. GitHub shows the name of the new app, which you can change, and asks you to confirm. It then sends you back to Confetti. Finish within an hour.
3. Choose **Install** and pick the accounts and repositories the app may read.

The app reads pull requests, checks, commit statuses and repository names, and cannot change anything. It is public, because GitHub only lets a private app be installed on the account that owns it. Someone else could therefore install it too; that gives them no access to Confetti.

**Last event received** on the same page shows whether messages from GitHub arrive. If it stays at "No events received yet" after you installed the app, GitHub probably cannot reach Confetti.

## Connect repositories to a project

An owner of a project connects repositories under **Project settings > GitHub**.

1. Choose **Connect repository**. GitHub asks you to sign in to the app, then sends you back.
2. Pick the repositories within ten minutes. The list has those where the app is installed and you can push. If one is missing, install the app on it with the link below the list, then start again.

Confetti uses your GitHub access only to make this list and does not store it. A project can have up to 50 repositories, and a repository can belong to several projects.

**Disconnect** stops new links. Links that are on cards already stay, marked disconnected.

The REST API and the MCP server can list and disconnect repositories, but not connect them, because GitHub has to know the person.

## Link pull requests to cards

Name a card in a pull request of a connected repository, and Confetti links the two:

- A key in the title or the branch, such as `CF-12` or `feat/cf-12-garlands`, links the card.
- So does a key in the description. Write `Closes CF-12`, `Fixes CF-12` or `Resolves CF-12` when the pull request finishes the card, and only the key to mention it. Repeat the word for every card.

The timeline of the card shows when a pull request was linked, opened, merged or closed. Remove the key from the pull request to remove the link.

The card lists its pull requests with their state. To add one without a key, choose **Link pull request** on the card and paste its address, such as `https://github.com/owner/repo/pull/12`. The repository has to be connected to the project. Pasting moves the other cards the pull request names, by the project's rules, but not the card you paste on; that one follows with the next message from GitHub if the pull request names it, or with the next change of the pull request. The cross next to a pull request removes the link. It then stays away, even when the pull request still names the card, until someone pastes the address again. Viewers can see the pull requests but not change them.

Each open, draft or merged pull request also shows whether the checks of its latest commit are running, passed or failed, and whether it is approved or has changes requested. Check runs and commit statuses count together, and one failure shows as failed. Only reviews of people who can push to the repository count. The results appear shortly after GitHub reports a change.

When you remove the app from a repository on GitHub, Confetti disconnects that repository in every project.

## Older and missed pull requests

When you connect a repository, Confetti reads its pull requests: every open and draft one, and those merged or closed in the last 90 days. They are linked to the cards they name and show on the timeline, but no card moves and nobody is notified. Repositories connected before this feature are read the same way after the upgrade.

Every hour, and when Confetti starts, it reads what changed since the last time, to recover events that never arrived. A card moves by the rules below only when the merge or the change is less than 24 hours old; older ones update the link and its state. The same holds for an event about a pull request that was merged more than a day ago, so editing an old one moves nothing.

Each repository on the settings tab says when its pull requests were last read, or that reading them failed, which is tried again the next hour.

## Move cards automatically

On the same settings tab, the project owner can choose a status for **When a pull request is opened** and one for **When a pull request is merged**. Both start as **Do nothing**. Once a rule has a status, **From** limits it to cards in the statuses you check; with nothing checked it moves cards from any status. When you delete a checked status, the status that takes its cards takes its place; if there is none and no other status is checked, the rule goes back to **Do nothing**. Only a pull request that links a card with its title, branch or a closing word such as `Closes` can move it.

- A draft moves nothing until it is marked ready.
- Opening a pull request never moves a card that is already done.
- A merge counts when it goes into the repository's default branch. Under **Merged into**, the owner can pick **Any branch**, or **These branches** and name them, separated by commas, where `*` matches any characters (`release/*`). This applies to every repository of the project. A merge into another branch moves nothing and holds nothing back.
- With several pull requests, merging moves the card once none of them is still open or a draft. Closing the last open one does the same when another was merged.
- Closing a pull request without merging moves nothing.
- Epics and blocked cards stay where they are.

## Link card keys on GitHub

GitHub can turn a key such as `CF-12` into a link to its card. An admin of the repository sets this up on GitHub; Confetti has no permission to do it.

1. Under **Project settings > GitHub**, copy the **Reference prefix** and the **Target URL**.
2. Open the repository from the list under **Autolink settings**, and add an autolink reference with these two values and the format **Numeric**.

GitHub does not offer autolinks on every plan.

## Keys

Confetti stores the keys of the app encrypted, with a key made from `CONFETTI_AUTH_SECRET`. When you change `CONFETTI_AUTH_SECRET`, Confetti can no longer read them: delete the app on GitHub and set it up again.

## Remove

**Remove** in Confetti deletes the keys and disconnects the repositories of every project. Pull request links stay on their cards, marked disconnected. GitHub does not let Confetti delete the app itself, so delete it there too: in the settings of the app, under **Advanced**.
