import SwiftUI
import TyrebiterKit

/// A business's special offer on its listing (migration 163), the reference site's way: what it is, under the price, and what
/// buyers get, its last day and who has to honour it when it's opened. Every word is the API's (specialView()); `ask` starts the
/// email to the business about it, while there's one to send.
struct SpecialOfferBox: View {
    let offer: SpecialOfferView
    var ask: ((String) -> Void)?
    @State private var open = false
    /// asked from its page, which closes first
    private var asked: ((String) -> Void)? {
        guard let ask else { return nil }
        return { text in
            open = false
            ask(text)
        }
    }

    var body: some View {
        Button { open = true } label: {
            VStack(alignment: .leading, spacing: 4) {
                Text(offer.tag).font(Txt.label)
                Text(offer.title).font(Txt.title)
                if let subtitle = offer.subtitle { Text(subtitle).font(Txt.muted) }
                Text(offer.see).font(Txt.strong).padding(.top, 4)
            }
            .foregroundStyle(Palette.ink)
            .multilineTextAlignment(.leading)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(18)
            .filled(Palette.sun, radius: Metrics.soft)
            .contentShape(Rectangle())
        }
        .buttonStyle(PressStyle())
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier("special-offer")
        .sheet(isPresented: $open) {
            OfferSheet(title: offer.tag, close: { open = false }) {
                SpecialOfferPanel(offer: offer, ask: asked)
            }
        }
    }
}

/// What a special offer says once it's opened.
struct SpecialOfferPanel: View {
    let offer: SpecialOfferView
    var ask: ((String) -> Void)?

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text(offer.title).font(Txt.d3).tracking(-1).accessibilityAddTraits(.isHeader)
            if let subtitle = offer.subtitle { Text(subtitle).font(Txt.title) }
            // what's on it is said below too (the business is asked to), so it's a picture and nothing more
            if let picture = offer.picture {
                OfferPicture(url: picture)
            }
            Text(offer.body).font(Txt.body).fixedSize(horizontal: false, vertical: true)
            Text(offer.until).font(Txt.strong)
            Text(offer.foot).font(Txt.muted).foregroundStyle(Palette.muted)
            OutLink(link: offer.link)
            if let said = offer.ask, let ask { PillButton(title: said.label, kind: .dark, wide: true, height: 48) { ask(said.text) } }
        }
        .foregroundStyle(Palette.ink)
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("special-offer-panel")
    }
}

/// A business's finance offer (migration 163), in "Before you buy.": what it comes to a week on this price, its rate and its
/// comparison rate, a line each and none bigger than another, then what they're worked out on with the comparison rate's warning
/// (National Credit Code ss 160 to 164). The rest is a tap away. The API works it all out and says it (financeView()).
struct FinanceOfferPart: View {
    let offer: FinanceOfferView
    var ask: (() -> Void)?
    @State private var open = false
    /// asked from its page, which closes first
    private var asked: (() -> Void)? {
        guard let ask else { return nil }
        return {
            open = false
            ask()
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text(offer.tag).font(Txt.jakarta("SemiBold", 14, .footnote)).foregroundStyle(Palette.muted)
                Text(offer.title).font(Txt.title)
                if let subtitle = offer.subtitle { Text(subtitle).font(Txt.muted) }
            }
            VStack(spacing: 0) {
                ForEach(offer.figures) { f in
                    figure(f)
                    if f.id != offer.figures.last?.id { Divider() }
                }
            }
            .padding(.horizontal, 16).padding(.vertical, 4)
            .filled(Palette.card, radius: 18)
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("finance-offer-figures")
            Text(offer.note).font(Txt.small).foregroundStyle(Palette.muted).accessibilityIdentifier("finance-offer-note")
            Button(offer.see) { open = true }.font(Txt.strong).foregroundStyle(Palette.blue).buttonStyle(PressStyle())
            if let words = offer.ask, let ask { PillButton(title: words, kind: .dark, wide: true, height: 46, action: ask) }
        }
        .foregroundStyle(Palette.ink)
        .frame(maxWidth: .infinity, alignment: .leading)
        .sheet(isPresented: $open) {
            OfferSheet(title: offer.about, close: { open = false }) {
                FinanceOfferPanel(offer: offer, ask: asked)
            }
        }
    }

    /// One of the three: its name, then its value, which goes under it where the two don't fit side by side.
    private func figure(_ f: OfferRow) -> some View {
        ViewThatFits(in: .horizontal) {
            HStack(alignment: .firstTextBaseline, spacing: 14) { name(f); Spacer(minLength: 0); value(f) }
            VStack(alignment: .leading, spacing: 2) { name(f); value(f) }.frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.vertical, 11)
        .accessibilityElement(children: .combine)
    }
    private func name(_ f: OfferRow) -> some View { Text(f.label).font(Txt.jakarta("SemiBold", 15, .subheadline)).foregroundStyle(Palette.muted) }
    private func value(_ f: OfferRow) -> some View { Text(f.value).font(Txt.jakarta("ExtraBold", 20, .title3)).tracking(-0.4) }
}

