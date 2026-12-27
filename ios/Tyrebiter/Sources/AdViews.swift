import SwiftUI
import TyrebiterKit

// Ads in the apps (migration 121; register section 69): the website's ad spots where they fit on a phone, as the reference site
// runs ads in its own app (its media kit: a 300x250 in search, listings, the watchlist and the home screen, and its
// native ads in search results). What a spot shows is the website's pick (AdLines.pick = adFor()), aimed only at what the
// page is about. Each ad says it's an ad and carries its options ("About this ad": why it's there, and reporting it), as
// Apple's App Review Guideline 2.5.18 asks of an app with ads. A view is counted once half of it has been on screen for a
// second, and a tap is counted on its way: our own pages open in the app, anything else in Safari.

/// Counts a view of an ad once: when at least half of it has been inside the scroll view for a second (the website's
/// rule), by its size and what the page is about, never who's looking.
struct AdSeen: ViewModifier {
    @Environment(AppModel.self) private var app
    let banner: AdBanner
    let spot: String
    let size: String?
    let ctx: AdContext
    @State private var showing = false
    @State private var counted = false

    func body(content: Content) -> some View {
        content
            .background {
                GeometryReader { geo in
                    Color.clear.onChange(of: Self.half(geo), initial: true) { _, now in showing = now }
                }
            }
            .onDisappear { showing = false }
            .task(id: showing) {
                guard showing, !counted else { return }
                try? await Task.sleep(for: .seconds(1))
                guard !Task.isCancelled, showing, !counted else { return }
                counted = true
                await app.sawAd(banner, spot: spot, size: size, ctx: ctx)
            }
    }

    /// Whether at least half of it is inside the scroll view it's in (none: not on screen).
    static func half(_ geo: GeometryProxy) -> Bool {
        let mine = CGRect(origin: .zero, size: geo.size)
        guard mine.width > 0, mine.height > 0, let port = geo.bounds(of: .scrollView) else { return false }
        let shown = mine.intersection(port)
        return !shown.isNull && shown.width * shown.height >= mine.width * mine.height * 0.5
    }
}

/// Follows a tap on an ad: counted on its way, then our own pages in the app (or on the website when the app hasn't got
/// them), and anything else in Safari.
@MainActor
func followAd(_ banner: AdBanner, spot: String, size: String?, ctx: AdContext, app: AppModel, nav: Navigator, openURL: OpenURLAction) {
    Task {
        guard let url = await app.adTarget(banner, spot: spot, size: size, ctx: ctx) else { return }
        if app.isOurs(url) {
            let path = url.path(percentEncoded: true)
            nav.open(link: (path.isEmpty ? "/" : path) + (url.query(percentEncoded: true).map { "?" + $0 } ?? ""))
        } else {
            openURL(url)
        }
    }
}

/// The round button on each ad that opens "About this ad".
struct AdOptionsButton: View {
    let words: AdWords
    let open: () -> Void

    var body: some View {
        Button(action: open) {
            Image(systemName: "ellipsis")
                .font(.system(size: 15, weight: .bold))
                .foregroundStyle(Palette.ink)
                .frame(width: 32, height: 32)
                .background(Palette.card, in: Circle())
                .overlay(Circle().strokeBorder(Palette.line, lineWidth: 1))
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(PressStyle())
        .accessibilityLabel(words["button"])
    }
}

/// One of the spots on its own (the home screen's, a listing's, the watchlist's): the banner it picks, or nothing.
struct AdSpotView: View {
    @Environment(AppModel.self) private var app
    let spot: String
    var ctx: AdContext = .none
    /// the space at its sides, only when it shows (so a screen without an ad keeps its spacing)
    var inset: CGFloat = 0
    /// which of the banners it can show, so the same screen doesn't always show the same one (the website's roll)
    @State private var roll = Int.random(in: 0..<1000)

    var body: some View {
        if let words = app.shared.words.ads, let data = app.ads,
           let banner = AdLines.pick(spot, data: data, words: words, now: app.now(), n: roll, ctx: ctx, mine: app.adsMine) {
            BannerAd(banner: banner, spot: spot, ctx: ctx, words: words).padding(.horizontal, inset)
        }
    }
}

/// A banner: "Advertisement" (or "From Tyrebiter") and its options above it, then its picture at the biggest of the
/// spot's sizes that fits (a phone's is the 300x250), tapped to go where it goes.
struct BannerAd: View {
    @Environment(AppModel.self) private var app
    @Environment(Navigator.self) private var nav
    @Environment(\.openURL) private var openURL
    let banner: AdBanner
    let spot: String
    let ctx: AdContext
    let words: AdWords
    @State private var width: CGFloat = 0
    @State private var options = false

