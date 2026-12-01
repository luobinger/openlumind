# Devices and sessions
Use the Devices page of the web dashboard to see which browsers and computers your account is signed in on and where from, revoke the ones you don't recognise or sign out all the others at once, read the recent sign-in activity, and handle new sign-in alerts and "this wasn't me".

On this page - Opening the Devices page
- What the page shows
- Revoking a device
- The browser you're using isn't listed
- Signing out all other devices at once
- Recent sign-in activity
- New sign-in alerts and "this wasn't me"
- Signing out, revoking and resetting your password
Your account can be signed in in several places at once: a few browsers, the desktop app on a couple of computers. The Devices page of the web dashboard lists them all, with where each one signed in from and where it was last used, and underneath it the account's sign-in activity for the last 30 days. If you see one you don't recognise, revoke it.

## #Opening the Devices page

Go to `https://code.mrday.one/dashboard#devices`, or click **Devices** in the dashboard sidebar; it's in the **⋯** account menu too.

## #What the page shows

Under the title it says: "A password sign-in from a new device or place needs a code we email you first, and we email you whenever a new device signs in."

Sign-ins are grouped into **Browser**, **Desktop app** and **Mobile app**, each headed "N signed in"; a group with none says "Not signed in on any device of this kind."

Each row is one device. A device that has signed in several times still gets one row.

ColumnMeaningDeviceThe browser or the desktop app, plus the system — "Chrome on macOS", "Desktop app on Windows". Desktop apps also show their version, which tells two installs on one computer apartSigned in fromWhere it signed in (the country and city looked up from its IP address, or "Location unknown"), with the IP address underneathSigned inWhen that sign-in happenedLast activeThe last time that device used your account. If it has since been used from somewhere else, a line "Last used from place" and that IP address appear underneath — in red when it's a different country

- The browser you're reading the page in is marked This device.

- Each group shows 5 devices a page, with page buttons underneath when there are more.

- Sign-ins that have already expired aren't listed.

- If the list can't be loaded, the page says "Your devices could not be loaded. Nothing was changed — try again." — click Try again.

## #Revoking a device
- Find its row and click RevokeThe button changes to "Revoking…".
- That device is signed outThe page says "Signed out. That device will be asked to log in again on its next request." Every sign-in of your account on that device is cancelled, not just the one shown. A revoked desktop app becomes signed out the next time it checks its sign-in with the server, and has to sign in again through the browser before it can use the AI (see Signing in).
If the row is **This device**, you're asked first: "This is the session you are using. Revoking it signs this browser out immediately." Confirm and this browser is signed out on the spot and taken to the sign-in page.

## #The browser you're using isn't listed

If the page says "This browser signed in before device tracking existed, so it is not in the list below and cannot be signed out individually. Signing out and back in adds it.", do what it suggests: sign out and back in, and this browser appears in the list.

## #Signing out all other devices at once

If you think someone else is using your account, the quickest move is **Sign out all other devices** at the top right of the page. Confirm "Sign out every device except this one? They will have to sign in again." and every device except the one you're using has to sign in again on its next request; the page says "Signed out n other devices." The button doesn't appear when this is the only device signed in.

If your password may have leaked, reset it afterwards with **Forgot your password?** on the sign-in page.

## #Recent sign-in activity

**Recent sign-in activity** at the bottom of the page lists the account's sign-ins over the last 30 days, including the ones that were stopped. Each entry shows:

- when, and what happened: Signed in, Wrong password, Stopped — email code required, Used from a new country, Marked "this wasn't me" or Signed out other devices. The ones that mean trouble are in red.

- how: password, email code, GitHub / Google, desktop app, from the desktop app, password reset, new account.

- a new device or new country tag where it applies, and This device on the one you're using.

- the device, the place and the IP address.

Someone trying your password from another country shows up here first.

## #New sign-in alerts and "this wasn't me"

- A password sign-in on a new device, or from a country this account hasn't signed in from, has to be confirmed with an emailed code first — see Signing in.

- When a new device or place signs in, you get an email ("Security alert: new sign-in to your Mr. Day One account") with the device, place, IP address and time. You're also alerted when a device that's already signed in starts being used from a country this account has never been used from. If it was you, ignore it.

- If it wasn't you: click This wasn't me — secure my account in the email. The page it opens asks "Wasn't you?"; its button Sign out everywhere and turn off password signs the account out on every device — yours included — and disables the current password. Then set a new one with Forgot your password? on the sign-in page.

- Opening the link does nothing by itself; only the button on that page acts. The link works for 7 days.

## #Signing out, revoking and resetting your password

What you doWhat stops working**Sign out** in the web dashboardThis browser's sign-in, which also disappears from the Devices list; the desktop app is unaffected**Log out** in the desktop app's gear menu or under Settings → **Usage**Only the sign-in saved on that computer is cleared. The sign-in itself stays valid on the server, so the computer still shows on the Devices page until it expires or you revoke it**Revoke** on the Devices pageEvery sign-in of your account on that device; it must sign in again on its next request**Sign out all other devices** on the Devices pageEvery sign-in except the device you're usingResetting your password with **Forgot your password?** on the sign-in pageYour account's sign-ins on every device and browser — see [Signing in](/en/docs/sign-in)Confirming "this wasn't me" from an alert emailEvery sign-in, and the current password stops working until you reset it
If a computer is lost, was lent out, or you see a sign-in you don't recognise: revoke it (or sign out all other devices) first; if your password may have leaked, reset it as well.

[Signing in Signing in through the browser, sign-in codes, forgotten passwords](/en/docs/sign-in)[The web dashboard The dashboard's other pages](/en/docs/dashboard)[Privacy and security What leaves your computer](/en/docs/privacy)
