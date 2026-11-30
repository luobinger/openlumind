# The skeleton system
Use the skeleton system to pick a button, field or area of Mr. Day One's own interface and change how it looks and what clicking it does on the spot, or hand it to the assistant to ask what it does or rewire it to a function you choose; and manage, switch off or undo those bindings.

On this page - Picking a component
- Change it on the spot: Edit this component
- Ask about it, or have it changed
- Add a new interface next to it
- What happens after binding
- Managing bindings
The skeleton system works on **Mr. Day One's own interface**. Switch it on, click any button, input field or area in the window, and you can change it on the spot or hand it to the assistant. You can ask the assistant what it does, or have the assistant bind it to a real function — from then on, clicking it runs the function you bound.

It does not act on other apps or on web pages. To have the assistant work a browser or other software on your computer, see [The browser](/en/docs/browser) and [Controlling your computer](/en/docs/computer-use).

## #Picking a component
- Switch it onPress ⌘Ctrl⇧ShiftC, or click Pick in interface at the top of the Settings → Plugins page. Searching the command palette for Plugins: Pick something in the interface works too. A bar appears at the top centre of the window — Click the button, input or panel you want to change / Then tell the assistant in the chat box what it should do — and you are in picking mode.
- Hover over the component you wantWhatever the pointer is over gets a frame with the component's name and a state: a blue frame marked unbound (未绑定) means no function of its own was detected; a yellow frame marked bound (已绑定) means it already does something — either its own behaviour or a binding you made.
- Click itThe component is picked, picking mode ends and the bar goes away. If the Settings window was open it closes. A small Edit this component panel opens next to the component — see the next section.
To stop picking, press Esc, click the × at the right of the bar (**Exit selection**), or press ⌘Ctrl⇧ShiftC again; the bar goes away with it. **Manage in Plugins** on the bar opens **Settings → Plugins**, where each binding sits inside the plugin it belongs to.

The Mr. Day One logo and the skeleton system's own bar can't be picked.

## #Change it on the spot: Edit this component

The panel that opens after you pick a component offers whichever of these rows apply to it, and the interface shows each change as you make it:

RowWhat it doesHideHides the componentText (Placeholder text for an input)Replaces its words with yoursColorChanges the **Text** and **Background** colours; **Reset** undoes itFont sizeMakes it larger or smaller; **Reset** undoes itLocation**Move earlier** / **Move later**: in front of the component before it, or after the one after itWhat happens on clickPick one of Mr. Day One's own commands to run instead when it's clicked; **Original action** leaves it as it wasAdd a button next to itType the **Button text**, pick **What happens on click…**, and a new button appears beside it
Click **Save** to apply; a message says "Saved. You can turn it off or undo it in "Settings › Plugins"." If the component sits inside a plugin's panel or an embedded page, its look can't be changed — only what clicking it does — or you can ask the AI.

For anything beyond that, click **Ask AI to change it** on the panel: the assistant panel on the right opens if it was hidden, and a reference carrying the component's name appears in the chat box. Then carry on as in the next section.

## #Ask about it, or have it changed

With the component in the chat box, carry on typing what you want:

- Ask what it's for: "What does this button do?" Picking a component changes nothing. The assistant receives the component's name, where it sits in the interface, and the purpose the interface gives it, if any.

- Bind a function: "When I click this button, run npm test instead", "When I double-click here, format the current file". The assistant ties the component to a real function.

What can be bound is anything the assistant can actually execute: its built-in tools, capabilities you have assembled into plugins, tools from a connected MCP server, or one of Mr. Day One's own commands (the actions keyboard shortcuts can trigger, plus starting a new conversation, sending a message and filling text into the message box). A written procedure ("do this, then that") can't be bound as it is; it has to become a real tool or come from an MCP server first, otherwise the binding is refused.

A binding can react to one of four actions: click, double-click, a change of content, or submit. Without one specified, it is a click.

## #Add a new interface next to it

With a component picked, you can also ask the AI to "add a panel next to it showing today's weather" or "open a new tab like this one". That doesn't change what the component itself does: the assistant assembles a new interface and places it in the nearest area around the component that can hold a panel. When nothing nearby can hold one (the component sits inside an embedded page, say, or the next thing around it is the whole window), it can only go into an editor tab or its own page in Settings. If all you want is a button beside it, **Add a button next to it** in Edit this component is the quickest way. New interfaces are managed in the plugin they belong to under **Settings → Plugins** — see [Settings](/en/docs/settings).

## #What happens after binding

- Whether the component still does its original job when clicked depends on how you asked. "When I click this bell, also look up the exchange rate" adds something: the original action still happens, then your function runs. "Make this button run npm test" replaces it: the original action no longer happens, only your function runs. If your words don't make it clear and losing the original action would surprise you (a bell that no longer opens notifications, say), the assistant asks first. Changing What happens on click in Edit this component always replaces.

- The result appears in a notification titled with the binding's name. When binding, the assistant can decide the line that notification shows (an exchange rate dropped into a sentence, for example); for a function that only reads, it test-runs the binding the way your click would, to check that line comes out right. If the function fails, the notification says why.

- If the interface has changed and the component can't be found, or no longer matches, nothing runs and the notification says the component has changed (组件已变化，本次未执行).

- Bound functions still go through approvals: with Approve before changes on, anything that changes files or runs commands asks you first.

- If something you changed breaks the interface, switch that plugin off in Settings → Plugins: its click bindings, interface changes and panels stop applying, nothing is deleted, and switching it back on brings them back.

A binding has one of two scopes. **Project**: it applies only while this project is open. **Global**: it applies in every project. Bindings are saved on this computer.

## #Managing bindings

Bindings no longer have a page of their own: open **Settings → Plugins** (or click **Manage in Plugins** on the selection bar), and each binding sits inside the plugin it belongs to. A binding that calls a tool from a plugin (clicking the bell to look up an exchange rate, say) goes into that plugin; one that calls a Mr. Day One command, or whose scope doesn't match, becomes a plugin of its own, named after the binding. A binding that used to stand on its own but actually uses another plugin's tool can be moved into that plugin with **Merge in** under the plugin's **Used by** section; undo moves it back.

For a plugin with just one binding, its row in the list already says which component it's on, "On click → function", and **Keeps its own action** or **Replaces its own action**. Open the plugin and, in the **Click actions** section:

- Component and where it is (IDE interface / Settings interface / Custom interface), which function On click / On double-click / On change / On submit calls, Original action (Still does it, then runs this binding or No longer does it; only this binding runs), and the line under Shows on click, if there is one.

- Adjust picks that component again and puts it in the chat box, so you can say what to change. If the component is in the Settings window or in a custom interface, the app opens that interface first; if the component still can't be found, it asks you to open the interface it belongs to and pick it again.

- The switch on the right covers just this binding (when it's the only thing in the plugin, use the switch on the plugin's row); Delete in the ⋯ (More actions) menu asks first, then removes the binding and gives the component its original behaviour back.

[The assistant Asking it to do things in the chat](/en/docs/assistant)[Approvals Which actions ask you first](/en/docs/approvals)[MCP servers More tools you can bind](/en/docs/mcp)[Settings Plugins and the other pages of Settings](/en/docs/settings)
