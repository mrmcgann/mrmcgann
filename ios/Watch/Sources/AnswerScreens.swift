import SwiftUI
import TyrebiterKit
import WatchKit

// What's waiting for a member's answer, on their watch: a buyer's offer on their listing, a buyer's question, a live chat;
// and an alert that's about something only the iPhone has.

/// A buyer's offer on their listing: accept it, decline it, or send one counter-offer back, each asked before it's sent.
struct OfferScreen: View {
    @Environment(WristModel.self) private var wrist
    let id: Int64
    /// The answer an alert's button was for.
    var step: AlertStep?
    @State private var asking: AlertPress?
    @State private var counter: WristCounter?
    @State private var check: Background?
    @State private var busy = false
    @State private var said: Say?
    /// It's been answered here: how it went stays on screen, though it's gone from the list.
    @State private var kept: WaitingOffer?

    private var w: WordSet { wrist.words.mine?.offers ?? WordSet() }
    private var offer: WaitingOffer? { kept ?? wrist.glance?.offers.first { Int64($0.id) == id } }

    var body: some View {
        if let o = offer {
            ScrollView {
                VStack(alignment: .leading, spacing: 10) {
                    let v = MakeOffer.seller(o.offer, zone: wrist.shared.zone(o.state), words: w)
                    Text(o.title).font(Txt.small).foregroundStyle(Palette.muted)
                    Text(v.price).font(Txt.jakarta("ExtraBold", 26, .title)).foregroundStyle(Palette.ink).minimumScaleFactor(0.6)
                    Text(v.who).font(Txt.strong).foregroundStyle(Palette.ink)
                    Text(v.feedback).font(Txt.small).foregroundStyle(Palette.muted)
                    if let said {
                        Told(text: said.text, kind: said.ok ? .done : .problem)
                    } else {
                        Text(v.how).font(Txt.small).foregroundStyle(Palette.muted)
                        Text(v.until).font(Txt.small).foregroundStyle(Palette.ink2)
                    }
                    if said?.ok != true { choose(o) }
                }
                .padding(.horizontal, 4)
            }
            .task {
                if let step, asking == nil { start(step.press, o) }
                // what happens to its background check as it's accepted
                check = try? await wrist.api.lot(o.lot).background
            }
            .sensoryFeedback(trigger: said) { _, now in now.map { $0.ok ? .success : .error } }
        } else {
            Blank(title: wrist.w["answered"])
        }
    }

    @ViewBuilder
    private func choose(_ o: WaitingOffer) -> some View {
        let price = MakeOffer.money(o.offer.amount, o.offer.quantity)
        switch asking {
        case .accept?:
            let reading = check?.recheck == true ? wrist.words.background?.offer("checking") : nil
            Text(MakeOffer.acceptAsk(o.offer, left: o.left, words: w)).font(Txt.body).foregroundStyle(Palette.ink)
            if let line = wrist.words.background?.offerLine(check, .seller) { Text(line).font(Txt.small).foregroundStyle(Palette.muted) }
            WideButton(title: busy ? reading ?? w["accepting"] : w["acceptYes"]) { Task { await answer(o, "accept") } }.disabled(busy)
            back
        case .decline?:
            Text(Words.fill(w["declineAsk"], ["price": price])).font(Txt.body).foregroundStyle(Palette.ink)
            WideButton(title: w["declineYes"], kind: .danger) { Task { await answer(o, "decline") } }.disabled(busy)
            back
        case .counter?:
            if let c = counter {
                AmountDial(label: w[o.offer.quantity > 1 ? "counterLabelEach" : "counterLabel"], amounts: c.amounts, index: c.index) { counter?.turn(to: $0) }
                Text(MakeOffer.counterHint(o.offer.amount, max: o.max, words: w)).font(Txt.small).foregroundStyle(Palette.muted)
                WideButton(title: w[busy ? "counterSending" : "counterSend"]) { Task { await answer(o, "counter", c.amount) } }.disabled(busy || c.amount == nil)
                back
            }
        default:
            WideButton(title: w["accept"]) { start(.accept, o) }
            // while there's a whole dollar between their offer and the listing's price
            if WristCounter(over: o.offer.amount, max: o.max).amount != nil { WideButton(title: w["counter"], kind: .quiet) { start(.counter, o) } }
            WideButton(title: w["decline"], kind: .quiet) { start(.decline, o) }
        }
    }

