import SwiftUI
import TyrebiterKit

/// the reference site's Dealer Services (migration 107): a business's services as tiles, in the reference site's order (the website's
/// DealerServices). A tile with a link opens the business's own page about it in the phone's browser ("View"); one
/// without, on a listing whose email it can fill in, asks about it there ("Ask about finance"), and anywhere else says to
/// ask them. Beside its warranties, what a buyer has without one. The words are the website's (SERVICE_WORDS).
struct DealerServicesView: View {
    @Environment(\.openURL) private var openURL
    @Environment(\.dynamicTypeSize) private var size
    let tiles: [ServiceTile]
    let words: ServiceWords
    /// "Ask about …" fills in the listing's email to the business; nil where there's none to fill in.
    var onAsk: ((ServiceTile) -> Void)?

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 150 * size.reach), spacing: 10, alignment: .top)], alignment: .leading, spacing: 10) {
                ForEach(tiles) { t in tile(t) }
            }
            if tiles.contains(where: { $0.key == "warranties" }) {
                Text(words.warranty).font(Txt.small).foregroundStyle(Palette.muted)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(words.title)
        .accessibilityIdentifier("dealer-services")
    }

    private func tile(_ t: ServiceTile) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            WholeWords(t.name, .strong).foregroundStyle(Palette.ink)
            // a workshop's repairer licence, which some states ask it to show (migration 160)
            if let licence = t.licence { Text(words.licence(licence)).font(Txt.small).foregroundStyle(Palette.muted) }
            if let link = t.link, let url = URL(string: link) {
                Button { openURL(url) } label: { WholeWords(words.view + " ›", .strong).foregroundStyle(Palette.blue) }
                    .buttonStyle(LinkStyle())
                    .accessibilityLabel(t.name + ": " + words.view)
                    .accessibilityIdentifier("service-view-" + t.key)
            } else if let onAsk {
                Button { onAsk(t) } label: { WholeWords(words.ask(t.about) + " ›", .strong).foregroundStyle(Palette.blue) }
                    .buttonStyle(LinkStyle())
                    .accessibilityIdentifier("service-ask-" + t.key)
            } else {
                Text(words.askThem).font(Txt.muted).foregroundStyle(Palette.muted)
            }
        }
        .frame(maxWidth: .infinity, minHeight: 64, alignment: .topLeading)
        .padding(14)
        .filled(Palette.bg, radius: 14)
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(Palette.line, lineWidth: 1))
    }
}
