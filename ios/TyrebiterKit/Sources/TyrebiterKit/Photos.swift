import Foundation

/// Photos at the size they're shown, the way the reference site serves its photos (src/lib/photoSizes.ts; Fastly's Image Optimizer,
/// infra/fastly.tf): a listing photo or a store's picture on our media route is asked for at the width that covers the space
/// it's drawn in, so the phone never downloads the photo as it was uploaded. The widths and which addresses come from
/// shared.json "photos"; held to the website's by app.json's sizedPhoto and photoPixels cases.
public struct PhotoSizes: Decodable, Sendable {
    /// PHOTO_WIDTHS: the widths a photo comes in, smallest first.
    public var widths: [Int]
    /// PHOTO_RESIZABLE: which addresses can be asked for a width (case-insensitive).
    public var resizable: String

    public init(widths: [Int], resizable: String) {
        self.widths = widths
        self.resizable = resizable
    }

    /// Whether this address can be asked for at a width.
    public func canResize(_ url: String) -> Bool {
        guard let rx = try? NSRegularExpression(pattern: resizable, options: [.caseInsensitive]) else { return false }
        return rx.firstMatch(in: url, range: NSRange(url.startIndex..., in: url)) != nil
    }

    /// photoWidth(): the smallest width that covers this many pixels, else the largest.
    public func width(_ pixels: Double) -> Int {
        let px = pixels.isFinite ? pixels.rounded(.up) : 0
        return widths.first { Double($0) >= px } ?? widths.last ?? 0
    }

    /// sizedPhoto(): the address at the width that covers this many pixels, or as it is when it can't be resized or
    /// there's no space to fill.
    public func sized(_ url: String?, pixels: Double) -> String? {
        guard let url, !url.isEmpty else { return nil }
        guard pixels > 0, !widths.isEmpty, canResize(url) else { return url }
        return "\(url)?width=\(width(pixels))"
    }

    /// The address for a space this many pixels wide and tall, cropped to fill it (photoPixels()).
    public func sized(_ url: String?, width: Double, height: Double) -> String? {
        sized(url, pixels: Double(PhotoSizes.pixels(width: width, height: height)))
    }

    /// photoPixels(): how wide a photo must be to fill a space this wide and tall, cropped to fill it: listing photos are
    /// mostly 4:3, so a space taller than that needs a wider photo than the space (an unknown side counts as nothing).
    public static func pixels(width: Double, height: Double) -> Int {
        let w = width.isFinite && width > 0 ? width : 0
        let h = height.isFinite && height > 0 ? height : 0
        return Int(max(w, h * 4 / 3).rounded(.up))
    }
}
