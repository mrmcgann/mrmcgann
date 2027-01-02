import SwiftUI
import TyrebiterKit

/// The room the app has, by its own window, never the device: an iPhone either way up, a folding one opened out, an iPad, or
/// a window on an iPad dragged to any shape. `pane` is how wide a screen has it, once what's beside it (the side menu, My
/// Tyrebiter's) has had its share, so a screen goes by what it really gets. The widths are Generated/Layouts.swift's, the
/// Android app's too.
struct AppWindow: Equatable, Sendable {
    let width: CGFloat
    let height: CGFloat
    let pane: CGFloat
    /// How many times the usual somebody's words are (`DynamicTypeSize.times`): big ones need the room two columns would share.
    let words: CGFloat

    init(width: CGFloat = 390, height: CGFloat = 844, beside: CGFloat = 0, words: CGFloat = 1) {
        self.width = width
        self.height = height
        self.words = words
        pane = max(0, width - AppWindow.menu(width, height) - beside)
    }

    /// The page's room, as their words fill it. (iOS's sizes up to its biggest ordinary one change nothing.)
    private var room: CGFloat { pane / max(1, words / DynamicTypeSize.xxxLarge.times) }

    /// The tabs go down the side.
    var side: Bool { width >= Layouts.side }
    /// And have their names beside them.
    var named: Bool { AppWindow.named(width, height) }
    /// A screen has room for two columns.
    var two: Bool { room >= Layouts.two }
    /// A listing's photos and its price go side by side: with room for two columns, or in a window that's wider than it's
    /// tall, where a photo right across would be all there was to see (a phone on its side, a folding one opened out).
    var paired: Bool { two || (room >= Layouts.side && width > height) }
    /// Too low for the logo over the side menu's tabs: a phone on its side.
    var low: Bool { height < Layouts.low }
    /// How wide the side menu is, if there is one.
    var menu: CGFloat { AppWindow.menu(width, height) }

    /// With My Tyrebiter's menu beside its pages.
    var withMenu: AppWindow { AppWindow(width: width, height: height, beside: Layouts.account, words: words) }

    /// How wide a card is in a row that goes on past the edge: wider for big words, with the next one still looking in from the side.
    func card(_ usual: CGFloat) -> CGFloat { max(usual, min(usual * min(max(words, 1), 1.8), pane - Metrics.gutter * 2 - 40)) }

    /// The page's margin each side beyond a phone's own (`Metrics.gutter`, which every screen has already): a little more in
    /// a wide window, then whatever's left over once its words and boxes are as wide as they should be.
    func margin(_ spread: Spread) -> CGFloat {
        max(side ? Layouts.gutterWide : Layouts.gutter, (pane - spread.rawValue) / 2) - Metrics.gutter
    }

    private static func named(_ width: CGFloat, _ height: CGFloat) -> Bool { width >= Layouts.named && height >= Layouts.namedTall }
    private static func menu(_ width: CGFloat, _ height: CGFloat) -> CGFloat {
        width < Layouts.side ? 0 : named(width, height) ? Layouts.menuNamed : Layouts.menu
    }
}

extension EnvironmentValues {
    /// The window's room, as the screen gets it.
    @Entry var appWindow = AppWindow()
    /// Whether My Tyrebiter's menu is beside the page: then its first screen is the overview alone.
    @Entry var menuBeside = false
}

/// The tabs down the side of a wide window: icons over their names, or beside them in a big one, then starting a listing. The
/// tab you're on, tapped again, goes back to its start, as it does along the bottom of a phone.
struct SideMenu: View {
    @Environment(AppModel.self) private var app
    @Environment(Navigator.self) private var nav
    @Environment(MemberSession.self) private var member
    let window: AppWindow

