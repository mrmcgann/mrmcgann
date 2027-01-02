import SwiftUI

// Somebody whose words are big (Settings, Accessibility, Display and Text Size: up to three times ours). Nothing of theirs is cut short and no word's broken
// in two, and what goes side by side for everybody else goes one under the other. How, for the whole app, is here, so no screen works it out for itself.

extension DynamicTypeSize {
    /// How many times the usual their words are, as Apple's own grow.
    var times: CGFloat {
        switch self {
        case .xSmall: 0.82
        case .small: 0.88
        case .medium: 0.94
        case .large: 1
        case .xLarge: 1.12
        case .xxLarge: 1.24
        case .xxxLarge: 1.35
        case .accessibility1: 1.65
        case .accessibility2: 1.94
        case .accessibility3: 2.35
        case .accessibility4: 2.76
        case .accessibility5: 3.12
        @unknown default: 1
        }
    }

    /// How many times wider something gets whose width is there for its words (a table's column, a card in a row), up to what a phone has room for.
    var reach: CGFloat { min(max(times, 1), 1.8) }

    /// How many times bigger what's drawn beside words gets with them: an icon, a tick, the ring of a choice.
    var drawn: CGFloat { min(max(times, 1), 1.7) }
}

extension EnvironmentValues {
    /// How wide what's being drawn is, where it isn't the page: a sheet on an iPad.
    @Entry var column: CGFloat? = nil

    /// Which side a link's words line up on when they need more than one line (PressStyle): the left, but in the middle of a page that's set down its middle.
    @Entry var lineUp: TextAlignment = .leading

    /// Their words are too big for two things to go side by side here.
    var bigWords: Bool { min(column ?? appWindow.pane, appWindow.pane) / dynamicTypeSize.times < Layouts.beside }
}

/// Things beside each other; or one under the other for somebody whose words are too big for that.
struct Beside<Content: View>: View {
    @Environment(\.bigWords) private var under
    private let align: VerticalAlignment
    private let gap: CGFloat
    private let below: CGFloat
    private let content: Content

    init(_ align: VerticalAlignment = .center, gap: CGFloat = 10, under below: CGFloat = 8, @ViewBuilder content: () -> Content) {
        self.align = align
        self.gap = gap
        self.below = below
        self.content = content()
    }

    var body: some View {
        let layout = under ? AnyLayout(Under(gap: below)) : AnyLayout(HStackLayout(alignment: align, spacing: gap))
        layout { content }
    }
}

/// One under the other, each as tall as its words need. (Told how tall to be in all, the system's own stack shares that out, and could leave the last of them
/// a line short: "your auto-bid $4…".)
private struct Under: Layout {
    let gap: CGFloat

    static var layoutProperties: LayoutProperties {
        var all = LayoutProperties()
        all.stackOrientation = .vertical
        return all
    }

    private func part(_ width: CGFloat?) -> ProposedViewSize { ProposedViewSize(width: width, height: nil) }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let sizes = subviews.map { $0.sizeThatFits(part(proposal.width)) }
        return CGSize(width: sizes.map(\.width).max() ?? 0, height: sizes.map(\.height).reduce(0, +) + gap * CGFloat(max(0, sizes.count - 1)))
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let asked = part(proposal.width ?? bounds.width)
        var y = bounds.minY
        for view in subviews {
            view.place(at: CGPoint(x: bounds.minX, y: y), proposal: asked)
            y += view.sizeThatFits(asked).height + gap
        }
    }
}

/// As tall as what's in it (one thing, which scrolls), and never taller than `most`.
struct UpTo: Layout {
    let most: CGFloat

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        guard let one = subviews.first else { return .zero }
        let size = one.sizeThatFits(ProposedViewSize(width: proposal.width, height: nil))
        return CGSize(width: proposal.width ?? size.width, height: min(size.height, most))
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        subviews.first?.place(at: bounds.origin, proposal: ProposedViewSize(bounds.size))
    }
}

/// A heading's or a button's words, or what a row is called: as big as they've asked for, unless one of them is too long for a line even by itself
/// ("Notifications." three times its size on a phone). Then they're all a little smaller, rather than that one broken in two. However tall they're told to
/// be, they're as tall as they need: they're never cut short.
struct WholeWords: View {
    @Environment(\.dynamicTypeSize) private var size
    private let words: String
    private let face: Txt.Face

    init(_ words: String, _ face: Txt.Face) {
        self.words = words
        self.face = face
    }

    var body: some View {
        if size.isAccessibilitySize {
            let longest = face.longest(words)
            ViewThatFits(in: .horizontal) {
                ForEach(DynamicTypeSize.allCases.filter { $0 <= size && $0 >= .xxxLarge }.reversed(), id: \.self) { s in
                    AsWideAsAWord {
                        Text(words).font(face.font)
                        Text(longest).font(face.font).hidden().accessibilityHidden(true)
                    }
                    .dynamicTypeSize(s)
                }
            }
        } else {
            Text(words).font(face.font)
        }
    }
}

