# Network capture
Have the assistant record the HTTP/HTTPS requests a page or app sends — the three ways to capture, what to install first, trusting the certificate for HTTPS, stopping and restoring the system proxy, and reading and replaying requests.

On this page - Install the capture engine first
- Three ways to capture
- HTTPS: trusting the certificate
- Stopping and restoring the system proxy
- Reading and replaying requests
- Will it ask first?
Capturing means recording every request that passes between a program and its server: address, method, headers, body, status code, response and timing. In Mr. Day One you don't run a capture tool yourself — tell the assistant "capture what the login page sends" and it starts capturing, triggers the traffic, reads the results, and resends a request with a few changes when that helps.

## #Install the capture engine first

Capture is done by the open-source tool mitmproxy, which the app does not bundle. The first time you ask for a capture without it installed, the **Start capture** card says mitmproxy needs installing (in Chinese, 需装 mitmproxy) and the assistant passes on the command:

macOSWindowsBASH Copy
```
brew install mitmproxy
```
Without Homebrew, the full command it gives you also tries `pipx install mitmproxy` and then `pip install --user mitmproxy`.

BASH Copy
```
winget install -e --id mitmproxy.mitmproxy
```
Once it is installed, ask it to start capturing again.

## #Three ways to capture

The capture proxy listens on `127.0.0.1:8080` on your computer (it can use another port if you ask). The card says which way is in use; that status line is in Chinese, so the Chinese name is given below.

WayWhat it recordsDoes it change your system settings?Isolated browser (无痕/隔离浏览器抓包)Traffic from the assistant's own [automation browser](/en/docs/browser)No. This is the default for web pagesSystem-wide (系统级抓包)Every app on the computer that follows the system proxy — your browser, other appsIt points the system proxy at the capture port for you, on macOS and on WindowsBackground (后台抓包)Whatever program you point at `127.0.0.1:8080` yourselfNo
With the isolated browser, the automation browser is reopened with all its traffic going through the capture proxy, and it accepts the capture tool's certificate — **so you don't have to trust any certificate to see HTTPS this way**, and neither your everyday browser nor your system settings are touched.

The flip side: your own browser — including when the assistant works in it through the Mr. Day One browser extension — doesn't go through this kind of capture. To capture the requests your own browser sends, with your sign-ins, use system-wide capture.

## #HTTPS: trusting the certificate

For system-wide and background capture, seeing other apps' HTTPS traffic needs your system to trust mitmproxy's root certificate. It is created the first time mitmproxy runs, in the `.mitmproxy` folder in your home folder. When the capture starts, the assistant gives you the command with the certificate's full path filled in:

macOSWindowsBASH Copy
```
sudo security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain ~/.mitmproxy/mitmproxy-ca-cert.pem
```
In a terminal opened as administrator:

BASH Copy
```
certutil -addstore -f Root "%USERPROFILE%\.mitmproxy\mitmproxy-ca-cert.pem"
```
This needs administrator rights, and the app will not do it for you.

## #Stopping and restoring the system proxy

A capture is easy to forget, and a system-wide one is changing your proxy settings while it runs. Any of these stops it:

- Tell the assistant to stop capturing. It stops the capture; if it changed the system proxy, it puts it back as it was; if an isolated browser was opened, that window is closed.

- In View → Task Center, a running capture is listed as a task; click Stop next to it.

- Quitting Mr. Day One stops the capture and restores the system proxy to what it was before.

If the app was force-quit or crashed, it checks at the next launch: if the system proxy still points at a capture port nobody is listening on any more, it restores it; if you changed your proxy settings yourself in the meantime, it leaves them exactly as they are.

On Windows it changes the current user's system proxy setting, which Chrome, Edge and most desktop programs read. If you were using a proxy auto-config script (PAC), it is taken out for the capture and put back exactly as it was when the capture stops.

In v0.14.9 and earlier on Windows, the app did not change the system proxy: you set it by hand, and had to set it back yourself after stopping the capture.

## #Reading and replaying requests

- Reading: it starts with an overview — status, method, address, type, time — then opens the full headers, body and response of the few that matter. Only the latest 3,000 requests are kept; older ones drop off.

- Replaying: it can pick a request, change a few values and send it again. Credentials from the original — Cookie, Authorization and the like — go along automatically; if the new target is a different site, those credentials and the original request body are dropped unless it supplies them explicitly.

- Credentials stay on your computer: the values of Cookie, Authorization and token headers are never sent to the model, which only learns that the header exists and how long it is; on a replay the app fills them back in locally.

- Server errors are noticed automatically: when a captured request returns a 5xx status or fails, the app's live watch treats it as a problem and starts a turn for the assistant to look at it — in the conversation that started the capture, not whichever one you happen to be looking at. By default the same error triggers at most once every 10 minutes, and no more than 3 such turns start in 10 minutes.

## #Will it ask first?

- Starting a capture and replaying a request: with Approve before changes on, it asks first. That setting is off by default, and while it is off nothing is asked.

- Reading captured requests and stopping a capture: never asks.

- In Ask and Plan modes it can neither start a capture nor replay a request.

[The browser Isolated capture uses its automation browser](/en/docs/browser)[Task Center See and stop a running capture](/en/docs/task-center)[Approvals Which actions ask you first](/en/docs/approvals)[Privacy and security What goes to the model and what stays on your computer](/en/docs/privacy)
