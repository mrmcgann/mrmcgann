import SwiftUI
import TyrebiterKit

/// One of the shared line icons (template images, tinted by the foreground colour; a watched heart keeps its colours).
struct Glyph: View {
    let ico: Ico
    var size: CGFloat = 22

    var body: some View {
        Image(ico.rawValue)
            .resizable()
            .scaledToFit()
            .frame(width: size, height: size)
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
            Text("tyrebiter").font(Txt.jakarta("ExtraBold", 22, .title2)).tracking(-0.8).foregroundStyle(Palette.ink)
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
            .background(colour, in: Capsule())
    }
}

enum ButtonKind { case blue, soft, white, danger, dark }

struct PillButton: View {
    let title: String
    var kind: ButtonKind = .blue
    var icon: Ico?
    var wide = false
    var height: CGFloat = 52
    let action: () -> Void

    private var bg: Color {
        switch kind {
        case .blue: Palette.blueFill
        case .soft: Palette.panel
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
                Text(title).font(Txt.strong).lineLimit(1)
            }
            .foregroundStyle(fg)
            .padding(.horizontal, 20)
            .frame(maxWidth: wide ? .infinity : nil, minHeight: height)
            .background(bg, in: Capsule())
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
    }
}

/// The time left, ticking every second: "6d 01h 13m".
struct Countdown: View {
    @Environment(AppModel.self) private var app
    let endsAt: String?
    var prefix = ""

    var body: some View {
        let clock = app.now
        TimelineView(.periodic(from: .now, by: 1)) { _ in
            Text(prefix + Words.countdown(endsAt, now: clock()))
                .monospacedDigit()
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
            Text(title).font(Txt.h).foregroundStyle(Palette.ink)
            if !sub.isEmpty { Text(sub).font(Txt.muted).foregroundStyle(Palette.muted) }
            actions()
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(24)
        .background(Palette.panel, in: RoundedRectangle(cornerRadius: Metrics.card, style: .continuous))
    }
}

extension EmptyBox where Actions == EmptyView {
    init(title: String, sub: String) {
        self.init(title: title, sub: sub) { EmptyView() }
    }
}

struct CantReach: View {
    let retry: () -> Void

    var body: some View {
        EmptyBox(title: "Can't reach Tyrebiter.", sub: "Check your connection, then try again.") {
            PillButton(title: "Try again", action: retry)
        }
    }
}

/// A section heading with its "See all ›" link.
struct SectionHead: View {
    let title: String
    var more: String?
    var to: Route?

    var body: some View {
        HStack(alignment: .lastTextBaseline) {
            Text(title).font(Txt.d3).tracking(-1).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
            Spacer()
            if let more, let to {
                NavigationLink(value: to) { Text(more).font(Txt.strong).foregroundStyle(Palette.blue) }
            }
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

extension View {
    func onReturn(_ action: @escaping @MainActor () async -> Void) -> some View { modifier(OnReturn(action: action)) }
}