    var body: some View {
        let named = window.named
        ScrollView(showsIndicators: false) {
            VStack(alignment: named ? .leading : .center, spacing: named ? 4 : 8) {
                // the logo, where a window's tall enough for it (a phone on its side isn't)
                if !window.low {
                    Button { nav.tab = .discover } label: {
                        Group { if named { Wordmark() } else { LogoMark(size: 34) } }.padding(.horizontal, 12).padding(.vertical, 10)
                    }
                    .buttonStyle(PressStyle())
                    .accessibilityLabel("Tyrebiter")
                    .modifier(ClearOfWindowControls())
                    .padding(.bottom, 8)
                }
                ForEach(AppTab.allCases, id: \.self) { item($0) }
                start.padding(.top, 8)
            }
            .frame(maxWidth: .infinity, alignment: named ? .leading : .center)
            .padding(.horizontal, named ? 16 : 6)
            .padding(.vertical, 14)
        }
        .scrollBounceBehavior(.basedOnSize)
        .frame(width: window.menu)
        .background { Palette.bg.ignoresSafeArea() }
        .overlay(alignment: .trailing) { Palette.line.frame(width: 1).ignoresSafeArea(edges: .vertical) }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Tabs")
    }

    @ViewBuilder
    private func item(_ tab: AppTab) -> some View {
        let on = nav.tab == tab
        let unread = tab == .notifications ? member.unread : 0
        Button { nav.select(tab) } label: {
            if window.named {
                HStack(spacing: 14) {
                    icon(tab, unread)
                    Text(tab.title).font(Txt.strong).lineLimit(1)
                    Spacer(minLength: 0)
                }
                .padding(.horizontal, 16)
                .frame(minHeight: 48)
                .background(on ? Palette.panel : .clear, in: Capsule())
                .contentShape(Capsule())
            } else {
                VStack(spacing: 4) {
                    icon(tab, unread)
                        .frame(width: 56, height: 32)
                        .background(on ? Palette.panel2 : .clear, in: Capsule())
                    Text(tab.title).font(Txt.jakarta(on ? "Bold" : "SemiBold", 11, .caption2)).lineLimit(1).minimumScaleFactor(0.8)
                }
                .padding(.vertical, 6)
                .frame(maxWidth: .infinity)
                .contentShape(Rectangle())
            }
        }
        .buttonStyle(PressStyle())
        .foregroundStyle(on ? Palette.ink : Palette.muted)
        .accessibilityLabel(unread > 0 ? "\(tab.title), \(unread) new" : tab.title)
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    private func icon(_ tab: AppTab, _ unread: Int) -> some View {
        Glyph(ico: tab.icon).noBigger().overlay(alignment: .topTrailing) {
            if unread > 0 {
                Text(Words.count(unread)).font(Txt.jakarta("Bold", 11, .caption2)).foregroundStyle(Palette.brightInk)
                    .padding(.horizontal, 5).frame(minWidth: 18, minHeight: 18)
                    .background(Palette.berry, in: Capsule())
                    .fixedSize()
                    .offset(x: 9, y: -7)
            }
        }
    }

    @ViewBuilder
    private var start: some View {
        let title = app.words.header["list"] ?? ""
        if window.named {
            PillButton(title: title, icon: .plus, wide: true) { nav.go(.listItem(id: nil)) }
        } else {
            Button { nav.go(.listItem(id: nil)) } label: {
                Glyph(ico: .plus).foregroundStyle(.white).frame(width: 52, height: 52).background(Palette.blueFill, in: Circle())
            }
            .buttonStyle(PressStyle())
            .accessibilityLabel(title)
        }
    }
}

/// Down out of the way of a window's own close, minimise and full-screen buttons, which iPadOS 26 puts in its top corner.
private struct ClearOfWindowControls: ViewModifier {
    func body(content: Content) -> some View {
        if #available(iOS 26.0, *) { content.containerCornerOffset(.top) } else { content }
    }
}

/// Boxes in as many columns as fit, each as wide as the next (a phone's one column, an iPad's two or more), line by line and
/// each its own height. `even`: offered the height of the tallest on its line, for boxes with an edge (they fill it with
/// `maxHeight: .infinity`); `packed`: each under the shortest column so far, for boxes nobody reads in order; `most`: never
/// more than that many across.
struct CardGrid<Content: View>: View {
    @Environment(\.dynamicTypeSize) private var size
    private let least: CGFloat
    private let gap: CGFloat
    private let rows: CGFloat?
    private let even: Bool
    private let packed: Bool
    private let most: Int
    private let content: Content