    var body: some View {
        let size = AdLines.box(spot, width: Double(width), words: words)
        let box = words.sizes[size] ?? AdWords.Size(w: 300, h: 250)
        VStack(spacing: 4) {
            HStack {
                Text(words.label[banner.kind] ?? words.label["paid"] ?? "").font(Txt.eyebrow).foregroundStyle(Palette.muted)
                Spacer(minLength: 8)
                AdOptionsButton(words: words) { options = true }
            }
            .frame(maxWidth: CGFloat(box.w))
            Button { followAd(banner, spot: spot, size: size, ctx: ctx, app: app, nav: nav, openURL: openURL) } label: {
                Color.clear
                    .aspectRatio(CGFloat(box.w) / CGFloat(max(box.h, 1)), contentMode: .fit)
                    .frame(maxWidth: CGFloat(box.w))
                    .overlay {
                        AsyncImage(url: banner.urls[size].flatMap { URL(string: $0.hasPrefix("/") ? app.web($0).absoluteString : $0) }) { phase in
                            if let image = phase.image { image.resizable().scaledToFill() } else { Palette.panel }
                        }
                    }
                    .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
            }
            .buttonStyle(PressStyle())
            .accessibilityLabel("\(words.label[banner.kind] ?? ""): \(banner.alt)")
            .accessibilityAddTraits(.isLink)
            .modifier(AdSeen(banner: banner, spot: spot, size: size, ctx: ctx))
        }
        .frame(maxWidth: .infinity)
        .background {
            GeometryReader { geo in
                Color.clear.onChange(of: geo.size.width, initial: true) { _, w in width = w }
            }
        }
        .sheet(isPresented: $options) { AdOptionsSheet(banner: banner, spot: spot, words: words, chosen: AdLines.chosen(banner, ctx: ctx, mine: app.adsMine)) }
    }
}

/// A native ad among the listings, laid out like a listing's card (the reference site's: "Styled messaging to match our
/// listings"): its picture where a listing's photo is, cropped from the middle, "Advertisement" on it where a listing's
/// time left is, then the advertiser's logo and name, its headline, its line and its button. No price, bids, time left,
/// watch or compare: nothing that would pass it off as a listing. Right across a wide window's results, its picture goes
/// beside its words, as the website's does.
struct NativeAdCard: View {
    @Environment(\.appWindow) private var window
    @Environment(AppModel.self) private var app
    @Environment(Navigator.self) private var nav
    @Environment(\.openURL) private var openURL
    let banner: AdBanner
    let ctx: AdContext
    let words: AdWords
    @State private var options = false