/// Words, and behind them the longest of them by itself, which isn't drawn: asked how wide they'd like to be, the words say as wide as that.
private struct AsWideAsAWord: Layout {
    private func asked(_ proposal: ProposedViewSize, _ subviews: Subviews) -> CGFloat { proposal.width ?? subviews[1].sizeThatFits(.unspecified).width }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let size = subviews[0].sizeThatFits(ProposedViewSize(width: asked(proposal, subviews), height: nil))
        return proposal.width == nil ? CGSize(width: max(size.width, asked(proposal, subviews)), height: size.height) : size
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        subviews[0].place(at: bounds.origin, proposal: ProposedViewSize(width: max(bounds.width, proposal.width ?? 0), height: nil))
        subviews[1].place(at: bounds.origin, proposal: .unspecified)
    }
}

/// What's left over in a row of more than two things (`Beside`): between them, and nothing once they're one under the other.
struct Apart: View {
    @Environment(\.bigWords) private var under

    var body: some View {
        if !under { Spacer(minLength: 0) }
    }
}

/// The arrow at the end of a row that opens something. Once what's in the row goes one under the other it would be on a line by itself, so it isn't drawn.
struct RowArrow: View {
    @Environment(\.bigWords) private var under
    var size: CGFloat = 16

    var body: some View {
        if !under {
            Spacer(minLength: 0)
            Glyph(ico: .chevron, size: size).foregroundStyle(Palette.muted)
        }
    }
}

/// Two things, one at each end of a line; or one under the other for somebody whose words are too big for that.
struct Ends<First: View, Second: View>: View {
    @Environment(\.bigWords) private var under
    private let align: VerticalAlignment
    private let gap: CGFloat
    private let below: CGFloat
    private let first: First
    private let second: Second

    init(_ align: VerticalAlignment = .center, gap: CGFloat = 12, under below: CGFloat = 4, @ViewBuilder first: () -> First, @ViewBuilder second: () -> Second) {
        self.align = align
        self.gap = gap
        self.below = below
        self.first = first()
        self.second = second()
    }

    var body: some View {
        Beside(align, gap: 0, under: below) {
            first
            if !under { Spacer(minLength: gap) }
            second.multilineTextAlignment(under ? .leading : .trailing)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// Behind a button or a tag: a capsule, until its words are on more than a line. Then its corners stay as round as they were, clear of the words.
struct PillShape: InsettableShape {
    var corner: CGFloat = 30
    var inset: CGFloat = 0

    func path(in rect: CGRect) -> Path {
        let box = rect.insetBy(dx: inset, dy: inset)
        return box.height <= corner * 2.2 ? Capsule().path(in: box) : RoundedRectangle(cornerRadius: corner - inset, style: .continuous).path(in: box)
    }

    func inset(by amount: CGFloat) -> PillShape { PillShape(corner: corner, inset: inset + amount) }
}

extension View {
    /// On this many lines at most, or on as many as they need for somebody whose words are big.
    func lines(_ most: Int) -> some View { modifier(Lines(most: most)) }

    /// This wide beside something else, and as wide as there is once it's under it (`Beside`, `Ends`).
    func wide(_ width: CGFloat, alignment: Alignment = .leading) -> some View { modifier(Wide(width: width, alignment: alignment)) }

    /// Words in something that can't grow (the number in a dot, a camera's own buttons): as big as there's room for.
    func noBigger(_ most: DynamicTypeSize = .xxLarge) -> some View { dynamicTypeSize(...most) }

    /// A square this big, that grows with their words as our icons do (`Glyph`).
    func square(_ side: CGFloat) -> some View { modifier(Square(side: side, level: false)) }

    /// The box or the ring beside words on more than one line: as `square`, and level with the first line of them however big they are.
    func mark(_ side: CGFloat) -> some View { modifier(Square(side: side, level: true)) }
}

/// The ring of one picked out of several (`square`, or `mark` beside more than a line).
struct ChoiceRing: View {
    @Environment(\.dynamicTypeSize) private var size
    let on: Bool

    var body: some View { Circle().strokeBorder(on ? Palette.blue : Palette.muted, lineWidth: (on ? 7 : 2) * size.drawn) }
}

private struct Square: ViewModifier {
    @Environment(\.dynamicTypeSize) private var size
    let side: CGFloat
    let level: Bool

    func body(content: Content) -> some View {
        let now = side * size.drawn
        // (a line of `Txt.body` is about 20 points tall, and grows more than what's drawn beside it)
        content.frame(width: now, height: now).padding(.top, level ? max(0, (20 * size.times - now) / 2) : 0)
    }
}

private struct Lines: ViewModifier {
    @Environment(\.dynamicTypeSize) private var size
    let most: Int

    func body(content: Content) -> some View { content.lineLimit(size >= .xxLarge ? nil : most) }
}

private struct Wide: ViewModifier {
    @Environment(\.bigWords) private var under
    let width: CGFloat
    let alignment: Alignment

    func body(content: Content) -> some View { content.frame(minWidth: under ? nil : width, maxWidth: under ? .infinity : width, alignment: alignment) }
}

extension String {
    /// Its parts free to go onto another line, where they're held together by spaces that don't break and somebody's words are too big for that.
    func loose(_ big: Bool) -> String { big ? replacingOccurrences(of: "\u{a0}", with: " ") : self }
}

extension View {
    /// A link across the middle of a page that's set down its middle: its words line up there too.
    func inTheMiddle() -> some View { frame(maxWidth: .infinity).environment(\.lineUp, .center) }
}