    init(min least: CGFloat = Layouts.card, gap: CGFloat = 18, rows: CGFloat? = nil, even: Bool = false, packed: Bool = false, most: Int = .max, @ViewBuilder content: () -> Content) {
        self.least = least
        self.gap = gap
        self.rows = rows
        self.even = even
        self.packed = packed
        self.most = most
        self.content = content()
    }

    // (somebody whose words are big has fewer across, each with room for them)
    var body: some View { GridBoxes(min: least * size.reach, gap: gap, rows: rows, even: even, packed: packed, most: most) { content } }
}

private struct GridBoxes: Layout {
    var min: CGFloat = Layouts.card
    var gap: CGFloat = 18
    var rows: CGFloat?
    var even = false
    var packed = false
    var most = Int.max

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.replacingUnspecifiedDimensions().width
        return CGSize(width: width, height: frames(width, subviews).map(\.frame.maxY).max() ?? 0)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        for (box, put) in zip(subviews, frames(bounds.width, subviews)) {
            box.place(at: CGPoint(x: bounds.minX + put.frame.minX, y: bounds.minY + put.frame.minY), proposal: ProposedViewSize(width: put.frame.width, height: put.told))
        }
    }

    /// Where a box goes, and how tall it's told to be: only when that's taller than it would be anyway. Told its own height, a
    /// stack shares it out and can cut a line of words short; told nothing, it's as it was measured.
    private struct Put {
        let frame: CGRect
        var told: CGFloat?
    }

    private func frames(_ width: CGFloat, _ boxes: Subviews) -> [Put] {
        // packed, one box or two take the whole line: nothing comes after them to line up with
        let fit = Swift.min(most, AppWindow.across(width, min: min, gap: gap))
        let n = packed ? Swift.max(1, Swift.min(fit, boxes.count)) : fit
        let wide = (width - gap * CGFloat(n - 1)) / CGFloat(n)
        let tall = boxes.map { $0.sizeThatFits(ProposedViewSize(width: wide, height: nil)).height }
        let under = rows ?? gap
        var out: [Put] = []
        if packed && n > 1 {
            var foot = [CGFloat](repeating: 0, count: n)
            for h in tall {
                let at = foot.indices.min { foot[$0] < foot[$1] } ?? 0
                out.append(Put(frame: CGRect(x: CGFloat(at) * (wide + gap), y: foot[at], width: wide, height: h)))
                foot[at] += h + under
            }
            return out
        }
        var y: CGFloat = 0
        for start in stride(from: 0, to: tall.count, by: n) {
            let line = tall[start..<Swift.min(start + n, tall.count)]
            let most = line.max() ?? 0
            for (i, h) in line.enumerated() {
                out.append(Put(frame: CGRect(x: CGFloat(i) * (wide + gap), y: y, width: wide, height: even ? most : h), told: even && h < most ? most : nil))
            }
            y += most + under
        }
        return out
    }
}

extension AppWindow {
    /// How many of `min` or wider go side by side across `width`.
    static func across(_ width: CGFloat, min: CGFloat = Layouts.card, gap: CGFloat = 18) -> Int { max(1, Int((width + gap) / (min + gap))) }
}

/// A page of a first part, a side (what it costs and what to do about it) and the rest: one above the other on a phone, or
/// with room for two columns the side down the right, where `staysInSight` keeps it as the page goes by. They're the same
/// three views either way (a message half written stays written when the iPad's turned).
struct TwoColumns: Layout {
    let paired: Bool
    /// how wide the side is, or its share of the page
    private let side: CGFloat
    private let share: CGFloat?
    var spacing: CGFloat = 20

