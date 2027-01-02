import SwiftUI
import TyrebiterKit

/// One of the shared line icons (template images, tinted by the foreground colour; a watched heart keeps its colours).
struct Glyph: View {
    @Environment(\.dynamicTypeSize) private var words
    let ico: Ico
    /// how big it is beside words of the usual size: it grows with them, though never as much (`noBigger` where it has no room to)
    var size: CGFloat = 22

    var body: some View {
        Image(ico.rawValue)
            .resizable()
            .scaledToFit()
            .frame(width: size * words.drawn, height: size * words.drawn)
            .accessibilityHidden(true)
    }
}

extension AppTab {
    var icon: Ico {
        switch self {
        case .discover: .compass
        case .notifications: .bell
        case .watchlists: .heart
        case .account: .user
        }
    }
}

/// The silhouette for a kind of listing, as the website draws it when there's no photo yet.
struct CarArt: View {
    let type: String?

    var body: some View {
        Image(ArtNames.asset(for: type))
            .resizable()
            .scaledToFit()
            .accessibilityHidden(true)
    }
}

/// The logo's ring of six colours (the website's LogoMark).
struct LogoMark: View {
    var size: CGFloat = 26
    private let colours: [Color] = [Palette.tangerine, Palette.sun, Palette.lime, Palette.sky, Palette.grape, Palette.berry]

    var body: some View {
        let unit = size / 26
        ZStack {
            ForEach(0..<6, id: \.self) { i in
                Circle()
                    .trim(from: CGFloat(i) / 6, to: CGFloat(i) / 6 + 54.26 / 360)
                    .stroke(colours[i], lineWidth: 5 * unit)
                    .frame(width: 20 * unit, height: 20 * unit)
            }
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}

struct Wordmark: View {
    var body: some View {
        HStack(spacing: 8) {
            LogoMark()
            // (a logo: big enough to read, and never broken in two)
            Text("tyrebiter").font(Txt.jakarta("ExtraBold", 22, .title2)).tracking(-0.8).foregroundStyle(Palette.ink).fixedSize().noBigger(.accessibility1)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Tyrebiter")
    }
}

/// A small rounded label on a photo: "Featured", "No reserve", the time left.
struct TagView: View {
    let label: String
    let colour: Color
    /// its words' colour, when it isn't the one that goes on its own (`Palette.on`)
    var ink: Color?

    var body: some View {
        Text(label)
            .font(Txt.jakarta("ExtraBold", 12, .caption))
            .foregroundStyle(ink ?? Palette.on(colour))
            .padding(.horizontal, 10)
            .padding(.vertical, 5)
            .background(colour, in: PillShape(corner: 16))
    }
}

enum ButtonKind { case blue, soft, white, danger, dark }

/// A press shown by fading a little, and on an iPad the system's own highlight under a pointer that's over it. The system's
/// plain style also fades what can't be pressed, until its words can't be read: here that's each button's own look.
struct PressStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View { Pressed(configuration: configuration) }
}

/// Words on the page that do something, in their own colour. Quieter while they can't be pressed, and pressed a little way round them too.
struct LinkStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View { Pressed(configuration: configuration, off: 0.45, past: 8) }
}

/// A pill on a viewer's black ("Close", "Spin it"): white, or clear with white words. Pressed anywhere on it, not only on its words.
struct ViewerPill: ButtonStyle {
    var white = false
    var font = Txt.strong

    func makeBody(configuration: Configuration) -> some View {
        configuration.label.font(font).foregroundStyle(white ? Palette.brightInk : Color.white)
            .padding(.horizontal, 16).frame(minHeight: 44)
            .background(Color.white.opacity(white ? 1 : 0.14), in: Capsule())
            .contentShape(Capsule())
            .opacity(configuration.isPressed ? 0.7 : 1).hoverEffect()
    }
}

private struct Pressed: View {
    @Environment(\.lineUp) private var lineUp
    @Environment(\.isEnabled) private var enabled
    let configuration: ButtonStyleConfiguration
    var off = 1.0
    var past: CGFloat = 0

    // (the system sets a button's words down its middle, which leaves a link's second line away from its first; and only what's drawn of one can be pressed:
    // a small cross in the middle of its 44 points was pressed on the cross itself or not at all)
    var body: some View {
        configuration.label.multilineTextAlignment(lineUp).padding(past).contentShape(Rectangle()).padding(-past)
            .opacity(configuration.isPressed ? 0.7 : enabled ? 1 : off).hoverEffect()
    }
}

/// A button. One that can't be pressed yet is grey with quiet words, as the website's, so it can still be read.
struct PillButton: View {
    let title: String
    var kind: ButtonKind = .blue
    var icon: Ico?
    var wide = false
    var height: CGFloat = 52
    let action: () -> Void
    @Environment(\.isEnabled) private var enabled

    /// what's behind its words; none for the soft grey, which is white on a grey box
    private var bg: Color? {
        switch kind {
        case .blue: Palette.blueFill
        case .soft: nil
        case .white: Palette.card
        case .danger: Palette.badFill
        case .dark: Palette.ink
        }
    }

    private var fg: Color {
        switch kind {
        case .blue, .danger: .white
        case .soft, .white: Palette.ink
        case .dark: Palette.onInk
        }
    }