/// "About this finance": every sum in it, the note again, its conditions, who lends it and who doesn't.
struct FinanceOfferPanel: View {
    let offer: FinanceOfferView
    var ask: (() -> Void)?

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("\(offer.tag): \(offer.title)").font(Txt.title).accessibilityAddTraits(.isHeader)
            VStack(spacing: 0) {
                ForEach(offer.rows) { r in
                    HStack(alignment: .firstTextBaseline, spacing: 12) {
                        Text(r.label).font(Txt.muted).foregroundStyle(Palette.muted)
                        Spacer(minLength: 0)
                        Text(r.value).font(Txt.strong).multilineTextAlignment(.trailing)
                    }
                    .padding(.vertical, 9)
                    .accessibilityElement(children: .combine)
                    Divider()
                }
            }
            Text(offer.note).font(Txt.small).foregroundStyle(Palette.muted)
            if let conditions = offer.conditions { Text(conditions).font(Txt.body) }
            ForEach(offer.who, id: \.self) { Text($0).font(Txt.muted) }
            Text(offer.until).font(Txt.strong)
            OutLink(link: offer.link)
            if let words = offer.ask, let ask { PillButton(title: words, kind: .dark, wide: true, height: 48, action: ask) }
        }
        .foregroundStyle(Palette.ink)
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("finance-offer-panel")
    }
}

/// A special offer's picture, as wide as the sheet it's on and whatever shape it is, asked for at that size.
private struct OfferPicture: View {
    @Environment(AppModel.self) private var app
    @Environment(\.displayScale) private var scale
    let url: String

    var body: some View {
        let address = app.shared.photos?.sized(url, pixels: 560 * Double(scale)) ?? url
        AsyncImage(url: URL(string: address)) { image in
            image.resizable().scaledToFit()
        } placeholder: {
            Palette.panel.frame(height: 160)
        }
        .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
        .accessibilityHidden(true)
    }
}

/// A page on the business's own website, in the phone's browser.
private struct OutLink: View {
    @Environment(\.openURL) private var openURL
    let link: OfferLink?

    var body: some View {
        if let link, let url = link.url {
            Button(link.label) { openURL(url) }.font(Txt.strong).foregroundStyle(Palette.blue).buttonStyle(PressStyle())
        }
    }
}

/// The page an offer opens on: its title, what's in it, and a way to close it (the pictures draw it too).
struct OfferSheet<Content: View>: View {
    let title: String
    let close: () -> Void
    @ViewBuilder let content: Content

    var body: some View {
        NavigationStack {
            ScrollView {
                content.padding(20)
            }
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .topBarTrailing) { Button("Close", action: close) } }
        }
        .sheetPage(.tall)
    }
}
