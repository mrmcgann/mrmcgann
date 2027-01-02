import SwiftUI
import TyrebiterKit

@MainActor
@Observable
final class PurchasesModel {
    var list: [PurchaseItem]?
    var failed = false

    func load(_ api: TyrebiterAPI, _ member: MemberSession) async {
        do {
            list = try await api.purchases()
            failed = false
        } catch {
            if list == nil { failed = true }
            _ = member.words(error)
        }
    }
}

/// What they've won and bought: each purchase, and where it's up to (pay the seller, you've paid, paid).
struct PurchasesView: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    @State private var model = PurchasesModel()

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Text(app.words.account?.purchasesTitle ?? "").font(Txt.d2).tracking(-1.5).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
                if let list = model.list {
                    if list.isEmpty {
                        Text(app.words.account?.purchasesEmpty ?? "").font(Txt.body).foregroundStyle(Palette.muted)
                    }
                    ForEach(list) { p in
                        NavigationLink(value: Route.purchase(id: p.id)) { row(p) }
                            .buttonStyle(PressStyle())
                    }
                } else if model.failed {
                    CantReach { Task { await model.load(app.api, member) } }
                } else {
                    LoadingView()
                }
            }
            .padding(.horizontal, Metrics.gutter)
            .padding(.vertical, 20)
        }
        .background(Palette.bg)
        .navigationTitle(app.words.buy?.purchase["back"] ?? "")
        .navigationBarTitleDisplayMode(.inline)
        .refreshing { await model.load(app.api, member) }
        .task { await model.load(app.api, member) }
    }

    private func row(_ p: PurchaseItem) -> some View {
        let tag = p.tag
        return VStack(alignment: .leading, spacing: 6) {
            Ends {
                Text(p.ref).font(Txt.strong).foregroundStyle(Palette.ink)
            } second: {
                TagView(label: tag.text, colour: Palette.tone(tag.tone), ink: Palette.onTone(tag.tone))
            }
            Text(p.what).font(Txt.title).foregroundStyle(Palette.ink).multilineTextAlignment(.leading)
            Text("\(Words.moneyAuto(p.total)) · \(Words.dateLong(p.createdAt))").font(Txt.muted).foregroundStyle(Palette.muted)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(18)
        .filled(Palette.bg, radius: Metrics.soft)
        .overlay(RoundedRectangle(cornerRadius: Metrics.soft, style: .continuous).stroke(Palette.tone(tag.tone), lineWidth: 2))
    }
}

@MainActor
@Observable
final class PurchaseModel {
    enum State { case loading, ready(PurchaseDetail), missing, failed }
    var state: State = .loading

    func load(_ api: TyrebiterAPI, _ id: String) async {
        do {
            state = .ready(try await api.purchase(id))
        } catch {
            if case .ready = state { return }
            // (it only couldn't be reached, unless the API says there isn't one)
            state = (error as? APIFailure)?.status == 404 ? .missing : .failed
        }
    }
}