    var body: some View {
        Button(action: action) {
            HStack(spacing: 6) {
                if let icon { Glyph(ico: icon, size: 18) }
                // on as many lines as it needs: what a button does is never cut short
                WholeWords(title, .strong).multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
            }
            .foregroundStyle(enabled ? fg : Palette.muted)
            .padding(.horizontal, 20)
            .padding(.vertical, 8)
            .frame(maxWidth: wide ? .infinity : nil, minHeight: height)
            .soft(enabled ? bg : Palette.panel2, in: PillShape())
            .contentShape(PillShape())
        }
        .buttonStyle(PressStyle())
    }
}

/// The time left, ticking every second: "6d 01h 13m".
struct Countdown: View {
    @Environment(AppModel.self) private var app
    let endsAt: String?
    var prefix = ""

    var body: some View {
        EachSecond { now in
            Text(prefix + Words.countdown(endsAt, now: now))
                .monospacedDigit()
        }
    }
}

/// Drawn again as each second begins by our clock, with what time it is then: a countdown ends as its auction does.
struct EachSecond<Content: View>: View {
    @Environment(AppModel.self) private var app
    @ViewBuilder let content: (Date) -> Content

    var body: some View {
        let clock = app.now
        TimelineView(.periodic(from: app.api.clock.second, by: 1)) { _ in content(clock()) }
    }
}

/// A price that's just moved is lit up for a moment (never for who's asked for less motion).
private struct LitUp: ViewModifier {
    @Environment(\.accessibilityReduceMotion) private var still
    let moves: Int

    func body(content: Content) -> some View {
        if still {
            content
        } else {
            content.phaseAnimator([0.0, 0.45], trigger: moves) { price, light in
                price.background { RoundedRectangle(cornerRadius: 10, style: .continuous).fill(Palette.sun).opacity(light).padding(.horizontal, -8) }
            } animation: { light in light > 0 ? .easeOut(duration: 0.12) : .easeOut(duration: 1.4) }
        }
    }
}

struct LoadingView: View {
    var body: some View {
        ProgressView()
            .tint(Palette.blue)
            .frame(maxWidth: .infinity)
            .padding(48)
    }
}

/// An empty or failed state: what happened, and what to do next.
struct EmptyBox<Actions: View>: View {
    let title: String
    let sub: String
    @ViewBuilder var actions: () -> Actions

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            WholeWords(title, .h).foregroundStyle(Palette.ink)
            if !sub.isEmpty { Text(sub).font(Txt.muted).foregroundStyle(Palette.muted) }
            actions()
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(24)
        .filled(Palette.panel, radius: Metrics.card)
    }
}

extension EmptyBox where Actions == EmptyView {
    init(title: String, sub: String) {
        self.init(title: title, sub: sub) { EmptyView() }
    }
}

struct CantReach: View {
    @Environment(AppModel.self) private var app
    let retry: () -> Void

    var body: some View {
        EmptyBox(title: "Can't reach Tyrebiter.", sub: "Check your connection, then try again.") {
            PillButton(title: "Try again", action: retry)
        }
        // and by itself, once it can be
        .onChange(of: app.backs) { retry() }
    }
}

/// A section heading with its "See all ›" link.
struct SectionHead: View {
    let title: String
    var more: String?
    var to: Route?

    @Environment(\.bigWords) private var under

    var body: some View {
        // a long link goes under its heading, rather than onto two lines beside it
        if under {
            stacked
        } else {
            ViewThatFits(in: .horizontal) {
                HStack(alignment: .lastTextBaseline) {
                    heading
                    Spacer(minLength: 12)
                    link
                }
                stacked
            }
        }
    }

    private var stacked: some View {
        VStack(alignment: .leading, spacing: 4) {
            heading
            link
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var heading: some View {
        WholeWords(title, .d3).tracking(-1).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
    }

    @ViewBuilder
    private var link: some View {
        if let more, let to {
            NavigationLink(value: to) { Text(more).font(Txt.strong).foregroundStyle(Palette.blue) }.buttonStyle(LinkStyle())
        }
    }
}

/// Back in the app after being away (not a glance at Notification Centre): what's on screen is asked again.
private struct OnReturn: ViewModifier {
    @Environment(\.scenePhase) private var phase
    @State private var away = false
    let action: @MainActor () async -> Void

    func body(content: Content) -> some View {
        content.onChange(of: phase) { _, now in
            if now == .background { away = true }
            if now == .active, away {
                away = false
                Task { await action() }
            }
        }
    }
}

/// Loaded again when it's pulled down, or from the keyboard (Command and R) while it's the screen that's showing.
private struct Refreshing: ViewModifier {
    @Environment(Navigator.self) private var nav
    @State private var showing = false
    let action: @MainActor () async -> Void

    func body(content: Content) -> some View {
        content
            .refreshable { await action() }
            .onAppear { showing = true }
            .onDisappear { showing = false }
            .onChange(of: nav.refreshes) { _, _ in if showing { Task { await action() } } }
    }
}

extension View {
    func onReturn(_ action: @escaping @MainActor () async -> Void) -> some View { modifier(OnReturn(action: action)) }
    func refreshing(_ action: @escaping @MainActor () async -> Void) -> some View { modifier(Refreshing(action: action)) }
    /// Lit up for a moment each time `moves` goes up.
    func litUp(_ moves: Int) -> some View { modifier(LitUp(moves: moves)) }
}