    init(_ window: AppWindow, spacing: CGFloat = 20) {
        paired = window.paired
        // as wide as it needs, and never more than about half of a narrow page
        side = min(Layouts.price, window.pane * 0.46 - Layouts.gutterWide)
        share = nil
        self.spacing = spacing
    }

    /// The side's something to look at (a spin): down the left and the wider of the two, with what's said and done about it
    /// beside it.
    init(looking window: AppWindow, spacing: CGFloat = 20) {
        paired = window.paired
        side = 0
        share = 0.56
        self.spacing = spacing
    }

    /// How wide the side is, and the column beside it.
    private func columns(_ width: CGFloat) -> (side: CGFloat, beside: CGFloat) {
        let side = share.map { (width - Layouts.between) * $0 } ?? side
        return (side, width - side - Layouts.between)
    }

    private func widths(_ width: CGFloat) -> [CGFloat] {
        let two = columns(width)
        return paired ? [two.beside, two.side, two.beside] : [width, width, width]
    }

    private func heights(_ width: CGFloat, _ parts: Subviews) -> [CGFloat] {
        zip(parts, widths(width)).map { part, w in part.sizeThatFits(ProposedViewSize(width: w, height: nil)).height }
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.replacingUnspecifiedDimensions().width
        let h = heights(width, subviews)
        guard h.count == 3 else { return CGSize(width: width, height: h.reduce(0, +)) }
        return CGSize(width: width, height: paired ? max(h[0] + spacing + h[2], h[1]) : h[0] + h[1] + h[2] + spacing * 2)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let w = widths(bounds.width), h = heights(bounds.width, subviews)
        guard h.count == 3 else { return }
        let under = bounds.minY + h[0] + spacing
        // the side's on the right, or on the left when it's something to look at
        let two = columns(bounds.width)
        let main = share == nil ? bounds.minX : bounds.maxX - two.beside
        let aside = share == nil ? bounds.maxX - two.side : bounds.minX
        let at = paired
            ? [CGPoint(x: main, y: bounds.minY), CGPoint(x: aside, y: bounds.minY), CGPoint(x: main, y: under)]
            : [CGPoint(x: bounds.minX, y: bounds.minY), CGPoint(x: bounds.minX, y: under), CGPoint(x: bounds.minX, y: under + h[1] + spacing)]
        // each as it was measured: told its own height, a stack shares it out and can cut a line of words short
        for i in 0..<3 { subviews[i].place(at: at[i], proposal: ProposedViewSize(width: w[i], height: nil)) }
    }

    /// What `staysInSight` measures by: the scroll view (as much of it as isn't under the title bar), and the page in it.
    static let screen = "two-columns-screen"
    static let page = "two-columns-page"
}

extension View {
    /// Kept in sight as a longer column beside it goes by: at the top of the screen, or one that's taller than the screen
    /// from when its own end has come up. Only while there are two columns (`on`).
    func staysInSight(_ on: Bool) -> some View {
        visualEffect { view, geo in view.offset(y: on ? keptInSight(geo) : 0) }
    }
}

/// How far down its column something's moved to stay in sight, in its own measure: the screen's top and the column's end.
private func keptInSight(_ geo: GeometryProxy) -> CGFloat {
    guard let screen = geo.bounds(of: .named(TwoColumns.screen)), let page = geo.bounds(of: .named(TwoColumns.page)) else { return 0 }
    let tall = geo.size.height
    let past = screen.minY + 8 - max(0, tall + 24 - screen.height)
    return max(0, min(past, page.maxY - tall))
}

