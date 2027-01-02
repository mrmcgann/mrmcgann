import CoreText
import SwiftUI

/// Draws a box round any words of ours that are cut short or broken in two to fit, as they're drawn: what `draw.sh` looks for with WORDS=1, the whole way
/// down every screen, with somebody's words as big as they go; and the watch's (BIG=1). (The Android app's pictures do the same: its `Drawn.kt`.)
///
/// A text doesn't say what its words are, only how wide each letter is, so it goes by our own typefaces: a line that ends in anything but a space, or what
/// a line may end after (a dash, a slash), ends in the middle of a word. A heading's letters are set closer, which hides a dash at the end of one: look at
/// the picture before calling it broken.
@available(iOS 18.0, watchOS 11.0, *)
struct WordFinder: TextRenderer {
    func draw(layout: Text.Layout, in context: inout GraphicsContext) {
        var all = CGRect.null
        for line in layout {
            context.draw(line)
            all = all.union(line.typographicBounds.rect)
        }
        guard layout.isTruncated || Self.broken(layout), !all.isNull else { return }
        context.stroke(Path(all.insetBy(dx: 2, dy: 2)), with: .color(Color(.sRGB, red: 1, green: 0, blue: 1)), lineWidth: 4)
    }

    private static func broken(_ layout: Text.Layout) -> Bool {
        let lines = Array(layout)
        for (line, next) in zip(lines, lines.dropFirst()) {
            guard let end = line.last?.last, let start = next.first?.first, let last = end.characterIndices.max(), let first = start.characterIndices.min() else { continue }
            // (a space or a new line between them that isn't drawn at all)
            if last.distance(to: first) != 1 { continue }
            let bounds = line.typographicBounds
            if !Face.all.contains(where: { $0.mayEnd(end.typographicBounds.width, tall: bounds.ascent + bounds.descent) }) { return true }
        }
        return false
    }

    /// One of our typefaces, for letters a point high: how tall a line of it is, and how wide what a line may end after is.
    private struct Face {
        let tall: CGFloat
        let space: CGFloat
        let ends: [CGFloat]

        static let all: [Face] = ["PlusJakartaSans-Regular", "PlusJakartaSans-Medium", "PlusJakartaSans-SemiBold", "PlusJakartaSans-Bold", "PlusJakartaSans-ExtraBold", "Fraunces-SemiBoldItalic"]
            .map { name in
                let font = CTFontCreateWithName(name as CFString, 1000, nil)
                func wide(_ letter: Character) -> CGFloat {
                    var codes = Array(String(letter).utf16)
                    var glyphs = [CGGlyph](repeating: 0, count: codes.count)
                    guard CTFontGetGlyphsForCharacters(font, &codes, &glyphs, codes.count) else { return -1 }
                    return CGFloat(CTFontGetAdvancesForGlyphs(font, .horizontal, &glyphs, nil, glyphs.count)) / 1000
                }
                return Face(tall: (CTFontGetAscent(font) + CTFontGetDescent(font)) / 1000, space: wide(" "), ends: "-–—/".map(wide))
            }

        /// Whether a line this tall may end with something this wide.
        func mayEnd(_ width: CGFloat, tall line: CGFloat) -> Bool {
            let wide = width / (line / tall)
            return wide < space + 0.03 || ends.contains { abs($0 - wide) < 0.0015 }
        }
    }
}
