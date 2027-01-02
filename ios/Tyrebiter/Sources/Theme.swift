import SwiftUI
import UIKit

/// Tyrebiter's colours: bright white with "flavour" colour backdrops (the website's globals.css, the Android app's C), and
/// the same design at night. Generated/Looks.swift has them, and src/lib/appLooks.ts says what each is for; each follows the
/// phone's own look by itself, so a screen names what a colour is for (`bg`, `card`, `ink`), never `.white` or `.black`.
enum Palette {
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

    /// Words on a colour: dark on the bright flavours and on white, white on the two deep flavours, day and night; on the
    /// look's own greys, the look's own ink. (A box filled with ink takes `onInk`.)
    static func on(_ fill: Color) -> Color { deep.contains(fill) ? .white : bright.contains(fill) ? brightInk : ink }

    /// White words go on the two dark backdrops; dark ones on the rest, day and night.
    static func onBackdrop(_ key: String?) -> Color { on(backdrop(key)) }
}

/// A colour in numbers (0xRRGGBB), and how solid it is (0xFF all the way) for one laid over what's under it.
struct Hex: Sendable {
    let rgb: UInt32
    let alpha: UInt32

    init(_ rgb: UInt32, _ alpha: UInt32 = 0xFF) {
        self.rgb = rgb
        self.alpha = alpha
    }

    fileprivate var part: (red: Double, green: Double, blue: Double, alpha: Double) {
        (Double((rgb >> 16) & 0xFF) / 255, Double((rgb >> 8) & 0xFF) / 255, Double(rgb & 0xFF) / 255, Double(alpha) / 255)
    }

    fileprivate var colour: UIColor {
        let p = part
        return UIColor(red: p.red, green: p.green, blue: p.blue, alpha: p.alpha)
    }
}

extension Color {
    init(hex: UInt32) {
        let p = Hex(hex).part
        self.init(red: p.red, green: p.green, blue: p.blue)
    }

    /// A colour that follows the look it's drawn in: light, dark, or dark in a sheet (`raised`: iOS lifts a sheet's greys a
    /// step so it stands off the page it's over, and ours do the same). `strong`, by day and by night, is for somebody
    /// who has Increase Contrast on. SwiftUI asks as it draws, maybe off the main thread, so nothing here belongs to the
    /// main actor.
    nonisolated static func look(light: Hex, dark: Hex, raised: Hex? = nil, strong: [Hex] = []) -> Color {
        Color(uiColor: UIColor { @Sendable traits in
            if traits.accessibilityContrast == .high, strong.count == 2 {
                return (traits.userInterfaceStyle == .dark ? strong[1] : strong[0]).colour
            }
            guard traits.userInterfaceStyle == .dark else { return light.colour }
            return (traits.userInterfaceLevel == .elevated ? raised ?? dark : dark).colour
        })
    }
}

/// These belong to no actor, as SwiftUI's own modifiers don't: the photo picker asks for its label off the main one.
extension View {
    /// What's on one of the bright flavours (a notice, "You pay the seller", a mint "Sold"), or on the black of a viewer, drawn
    /// as it is by day in both looks: dark words, white boxes. `bright` false, for a box that's bright only sometimes, leaves
    /// the look as it is (the view stays the same one, so what's typed in it stays).
    nonisolated func onBright(_ bright: Bool = true) -> some View {
        transformEnvironment(\.colorScheme) { look in if bright { look = .light } }
    }

    /// A box on a page with `fill` behind what's on it, which is drawn as it is by day while the fill is a bright flavour. Its
    /// fields, chips and quiet buttons are white (`soft`).
    nonisolated func filled(_ fill: Color, radius: CGFloat) -> some View {
        onBright(Palette.bright.contains(fill))
            .environment(\.onBox, fill != Palette.bg && fill != Palette.card)
            .background(fill, in: RoundedRectangle(cornerRadius: radius, style: .continuous))
    }

    /// A sheet's own page, whatever it was opened from: never on that box, and on an iPad a form's width and this tall.
    func sheetPage(_ height: SheetHeight) -> some View { environment(\.onBox, false).modifier(SheetSize(height: height.rawValue)) }

    /// Behind a field, a chip or a quiet button: a colour of its own, else our soft grey, which is white (a lighter grey at
    /// night) on a box with a colour of its own, where grey is lost.
    nonisolated func soft(_ own: Color? = nil, in shape: some InsettableShape) -> some View {
        background(own.map { AnyShapeStyle($0) } ?? AnyShapeStyle(SoftFill()), in: shape)
    }

    /// The edge a night-coloured box needs once the page is dark too: a store in its own dark colour, a tray over the page.
    func nightEdge(radius: CGFloat) -> some View { modifier(NightEdge(shape: RoundedRectangle(cornerRadius: radius, style: .continuous))) }
}