    var body: some View {
        if let copy = banner.native {
            Button { followAd(banner, spot: "native", size: words.native.picture, ctx: ctx, app: app, nav: nav, openURL: openURL) } label: {
                let layout = window.side ? AnyLayout(HStackLayout(spacing: 20)) : AnyLayout(VStackLayout(alignment: .leading, spacing: 10))
                layout {
                    Palette.panel
                        .frame(width: window.side ? 340 : nil, height: window.side ? 178 : 220)
                        .overlay { picture(words.native.picture) }
                        .clipShape(RoundedRectangle(cornerRadius: Metrics.card, style: .continuous))
                        .overlay(alignment: .topLeading) {
                            TagView(label: words.label[banner.kind] ?? words.label["paid"] ?? "", colour: Palette.card).padding(12)
                        }
                    VStack(alignment: .leading, spacing: 6) {
                        HStack(spacing: 8) {
                            picture(words.native.logo)
                                .frame(width: 28, height: 28)
                                .background(.white)
                                .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                            Text(copy.name).font(Txt.label).foregroundStyle(Palette.ink2).lineLimit(1)
                        }
                        Text(copy.headline).font(Txt.title).foregroundStyle(Palette.ink).lineLimit(2)
                        Text(copy.body).font(Txt.muted).foregroundStyle(Palette.ink2).lineLimit(3)
                        Text(copy.cta).font(Txt.label).foregroundStyle(Palette.onInk)
                            .padding(.horizontal, 16).frame(minHeight: 36)
                            .background(Palette.ink, in: Capsule())
                            .padding(.top, 4)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.leading, 4)
                    .padding(.trailing, window.side ? 48 : 4)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(PressStyle())
            .accessibilityLabel([words.label[banner.kind] ?? "", copy.name, copy.headline, copy.body].joined(separator: ". "))
            .accessibilityHint(copy.cta)
            .accessibilityAddTraits(.isLink)
            .accessibilityAction(named: words["button"]) { options = true }
            .overlay(alignment: .topTrailing) { AdOptionsButton(words: words) { options = true }.padding(6) }
            .modifier(AdSeen(banner: banner, spot: "native", size: words.native.picture, ctx: ctx))
            .sheet(isPresented: $options) { AdOptionsSheet(banner: banner, spot: "native", words: words, chosen: AdLines.chosen(banner, ctx: ctx, mine: app.adsMine)) }
        }
    }

    private func picture(_ size: String) -> some View {
        AsyncImage(url: banner.urls[size].flatMap { URL(string: $0.hasPrefix("/") ? app.web($0).absoluteString : $0) }) { phase in
            if let image = phase.image { image.resizable().scaledToFill() } else { Color.clear }
        }
    }
}

/// "About this ad": why it's there (what it was aimed at, and for a business's Dealer Ads why they're theirs), what
/// advertisers never learn and the way to turn off ads based on what they look at (Recently viewed), without leaving the
/// app, and reporting it, logged in or not (Apple's App Review Guideline 2.5.18). A report goes to our team's queue.
struct AdOptionsSheet: View {
    @Environment(AppModel.self) private var app
    @Environment(Navigator.self) private var nav
    @Environment(\.dismiss) private var dismiss
    let banner: AdBanner
    let spot: String
    let words: AdWords
    /// why Dealer Ads are this person's (AdLines.chosen), when it is one
    var chosen: String? = nil
    @State private var reason: String?
    @State private var note = ""
    @State private var busy = false
    @State private var sent = false
    @State private var error: String?

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    Text(words["whyTitle"]).font(Txt.title).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
                    Text(AdLines.why(banner, chosen: chosen, words: words)).font(Txt.body).foregroundStyle(Palette.ink).fixedSize(horizontal: false, vertical: true)
                    Text(words["never"]).font(Txt.muted).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
                    Text(words["personal"]).font(Txt.muted).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
                    Button {
                        dismiss()
                        nav.go(.recentlyViewed)
                    } label: {
                        Text(words["personalLink"] + " ›").font(Txt.strong).foregroundStyle(Palette.blue)
                    }
                    .buttonStyle(PressStyle())
                    .accessibilityAddTraits(.isLink)
                    Divider().padding(.vertical, 6)
                    Text(words["report"]).font(Txt.title).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
                    if sent {
                        NoticeBox(text: words["sent"], ok: true)
                    } else {
                        Text(words["reportLede"]).font(Txt.muted).foregroundStyle(Palette.ink2).fixedSize(horizontal: false, vertical: true)
                        Text(words["reasonsTitle"]).font(Txt.label).foregroundStyle(Palette.ink)
                        ForEach(words.reasons, id: \.key) { r in
                            RadioRow(label: r.label, on: reason == r.key) { reason = r.key; error = nil }
                        }
                        LongText(label: words["note"], text: $note)
                            .onChange(of: note) { _, now in if now.count > words.noteMax { note = String(now.prefix(words.noteMax)) } }
                        if let error { NoticeBox(text: error) }
                        PillButton(title: busy ? words["sending"] : words["send"], wide: true) { Task { await send() } }
                            .disabled(busy)
                    }
                }
                .padding(Metrics.gutter)
                .fitsSheet()
            }
            .background(Palette.bg)
            .navigationTitle(words["title"])
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(words["close"]) { dismiss() } }
            }
        }
        .sheetPage()
        .presentationDetents([.medium, .large])
    }

    private func send() async {
        guard let reason else { error = words["pick"]; return }
        busy = true
        defer { busy = false }
        do {
            try await app.api.reportAd(id: banner.id, spot: spot, reason: reason, note: note)
            sent = true
        } catch let failure as APIFailure {
            error = failure.isOffline ? words["failed"] : failure.message
        } catch {
            self.error = words["failed"]
        }
    }
}
