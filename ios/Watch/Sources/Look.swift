import SwiftUI
import TyrebiterKit

// The watch app's look (register section 128): our own colours at night on the black every watch app has behind it
// (Generated/Looks.swift, from src/lib/appLooks.ts), our letters, and the few parts every screen's made of. Its buttons, lists
// and switches are the watch's own in our blue, so they look and work the way its wearer expects.

extension Color {
    init(hex: UInt32) {
        self.init(red: Double((hex >> 16) & 0xFF) / 255, green: Double((hex >> 8) & 0xFF) / 255, blue: Double(hex & 0xFF) / 255)
    }
}

extension Palette {
    /// A listing's backdrop by its key (sun when unknown), as the app's Theme.swift has it.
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
}

/// The text styles, in Plus Jakarta Sans, growing with the wearer's text size.
enum Txt {
    static func jakarta(_ weight: String, _ size: CGFloat, _ style: Font.TextStyle) -> Font {
        .custom("PlusJakartaSans-\(weight)", size: size, relativeTo: style)
    }

    static var big: Font { jakarta("ExtraBold", 32, .largeTitle) }
    static var price: Font { jakarta("ExtraBold", 19, .title3) }
    static var title: Font { jakarta("ExtraBold", 17, .headline) }
    static var strong: Font { jakarta("Bold", 15, .body) }
    static var body: Font { jakarta("Medium", 15, .body) }
    static var small: Font { jakarta("Medium", 13, .footnote) }
    static var label: Font { jakarta("Bold", 13, .footnote) }
}

/// What a screen's made of, one under another and scrolled: in line with the watch's own title, and as wide as its own buttons
/// go, so the two edges are the same all the way down.
struct Column<Content: View>: View {
    var spacing: CGFloat = 10
    @ViewBuilder let content: Content

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: spacing) { content }
                .frame(maxWidth: .infinity, alignment: .leading)
                .scenePadding(.horizontal)
        }
    }
}

/// A button across the screen: the watch's own, in our blue, or quiet.
struct WideButton: View {
    enum Kind { case blue, quiet, danger }
    let title: String
    var kind: Kind = .blue
    let action: () -> Void

    var body: some View {
        let label = Text(title).font(Txt.strong).multilineTextAlignment(.center).frame(maxWidth: .infinity)
        Group {
            switch kind {
            case .blue: Button(action: action) { label }.buttonStyle(.borderedProminent).tint(Palette.blueFill)
            case .quiet: Button(action: action) { label }.buttonStyle(.bordered)
            case .danger: Button(action: action) { label }.buttonStyle(.borderedProminent).tint(Palette.badFill)
            }
        }
        // the watch's own is only ever so wide: in the middle, where there's more room than that
        .frame(maxWidth: .infinity)
    }
}

/// A small rounded label: "Outbid", "Winning".
struct Tag: View {
    let label: String
    let colour: Color
    var ink: Color = Palette.brightInk

    var body: some View {
        Text(label).font(Txt.jakarta("ExtraBold", 12, .caption)).foregroundStyle(ink)
            .padding(.horizontal, 8).padding(.vertical, 3)
            .background(colour, in: Capsule())
    }
}

/// A few words in a box: done, a problem, or something to know first.
struct Told: View {
    enum Kind { case done, problem, note }
    let text: String
    var kind: Kind = .problem

    var body: some View {
        Text(text).font(Txt.small)
            .foregroundStyle(kind == .done ? Palette.okInk : kind == .problem ? Palette.badInk : Palette.ink)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(10)
            .background(kind == .done ? Palette.okBg : kind == .problem ? Palette.badBg : Palette.sunSoft, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
    }
}

/// A screen with one thing to say, and maybe a button to try it again.
struct Blank: View {
    @Environment(WristModel.self) private var wrist
    let title: String
    var line: String?
    var again: (() async -> Void)?

    var body: some View {
        Column {
            VStack(spacing: 10) {
                Text(title).font(Txt.title).foregroundStyle(Palette.ink)
                if let line, !line.isEmpty { Text(line).font(Txt.small).foregroundStyle(Palette.muted) }
                if let again { WideButton(title: wrist.w["again"], kind: .quiet) { Task { await again() } }.padding(.top, 4) }
            }
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity)
        }
    }
}

/// Something's on its way.
struct Waiting: View {
    @Environment(WristModel.self) private var wrist

    var body: some View {
        ProgressView().accessibilityLabel(wrist.w["loading"]).frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

/// How long is left, ticking: "3h 09m 41s".
struct Left: View {
    @Environment(WristModel.self) private var wrist
    let ends: Date?

    var body: some View {
        let clock = wrist.now
        // (as each second begins by our clock)
        TimelineView(.periodic(from: wrist.api.clock.second, by: 1)) { _ in
            Text(ends.map { Words.countdown(seconds: Words.secondsLeft($0, now: clock())) } ?? "").monospacedDigit()
        }
    }
}

/// A listing's photo at the size it's drawn, or its silhouette on its own colour until it has one.
struct Cover: View {
    @Environment(WristModel.self) private var wrist
    @Environment(\.displayScale) private var scale
    let lot: CardLot

    var body: some View {
        GeometryReader { space in
            AsyncImage(url: address(space.size)) { phase in
                if let image = phase.image {
                    image.resizable().scaledToFill()
                } else {
                    Image(ArtNames.asset(for: lot.vehicleType ?? wrist.shared.category(lot.category)?.silhouette)).resizable().scaledToFit().padding(10)
                        .frame(width: space.size.width, height: space.size.height)
                        .background(Palette.backdrop(lot.backdrop))
                }
            }
            .frame(width: space.size.width, height: space.size.height)
        }
        .accessibilityHidden(true)
    }

    private func address(_ size: CGSize) -> URL? {
        guard let url = lot.coverUrl, size.width > 0 else { return nil }
        return URL(string: wrist.shared.photos?.sized(url, width: Double(size.width * scale), height: Double(size.height * scale)) ?? url)
    }
}
