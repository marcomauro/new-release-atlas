// Renders the PWA / home-screen PNG icons in public/ from the vector masters
// in assets/ (icon.svg, icon-maskable.svg). macOS only (AppKit draws SVG).
//
//   swift scripts/render_icons.swift
//
// Every PNG is OPAQUE (RGB, no alpha): macOS shrinks a non-opaque app icon
// onto a grey plate in the Dock. Sizes: 180 (apple-touch), 192 / 512 / 1024
// (manifest "any"), 512 / 1024 (manifest "maskable"). The 1024s are what a
// Retina Dock or launcher picks instead of upscaling the 512.
import AppKit

let root = URL(fileURLWithPath: CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : FileManager.default.currentDirectoryPath)
let jobs: [(String, String, Int)] = [
  ("icon.svg", "apple-touch-icon-180.png", 180),
  ("icon.svg", "pwa-192.png", 192),
  ("icon.svg", "pwa-512.png", 512),
  ("icon.svg", "pwa-1024.png", 1024),
  ("icon-maskable.svg", "pwa-maskable-512.png", 512),
  ("icon-maskable.svg", "pwa-maskable-1024.png", 1024),
]
let bg = CGColor(red: 0x2b / 255.0, green: 0x27 / 255.0, blue: 0x24 / 255.0, alpha: 1)

for (src, dst, px) in jobs {
  let srcURL = root.appendingPathComponent("assets/\(src)")
  guard let image = NSImage(contentsOf: srcURL) else { fatalError("cannot read \(srcURL.path)") }
  guard let ctx = CGContext(data: nil, width: px, height: px, bitsPerComponent: 8, bytesPerRow: 0,
                            space: CGColorSpace(name: CGColorSpace.sRGB)!,
                            bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { fatalError("no context") }
  ctx.interpolationQuality = .high
  ctx.setFillColor(bg)
  ctx.fill(CGRect(x: 0, y: 0, width: px, height: px))
  NSGraphicsContext.saveGraphicsState()
  NSGraphicsContext.current = NSGraphicsContext(cgContext: ctx, flipped: false)
  image.draw(in: NSRect(x: 0, y: 0, width: px, height: px), from: .zero, operation: .sourceOver, fraction: 1)
  NSGraphicsContext.restoreGraphicsState()
  guard let cg = ctx.makeImage() else { fatalError("no image") }
  let rep = NSBitmapImageRep(cgImage: cg)
  guard let png = rep.representation(using: .png, properties: [:]) else { fatalError("png encode failed") }
  try! png.write(to: root.appendingPathComponent("public/\(dst)"))
  print("public/\(dst)  \(px)x\(px)")
}