    private var back: some View { WideButton(title: w["cancel"], kind: .quiet) { asking = nil }.disabled(busy) }

    private func start(_ press: AlertPress, _ o: WaitingOffer) {
        said = nil
        counter = press == .counter ? WristCounter(over: o.offer.amount, max: o.max) : nil
        asking = press == .counter && counter?.amount == nil ? nil : press
    }

    private func answer(_ o: WaitingOffer, _ op: String, _ amount: Double? = nil) async {
        busy = true
        defer { busy = false }
        kept = o
        do {
            try await wrist.api.answerOffer(o.id, op: op, amount: amount)
            said = Say(ok: true, text: op == "accept" ? "\(wrist.w["sold"]). \(wrist.w["soldLine"])" : wrist.w[op == "counter" ? "countered" : "declined"])
        } catch {
            said = Say(ok: false, text: await wrist.why(error))
        }
        asking = nil
        await wrist.load()
    }
}

/// Something written by voice, or on the watch's keyboard, and read back before it's sent.
struct WriteBack: View {
    @Environment(WristModel.self) private var wrist
    /// The alert's own button for it: its name, what it sends with, and what the box says while it's empty.
    let button: AlertButton?
    /// Why it didn't go, or nil once it has.
    let send: (String) async -> String?
    @State private var text = ""
    @State private var busy = false
    @State private var problem: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if text.isEmpty {
                writing(button?.label ?? "").buttonStyle(.borderedProminent).tint(Palette.blueFill)
                if let hint = button?.hint { Text(hint).font(Txt.small).foregroundStyle(Palette.muted) }
            } else {
                Text(text).font(Txt.body).foregroundStyle(Palette.ink).padding(10).frame(maxWidth: .infinity, alignment: .leading)
                    .background(Palette.panel, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                if let problem { Told(text: problem) }
                WideButton(title: busy ? wrist.w["sending"] : button?.send ?? "") { Task { await go() } }.disabled(busy)
                writing(wrist.w["change"]).buttonStyle(.bordered).disabled(busy)
            }
        }
    }

    private func writing(_ title: String) -> some View {
        TextFieldLink(prompt: Text(button?.hint ?? "")) {
            Text(title).font(Txt.strong).frame(maxWidth: .infinity)
        } onSubmit: { said in
            text = said.trimmingCharacters(in: .whitespacesAndNewlines)
            problem = nil
        }
    }

    private func go() async {
        busy = true
        defer { busy = false }
        problem = await send(text)
        if problem == nil { text = "" }
        WKInterfaceDevice.current().play(problem == nil ? .success : .failure)
    }
}

/// A buyer's question on their listing, answered by voice: everyone reads the answer on the listing.
struct QuestionScreen: View {
    @Environment(WristModel.self) private var wrist
    let id: String
    @State private var kept: SellerQuestion?
    @State private var done = false

    var body: some View {
        if let q = kept ?? wrist.glance?.questions.first(where: { $0.id == id }) {
            ScrollView {
                VStack(alignment: .leading, spacing: 10) {
                    Text(q.title).font(Txt.small).foregroundStyle(Palette.muted)
                    Text(q.question).font(Txt.strong).foregroundStyle(Palette.ink)
                    if done {
                        Told(text: wrist.words.acts?.said["answered"] ?? "", kind: .done)
                    } else {
                        WriteBack(button: wrist.words.acts?.of(.answer).first) { text in await send(q, text) }
                    }
                }
                .padding(.horizontal, 4)
            }
        } else {
            Blank(title: wrist.w["answered"])
        }
    }

    private func send(_ q: SellerQuestion, _ text: String) async -> String? {
        do {
            try await wrist.api.answerQuestion(q.id, answer: text)
            kept = q
            done = true
            await wrist.load()
            return nil
        } catch {
            return await wrist.why(error)
        }
    }
}

