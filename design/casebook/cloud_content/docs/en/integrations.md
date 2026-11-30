# Connecting GitHub and GitLab
Connect a GitHub or GitLab account on the Integrations page of the web dashboard, then pick your repositories with @ in the app — the two ways to connect, what access is granted, where the token is kept, how to disconnect, and what else is on the page.

On this page - Connecting an account
- Connecting with a token
- What access is granted, and where the token is kept
- Using it in the app
- Disconnecting
- What else is on the page
Once a GitHub or GitLab account is connected, typing @ → GitHub (or GitLab) in the app's chat box lets you pick one of that account's repositories; when you send, the repository's overview and README go to the assistant with your message — private repositories included.

## #Connecting an account
- Open the Integrations pageIntegrations in the dashboard sidebar, that is https://code.mrday.one/dashboard#integrations. In the app, if you haven't connected yet, @ → GitHub → Connect GitHub opens this page in your browser too.
- Find the GitHub or GitLab card under Code hostsThe two cards sit side by side and connect separately; you can connect just one.
- Click Connect or Connect with a tokenIf the card has Connect, it takes you to GitHub's or GitLab's authorisation page; approve, and you come back here to "Connected. Your repositories are now available in the editor." If the card only offers Connect with a token, paste a personal access token as described below.
Once connected, the card shows **Connected** and your account name there. If you decline on the authorisation page, you come back to "Connection cancelled. Nothing was linked."

## #Connecting with a token

**Connect with a token** appears only when the card can't authorise in one click; the card then says "One-click sign-in needs an OAuth app registered on the server."

Click it and a field appears. Under it, "Needs scope:" names the permissions to tick, and **Create one** opens the page where you create the token:

Tick when creating the tokenGitHub`repo`GitLab (gitlab.com)`read_api`, `read_repository`
Paste the token and click **Connect**. Before anything is saved the token is checked with GitHub or GitLab: a mistyped token, one without enough permissions or one for the other service is refused with a message (in Chinese) saying the provider rejected it, and nothing is stored.

## #What access is granted, and where the token is kept

- With one-click authorisation, GitHub is asked for repo and read:user. repo is the only GitHub permission that can see private repositories, and it includes write access. GitLab is asked only for the read-only read_api, read_user and read_repository.

- The token is kept on Mr. Day One's server, encrypted, and is never sent back to the browser or down to your computer.

- The server uses it for two things only: listing your repositories and reading their contents (overview, README, folders and files). It never writes to a repository.

## #Using it in the app

- Type @ → GitHub: the list shows "Loading repositories…", then your repositories, each marked Private or Public. Keep typing to filter; at most 20 are listed at a time.

- Pick one and a reference to it appears in the chat box. When you send, the overview and README of the first two repositories in the message go to the assistant, read through the account you connected — so private repositories work too.

- When the assistant later wants specific files from the repository, it uses its own GitHub / GitLab repository tools, and those don't use the account you connected in the dashboard.

- An account with no repositories shows "No repositories in this account"; when nothing matches what you typed, "No matching repository".

The other kinds of @ are covered in [@ mentions](/en/docs/at-mentions).

## #Disconnecting

Click **Disconnect** on the card. The token stored on Mr. Day One's server is deleted at once, and the page says "Disconnected. To also revoke access at the provider, visit" followed by GitHub's or GitLab's authorised-applications page. Disconnecting only deletes the token on our side; to withdraw the authorisation at the provider as well, go to that page.

## #What else is on the page

- Mr. Day One for desktop: when the desktop app is signed in to this account and running on some computer, it shows Connected and "Signed in and running. Last checked in N seconds ago." with the version. When the app isn't detected, Check for the app looks again; Download the app sits beside it.

- Connected relays: only there if you've signed in to a third-party relay with Mr. Day One. Each relay shows its address, your account there, when it last synced, and its credit, what's been used and the number of requests; Recent charges below lists each charge and the balance after it. Their credit is your wallet balance, so top up on the Mr. Day One side — see Credits, usage and billing.

- API: shows the Base URL, the Authentication method and how many models are available to your account; it authenticates with this page's sign-in. For your own programs, create a key under API keys in the sidebar — see API keys.

[@ mentions Every kind of @](/en/docs/at-mentions)[Source control Local repositories, commits and pushes](/en/docs/git)[The web dashboard The dashboard's other pages](/en/docs/dashboard)[Privacy and security What leaves your computer](/en/docs/privacy)
