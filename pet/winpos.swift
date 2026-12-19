// Prints the on-screen windows, front to back, as one JSON line whenever they change.
// Uses only window bounds and owner names, which need no special permission.
import CoreGraphics
import Foundation

setvbuf(stdout, nil, _IOLBF, 0)
var last = ""
var quiet = 0
while true {
    let opts: CGWindowListOption = [.optionOnScreenOnly, .excludeDesktopElements]
    var out: [[String: Any]] = []
    if let list = CGWindowListCopyWindowInfo(opts, kCGNullWindowID) as? [[String: Any]] {
        for w in list {
            guard (w[kCGWindowLayer as String] as? Int) == 0,
                  let b = w[kCGWindowBounds as String] as? [String: Any],
                  let x = b["X"] as? Double, let y = b["Y"] as? Double,
                  let width = b["Width"] as? Double, let height = b["Height"] as? Double,
                  width > 60, height > 40,
                  (w[kCGWindowAlpha as String] as? Double ?? 1) > 0.05 else { continue }
            out.append([
                "id": w[kCGWindowNumber as String] as? Int ?? 0,
                "owner": w[kCGWindowOwnerName as String] as? String ?? "",
                "pid": w[kCGWindowOwnerPID as String] as? Int ?? 0,
                "x": x, "y": y, "w": width, "h": height,
            ])
        }
    }
    if let data = try? JSONSerialization.data(withJSONObject: out), let s = String(data: data, encoding: .utf8) {
        quiet += 1
        if s != last || quiet > 20 { print(s); last = s; quiet = 0 }
    }
    usleep(100_000)
}
