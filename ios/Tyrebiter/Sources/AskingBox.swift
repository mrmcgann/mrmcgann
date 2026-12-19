import SwiftUI
import TyrebiterKit

/// An asking-price listing's box (migration 64), the Trade Me Motors way: its price, and the seller's contact instead of a
/// bid box. Their number shows only to a signed-in member who asks for it, and "Email the seller" sends the message, the
/// member's name and email to the seller, who replies direct. The words are the website's (ASKING_WORDS).
struct AskingBox: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    @Environment(Navigator.self) private var nav
    @Environment(\.openURL) private var openURL
    let listing: Listing
    /// The member's own side of it (whether it's theirs), once it's read.
    let me: LotMe?
    let now: Date
    @State private var phone: (phone: String, tel: String)?
    @State private var phoneBusy = false
    @State private var phoneError: String?
    @State private var text = ""
    @State private var busy = false
    @State private var msg: Say?
    @State private var watchError: String?

    private var lot: CardLot { listing.lot }
    private var w: WordSet { app.words.buy?.asking ?? WordSet() }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            VStack(alignment: .leading, spacing: 4) {
                Text(w["label"]).font(Txt.label).foregroundStyle(Palette.muted)
                Text(Words.money(lot.price)).font(Txt.d3).tracking(-1).foregroundStyle(Palette.ink).accessibilityIdentifier("asking-price")
                if lot.nearOffer { Text(w["nearOffer"]).font(Txt.strong).foregroundStyle(Palette.ink2) }
                // a store's sale (migration 67): the price it was for the 28 days before, how much off, and its end
                let sale = lot.sale(now: now)
                if let sale {
                    HStack(spacing: 8) {
                        Text(sale.was).font(Txt.muted).foregroundStyle(Palette.muted)
                        if let off = sale.off { TagView(label: off, colour: Palette.sun) }
                    }
                    .accessibilityIdentifier("asking-was")
                }
                if lot.status == "live" {
                    let listed = Words.listedAgo(lot.startsAt, now: now)
                    if !listed.isEmpty { Text(listed).font(Txt.small).foregroundStyle(Palette.muted) }
                }
                if let sale { Text(sale.ends).font(Txt.small).foregroundStyle(Palette.muted).accessibilityIdentifier("asking-sale-ends") }
            }
            if lot.status != "live" {
                Text(w["closed"]).font(Txt.strong).foregroundStyle(Palette.ink)
            } else if me?.isSeller == true {
                NoticeBox(text: w["own"], ok: true)
            } else {
                contact
            }
            let watching = member.watched.contains(lot.id)
            PillButton(title: app.words.buy?.lot[watching ? "watching" : "watch"] ?? "", kind: .soft, icon: watching ? .heartOn : .heart, wide: true) {
                guard member.signedIn else {
                    nav.signIn(then: .listing(id: lot.id))
                    return
                }
                Task { watchError = await member.toggleWatch(lot.id) }
            }
            if let watchError { NoticeBox(text: watchError) }
        }
        .padding(20)
        .overlay(RoundedRectangle(cornerRadius: Metrics.card, style: .continuous).stroke(Palette.line, lineWidth: 1))
    }

    @ViewBuilder
    private var contact: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(w["contact"]).font(Txt.title).foregroundStyle(Palette.ink)
            if lot.showPhone {
                if let phone {
                    PillButton(title: phone.phone, wide: true) {
                        if let url = URL(string: "tel:\(phone.tel)") { openURL(url) }
                    }
                } else {
                    PillButton(title: phoneBusy ? "…" : member.signedIn ? w["phone"] : w["phoneSignIn"], wide: true) { Task { await showPhone() } }
                        .disabled(phoneBusy)
                }
                Text(w["phoneNote"]).font(Txt.small).foregroundStyle(Palette.muted)
                if let phoneError { NoticeBox(text: phoneError) }
            } else {
                Text(w["emailOnly"]).font(Txt.muted).foregroundStyle(Palette.muted)
            }
            Text(w["email"]).font(Txt.label).foregroundStyle(Palette.ink)
            TextEditor(text: $text)
                .font(Txt.body)
                .frame(minHeight: 110)
                .padding(8)
                .scrollContentBackground(.hidden)
                .background(Palette.panel, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                .overlay(alignment: .topLeading) {
                    if text.isEmpty { Text(w["emailHint"]).font(Txt.body).foregroundStyle(Palette.muted).padding(16).allowsHitTesting(false) }
                }
                .onChange(of: text) { _, now in if now.count > 2000 { text = String(now.prefix(2000)) } }
                .accessibilityLabel(w["email"])
            Text(w["emailLead"]).font(Txt.small).foregroundStyle(Palette.muted)
            if let msg { NoticeBox(text: msg.text, ok: msg.ok) }
            let short = member.signedIn && text.trimmingCharacters(in: .whitespacesAndNewlines).count < 10
            PillButton(title: busy ? "Sending…" : member.signedIn ? w["send"] : w["emailSignIn"], height: 48) { Task { await send() } }
                .disabled(busy || short)
                .opacity(busy || short ? 0.5 : 1)
        }
    }

    private func showPhone() async {
        guard member.signedIn else {
            nav.signIn(then: .listing(id: lot.id))
            return
        }
        phoneBusy = true
        defer { phoneBusy = false }
        phoneError = nil
        do {
            phone = try await app.api.sellerPhone(lot.id)
        } catch {
            phoneError = member.words(error)
        }
    }

    private func send() async {
        guard member.signedIn else {
            nav.signIn(then: .listing(id: lot.id))
            return
        }
        busy = true
        defer { busy = false }
        msg = nil
        do {
            try await app.api.emailSeller(lot.id, message: text)
            msg = Say(ok: true, text: w["sent"])
            text = ""
        } catch {
            msg = Say(ok: false, text: member.words(error))
        }
    }
}

/// Buying safely, for an asking price: the sale is between the buyer and the seller.
struct AskingSafe: View {
    @Environment(AppModel.self) private var app
    let lotId: Int64

    var body: some View {
        let w = app.words.buy?.asking ?? WordSet()
        VStack(alignment: .leading, spacing: 6) {
            Text(w["safeTitle"]).font(Txt.title).foregroundStyle(Palette.ink)
            Text(w["buying"]).font(Txt.small).foregroundStyle(Palette.muted)
            Bullets(lines: w.list("safety"))
            ReportButton(lotId: lotId)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(18)
        .background(Palette.panel, in: RoundedRectangle(cornerRadius: Metrics.soft, style: .continuous))
    }
}