/// How tall a sheet is on an iPad (a phone's fills the screen), by what's in it at the ordinary text size, so the button at its
/// foot is in sight. It's said, never measured: iOS asks once, as the sheet opens, before what's in it has been laid out.
/// Anything longer scrolls, and a window that's shorter makes it shorter.
enum SheetHeight: CGFloat {
    /// A line or two, and its buttons.
    case brief = 420
    /// A short form: logging in, a note, a report.
    case medium = 620
    /// Something to read through and agree to: a bid, an offer, joining, the filters.
    case tall = 800
}

private struct SheetSize: ViewModifier {
    let height: CGFloat

    func body(content: Content) -> some View {
        if #available(iOS 18.0, *) { content.environment(\.column, Layouts.sheet).presentationSizing(FormSize(height: height)) } else { content }
    }
}

@available(iOS 18.0, *)
private struct FormSize: PresentationSizing {
    let height: CGFloat

    func proposedSize(for root: PresentationSizingRoot, context: PresentationSizingContext) -> ProposedViewSize {
        ProposedViewSize(width: Layouts.sheet, height: height)
    }
}

extension EnvironmentValues {
    /// Whether what's drawn is on a box with a colour of its own (`filled`: a grey, a bright flavour, a tint), not the page or
    /// a white card.
    @Entry var onBox = false
}

/// Our soft grey as `soft` draws it, by what it's on.
private struct SoftFill: ShapeStyle {
    func resolve(in environment: EnvironmentValues) -> Color { environment.onBox ? Palette.card : Palette.panel }
}

/// A hairline round a box at night (none by day, when the page is white).
struct NightEdge<S: InsettableShape>: ViewModifier {
    @Environment(\.colorScheme) private var look
    let shape: S

    func body(content: Content) -> some View {
        content.overlay { shape.strokeBorder(look == .dark ? Palette.line : .clear, lineWidth: 1).allowsHitTesting(false) }
    }
}

/// The text styles (the first app's T variants), in Plus Jakarta Sans and Fraunces, growing with the reader's text size.
enum Txt {
    static func jakarta(_ weight: String, _ size: CGFloat, _ style: Font.TextStyle) -> Font { .custom(name(weight), size: size, relativeTo: style) }

    private static func name(_ weight: String) -> String { "PlusJakartaSans-\(heavier ? heavy[weight] ?? weight : weight)" }

    /// One of the sizes headings and buttons are set in, for words that are never broken in two (`WholeWords`).
    struct Face: Sendable {
        static let d2 = Face("ExtraBold", 36, .largeTitle, tight: 1.2)
        static let d3 = Face("ExtraBold", 28, .title, tight: 1)
        static let h = Face("ExtraBold", 21, .title2)
        static let title = Face("ExtraBold", 18, .headline)
        static let strong = Face("Bold", 16, .body)
        static let label = Face("Bold", 14, .footnote)

        private let weight: String
        private let size: CGFloat
        private let style: Font.TextStyle
        /// how much closer its letters are set (`tracking`, on the heading)
        private let tight: CGFloat

        private init(_ weight: String, _ size: CGFloat, _ style: Font.TextStyle, tight: CGFloat = 0) {
            self.weight = weight
            self.size = size
            self.style = style
            self.tight = tight
        }

        var font: Font { Txt.jakarta(weight, size, style) }

        /// The same size, by the name the system measures words with.
        private var measured: UIFont.TextStyle {
            switch style {
            case .largeTitle: .largeTitle
            case .title: .title1
            case .title2: .title2
            case .headline: .headline
            case .footnote: .footnote
            default: .body
            }
        }

        /// How wide the longest of these words is, for somebody whose words are this big.
        @MainActor
        func longest(_ words: String, _ big: DynamicTypeSize) -> CGFloat {
            let points = UIFontMetrics(forTextStyle: measured)
                .scaledValue(for: size, compatibleWith: UITraitCollection(preferredContentSizeCategory: UIContentSizeCategory(big)))
            guard let font = UIFont(name: Txt.name(weight), size: points) else { return 0 }
            // (words held together by a space that doesn't break are one; and a hair more, or told to be just that wide the word's broken: "Cance/l")
            return words.split { $0.isWhitespace && $0 != "\u{a0}" }
                .map { ceil((String($0) as NSString).size(withAttributes: [.font: font]).width - tight * CGFloat($0.count)) + 1 }.max() ?? 0
        }
    }

    /// Whether they have Bold Text on (Settings, Accessibility, Display and Text Size): iOS makes its own typeface heavier and leaves
    /// everybody else's alone, so ours does it here. Read as the app opens and as it's changed (`TyrebiterApp`).
    nonisolated(unsafe) static var heavier = false
    private static let heavy = ["Regular": "SemiBold", "Medium": "Bold", "SemiBold": "ExtraBold", "Bold": "ExtraBold"]

    static var d2: Font { Face.d2.font }
    static var d3: Font { Face.d3.font }
    static var h: Font { Face.h.font }
    static var title: Font { Face.title.font }
    static var body: Font { jakarta("Medium", 16, .body) }
    static var strong: Font { Face.strong.font }
    static var muted: Font { jakarta("Medium", 15, .subheadline) }
    static var small: Font { jakarta("Medium", 13, .footnote) }
    static var label: Font { Face.label.font }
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
