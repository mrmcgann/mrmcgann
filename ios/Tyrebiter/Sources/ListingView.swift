import SwiftUI
import TyrebiterKit

@MainActor
@Observable
final class ListingModel {
    enum State { case loading, ready(Listing), missing, failed }
    var state: State = .loading

    func load(_ api: TyrebiterAPI, _ id: Int64) async {
        do {
            state = .ready(try await api.lot(id))
        } catch APIError.notFound {
            state = .missing
        } catch {
            if case .ready = state { return }
            state = .failed
        }
    }
}

/// A listing: photos, what it is, the price and when it closes, the details, the seller, and similar listings.
struct ListingView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    let id: Int64
    @State private var model = ListingModel()

    var body: some View {
        Group {
            switch model.state {
            case .loading:
                LoadingView()
            case .missing:
                EmptyBox(title: "This listing isn't here.", sub: "It may have been taken down. Have a look at what's live now.") {
                    PillButton(title: "Go back") { dismiss() }
                }
                .padding(Metrics.gutter)
            case .failed:
                CantReach { Task { await model.load(app.api, id) } }.padding(Metrics.gutter)
            case let .ready(listing):
                ListingBody(listing: listing)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background(Palette.bg)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                ShareLink(item: app.web("/lot/\(id)")) { Glyph(ico: .share) }
                    .accessibilityLabel("Share")
            }
        }
        .refreshable { await model.load(app.api, id) }
        .task(id: id) { await model.load(app.api, id) }
    }
}