/// A purchase: the buyer pays the seller directly, into the account shown here (with the scam warning), says when
/// they've paid, gets the seller's details and the pick-up address once it's paid, and leaves feedback. It's a record,
/// not a tax invoice: we aren't the seller, and add nothing to the price.
struct PurchaseView: View {
    @Environment(AppModel.self) private var app
    @Environment(Navigator.self) private var nav
    @Environment(MemberSession.self) private var member
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL
    let id: String
    @State private var model = PurchaseModel()
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        Group {
            switch model.state {
            case .loading:
                LoadingView()
            case .missing:
                EmptyBox(title: "We couldn't find that purchase.", sub: "It may be under another account. Your purchases are all in My Tyrebiter.") {
                    PillButton(title: "Go back") { dismiss() }
                }
                .padding(Metrics.gutter)
            case .failed:
                CantReach { Task { await model.load(app.api, id) } }.padding(Metrics.gutter)
            case let .ready(d):
                page(d)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background(Palette.bg)
        .navigationTitle(app.words.buy?.purchase["back"] ?? "")
        .navigationBarTitleDisplayMode(.inline)
        .refreshing { await model.load(app.api, id) }
        .task(id: id) { await model.load(app.api, id) }
    }

    /// A cancelled sale (migration 96): who cancelled it and when, and the refund the seller owes or said they'd sent.
    private func cancelledBox(_ d: PurchaseDetail) -> some View {
        let cw = app.words.buy?.cancel ?? WordSet()
        return VStack(alignment: .leading, spacing: 6) {
            Text(cw["cancelledTitle"]).font(Txt.strong)
            Text(FellThrough.cancelledLine(d.problem, day: d.cancelledDay, seller: false, words: app.words.buy?.fellThrough ?? WordSet())
                 ?? Words.cancelledLine(day: d.cancelledDay, by: d.cancelledBy, seller: false, reason: d.purchase.cancelReason)).font(Txt.body)
            if let refund = Words.refundLine(total: d.refundDue, refundedDay: d.refundedDay, seller: false) { Text(refund).font(Txt.body) }
            if d.refundDue != nil && d.dispute == nil { Text(cw["notBack"]).font(Txt.small) }
        }
        .foregroundStyle(Palette.badInk)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(16)
        .filled(Palette.badBg, radius: 14)
    }

    /// Its dispute report (migration 96): where the latest is up to, and filing one while it can be.
    @ViewBuilder private func disputeBox(_ d: PurchaseDetail) -> some View {
        let dw = app.words.buy?.dispute ?? DisputeWords()
        if let report = d.dispute, let line = Words.disputeLine(report, seller: false, words: dw) {
            VStack(alignment: .leading, spacing: 6) {
                Text(dw["heading"]).font(Txt.strong).foregroundStyle(Palette.ink)
                Text(line).font(Txt.body).foregroundStyle(Palette.ink)
                Button(dw["see"]) { nav.push(.dispute(id: report.id)) }.font(Txt.strong).foregroundStyle(Palette.blue).buttonStyle(LinkStyle())
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(16)
            .filled(Palette.panel, radius: 14)
        }
        if d.canFileDispute() {
            VStack(alignment: .leading, spacing: 4) {
                Text(dw["fileLead"]).font(Txt.small).foregroundStyle(Palette.muted)
                Button(dw["file"]) { nav.push(.fileDispute(invoice: d.purchase.id)) }.font(Txt.strong).foregroundStyle(Palette.blue).buttonStyle(LinkStyle())
            }
        }
    }

    private func page(_ d: PurchaseDetail) -> some View {
        let w = app.words.buy?.purchase ?? WordSet()
        let p = d.purchase
        return ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                Text("\(d.title).").font(Txt.d2).tracking(-1.5).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
                VStack(alignment: .leading, spacing: 8) {
                    Text(Words.purchaseRecord(p.ref)).font(Txt.title).foregroundStyle(Palette.ink)
                    // several from a Buy Now only listing (migration 89): how many, and the price each
                    Text(p.quantity > 1 && p.unitPrice != nil
                         ? Words.purchaseBoughtSome(d.who, quantity: p.quantity, each: p.unitPrice ?? 0, price: p.price)
                         : Words.purchaseBought(d.who, price: p.price)).font(Txt.body).foregroundStyle(Palette.ink)
                    Text("\(Words.purchaseGst(d.gstStatus == "inc")) Listing #\(p.lotId).").font(Txt.small).foregroundStyle(Palette.muted)
                    NavigationLink(value: Route.listing(id: p.lotId)) { Text("See the listing").font(Txt.strong).foregroundStyle(Palette.blue) }
                        .buttonStyle(LinkStyle())
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(22)
                .overlay(RoundedRectangle(cornerRadius: Metrics.soft, style: .continuous).stroke(Palette.line, lineWidth: 1))

                // the seller says it isn't going ahead (migration 142, the reference site's way): what they say, and the buyer's answer
                if let problem = d.problem { FellThroughBox(problem: problem, total: d.toPay) { await model.load(app.api, id) } }

                // how they're getting it (migration 90): chosen as they bought, or chosen here once
                if !d.cancelled && (d.delivery != nil || (d.awaiting && !d.choices.isEmpty)) {
                    PurchaseDelivery(detail: d) { await model.load(app.api, id) }
                }
                // a vehicle (migration 157): search the PPSR with its VIN just before paying, and what its background check says
                if d.awaiting, let background = d.background { PurchaseBackground(background: background) }
                let stolen = d.background?.check.isStolen == true
                if d.awaiting && !stolen && (d.pay != nil || d.arrange) { payBox(d) }
                if d.awaiting && !stolen && d.pay == nil && !d.arrange { NoticeBox(text: w["noAccount"]) }
                // a sale the buyer or our team cancelled (migration 96): who, and the refund the seller owes
                if d.cancelled && d.cancelledBy != nil { cancelledBox(d) }
                if d.awaiting || d.paid || (d.cancelled && d.cancelledBy != nil), let s = d.seller { sellerBox(s, title: w["seller"]) }
                if d.paid {
                    VStack(alignment: .leading, spacing: 6) {
                        Text(w["paid"]).font(Txt.strong)
                        if let address = d.pickup?.address, !address.isEmpty { Text(Words.purchasePickup(address, notes: d.pickup?.notes)).font(Txt.body) }
                        // nobody registers parts or gear
                        if app.shared.category(d.category)?.parts != true { Text(w["rego"]).font(Txt.small) }
                    }
                    .foregroundStyle(Palette.okInk)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(16)
                    .filled(Palette.okBg, radius: 14)
                }
                if d.cancelled && d.cancelledBy == nil { NoticeBox(text: Words.purchaseCancelled(buyerDefault: p.cancelReason == "buyer_default")) }
                disputeBox(d)
                // feedback both ways: once it's paid for, or after a sale that fell through
                if let fb = d.feedback, d.paid || d.cancelled {
                    FeedbackBox(invoiceId: p.id, view: fb, other: "the seller") { await model.load(app.api, id) }
                }
            }
            .padding(.horizontal, Metrics.gutter)
            .padding(.vertical, 20)
        }
    }

    /// The seller's account, the reference, the scam warning and the steps; then "I've paid the seller". Or, when the two of
    /// them arrange it (migration 150: an asking price sold by an offer, or neither a bank transfer nor PayID taken), how
    /// that goes, with no account to pay into.
    private func payBox(_ d: PurchaseDetail) -> some View {
        let words = app.words.buy
        let w = words?.purchase ?? WordSet()
        let arrange = words?.arrange ?? WordSet()
        let p = d.purchase
        return VStack(alignment: .leading, spacing: 14) {
            Text(Words.purchasePay(d.who, price: d.toPay, by: p.dueAt)).font(Txt.h).tracking(-0.4).foregroundStyle(Palette.ink)
            if let pay = d.pay {
                // the account's changed since they bought it: ring the seller first (migration 181)
                if let note = pay.note(words: w) { NoticeBox(text: note).accessibilityIdentifier("pay-changed") }
                if !pay.gone {
                    VStack(spacing: 0) {
                        payRow("Account name", pay.accountName)
                        payRow("BSB", pay.bsb)
                        payRow("Account number", pay.accountNumber)
                        if let payId = pay.payId, !payId.isEmpty { payRow("Or PayID", payId) }
                        payRow("Reference", p.ref)
                    }
                    .padding(.horizontal, 14)
                    .filled(Palette.card, radius: 16)
                }
            } else {
                Text(arrange["lead"]).font(Txt.body).foregroundStyle(Palette.ink).accessibilityIdentifier("pay-arrange")
            }
            (Text("Scam warning: ").font(Txt.label) + Text(d.pay != nil ? words?.payWarning ?? "" : arrange["warning"]))
                .font(Txt.small).foregroundStyle(Palette.badInk)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(12)
                .filled(Palette.badBg, radius: 14)
            VStack(alignment: .leading, spacing: 6) {
                ForEach(Array((d.pay != nil ? words?.paySteps ?? [] : arrange.list("steps")).enumerated()), id: \.offset) { n, step in
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text("\(n + 1).").font(Txt.label)
                        Text(step).font(Txt.muted)
                    }
                    .foregroundStyle(Palette.ink)
                }
            }
            if p.buyerSaysPaidAt != nil {
                NoticeBox(text: w["saidPaid"], ok: true)
            } else {
                PillButton(title: busy ? "One moment…" : w["iPaid"]) { Task { await saidPaid(p.id) } }
                    .disabled(busy)
                if let error { NoticeBox(text: error) }
            }
        }
        .padding(20)
        .filled(Palette.sun, radius: Metrics.soft)
    }

