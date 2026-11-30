# Generating images
Have the AI make posters, covers, illustrations, icons and game art directly — how to get the size and format you need, sets of several images, editing one image or just one part of it, resizing and converting without paying for a new image, transparent backgrounds and pixel art, picking colours from an image, and what it costs and why one might fail.

On this page - Make an image
- Size and format
- Several images at once
- Edit an image you have
- Change one part, leave every other pixel alone
- Resize, convert, compress: no image charge
- Transparent backgrounds and pixel art
- Pick colours from an image
- What it costs
- When an image doesn't come out
In Agent mode, say "make a poster for my coffee shop's opening" and Mr. Day One draws it and saves it in your project, with the text on the image (Chinese included) already in place. After this page you'll know how to get the size and format you need, how to have it rework one image — or just one part of it — and which jobs don't cost you a new image.

## #Make an image
- Say what you want, in Agent modeThe purpose is enough: "a cover for my autumn collection on Xiaohongshu", "an app icon, blue, simple", "a 32×32 pixel-art Shiba sprite for my game". You don't pick an image model; it uses the one set up on our side. Facts that must be exact — a shop name, a date, a price, an address — come only from you: if the image can't work without them, it asks for all of them in one question before drawing; if it can, it draws first and tells you what it left out.
- Watch it come outA Generate image card appears in the conversation with the image right in it, and a line of small text underneath saying what it understood the image is for — if that's wrong, just tell it. Click the image to see it large; press Esc or click anywhere to close.
- Find the file in your projectThe image is saved in the open project folder, at a place and name it picks (such as images/poster.png), and shows up in the file tree. If it tries to save outside the project, the image goes into a .mrdayone-images/ folder inside the project instead, and it's told where.
With **Approve before changes** on, it asks "Generate an image and write it to the workspace?" before drawing. Ask and Plan modes don't generate images.

## #Size and format

**The file you get is exactly the size you ask for.** It draws an image in the same proportions at least that big, then crops and scales it down to exactly that size; with no size given, you get about 1250×1250. It knows the common sizes, so naming the place is enough:

You saySizeXiaohongshu cover1080×1440Douyin or WeChat Channels cover1080×1920WeChat Moments1080×1080WeChat article header900×383Bilibili cover1146×717Taobao main image800×800Link preview1200×630Slide or wallpaper1920×1080App icon1024×1024

- Each side can be 16 to 3840 pixels. Images are never scaled up: if you ask for more than the image model can draw (above about 8.3 million pixels, such as 2880×2880 or 3824×2144), you get the largest it can draw, cropped to your proportions, and you're told so. A shape wider or taller than 3:1 is cut from a 3:1 picture, with the subject kept in the middle.

- The extension sets the format. .png (the default) keeps transparency and crisp edges — right for interfaces, icons, sprites, logos. .jpg suits photos, posters and covers you upload: a fraction of the size, but no transparency (transparent areas turn white). .webp is lossless here: smaller than PNG, and it keeps transparency. A file name without an extension is saved as .png.

- A file-size cap, such as "under 60 KB": a .jpg is compressed until it fits; if even the lowest quality won't fit, it's saved anyway and you're told by how much. .png and .webp hardly shrink, so for a hard limit (an upload form, a page-weight budget) ask for .jpg.

- Extra sizes: up to 12 more copies at once, such as a whole icon set at 512×512, 192×192 and 32×32. They're all cut and scaled from the same image, saved next to it as "name-WxH.ext", cost nothing extra and are never scaled up either.

## #Several images at once

When you want directions to choose from, the panels of a storyboard, a sticker set, or one design in several platform sizes, it sends several at once: up to 4 are drawn at the same time, taking about as long as one, and any more follow in batches. They arrive as one set card: the title row gives the number of images and the progress, and below is a grid laid out by shape, each image numbered with its purpose underneath. Click any image to see it large, and use ‹ › or ← → to page through the set.

- Afterwards, "the second one" means the image numbered 2; "another one" means the same brief, drawn again.

- Several takes on one prompt are saved as poster.png, poster-2.png, poster-3.png and so on.

- For a set that should look like one hand made it, it writes the same style line into every prompt; to keep a character, product or logo the same, it makes the first image alone and gives it as a reference to the rest.

## #Edit an image you have