/// A live chat, from either side of it: the last of what's been said, and a message back by voice.
struct ChatScreen: View {
    @Environment(WristModel.self) private var wrist
    @Environment(\.scenePhase) private var phase
    let id: Int64
    @State private var chat: ChatDoc?
    @State private var failed: String?

    /// The last few messages: the rest are on the iPhone.
    private static let shown = 12

    var body: some View {
        Group {
            if let chat, let words = wrist.words.chat {
                ScrollViewReader { reader in
                    ScrollView {
                        VStack(alignment: .leading, spacing: 10) {
                            Text(chat.side == "team" ? chat.listing.title : chat.store.name).font(Txt.title).foregroundStyle(Palette.ink)
                            ForEach(chat.messages.suffix(Self.shown)) { m in line(m, chat, words) }
                            if chat.isOpen {
                                WriteBack(button: wrist.words.acts?.of(.reply).first) { text in await send(text) }.id("reply")
                            }
                        }
                        .padding(.horizontal, 4)
                    }
                    // at the newest, with the reply under it
                    .onAppear { reader.scrollTo("reply", anchor: .bottom) }
                    .onChange(of: chat.last) { withAnimation { reader.scrollTo("reply", anchor: .bottom) } }
                }
            } else if let failed {
                Blank(title: failed) { await load() }
            } else {
                Waiting()
            }
        }
        // asked for what's new while it's looked at
        .task(id: phase) {
            guard phase == .active else { return }
            while !Task.isCancelled {
                await load()
                try? await Task.sleep(for: .seconds(wrist.words.chat?.limits.pollQuiet ?? 10))
            }
        }
    }

    @ViewBuilder
    private func line(_ m: ChatMessage, _ chat: ChatDoc, _ words: ChatWords) -> some View {
        if m.isNote {
            Text(ChatLines.note(m, in: chat, words: words)).font(Txt.small).foregroundStyle(Palette.muted)
        } else {
            VStack(alignment: .leading, spacing: 2) {
                Text("\(ChatLines.from(m, in: chat, words: words)) · \(ChatLines.when(m.at, zone: .current, now: wrist.now()))").font(Txt.small).foregroundStyle(Palette.muted)
                Text(m.body).font(Txt.body).foregroundStyle(m.mine ? .white : Palette.ink).padding(.horizontal, 10).padding(.vertical, 7)
                    .background(m.mine ? Palette.blueFill : Palette.panel, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            }
            .accessibilityElement(children: .combine)
        }
    }

    private func load() async {
        do {
            let fresh = try await wrist.api.readChat(Int(id), after: chat?.last)
            show(fresh)
        } catch {
            if chat == nil { failed = await wrist.why(error) }
        }
    }

    /// What was there, then what's new.
    private func show(_ fresh: ChatDoc) {
        var next = fresh
        next.messages = ChatLines.merge(chat?.messages ?? [], fresh.messages)
        chat = next
    }

    private func send(_ text: String) async -> String? {
        do {
            show(try await wrist.api.sendChat(Int(id), body: text, after: chat?.last ?? 0))
            return nil
        } catch {
            return await wrist.why(error)
        }
    }
}

/// An alert about something the watch hasn't got: what it says, and the way to it on their iPhone.
struct AlertScreen: View {
    @Environment(WristModel.self) private var wrist
    let notice: Notice

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 8) {
                Text(notice.title).font(Txt.title).foregroundStyle(Palette.ink)
                Text(Words.ago(notice.createdAt, now: wrist.now())).font(Txt.small).foregroundStyle(Palette.muted)
                Text(notice.body ?? "").font(Txt.body).foregroundStyle(Palette.ink2)
                if link != nil {
                    Text(wrist.w["phone"]).font(Txt.label).foregroundStyle(Palette.ink).padding(.top, 6)
                    Text(wrist.w["phoneAlert"]).font(Txt.small).foregroundStyle(Palette.muted)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 4)
        }
        .userActivity(NSUserActivityTypeBrowsingWeb, isActive: link != nil) { $0.webpageURL = link }
    }

    /// The page it's about, on our own site.
    private var link: URL? { notice.link.flatMap { $0.hasPrefix("/") ? wrist.web($0) : nil } }
}