    private func payRow(_ label: String, _ value: String) -> some View {
        // (all in the one row: in a row of its own at the end of it, an account number gets half the width and is broken in two)
        Beside(gap: 8, under: 4) {
            Text(label).font(Txt.muted).foregroundStyle(Palette.muted)
            Apart()
            Text(value).font(Txt.strong).foregroundStyle(Palette.ink).textSelection(.enabled)
            CopyButton(value: value, label: label)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.vertical, 10)
        .overlay(alignment: .bottom) { Divider() }
    }

    private func sellerBox(_ s: PurchaseDetail.Party, title: String) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title).font(Txt.strong).foregroundStyle(Palette.ink)
            Text(s.company.map { $0.isEmpty ? s.name : "\($0) (\(s.name))" } ?? s.name).font(Txt.body).foregroundStyle(Palette.ink)
            if let mobile = s.mobile, !mobile.isEmpty {
                // shown as text too: a phone link may do nothing on some devices
                Button { if let url = URL(string: "tel:\(mobile.filter { $0.isNumber || $0 == "+" })") { openURL(url) } } label: {
                    Text(Words.phoneShown(mobile)).font(Txt.strong).foregroundStyle(Palette.blue)
                }
                .buttonStyle(LinkStyle())
            }
            if let email = s.email, !email.isEmpty { Text(email).font(Txt.body).foregroundStyle(Palette.ink).textSelection(.enabled) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(18)
        .filled(Palette.panel, radius: Metrics.soft)
    }

    private func saidPaid(_ invoiceId: String) async {
        busy = true
        defer { busy = false }
        error = nil
        do {
            try await app.api.saidPaid(invoiceId)
            await model.load(app.api, id)
        } catch {
            self.error = member.words(error)
        }
    }
}