struct ListingBody: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    @Environment(Navigator.self) private var nav
    @Environment(\.openURL) private var openURL
    let listing: Listing
    @State private var watchError: String?

    private var lot: CardLot { listing.lot }
    private var photos: [URL] { listing.photos.compactMap { $0.url.flatMap(URL.init(string:)) } }

    var body: some View {
        let live = lot.status == "live"
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                gallery
                VStack(alignment: .leading, spacing: 6) {
                    if !lot.place.isEmpty { Text(lot.place.uppercased()).font(Txt.eyebrow).tracking(0.4).foregroundStyle(Palette.muted) }
                    Text(lot.title).font(Txt.d3).tracking(-1).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
                    if let sub = lot.subtitle, !sub.isEmpty { Text(sub).font(Txt.body).foregroundStyle(Palette.ink2) }
                }
                priceBox(live: live)
                details
                if let take = listing.facts.take, !take.isEmpty {
                    section("Description") { Text(take).font(Txt.body).foregroundStyle(Palette.ink) }
                }
                pickupAndPayment
                if let seller = listing.seller { sellerBox(seller) }
                if !listing.similar.isEmpty { similar }
            }
            .padding(.horizontal, Metrics.gutter)
            .padding(.bottom, 32)
        }
    }

    private var gallery: some View {
        ZStack(alignment: .bottom) {
            Palette.backdrop(lot.backdrop)
            if photos.isEmpty {
                CarArt(type: lot.vehicleType ?? app.shared.category(lot.category)?.silhouette)
                    .containerRelativeFrame(.horizontal) { width, _ in width * 0.8 }
                    .padding(.bottom, 24)
            } else {
                TabView {
                    ForEach(photos.indices, id: \.self) { index in
                        AsyncImage(url: photos[index]) { phase in
                            if let image = phase.image { image.resizable().scaledToFill() } else { Color.clear }
                        }
                        .accessibilityLabel("Photo \(index + 1) of \(photos.count)")
                    }
                }
                .tabViewStyle(.page(indexDisplayMode: photos.count > 1 ? .always : .never))
            }
        }
        .aspectRatio(4 / 3, contentMode: .fit)
        .clipShape(RoundedRectangle(cornerRadius: Metrics.card, style: .continuous))
    }

    private func priceBox(live: Bool) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            if live {
                HStack(spacing: 6) {
                    Glyph(ico: .clock, size: 18)
                    Countdown(endsAt: lot.endsAt, prefix: "Closes in ").font(Txt.strong)
                }
                .foregroundStyle(Palette.ink)
                Text(Words.closeLabel(lot.endsAt, zone: app.shared.zone(lot.state))).font(Txt.small).foregroundStyle(Palette.muted)
            } else {
                Text(lot.status == "sold" ? "This listing has closed: sold." : "This listing has closed.").font(Txt.strong).foregroundStyle(Palette.ink)
            }
            Divider()
            Text(lot.priceLabel).font(Txt.small).foregroundStyle(Palette.muted)
            Text(Words.money(lot.shownPrice)).font(Txt.jakarta("ExtraBold", 34, .largeTitle)).tracking(-1.5).foregroundStyle(Palette.ink)
            if let reserve = lot.reserveLabel { TagView(label: reserve, colour: reserve == "No reserve" ? Palette.lime : Palette.mint) }
            if let buyNow = lot.buyNow {
                HStack {
                    Text("Buy Now").font(Txt.strong)
                    Spacer()
                    Text(Words.money(buyNow)).font(Txt.price)
                }
                .foregroundStyle(Palette.ink)
            }
            if live { memberButtons }
        }
        .padding(20)
        .overlay(RoundedRectangle(cornerRadius: Metrics.card, style: .continuous).stroke(Palette.line, lineWidth: 1))
    }

    /// Bidding (in the app with buying, next; on the website until then) and the watchlist: signing in first, then
    /// joining's steps, for a member who hasn't finished them.
    @ViewBuilder
    private var memberButtons: some View {
        let watching = member.watched.contains(lot.id)
        if member.signedIn, let me = member.me {
            if let step = me.missing.first {
                PillButton(title: "Get authenticated to bid", wide: true) { nav.go(.join(step: step)) }
            } else {
                PillButton(title: "Bid on the website", wide: true) { openURL(app.web("/lot/\(lot.id)")) }
            }
        } else {
            PillButton(title: "Sign in to bid", wide: true) { nav.signIn(then: .listing(id: lot.id)) }
        }
        PillButton(title: watching ? "Watching" : "Add to Watchlist", kind: .soft, icon: watching ? .heartOn : .heart, wide: true) {
            guard member.signedIn else {
                nav.signIn(then: .listing(id: lot.id))
                return
            }
            Task { watchError = await member.toggleWatch(lot.id) }
        }
        if let watchError { NoticeBox(text: watchError) }
        if !member.signedIn { Text(app.shared.words.authFree).font(Txt.small).foregroundStyle(Palette.muted) }
    }

    private struct Fact: Identifiable {
        let label: String
        let value: String
        var id: String { label }
    }

    private var facts: [Fact] {
        let candidates: [(String, String?)] = [
            ("Year", lot.year.map(String.init)), ("Make", lot.make), ("Model", lot.model), ("Kilometres", Words.km(lot.odometer)),
            ("Body", listing.facts.body), ("Engine", listing.facts.engine), ("Transmission", lot.transmission), ("Fuel", lot.fuel),
            ("Kind", app.shared.kindLabel(lot.category, lot.kind)), ("Colour", listing.facts.colour),
        ]
        return candidates.compactMap { pair in pair.1.map { Fact(label: pair.0, value: $0) } }
    }

    @ViewBuilder
    private var details: some View {
        let facts = self.facts
        if !facts.isEmpty {
            section("Details") {
                ForEach(facts) { fact in FactRow(label: fact.label, value: fact.value) }
            }
        }
    }

    @ViewBuilder
    private var pickupAndPayment: some View {
        let pickup = listing.facts.pickup.flatMap { app.shared.words.pickup[$0] }
        let pay = listing.facts.payMethods.compactMap { app.shared.words.pay[$0] }
        if pickup != nil || !pay.isEmpty {
            section("Pick-up and payment") {
                if let pickup { FactRow(label: "Pick-up", value: pickup) }
                if !pay.isEmpty { FactRow(label: "Payment", value: pay.joined(separator: ", ")) }
                if let note = listing.facts.payNote, !note.isEmpty { Text(note).font(Txt.small).foregroundStyle(Palette.muted) }
            }
        }
    }

    private func sellerBox(_ seller: SellerCard) -> some View {
        section("About the seller") {
            Text(sellerLine(seller)).font(Txt.strong).foregroundStyle(Palette.ink)
            Text(Words.feedbackLine(seller.summary)).font(Txt.muted).foregroundStyle(Palette.muted)
            if seller.idVerified { Text("ID verified").font(Txt.small).foregroundStyle(Palette.muted) }
            let since = Words.sinceLine(seller.since)
            if !since.isEmpty { Text(since).font(Txt.small).foregroundStyle(Palette.muted) }
        }
    }

    /// "Sold by rory_qld (private seller)", as the website's seller card says it.
    private func sellerLine(_ seller: SellerCard) -> String {
        if let name = seller.name { return "Sold by \(name) (\(seller.business ? "business" : "private seller"))" }
        return seller.business ? "Sold by a business seller" : "Sold by a private seller"
    }

    private var similar: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Similar listings").font(Txt.h).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(alignment: .top, spacing: 14) {
                    ForEach(listing.similar) { other in
                        NavigationLink(value: Route.listing(id: other.id)) { MiniCardView(lot: other) }
                            .buttonStyle(.plain)
                    }
                }
            }
        }
    }

    private func section<Content: View>(_ title: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title).font(Txt.h).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
            content()
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

private struct FactRow: View {
    let label: String
    let value: String

    var body: some View {
        HStack(alignment: .firstTextBaseline) {
            Text(label).font(Txt.muted).foregroundStyle(Palette.muted)
            Spacer(minLength: 12)
            Text(value).font(Txt.jakarta("Bold", 15, .subheadline)).foregroundStyle(Palette.ink).multilineTextAlignment(.trailing)
        }
        .padding(.vertical, 2)
        .accessibilityElement(children: .combine)
    }
}