/// The shape of a photo, as wide as it's given (`ratio` to 1) but no taller than `most`, so it's never all there is to see; or
/// just as tall as it's told (a phone's cards).
struct PhotoBox: Layout {
    var ratio: CGFloat = 4 / 3
    var most: CGFloat = .infinity
    var height: CGFloat?

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.replacingUnspecifiedDimensions().width
        return CGSize(width: width, height: height ?? min(width / ratio, most))
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        for view in subviews { view.place(at: bounds.origin, proposal: ProposedViewSize(bounds.size)) }
    }
}

/// A row that goes on past the edge of the page. On a phone it's swiped; in a wider window it has arrows too, because a mouse
/// can't swipe.
struct Shelf<Item: Identifiable, Card: View>: View {
    @Environment(\.appWindow) private var window
    let items: [Item]
    let gap: CGFloat
    /// how wide each is, for how many an arrow goes past
    let each: CGFloat
    /// how far down the arrows are: over the middle of a card's photo
    let arrows: CGFloat
    /// the page's margin, when the row's straight on the page
    let margin: CGFloat
    /// in a column of its own, it stops at the column's edges; else what doesn't fit goes on to the edge of the page
    let stops: Bool
    let card: (Item) -> Card
    @State private var first: Item.ID?
    @State private var look = Look()

    init(_ items: [Item], gap: CGFloat = 14, each: CGFloat = 220, arrows: CGFloat = 52, margin: CGFloat = Metrics.gutter, stops: Bool = false,
         @ViewBuilder card: @escaping (Item) -> Card) {
        self.items = items
        self.gap = gap
        self.each = each
        self.arrows = arrows
        self.margin = margin
        self.stops = stops
        self.card = card
    }

    /// What there's more of, each way, and how many are in sight.
    private struct Look: Equatable {
        var back = false
        var more = false
        var shown = 1
    }

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(alignment: .top, spacing: gap) {
                ForEach(items) { card($0) }
            }
            .scrollTargetLayout()
            // side by side, as tall as each other where they've an edge to line up
            .fixedSize(horizontal: false, vertical: true)
            .background {
                GeometryReader { geo in
                    Color.clear.onChange(of: seen(geo), initial: true) { _, now in look = now }
                }
            }
        }
        .contentMargins(.horizontal, margin, for: .scrollContent)
        .scrollPosition(id: $first, anchor: .leading)
        .scrollClipDisabled(!stops)
        .overlay(alignment: .topLeading) { if window.side && look.back { ArrowButton("Back", back: true) { turn(-1) }.padding(.leading, 8).padding(.top, arrows) } }
        .overlay(alignment: .topTrailing) { if window.side && look.more { ArrowButton("More", back: false) { turn(1) }.padding(.trailing, 8).padding(.top, arrows) } }
    }

    private func seen(_ geo: GeometryProxy) -> Look {
        guard let port = geo.bounds(of: .scrollView(axis: .horizontal)) else { return Look() }
        return Look(back: port.minX > 1, more: port.maxX < geo.size.width - 1, shown: max(1, Int((port.width + gap) / (each + gap))))
    }

    private func turn(_ way: Int) {
        guard !items.isEmpty else { return }
        let at = items.firstIndex { $0.id == first } ?? 0
        withAnimation { first = items[min(max(at + way * look.shown, 0), items.count - 1)].id }
    }
}

/// An arrow over a row or a photo, for a mouse.
struct ArrowButton: View {
    let label: String
    let back: Bool
    let action: () -> Void

    init(_ label: String, back: Bool, action: @escaping () -> Void) {
        self.label = label
        self.back = back
        self.action = action
    }

    var body: some View {
        Button(action: action) {
            Glyph(ico: back ? .back : .chevron, size: 18)
                .foregroundStyle(Palette.ink)
                .frame(width: 44, height: 44)
                .background(Palette.card, in: Circle())
                .shadow(color: .black.opacity(0.18), radius: 6, y: 2)
                .contentShape(Circle())
        }
        .buttonStyle(PressStyle())
        .accessibilityLabel(label)
    }
}
