import SwiftUI
import TyrebiterKit

// A car's safety and fuel ratings on its listing (migration 158; register section 112), as the website shows them. Every
// word is the website's (shared.json "words.carRatings"); the lines are put together by the kit's CarRatingsWords.

/// Stars out of five (decoration: the words beside them say how many, and what they're for).
struct StarsView: View {
    @Environment(\.colorScheme) private var scheme
    let stars: Int

    var body: some View {
        HStack(spacing: 3) {
            ForEach(1...5, id: \.self) { i in
                let on = i <= stars
                ZStack {
                    Image(systemName: "star.fill").foregroundStyle(on ? Palette.sun : Palette.panel2)
                    Image(systemName: "star").foregroundStyle(on ? (scheme == .dark ? Palette.sun : Palette.ink) : Palette.muted)
                }
            }
        }
        .font(.system(size: 17))
        .accessibilityHidden(true)
    }
}

/// Its stars, each with what they're for, the model and years they were worked out for and where they come from; then what
/// it uses and what a year of it costs, once there's a figure.
struct CarRatingsView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.openURL) private var openURL
    @Environment(\.dynamicTypeSize) private var size
    let view: RatingsView

    var body: some View {
        if let w = app.words.carRatings {
            VStack(alignment: .leading, spacing: 24) {
                if let s = view.safety { safety(s, w) }
                if let f = view.fuel { fuel(f, w) }
            }
            .frame(maxWidth: Spread.page.rawValue, alignment: .leading)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private func safety(_ s: RatingsView.Safety, _ w: CarRatingsWords) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            if view.fuel != nil { heading(w["safety"]) }
            if let of = s.of { Text(of).font(Txt.strong).foregroundStyle(Palette.ink) }
            if let lead = s.lead { Text(lead).font(Txt.body).foregroundStyle(Palette.ink) }
            ForEach(Array(s.lines.enumerated()), id: \.offset) { i, l in
                let row = size.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4)) : AnyLayout(HStackLayout(alignment: .top, spacing: 12))
                row {
                    StarsView(stars: l.stars)
                    // the one it leads with stands out; two models it could be are the same as each other
                    Text(l.line).font(i == 0 && s.lead == nil ? Txt.strong : Txt.body).foregroundStyle(Palette.ink)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("ratings-stars-\(i)")
            }
            if let pick = s.pick {
                Text(pick).font(Txt.strong).foregroundStyle(Palette.brightInk).padding(.horizontal, 14).padding(.vertical, 10).filled(Palette.mint, radius: Metrics.soft)
            }
            if !s.foot.isEmpty { Text(s.foot).font(Txt.small).foregroundStyle(Palette.muted) }
            VStack(alignment: .leading, spacing: 10) {
                if let url = URL(string: s.href) { Button(s.link) { openURL(url) }.accessibilityIdentifier("ratings-look") }
                NavigationLink(value: Route.help(anchor: w.helpAnchor)) { Text(w["about"]) }
            }
            .font(Txt.strong)
            .foregroundStyle(Palette.blue)
            .buttonStyle(LinkStyle())
        }
    }

    private func fuel(_ f: RatingsView.Fuel, _ w: CarRatingsWords) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            if view.safety != nil { heading(w["fuel"]) }
            ForEach(Array(f.lines.enumerated()), id: \.offset) { i, l in Text(l).font(i == 0 ? Txt.strong : Txt.body).foregroundStyle(Palette.ink) }
            Text(f.foot).font(Txt.small).foregroundStyle(Palette.muted)
        }
        .accessibilityIdentifier("ratings-fuel")
    }

    private func heading(_ text: String) -> some View {
        Text(text).font(Txt.title).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
    }
}
