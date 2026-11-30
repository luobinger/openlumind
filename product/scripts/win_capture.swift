// win_capture — list on-screen windows and capture one by CGWindowID (occluded OK,
// never raises the window). Used for app-side UI evidence without Accessibility
// permission: CGWindowListCopyWindowInfo only needs Screen Recording for names,
// and CGWindowListCreateImage captures the window's own backing store.
//
// usage: win_capture list [ownerSubstring]
//        win_capture shot <windowID> <out.png>
//        win_capture shot-owner <ownerSubstring> <out.png>   // first match
import AppKit
import CoreGraphics
import Foundation

func windowsAll() -> [[String: Any]] {
    guard let info = CGWindowListCopyWindowInfo(.optionAll, kCGNullWindowID) as? [[String: Any]] else { return [] }
    return info
}

func windows() -> [[String: Any]] {
    let opts: CGWindowListOption = [.optionOnScreenOnly, .excludeDesktopElements]
    guard let info = CGWindowListCopyWindowInfo(opts, kCGNullWindowID) as? [[String: Any]] else { return [] }
    return info
}

func describe(_ w: [String: Any]) -> String {
    let id = w[kCGWindowNumber as String] as? Int ?? -1
    let owner = w[kCGWindowOwnerName as String] as? String ?? "?"
    let name = w[kCGWindowName as String] as? String ?? ""
    let layer = w[kCGWindowLayer as String] as? Int ?? -1
    var bounds = "?"
    if let b = w[kCGWindowBounds as String] as? [String: Any] {
        bounds = "\(b["X"] ?? 0),\(b["Y"] ?? 0) \(b["Width"] ?? 0)x\(b["Height"] ?? 0)"
    }
    return String(format: "%8d  layer=%-3d  %-28@  %@  [%@]", id, layer, owner as NSString, name, bounds)
}

// CGWindowListCreateImage is marked obsoleted in the macOS 15+ SDK header but the
// symbol is still live in CoreGraphics for compatibility. Resolve it at runtime so
// this builds against current SDKs without ScreenCaptureKit's async session dance.
typealias WindowImageFn = @convention(c) (CGRect, CGWindowListOption, CGWindowID, CGWindowImageOption) -> Unmanaged<CGImage>?

func windowImage(_ id: Int) -> CGImage? {
    guard let h = dlopen("/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics", RTLD_NOW),
          let sym = dlsym(h, "CGWindowListCreateImage") else { return nil }
    let fn = unsafeBitCast(sym, to: WindowImageFn.self)
    let opts: CGWindowImageOption = [.boundsIgnoreFraming, .bestResolution]
    return fn(.null, .optionIncludingWindow, CGWindowID(id), opts)?.takeRetainedValue()
}

func capture(id: Int, out: String) -> Int32 {
    guard let img = windowImage(id) else {
        FileHandle.standardError.write("no image for window \(id)\n".data(using: .utf8)!)
        return 2
    }
    let rep = NSBitmapImageRep(cgImage: img)
    guard let png = rep.representation(using: .png, properties: [:]) else { return 3 }
    do {
        try png.write(to: URL(fileURLWithPath: out))
    } catch {
        FileHandle.standardError.write("write failed: \(error)\n".data(using: .utf8)!)
        return 4
    }
    print("captured window \(id) -> \(out) (\(Int(img.width))x\(Int(img.height)))")
    return 0
}

let args = Array(CommandLine.arguments.dropFirst())
guard let cmd = args.first else {
    print("usage: win_capture list [owner] | shot <id> <out.png> | shot-owner <owner> <out.png>")
    exit(64)
}
switch cmd {
case "list", "list-all":
    let filt = args.count > 1 ? args[1].lowercased() : nil
    let all = cmd == "list-all"
    for w in (all ? windowsAll() : windows()) {
        let owner = (w[kCGWindowOwnerName as String] as? String ?? "").lowercased()
        if let f = filt, !owner.contains(f) { continue }
        print(describe(w))
    }
case "shot":
    guard args.count >= 3, let id = Int(args[1]) else { exit(64) }
    exit(capture(id: id, out: args[2]))
case "shot-owner":
    guard args.count >= 3 else { exit(64) }
    let f = args[1].lowercased()
    // Windows on another Space are invisible to the on-screen list; fall back to
    // the full list so an occluded/off-space app window can still be captured.
    var pool = windows()
    if !pool.contains(where: {
        ($0[kCGWindowOwnerName as String] as? String ?? "").lowercased().contains(f)
    }) { pool = windowsAll() }
    let hit = pool.filter {
        let owner = ($0[kCGWindowOwnerName as String] as? String ?? "").lowercased()
        let layer = $0[kCGWindowLayer as String] as? Int ?? -1
        return owner.contains(f) && layer == 0
    }.sorted { a, b in
        // area, not width: the companion titlebar strips are 1920x30 and would win
        func area(_ w: [String: Any]) -> Double {
            let b = w[kCGWindowBounds as String] as? [String: Any]
            return ((b?["Width"] as? Double ?? 0) * (b?["Height"] as? Double ?? 0))
        }
        return area(a) > area(b)
    }
    guard let w = hit.first, let id = w[kCGWindowNumber as String] as? Int else {
        FileHandle.standardError.write("no window for owner \(f)\n".data(using: .utf8)!)
        exit(5)
    }
    print(describe(w))
    exit(capture(id: id, out: args[2]))
default:
    exit(64)
}