Point it at an image — one it just made, one in your project, or a photo you dragged into the message box — and say what to change: "add the shop name, leave everything else", "bigger text", "make the background white". It hands that image to the image model to work from, and the rest stays largely the same.

- You can also give reference images (up to 16, PNG, JPG or WebP, 30 MB in total): "make a poster with my logo", "put the product from image 1 into the scene from image 2". If one of them can't be read, nothing is drawn and nothing is charged.

- Old versions are kept. Before it writes over a file name, the previous image is copied into .mrdayone-images/versions/ in the project, with the time added to its name. Say "the last one was better" and you can have it back.

### #Change one part, leave every other pixel alone

When it edits, the image model actually redraws the whole picture: what you didn't ask to change drifts slightly, small text goes soft at the edges, and after a few rounds untouched parts get blurrier and blurrier. So for a local change it marks the area that may change (up to 4 areas), and once the image comes back it pastes only those areas — plus a thin blended border — onto the original. Everything outside them is identical to the original, pixel for pixel, at the original's size.

- Saved as .jpg, the whole file is compressed again: outside the areas it looks the same, but it's no longer pixel-identical.

- New content that's bigger than its area and spills over the edge isn't kept; it learns which area that was and can widen it and edit again.

- If the result can't be pasted back (the image model changed the shape, or recomposed the whole picture), it gives you the whole redrawn image and says so.

- When the whole image should change — a new mood, a new style, a different crop — it doesn't mark areas and redraws everything.

- A one-area edit still costs one image: the image model still draws the whole picture.

## #Resize, convert, compress: no image charge

Changing the size, format or file size of an image you already have — "get this under 200 KB", "make it 800×800", "convert it to WebP", "make an icon set from this logo" — is done right on your computer: no image model, almost instant, and no image charge. The same rules apply: it only ever scales down, and the extension sets the format; when it writes back to the same file name, the previous image goes into `.mrdayone-images/versions/` first.

## #Transparent backgrounds and pixel art

- Transparent background: say "transparent background" and you get a PNG with a real alpha channel. Whether it's transparent is read from the file itself; if one comes back opaque, it redraws it on a flat background colour and removes that colour.

- Pixel art: when you ask for pixel art (or the project's art already is pixel art), the result is snapped to the grid the image model actually drew — one colour per cell, hard edges, scaled in whole blocks. A 32×32 sprite is exactly 32 by 32 pixels, with outlines and eyes intact, and it can save enlarged previews too (256×256 shows each pixel as an 8×8 block). Flat icons, cartoons and photos don't go this way, and stay smooth however small.

## #Pick colours from an image

Give it a screenshot or a design mockup (an image file on this computer; a screenshot pasted into the message box works too) and have it match the colours: it can measure the real colours in the image by area, and read the exact colour at the spots you name, like an eyedropper — the spots it measured are circled and numbered on the image in its card. An image on the web has to be downloaded into the project first. This is available from 0.14.26.

## #What it costs

- Each image is charged on its own, whatever its size. As soon as one arrives, the cost in the stats line under the reply goes up by one image — no waiting for the round to end. Four images at once cost four images.

- Free: resizing, converting and compressing; extra sizes; and anything turned away without an image being made (wrong settings, an unreadable reference image, not enough credit, too many at once).

- An image that timed out may already have been drawn — and charged — on the other side. It won't resend the same image straight away; it tells you first.

## #When an image doesn't come out

The card turns red and it tells you which kind of failure it was, and deals with it accordingly:

CauseWhat it doesNot enough credit or wallet balanceMakes no more images this round, tells you when your allowance resets or to top up, and does the parts that don't need imagesSigned outAsks you to sign in againToo many at onceWaits for the ones in flight, then tries again with fewerBlocked by the image service's content moderationRewrites anything likely to trigger it (a real person's face, trademarks, copyrighted characters, gore) and tries once more; if it's blocked again, tells you why it can't be madeNo reply in timeTells you first; if it tries again, only one imageNo image model availableStops trying: photos come from open photo libraries instead, and pictures of software come from the software's own screens
With Confidential mode on, reference images aren't sent to the image service, so edits that start from an image aren't available.

[Design canvas Several design directions side by side to choose from](/en/docs/design-canvas)[Slides How it illustrates a deck](/en/docs/slides)[Watching it work Tool cards and the stats line under a reply](/en/docs/watch-it-work)[Models and credits How each round is billed](/en/docs/models)
