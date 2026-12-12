---
name: design-canvas
description: "做设计稿、先看方向时读：「先出几个方向 / 风格给我看看」「出个设计稿 / 原型 / 高保真 / 线框」「改版之前先给我看看效果」，或者要做的界面外观用户还没定、该让他看着挑。要一张成品图（海报、封面、社交图、邀请函、广告图、插画）不读这份，用 generate 直接出，一分钟左右，版式和中文都对；用户要能逐层改的源文件，或者这台没有生图模型，才在画板上做。做出来的是一张设计画布：工作区里一个 .canvas 文件加上每个画板一个网页文件，IDE 里直接打开——画板并排摆、能缩放，点开看整页、切手机宽和深色，用户点「就用这个方向」接着做。讲怎么和用户定方向（问一次，或者并排出 2–4 个真不一样的方向）、画板和标题便签怎么摆、做工（字体、配色、版式、动效、质感、不要 AI 味）、改版怎么做「现在 / 改版」对照、定了方向之后怎么做成真东西。直接做出能跑的网站、软件读 ui-design 和 build-app；做演示读 slides。"
---

〔这一版 IDE 的画布还认组件画板〕画板文件除了 .html，还可以是 .tsx / .jsx：一个 React 组件，`export default function Page() { … }`。
写法和一个 shadcn/ui 项目一模一样——Tailwind v4 类名（含 shadcn 令牌：bg-background、text-muted-foreground、border-border、bg-primary……，dark: 变体跟着画布的浅 / 深色切），
组件从 @/components/ui/* 引（真的 shadcn/ui，Radix 的键盘、焦点、弹层都在），图标从 lucide-react 按名字引。网页、后台、App 屏、仪表盘这类界面画板用它，
别手写外形相似的按钮 / 下拉 / 表格。海报、杂志式长页、讲排版的页面照旧可以写 .html。下面是这一版能 import 的全部：
  @/components/ui/accordion: Accordion, AccordionContent, AccordionItem, AccordionTrigger
  @/components/ui/alert: Alert, AlertDescription, AlertTitle
  @/components/ui/alert-dialog: AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogOverlay, AlertDialogPortal, AlertDialogTitle, AlertDialogTrigger
  @/components/ui/aspect-ratio: AspectRatio
  @/components/ui/avatar: Avatar, AvatarFallback, AvatarImage
  @/components/ui/badge: Badge, badgeVariants
  @/components/ui/breadcrumb: Breadcrumb, BreadcrumbEllipsis, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator
  @/components/ui/button: Button, buttonVariants
  @/components/ui/button-group: ButtonGroup, ButtonGroupSeparator, ButtonGroupText, buttonGroupVariants
  @/components/ui/card: Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle
  @/components/ui/chart: ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent
  @/components/ui/checkbox: Checkbox
  @/components/ui/collapsible: Collapsible, CollapsibleContent, CollapsibleTrigger
  @/components/ui/command: Command, CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator, CommandShortcut
  @/components/ui/context-menu: ContextMenu, ContextMenuCheckboxItem, ContextMenuContent, ContextMenuGroup, ContextMenuItem, ContextMenuLabel, ContextMenuPortal, ContextMenuRadioGroup, ContextMenuRadioItem, ContextMenuSeparator, ContextMenuShortcut, ContextMenuSub, ContextMenuSubContent, ContextMenuSubTrigger, ContextMenuTrigger
  @/components/ui/dialog: Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogOverlay, DialogPortal, DialogTitle, DialogTrigger
  @/components/ui/dropdown-menu: DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuPortal, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger
  @/components/ui/empty: Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle
  @/components/ui/field: Field, FieldContent, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldLegend, FieldSeparator, FieldSet, FieldTitle
  @/components/ui/hover-card: HoverCard, HoverCardContent, HoverCardTrigger
  @/components/ui/input: Input
  @/components/ui/input-group: InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput, InputGroupText, InputGroupTextarea
  @/components/ui/item: Item, ItemActions, ItemContent, ItemDescription, ItemFooter, ItemGroup, ItemHeader, ItemMedia, ItemSeparator, ItemTitle
  @/components/ui/kbd: Kbd, KbdGroup
  @/components/ui/label: Label
  @/components/ui/menubar: Menubar, MenubarCheckboxItem, MenubarContent, MenubarGroup, MenubarItem, MenubarLabel, MenubarMenu, MenubarPortal, MenubarRadioGroup, MenubarRadioItem, MenubarSeparator, MenubarShortcut, MenubarSub, MenubarSubContent, MenubarSubTrigger, MenubarTrigger
  @/components/ui/navigation-menu: NavigationMenu, NavigationMenuContent, NavigationMenuIndicator, NavigationMenuItem, NavigationMenuLink, NavigationMenuList, NavigationMenuTrigger, NavigationMenuViewport, navigationMenuTriggerStyle
  @/components/ui/pagination: Pagination, PaginationContent, PaginationEllipsis, PaginationItem, PaginationLink, PaginationNext, PaginationPrevious
  @/components/ui/popover: Popover, PopoverAnchor, PopoverContent, PopoverTrigger
  @/components/ui/progress: Progress
  @/components/ui/radio-group: RadioGroup, RadioGroupItem
  @/components/ui/scroll-area: ScrollArea, ScrollBar
  @/components/ui/select: Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectScrollDownButton, SelectScrollUpButton, SelectSeparator, SelectTrigger, SelectValue
  @/components/ui/separator: Separator
  @/components/ui/sheet: Sheet, SheetClose, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle, SheetTrigger
  @/components/ui/sidebar: Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupAction, SidebarGroupContent, SidebarGroupLabel, SidebarHeader, SidebarInput, SidebarInset, SidebarMenu, SidebarMenuAction, SidebarMenuBadge, SidebarMenuButton, SidebarMenuItem, SidebarMenuSkeleton, SidebarMenuSub, SidebarMenuSubButton, SidebarMenuSubItem, SidebarProvider, SidebarRail, SidebarSeparator, SidebarTrigger, useSidebar
  @/components/ui/skeleton: Skeleton
  @/components/ui/slider: Slider
  @/components/ui/spinner: Spinner
  @/components/ui/switch: Switch
  @/components/ui/table: Table, TableBody, TableCaption, TableCell, TableFooter, TableHead, TableHeader, TableRow
  @/components/ui/tabs: Tabs, TabsContent, TabsList, TabsTrigger
  @/components/ui/textarea: Textarea
  @/components/ui/toggle: Toggle, toggleVariants
  @/components/ui/toggle-group: ToggleGroup, ToggleGroupItem
  @/components/ui/tooltip: Tooltip, TooltipContent, TooltipProvider, TooltipTrigger
  其余：react、lucide-react、recharts、motion/react（= framer-motion）、clsx、tailwind-merge、class-variance-authority、cmdk、radix-ui（也认 @radix-ui/react-*）、@/lib/utils（cn）、@/hooks/use-mobile。
不能 import 别的包（画板不联网、不装包）。本地文件用相对路径 import：旁边的 .tsx（几张画板共用的页头、数据）、.css（字体 @font-face、改令牌 :root { --primary: … }、@theme）、图片（import hero from "./images/hero.jpg" 或直接写 src="images/hero.jpg"）。
写进去以后照常量：编不过、拼错组件名、没有的图标、import 不了的包都会写在回执里，照着改。

# Design canvas — directions and mockups laid out side by side

A design canvas is how you show a design before it becomes code: several artboards — web pages, app screens, phone screens, posters, social images — laid out on one board the user pans and zooms in the IDE. Use it to put two to four directions in front of the user so they can choose by looking, to mock up screens at high fidelity, and to show a redesign next to what exists today. A finished one-off visual (a poster, a cover, an invitation, an ad) is one image from generate where generate is in your tools; it goes on a canvas only when there is no image generator here, the user names the canvas, or they want an editable source. When the user wants a working site or app, build it (ui-design, build-app); a deck is slides. A canvas often comes first and the real thing follows from the artboard the user picked.

## The canvas file
One `<name>.canvas` file — JSON Canvas 1.0, the open format Obsidian uses — with every artboard as a node and every artboard's page as its own `.html` file. Keep a canvas in its own folder: `design/<name>.canvas` with its files in `design/<name>/` (pages, `images/`, `fonts/`). File paths in the canvas are relative to the `.canvas` file.

```json
{
  "nodes": [
    { "id": "t-a", "type": "text", "text": "# A · Quiet editorial", "x": 0, "y": -360, "width": 1910, "height": 120 },
    { "id": "a-home", "type": "file", "file": "cafe/a-home.html", "title": "A · Home · desktop", "page": true, "x": 0, "y": 0, "width": 1440, "height": 2600 },
    { "id": "a-phone", "type": "file", "file": "cafe/a-home-phone.html", "title": "A · Home · phone", "x": 1520, "y": 0, "width": 390, "height": 844 },
    { "id": "n-a", "type": "text", "text": "Serif display over a quiet sans, one terracotta accent, the menu as a printed card.", "color": "4", "x": 1990, "y": 0, "width": 320, "height": 160 },
    { "id": "t-b", "type": "text", "text": "# B · Dense and graphic", "x": 0, "y": 2760, "width": 1910, "height": 120 }
  ],
  "edges": []
}
```

- `file` nodes are artboards: `.html` for a live page, or an image (`.png` / `.jpg` / `.webp` / `.svg`) for a screenshot or photo. `title` is the name shown above the frame — write it the way the user would say it ("Current · Settings", "Redesign · Settings", "B · Checkout · phone"); names stay stable once used.
- `page: true` marks a page that follows the window — a website, landing page, dashboard or web-app screen. The user can open it full size and switch it between desktop, tablet and phone widths. Leave it out for fixed formats: a phone screen, a desktop app window, a poster, a social image, a print piece.
- `text` nodes are notes in Markdown. A note that starts with `# ` and has no `color` is a row title: big bold text above the row, as wide as the row. Notes with a `color` (`"1"`–`"6"`: red, orange, yellow, green, cyan, purple) are stickies beside a row — what changed, what the option trades away. Rationale goes in notes or in your reply, never inside an artboard.
- `link` nodes: a local dev server's address (`http://localhost:5173/settings`) is shown as a live artboard — the app as it runs today, next to its redesign. Any other URL is only a card.
- `group` nodes (`label`) frame a set of artboards; optional. `edges` draw arrows between the screens of a flow: `{ "id": "e1", "fromNode": "a-home", "toNode": "a-menu", "label": "Tap Menu" }`, both ends being node ids on this canvas.
- Layout: a row per direction or per screen; 80 px between artboards in a row, 160 px or more between a row and the next row's title, and the row title's bottom 240 px above its row — each frame's name strip stays the same size on screen however far the user zooms out, and a title any closer collides with it. When the directions are full pages (each artboard far taller than wide), give each direction a column instead — its title on top, its pages stacked under it, 160 px between columns — so the canvas opens on every direction's first screen side by side. Nothing overlaps — not artboards, not their names, not notes. The write result names any overlap.
- Sizes: desktop page 1440 wide (1280 for a narrower layout), tablet 834, phone screen 390 × 844, desktop app window 1280 × 800, square social image 1080 × 1080, portrait post 1080 × 1350, A4 poster 1240 × 1754. A page's `height` is the page's full height at that width: a short frame cuts the page off, a much taller one leaves an empty strip under it. You do not have to guess it: the write result reports each page's measured height.

## Each `.html` artboard
- A complete page that also looks right when opened on its own in a browser: `<!doctype html>`, `<html lang="…">` in the copy's language, `<meta charset="utf-8">`, a `<title>`, styles in a `<style>` block (or a stylesheet beside it), scripts inline (or a file beside it). No build step, no ES-module imports of other files, no frameworks you would have to install.
- The IDE runs it in a sandbox: scripts only from cdnjs, jsDelivr, unpkg or esm.sh; no fetch, no iframes, and no images from the web — a hotlinked photo is blocked and shows as a hole. Download photos into `images/` beside the pages (lookup(source="photos") to find one and look at the contact sheet, download_file to save it; both are loaded with search_tools) and reference them relatively. Every local image, stylesheet and font a page references is packed into it when the IDE opens it.
- Fonts: download the faces into `fonts/` and point `@font-face` at the files — `https://cdn.jsdelivr.net/fontsource/fonts/<id>@latest/latin-<weight>-normal.woff2` (`<id>` is fontsource's lower-case hyphenated name: `fraunces`, `ibm-plex-sans`, `instrument-serif`); a Chinese face is the same address with `chinese-simplified` in place of `latin` (about 1.5 MB per weight, so headings only). Google Fonts links do not load for users in mainland China, and a face that silently falls back to the system font is the most common reason two generated designs look the same. Chinese body text uses `"PingFang SC", "Noto Sans SC", "Microsoft YaHei", sans-serif`.
- A fixed artboard's root is exactly its frame size (`width:1080px;height:1350px`). A page is fluid: a `max-width` container with side padding, `%` / `rem` / `fr`, grids that collapse to one column at phone width (`repeat(auto-fit, minmax(min(280px, 100%), 1fr))`), no `vh` heights except on a full-screen app shell — on the canvas `100vh` is the frame's height.
- Both themes: colours are tokens on bare `:root` (light), redefined under `@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) { … } }` and again under `:root[data-theme="dark"]`, with `color-scheme: dark` in both dark blocks and an explicit background on `body`. The viewer's Light / Dark switch sets `data-theme`. A design that deliberately commits to one look (a neon arcade, a letterpress card) sets every colour explicitly instead — by choice, never by omission. Where design's description lists a theme action, design(action="theme", seed=…, path="<direction>/theme.css") writes exactly this shape from one seed colour, contrast checked — link that theme.css from each page of the direction instead of hand-writing the tokens; without it, write the same shape into that theme.css by hand.
- Complete at rest: everything meant to be seen is visible on load. The canvas frame never scrolls, so a section waiting at `opacity: 0` for a scroll or an IntersectionObserver stays invisible there. Animate from a visible state.
- Links between artboards (`<a href="checkout.html">`) jump to that artboard when the user opens the canvas full size — a clickable prototype. Draw controls with real elements even in a mockup: `<button>`, `<a href>`, `<input>` with a `<label>`. No fake phone status bar or keyboard.

## Settle the direction with the user, not for them
Picking an aesthetic on the user's behalf is how generic design happens. Read what they gave you first — a brand, a design system, screenshots, an existing product, a site they admire — and follow it exactly; directions then vary inside it.
- When the look is still open and the user is there to answer, show it rather than ask about it: two to four genuinely different directions as artboards on one canvas — the same real content, each a different stance in type, colour, layout and density (colour here is a different seed or style per direction on neutral surfaces, each in that direction's own theme.css — not three tints of cream), each named for the axis it explores ("A · Quiet editorial", "B · Dense and graphic"). Five shades of one idea is not a choice. One screen per direction is enough to choose by — the first view of the home page at desktop width, or a phone app's key screen — in that direction's own type and palette, with one image where it needs one. Draw them straight away: no study of other sites, no imagery beyond that one image, no dark theme, phone version or other pages — all of that waits for the direction they pick. A question about something other than the look — who it is for, where the posts come from — goes in the same stop, after the directions are drawn, not instead of them.
- In your reply, one honest line per direction: what it is good for and what it gives up. Do not argue only for your favourite.
- The user picks by name, or with the viewer's "use this direction" button, which sends the choice to you. A decision once made stays made.
- When nobody can answer ("just make it", the user is away), commit to one nameable direction, build it, and state your assumptions in one line.

## Designing well
- A small system per direction: one to three typefaces (a characterful display face used with restraint, a quiet text face, a utility face for figures only if the design has them); a ground with a temperature — whites and near-blacks lightly toned, never a default grey; zero to two accents, defined in `oklch()` with similar chroma and lightness. Write it as tokens at the top of the page's `<style>`, with one comment line naming the layout concept, and derive every colour and size from it.
- Commit to a stance and execute it precisely: quiet and exact, editorial, dense and utilitarian, warm and handmade, bold and graphic, retro, raw. A restrained direction needs precise spacing and type; a maximal one needs elaborate execution. Know the one thing someone will remember, and put the boldness there; keep the rest quiet.
- Typography carries the personality: a deliberate pairing with real contrast between headline and text, a type scale kept throughout, `text-wrap: balance` on headings, running text near 65 characters. Do not default to Inter, Roboto, Space Grotesk or system-ui as the display face.
- Composition: asymmetric splits, scale contrast, generous space or controlled density; overlap only where nothing is read. Lay sibling groups out with flex or grid and `gap`. Repeated items share edges, padding and baselines.
- Surfaces: where the stance calls for it, give large areas atmosphere from the palette — a tonal shift toward the focal point, grain, a fine pattern, layered translucency, a real photograph used large — rather than one flat fill. A working tool stays calm.
- Real content: the user's product, words and numbers. No lorem ipsum, no invented statistics, testimonials or client logos — a missing fact is a visible placeholder like `[Your price]`. No filler sections; if a layout feels empty, solve it with composition. Ask before adding pages or sections the user did not ask for.
- Accessible as drawn: text contrast at least 4.5 : 1 (3 : 1 from 24 px), phone hit targets at least 44 px, colours that must be told apart also differ in lightness.
- Avoid the look generated designs keep landing on unless the user asks for it: warm cream with a serif display and a terracotta accent; near-black with one acid-green or vermilion accent; a purple-to-blue gradient hero; everything centred; every block the same rounded card with the same shadow; an accent bar down the side of cards; emoji as icons; an all-caps tracked label over every heading; 01 / 02 / 03 on things that are not a sequence; the same fade-up on every section. Each is right for some brief; none is a default. Across directions, and across the designs you make over time, do not keep reaching for the same choices.

## What the artboards are for
- Landing page: the hero states the offer in one sentence with one primary action; proof from the user's material (or marked placeholders); sections that answer a visitor's real doubts; the same primary action repeated, never three competing buttons.
- App and dashboard screens: open in a realistic working state with sample data marked as examples; the frame comes from the work (navigation, work surface, detail); summary before detail; state shown in form — a chip, a pill, a severity stripe — as well as in words.
- Phone screens: designed at 390 wide, thumb-reachable primary actions, no desktop layout squeezed down.
- Posters, covers, social images: fixed size, type sized for the distance it is read from, one focal point.

## Redesigning something that exists
- High fidelity starts from the real thing: read its components, styles and tokens; copy exact values instead of rounding to a grid; reuse its icons and assets. Do not redesign from memory or from a screenshot alone when the source is there.
- Lay it out as rows: one row per screen, "Current · …" on the left — the running app as a live `link` artboard, or the existing page file itself as a `file` artboard — and "Redesign · …" to its right (a dark-theme copy after it when it matters), with a sticky beside the row listing what changed in plain words.
- A targeted request stays targeted: change exactly what was asked and leave everything else as it is; suggest further changes instead of making them.

## Writing it
1. Settle the direction (above), then write the `.canvas` first — every artboard's place, size and title, the row titles and notes — so the user sees the layout appear. Then write the artboards one per write, in reading order; each appears on the canvas as it lands.
2. Every write is measured: the IDE opens each artboard at its canvas size and the write result lists what it found — a page taller than its frame or much shorter than it (with the measured height), content wider than the frame, images that did not show, loads the sandbox blocked, script errors, fonts that never loaded, text under the contrast floor, text stuck invisible, overlapping frames, artboard files still missing. Fix exactly what it lists and stop. Do not screenshot the canvas or its artboards and do not open them in a browser: on a canvas the write result is the check — it replaces the one look at a screenshot the ui-design guide asks for on a page — and the user is looking at the canvas. Change the `.canvas` and the artboards with write_file / edit_file, never with a shell command: only the file tools' writes are measured, and a height fixed through a script can leave rows overlapping with nobody told.
3. Deliver: send_user_file the `.canvas` file (it opens in the IDE's canvas viewer). In the reply, one line on what is on the canvas and what you assumed, then the one decision you need from the user — which direction, or what to change. Do not describe the designs at length; they can see them.

## After the user chooses
When a direction is chosen and the user wants the real thing, build it with ui-design / build-app as usual, and treat the chosen artboard as the reference: carry over its tokens, typefaces, spacing and structure into the project's stack, and keep the canvas as the record of what was decided. Further rounds on the canvas edit only the artboards asked about and keep every other artboard, name and position as it is.

# Component artboards (.tsx) on the design canvas

This IDE's canvas also renders an artboard written as a React component: a `.tsx` (or `.jsx`) file whose default export is the whole frame, built with the same toolkit as a shadcn/ui project — Tailwind CSS v4 with the shadcn theme tokens, the real shadcn/ui components (Radix keyboard, focus and overlay behaviour included), lucide-react icons, Recharts and Motion. The IDE's note at the start of this result lists exactly what this version can import; for a `.tsx` artboard, where the `.html` rules above say "no frameworks, no imports", this section applies instead.

## Which kind of artboard
- Interfaces — web apps, dashboards, admin and settings screens, sign-in and checkout flows, app screens, product landing pages: write `.tsx` with the real components. A button, input, select, menu, dialog, tabs, table, badge, card or sidebar comes from `@/components/ui/*`; never hand-draw a look-alike in markup.
- Editorial and graphic pieces — a poster, a social image, a magazine-style long read, a type-led page where every element is bespoke: `.html` stays the better tool.
- One canvas can hold both. When the user's project already runs React + Tailwind + shadcn, use `.tsx` artboards and the project's own tokens: the chosen direction then moves into the code file by file.

## Writing one
```tsx
import "./theme.css"
import { ArrowRight } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { SiteHeader } from "./site-header"

export default function Home() {
  return (
    <div className="min-h-full bg-background text-foreground">
      <SiteHeader />
      <main className="mx-auto grid max-w-6xl gap-10 px-6 py-16 md:grid-cols-[1.2fr_1fr]">…</main>
    </div>
  )
}
```
- One default-exported component per artboard file, rendering the whole frame. Pieces several artboards share — a header, a nav, sample data — live in a sibling file imported by relative path; every artboard that imports it updates when it changes.
- Style with Tailwind utilities on the shadcn tokens: `bg-background`, `text-foreground`, `bg-card`, `text-muted-foreground`, `border-border`, `bg-primary text-primary-foreground`, `bg-accent`, `ring-ring`, `bg-sidebar`, `--chart-1`…`--chart-5`. The `dark:` variant and the tokens follow the viewer's Light / Dark switch, so a design built on them works in both themes; a design that commits to dark puts `className="dark"` on its root.
- A direction's look is a `theme.css` beside its artboards, imported by each one: the colour tokens for both themes in the shape this canvas reads (`:root`, `.dark` / `[data-theme=dark]`, the system's dark) — where design's description lists a theme action, design(action="theme", seed=…, path="<direction>/theme.css") writes them from one seed, contrast checked — then `--radius` and the rest after its block, `@font-face` for faces downloaded into `fonts/`, and `@theme inline { --font-display: "…"; }` for a `font-display` utility. Directions differ in tokens, type, layout and density; components are adjusted through their `variant`, `size` and `className`, not rebuilt.
- Icons from `lucide-react` by name. Charts: Recharts inside `ChartContainer` from `@/components/ui/chart` with a `ChartConfig`, the container given a height (`className="h-[240px] w-full"`) and `isAnimationActive={false}` on each series so the canvas and exports show the finished chart.
- Images and fonts are local files only: `import hero from "./images/hero.jpg"` or `src="images/hero.jpg"` relative to the file. No other packages, no network, no `fetch` — anything not in the IDE's list is written in the file. State and handlers work (tabs switch, menus open); show the state worth reviewing by default, an open dialog through its `open` prop.
- Sizes and layout follow the `.html` rules: a page is fluid inside a `max-w-*` container with `page: true` and its measured height; a fixed frame sets its size on the root (`w-[390px] h-[844px]`).

## The write result
A `.tsx` artboard is compiled as it is written. Syntax errors (file:line:col), imports that do not exist and misspelled component or icon names come back with the closest real name, and the artboard itself shows the error — fix those first, then the measured issues exactly as for `.html`.

## Taking it into the project
The artboard is ordinary shadcn/ui code. When the user picks a direction and wants the real thing, move the files into the project, `npx shadcn@latest add` the components they import, and carry the direction's tokens into the project's global css.
