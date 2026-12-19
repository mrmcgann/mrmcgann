import SwiftUI

/// Tyrebiter's colours: bright white with "flavour" colour backdrops (the website's globals.css, the Android app's C).
enum Palette {
    static var bg: Color { .white }
    static var panel: Color { Color(hex: 0xF5F5F7) }
    static var panel2: Color { Color(hex: 0xEDEDF0) }
    static var line: Color { Color(hex: 0xE3E3E8) }
    static var ink: Color { Color(hex: 0x1D1D1F) }
    static var ink2: Color { Color(hex: 0x424245) }
    static var muted: Color { Color(hex: 0x6E6E73) }
    static var blue: Color { Color(hex: 0x2F5BFF) }
    static var urgent: Color { Color(hex: 0xC2410C) }
    static var tangerine: Color { Color(hex: 0xFF7A2F) }
    static var sun: Color { Color(hex: 0xFFC93C) }
    static var lime: Color { Color(hex: 0xB8E62E) }
    static var sky: Color { Color(hex: 0x33C4F2) }
    static var grape: Color { Color(hex: 0x7A42E0) }
    static var berry: Color { Color(hex: 0xFF4F79) }
    static var mint: Color { Color(hex: 0x3DDC97) }
    static var lilac: Color { Color(hex: 0xA98BF5) }
    static var coral: Color { Color(hex: 0xFF9E80) }
    static var blueberry: Color { Color(hex: 0x3558F0) }

    /// A listing's or category's backdrop colour by its key (sun when unknown).
    static func backdrop(_ key: String?) -> Color {
        switch key {
        case "tangerine": tangerine
        case "lime": lime
        case "sky": sky
        case "grape": grape
        case "berry": berry
        case "mint": mint
        case "lilac": lilac
        case "coral": coral
        case "blueberry": blueberry
        default: sun
        }
    }

    /// A colour by the theme's own name ("panel", "sun", "mint"): a listing's status tag (shared.json "words.mine").
    static func named(_ key: String?) -> Color {
        switch key {
        case "panel": panel
        case "panel2": panel2
        default: backdrop(key)
        }
    }

    /// White words go on the two dark backdrops; ink on the rest.
    static func onBackdrop(_ key: String?) -> Color { key == "grape" || key == "blueberry" ? .white : ink }
}

extension Color {
    init(hex: UInt32) {
        self.init(red: Double((hex >> 16) & 0xFF) / 255, green: Double((hex >> 8) & 0xFF) / 255, blue: Double(hex & 0xFF) / 255)
    }
}

/// The text styles (the first app's T variants), in Plus Jakarta Sans and Fraunces, growing with the reader's text size.
enum Txt {
    static func jakarta(_ weight: String, _ size: CGFloat, _ style: Font.TextStyle) -> Font {
        .custom("PlusJakartaSans-\(weight)", size: size, relativeTo: style)
    }

    static var d2: Font { jakarta("ExtraBold", 36, .largeTitle) }
    static var d3: Font { jakarta("ExtraBold", 28, .title) }
    static var h: Font { jakarta("ExtraBold", 21, .title2) }
    static var title: Font { jakarta("ExtraBold", 18, .headline) }
    static var body: Font { jakarta("Medium", 16, .body) }
    static var strong: Font { jakarta("Bold", 16, .body) }
    static var muted: Font { jakarta("Medium", 15, .subheadline) }
    static var small: Font { jakarta("Medium", 13, .footnote) }
    static var label: Font { jakarta("Bold", 14, .footnote) }
    static var eyebrow: Font { jakarta("Bold", 13, .caption) }
    static var price: Font { jakarta("ExtraBold", 17, .headline) }
    static var serif: Font { .custom("Fraunces-SemiBoldItalic", size: 30, relativeTo: .title) }
}

/// Corner radii and the page gutter, as in the first app.
enum Metrics {
    static let card: CGFloat = 28
    static let soft: CGFloat = 24
    static let gutter: CGFloat = 20
}
