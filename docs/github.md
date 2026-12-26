# GitHub

Confetti connects to GitHub through a GitHub App of its own. An administrator creates it from inside Confetti; there is nothing to copy and no environment variable to set.

## Set up

GitHub must be able to reach Confetti, so `CONFETTI_URL` has to be a public `https://` address.

1. Open **Administration > GitHub**. To make an organization the owner of the app, fill in its name.
2. Choose **Set up GitHub**. GitHub shows the name of the new app, which you can change, and asks you to confirm. It then sends you back to Confetti. Finish within an hour.
3. Choose **Install** and pick the accounts and repositories the app may read.

The app reads pull requests, checks, commit statuses and repository names, and cannot change anything. It is public, because GitHub only lets a private app be installed on the account that owns it. Someone else could therefore install it too; that gives them no access to Confetti.

**Last event received** on the same page shows whether messages from GitHub arrive. If it stays at "No events received yet" after you installed the app, GitHub probably cannot reach Confetti.

## Keys

Confetti stores the keys of the app encrypted, with a key made from `CONFETTI_AUTH_SECRET`. When you change `CONFETTI_AUTH_SECRET`, Confetti can no longer read them: delete the app on GitHub and set it up again.

## Remove

**Remove** in Confetti deletes the keys. GitHub does not let Confetti delete the app itself, so delete it there too: in the settings of the app, under **Advanced**.