/// After a sale: the feedback the member leaves the other person (and changes for 30 days), and what they left the
/// member, with one reply and a report to our team.
struct FeedbackBox: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    @Environment(Navigator.self) private var nav
    let invoiceId: String
    let view: SaleFeedback
    /// "the seller" (for a buyer) or "the buyer" (for a seller).
    let other: String
    let changed: () async -> Void
    @State private var editing = false
    @State private var rating = ""
    @State private var comment = ""
    @State private var reply = ""
    @State private var report = ""
    @State private var reporting = false
    @State private var showRules = false
    @State private var busy = false
    @State private var error: String?

    private var words: FeedbackWords? { app.words.feedback }
    private var isOpen: Bool { view.open(now: app.now()) }
    private var max: Int { words?.commentMax ?? 280 }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("Feedback").font(Txt.title).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
            if !view.hasName && view.mine == nil && isOpen {
                VStack(alignment: .leading, spacing: 8) {
                    Text("First, choose your member name (it goes with your feedback).").font(Txt.muted).foregroundStyle(Palette.ink)
                    PillButton(title: "Choose a member name", kind: .white) { nav.go(.details) }
                }
            }
            if let mine = view.mine, !editing {
                VStack(alignment: .leading, spacing: 6) {
                    Text("Your feedback for \(other):").font(Txt.muted).foregroundStyle(Palette.muted)
                    rated(mine.rating, mine.comment)
                    if mine.removedAt != nil {
                        Text("We took it down: \(mine.removedReason ?? "")").font(Txt.muted).foregroundStyle(Palette.muted)
                    } else if view.canChange(now: app.now(), days: words?.changeDays ?? 30) {
                        Button("Change it") {
                            rating = mine.rating
                            comment = mine.comment
                            editing = true
                        }
                        .font(Txt.strong).foregroundStyle(Palette.blue).buttonStyle(LinkStyle())
                    }
                }
            }
            if (view.mine == nil && isOpen && view.hasName) || editing { form }
            if view.mine == nil && !isOpen { Text("Feedback for this sale has closed.").font(Txt.muted).foregroundStyle(Palette.muted) }
            if let theirs = view.theirs { theirsBox(theirs) }
            if let error { NoticeBox(text: error) }
            Button("How feedback works ›") { nav.go(.help(anchor: "h-feedback")) }
                .font(Txt.label).foregroundStyle(Palette.blue).buttonStyle(LinkStyle())
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(18)
        .filled(Palette.panel, radius: Metrics.soft)
    }

    private func rated(_ key: String, _ text: String) -> some View {
        let r = words?.rating(key)
        let tone = r?.tone ?? "var(--panel2)"
        return VStack(alignment: .leading, spacing: 6) {
            TagView(label: r?.label ?? key, colour: Palette.tone(tone), ink: Palette.onTone(tone))
            Text(text).font(Txt.body).foregroundStyle(Palette.ink)
        }
    }

    private var form: some View {
        VStack(alignment: .leading, spacing: 10) {
            ChipRow(choices: (words?.ratings ?? []).map { (value: $0.key, label: $0.label) }, selected: rating) { rating = $0 }
                .accessibilityLabel("Your rating")
            Text("A few words about the trade").font(Txt.label).foregroundStyle(Palette.ink)
            TextEditor(text: $comment)
                .font(Txt.body)
                .frame(minHeight: 90)
                .padding(8)
                .scrollContentBackground(.hidden)
                .filled(Palette.card, radius: 14)
                .fieldEdge()
                .onChange(of: comment) { _, now in if now.count > max { comment = String(now.prefix(max)) } }
                .accessibilityLabel("A few words about the trade")
            Text("\(max - comment.count) characters left. Anyone can read it on \(other == "the seller" ? "their" : "the buyer's") profile. You can change it for \(words?.changeDays ?? 30) days.")
                .font(Txt.small).foregroundStyle(Palette.muted)
            DisclosureGroup(isExpanded: $showRules) {
                VStack(alignment: .leading, spacing: 4) {
                    ForEach(words?.rules ?? [], id: \.self) { rule in Text("• \(rule)").font(Txt.small).foregroundStyle(Palette.ink) }
                }
                .padding(.top, 6)
            } label: {
                Text("The feedback rules").multilineTextAlignment(.leading)
            }
            .font(Txt.label).tint(Palette.blue)
            PillButton(title: busy ? "Sending…" : view.mine != nil ? "Save my feedback" : "Leave feedback", wide: true) { Task { await send() } }
                .disabled(busy)
        }
    }

    private func theirsBox(_ t: FeedbackRow) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Divider()
            Text("\(other == "the seller" ? "The seller's" : "The buyer's") feedback for you (\(Words.dateLong(t.createdAt))):").font(Txt.muted).foregroundStyle(Palette.muted)
            if t.removedAt != nil {
                Text("We took it down: \(t.removedReason ?? "")").font(Txt.muted).foregroundStyle(Palette.muted)
            } else {
                rated(t.rating, t.comment)
                if let r = t.reply {
                    Text("Your reply: \(r)").font(Txt.muted).foregroundStyle(Palette.muted)
                } else {
                    Beside(gap: 8) {
                        TextField("Reply (once, and anyone can read it)", text: $reply)
                            .font(Txt.body)
                            .padding(.horizontal, 14).frame(minHeight: 46)
                            .filled(Palette.card, radius: 12)
                            .fieldEdge(radius: 12)
                            .onChange(of: reply) { _, now in if now.count > max { reply = String(now.prefix(max)) } }
                        PillButton(title: "Reply", kind: .white, height: 46) { Task { await sendReply(t.id) } }
                            .disabled(busy)
                    }
                }
                if let at = t.reportedAt {
                    Text("You reported it on \(Words.dateLong(at)). \(words?.promise ?? "")").font(Txt.small).foregroundStyle(Palette.muted)
                } else {
                    DisclosureGroup(isExpanded: $reporting) {
                        VStack(alignment: .leading, spacing: 8) {
                            Text("\(words?.notRemoved ?? "") \(words?.promise ?? "")").font(Txt.small).foregroundStyle(Palette.muted)
                            TextEditor(text: $report)
                                .font(Txt.body)
                                .frame(minHeight: 80)
                                .padding(8)
                                .scrollContentBackground(.hidden)
                                .filled(Palette.card, radius: 14)
                                .fieldEdge()
                                .onChange(of: report) { _, now in if now.count > 1000 { report = String(now.prefix(1000)) } }
                                .accessibilityLabel("Which rule it breaks, and why")
                            PillButton(title: "Send the report", kind: .white) { Task { await sendReport(t.id) } }
                                .disabled(busy)
                        }
                        .padding(.top, 6)
                    } label: {
                        Text("Report it to our team").multilineTextAlignment(.leading)
                    }
                    .font(Txt.label).tint(Palette.blue)
                }
            }
        }
    }

    private func go(_ problem: String?, _ call: () async throws -> Void) async {
        if let problem {
            error = problem
            return
        }
        busy = true
        defer { busy = false }
        error = nil
        do {
            try await call()
            editing = false
            reply = ""
            report = ""
            await changed()
        } catch {
            self.error = member.words(error)
        }
    }

    private func send() async {
        let problem = rating.isEmpty ? words?.ask["rating"] : Words.commentProblem(comment, max: max)
        await go(problem) { try await app.api.leaveFeedback(invoiceId, rating: rating, comment: comment) }
    }

    private func sendReply(_ id: Int64) async {
        let blank = reply.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        await go(blank ? words?.ask["reply"] : Words.commentProblem(reply, max: max)) { try await app.api.replyFeedback(id, reply: reply) }
    }

    private func sendReport(_ id: Int64) async {
        let short = report.trimmingCharacters(in: .whitespacesAndNewlines).count < 10
        await go(short ? words?.ask["report"] : nil) { try await app.api.reportFeedback(id, report: report) }
    }
}
