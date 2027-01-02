import SwiftUI
import TyrebiterKit

/// One live chat as the member's side has it (migration 137), and what's being asked on the screen. While it's open it
/// asks what's new every 3 seconds, every 10 once nothing's happened for 2 minutes, and only for what's after the last
/// message it has (ChatView's task does the asking, while the app's showing).
@MainActor
@Observable
final class ChatModel {
    var doc: ChatDoc?
    var messages: [ChatMessage] = []
    /// A listing's chat before there's one: the business, and why they can't start one.
    var opened: ChatOpen?
    var failed: String?
    var busy = false
    var error: String?
    var said: String?
    var draft = ""
    var asking: Ask?
    var reason = ""
    var note = ""
    private var quietSince = Date()

    enum Ask { case share, end, report }

    var last: Int { max(doc?.last ?? 0, messages.last?.id ?? 0) }
    var open: Bool { doc?.isOpen ?? true }

    /// A chat by its number, or a listing's: their open one about it, else nothing yet (the first message starts it).
    func start(_ api: TyrebiterAPI, chatId: Int?, lot: Int64?, member: MemberSession) async {
        failed = nil
        do {
            if let chatId {
                take(try await api.readChat(chatId), whole: true)
            } else if let lot {
                let o = try await api.chatOpen(lot: Int(lot))
                opened = o
                if let chat = o.chat { take(chat, whole: true) }
            }
        } catch {
            failed = member.words(error)
        }
    }

    /// What's new since the last message it has.
    func poll(_ api: TyrebiterAPI) async {
        guard let id = doc?.id, open else { return }
        if let d = try? await api.readChat(id, after: last) { take(d) }
    }

    /// How long until it asks again.
    func wait(_ words: ChatWords?) -> Double {
        let quiet = Date().timeIntervalSince(quietSince) > Double(words?.limits.quietAfter ?? 120)
        return Double(quiet ? words?.limits.pollQuiet ?? 10 : words?.limits.poll ?? 3)
    }

    func take(_ d: ChatDoc, whole: Bool = false) {
        let had = whole ? [] : messages
        let merged = ChatLines.merge(had, d.messages)
        if merged.count != had.count && !whole { quietSince = Date() }
        messages = merged
        doc = d
    }

    /// The message: the first one starts the chat about the listing.
    func send(_ api: TyrebiterAPI, lot: Int64?, words: ChatWords?, member: MemberSession) async {
        guard !busy else { return }
        if let words, let problem = ChatLines.problem(draft, words: words) { error = problem; return }
        busy = true
        error = nil
        defer { busy = false }
        do {
            let next: ChatDoc
            if let id = doc?.id {
                next = try await api.sendChat(id, body: draft, after: last)
                take(next)
            } else if let lot {
                next = try await api.startChat(lot: Int(lot), body: draft)
                take(next, whole: true)
            } else { return }
            draft = ""
            quietSince = Date()
        } catch {
            self.error = member.words(error)
        }
    }

    /// Sharing their details, ending it or reporting it.
    func act(_ member: MemberSession, said: String? = nil, _ call: (Int, Int) async throws -> ChatDoc) async {
        guard let id = doc?.id, !busy else { return }
        busy = true
        error = nil
        defer { busy = false }
        do {
            take(try await call(id, last))
            asking = nil
            self.said = said
        } catch {
            self.error = member.words(error)
        }
    }

    /// A new chat about the listing, once theirs has ended.
    func again() {
        doc = nil
        messages = []
        draft = ""
        asking = nil
        said = nil
        opened?.chat = nil
    }
}

/// A live chat with a business about its listing (migration 137), the way the reference site's dealers offer live chat on
/// their listings: whether anyone on its team is answering now, its greeting, the messages (the team's under the first
/// name of whoever wrote each, never a bot), when each was sent on this phone's clock, "Seen" under their last once the
/// business has read it, and writing in it. They share their mobile and email once, end it, or report it to our team,
/// each asked here first. From the listing (`lot`: their open chat about it, else the first message starts one) or My
/// Tyrebiter's Chats (`chatId`). The words are the website's (shared.json "words.chat").
struct ChatView: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    @Environment(Navigator.self) private var nav
    @Environment(\.scenePhase) private var phase
    @Environment(\.appWindow) private var window
    var chatId: Int?
    var lot: Int64?
    @State private var model = ChatModel()
    @FocusState private var writing: Bool

    private var w: ChatWords? { app.words.chat }

    var body: some View {
        ScrollViewReader { reader in
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    if let f = model.failed {
                        EmptyBox(title: f, sub: "") { PillButton(title: w?.word("again") ?? "Try again") { Task { await model.start(app.api, chatId: chatId, lot: lot, member: member) } } }
                    } else if let o = model.opened, model.doc == nil, !o.can {
                        head(o.store ?? ChatStore(name: ""))
                        NoticeBox(text: w?.whyLine(o.why) ?? "")
                    } else if model.doc != nil || model.opened != nil {
                        let store = model.doc?.store ?? model.opened?.store ?? ChatStore(name: "")
                        head(store)
                        messages(store)
                        if model.open {
                            if !store.online { Text(w?.word("away") ?? "").font(Txt.small).foregroundStyle(Palette.muted) }
                            composer
                        }
                        if let e = model.error { NoticeBox(text: e) }
                        if let s = model.said { NoticeBox(text: s, ok: true) }
                        if let a = model.asking { ask(a, store) } else { actions }
                        Text(w?.word("safe") ?? "").font(Txt.small).foregroundStyle(Palette.muted)
                        Color.clear.frame(height: 1).id("end")
                    } else {
                        LoadingView()
                    }
                }
                .padding(.horizontal, Metrics.gutter)
                .padding(.vertical, 20)
            }
            .onChange(of: model.messages.count) { _, _ in withAnimation { reader.scrollTo("end", anchor: .bottom) } }
        }
        .background(Palette.bg)
        .navigationTitle(w?.word("chats") ?? "")
        .navigationBarTitleDisplayMode(.inline)
        .task { await model.start(app.api, chatId: chatId, lot: lot, member: member) }
        // what's new, while it's open and the app's showing
        .task(id: model.doc?.id) {
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(model.wait(w)))
                if Task.isCancelled || model.doc?.isOpen != true { break }
                if phase == .active { await model.poll(app.api) }
            }
        }
    }

    private func head(_ store: ChatStore) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 12) {
                Text(String(store.name.prefix(1)).uppercased())
                    .font(Txt.title).foregroundStyle(.white)
                    .frame(width: 44, height: 44)
                    .filled(Palette.night, radius: 12)
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    WholeWords(w?.word("title", ["store": store.name]) ?? store.name, .title).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
                    HStack(spacing: 6) {
                        Circle().fill(store.online ? Palette.online : Palette.line).frame(width: 9, height: 9).accessibilityHidden(true)
                        Text((store.online ? w?.word("online") : w?.word("offline")) ?? "").font(Txt.label).foregroundStyle(Palette.ink2)
                    }
                }
            }
            Text(w?.word("people", ["store": store.name]) ?? "").font(Txt.small).foregroundStyle(Palette.muted)
            if let g = model.doc?.listing, let id = g.id {
                Button { nav.push(.listing(id: Int64(id))) } label: {
                    Text(w?.word("about", ["title": g.title]) ?? g.title).font(Txt.label).foregroundStyle(Palette.blue).multilineTextAlignment(.leading)
                }
                .buttonStyle(LinkStyle())
                .disabled(!g.isLive)
            }
        }
    }

    private func messages(_ store: ChatStore) -> some View {
        let seen = ChatLines.seenId(model.messages, teamRead: model.doc?.teamRead ?? 0)
        let zone = TimeZone.current
        return VStack(alignment: .leading, spacing: 12) {
            if let hi = store.greeting, !hi.isEmpty {
                bubble(who: store.name, when: nil, body: hi, mine: false)
            }
            ForEach(model.messages) { m in
                if m.isNote {
                    Text(w.map { ChatLines.note(m, store: store.name, words: $0) } ?? m.body)
                        .font(Txt.small).foregroundStyle(Palette.muted).multilineTextAlignment(.center)
                        .frame(maxWidth: .infinity)
                } else {
                    bubble(who: w.map { ChatLines.from(m, store: store.name, words: $0) } ?? "", when: ChatLines.when(m.at, zone: zone), body: m.body, mine: m.mine)
                    if let warning = m.warning { ScamWarningView(warning: warning) }
                    if m.id == seen {
                        Text(w?.word("seen") ?? "").font(Txt.small).foregroundStyle(Palette.muted).frame(maxWidth: .infinity, alignment: .trailing)
                    }
                }
            }
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .filled(Palette.bg, radius: 18)
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).stroke(Palette.line))
        .accessibilityElement(children: .contain)
    }

    private func bubble(who: String, when: String?, body: String, mine: Bool) -> some View {
        VStack(alignment: mine ? .trailing : .leading, spacing: 3) {
            Text([who, when].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")).font(Txt.small).foregroundStyle(Palette.muted)
            Text(body)
                .font(Txt.body)
                .foregroundStyle(mine ? .white : Palette.ink)
                .padding(.horizontal, 14).padding(.vertical, 10)
                .background(mine ? Palette.night : Palette.panel, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
                .textSelection(.enabled)
                .frame(maxWidth: window.side ? 460 : 300, alignment: mine ? .trailing : .leading)
        }
        .frame(maxWidth: .infinity, alignment: mine ? .trailing : .leading)
        .accessibilityElement(children: .combine)
    }

    private var composer: some View {
        @Bindable var model = model
        let ready = !model.busy && !model.draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        let send: () -> Void = { if ready { Task { await model.send(app.api, lot: lot, words: w, member: member) } } }
        return Beside(.bottom, gap: 8) {
            TextField(w?.word("placeholder") ?? "", text: $model.draft, axis: .vertical)
                .lineLimit(1...6)
                .font(Txt.body)
                .padding(12)
                .filled(Palette.bg, radius: 14)
                .fieldEdge(typing: writing)
                .focused($writing)
                // on a keyboard, Return sends it, and Shift and Return starts a new line
                .onKeyPress(keys: [.return]) { key in
                    guard !key.modifiers.contains(.shift) else { return .ignored }
                    send()
                    return .handled
                }
            PillButton(title: (model.busy ? w?.word("sending") : w?.word("send")) ?? "", kind: .dark, height: 48, action: send).disabled(!ready)
        }
    }

    @ViewBuilder private var actions: some View {
        if let d = model.doc {
            VStack(alignment: .leading, spacing: 10) {
                if d.isOpen && !d.shared { link(w?.word("share")) { model.asking = .share } }
                if d.shared { Text(w?.word("shared") ?? "").font(Txt.small).foregroundStyle(Palette.muted) }
                if d.isOpen { link(w?.word("end")) { model.asking = .end } }
                else if d.listing.isLive && lot != nil && model.opened?.can == true {
                    PillButton(title: w?.word("newChat") ?? "", kind: .dark, height: 44) { model.again() }
                }
                if d.reported { Text(w?.word("reported") ?? "").font(Txt.small).foregroundStyle(Palette.muted) }
                else { link(w?.word("report"), tint: Palette.muted) { model.reason = ""; model.note = ""; model.asking = .report } }
            }
        }
    }

    private func link(_ title: String?, tint: Color = Palette.blue, action: @escaping () -> Void) -> some View {
        Button(action: action) { Text(title ?? "").font(Txt.label).foregroundStyle(tint) }.buttonStyle(LinkStyle())
    }

    /// What's asked first, on the screen: sharing their details, ending it, or what's wrong.
    private func ask(_ a: ChatModel.Ask, _ store: ChatStore) -> some View {
        @Bindable var model = model
        return VStack(alignment: .leading, spacing: 10) {
            switch a {
            case .share:
                AskedHere(w?.word("shareAsk", ["store": store.name]) ?? "", font: Txt.body)
                PillButton(title: w?.word("shareYes") ?? "", kind: .dark, wide: true) { Task { await model.act(member) { try await app.api.shareChat($0, after: $1) } } }
                PillButton(title: w?.word("notNow") ?? "", kind: .white, wide: true) { model.asking = nil }
            case .end:
                AskedHere(w?.word("endAsk") ?? "", font: Txt.body)
                PillButton(title: w?.word("endYes") ?? "", kind: .dark, wide: true) { Task { await model.act(member) { try await app.api.closeChat($0, after: $1) } } }
                PillButton(title: w?.word("keep") ?? "", kind: .white, wide: true) { model.asking = nil }
            case .report:
                AskedHere(w?.word("reportLede") ?? "", font: Txt.body)
                ForEach(w?.reasons ?? [], id: \.key) { r in
                    Button { model.reason = r.key } label: {
                        HStack(spacing: 10) {
                            Image(systemName: model.reason == r.key ? "largecircle.fill.circle" : "circle").foregroundStyle(Palette.blue)
                            Text(r.label).font(Txt.body).foregroundStyle(Palette.ink)
                        }
                    }
                    .accessibilityAddTraits(model.reason == r.key ? .isSelected : [])
                }
                TextField(w?.word("reportNote") ?? "", text: $model.note, axis: .vertical)
                    .lineLimit(2...5).font(Txt.body).padding(12)
                    .filled(Palette.card, radius: 14)
                    .fieldEdge()
                PillButton(title: w?.word("reportSend") ?? "", kind: .dark, wide: true) {
                    Task { await model.act(member, said: w?.word("reported")) { try await app.api.reportChat($0, reason: model.reason, note: model.note, after: $1) } }
                }
                .disabled(model.reason.isEmpty)
                PillButton(title: w?.word("notNow") ?? "", kind: .white, wide: true) { model.asking = nil }
            }
        }
        .disabled(model.busy)
        .padding(16)
        .filled(Palette.panel, radius: 16)
    }
}

/// "Chat with {store}" on a live listing of a business that has live chat on (migration 137): whether anyone on its
/// team is answering now, and on to the chat (logging in first).
struct ChatCard: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    @Environment(Navigator.self) private var nav
    let lot: Int64
    let store: SellerStore
    let chat: StoreChat

    var body: some View {
        let w = app.words.chat
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 6) {
                Circle().fill(chat.online ? Palette.online : Palette.line).frame(width: 9, height: 9).accessibilityHidden(true)
                Text((chat.online ? w?.word("online") : w?.word("offline")) ?? "").font(Txt.label).foregroundStyle(Palette.ink2)
            }
            Text(w?.word("people", ["store": store.name]) ?? "").font(Txt.small).foregroundStyle(Palette.muted)
            PillButton(title: w?.word("button", ["store": store.name]) ?? "", kind: .dark, wide: true) {
                if member.signedIn { nav.push(.lotChat(lot: lot)) } else { nav.signIn(then: .lotChat(lot: lot)) }
            }
            .accessibilityIdentifier("lot-chat-open")
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(18)
        .filled(Palette.panel, radius: Metrics.soft)
        .accessibilityElement(children: .contain)
    }
}

/// My Tyrebiter's Chats (migration 137): the member's chats with businesses, latest first, each with its business, its
/// listing, the last thing said and how many answers they haven't read. Kept 12 months after the last message.
struct ChatsView: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    @Environment(Navigator.self) private var nav
    @State private var mine: MyChats?
    @State private var failed = false

    private var w: ChatWords? { app.words.chat }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                ScreenHead(title: (w?.word("chats") ?? "") + ".", sub: w?.word("chatsLede"))
                if let mine {
                    if mine.chats.isEmpty {
                        EmptyBox(title: w?.word("none") ?? "", sub: "")
                    } else {
                        VStack(spacing: 0) {
                            ForEach(mine.chats) { c in
                                Button { nav.push(.chat(id: c.id)) } label: { row(c) }
                                    .buttonStyle(PressStyle())
                                    .overlay(alignment: .bottom) { Divider() }
                            }
                        }
                    }
                } else if failed {
                    CantReach { Task { await load() } }
                } else {
                    LoadingView()
                }
            }
            .padding(.horizontal, Metrics.gutter)
            .padding(.vertical, 20)
        }
        .background(Palette.bg)
        .navigationTitle(w?.word("chats") ?? "")
        .navigationBarTitleDisplayMode(.inline)
        .refreshing { await load() }
        .task { await load() }
    }

    private func row(_ c: ChatLine) -> some View {
        HStack(alignment: .top, spacing: 12) {
            Text(String(c.store.name.prefix(1)).uppercased())
                .font(Txt.title).foregroundStyle(.white)
                .frame(width: 44, height: 44)
                .filled(Palette.night, radius: 12)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Ends(gap: 8, under: 0) {
                    Text(c.store.name).font(Txt.strong).foregroundStyle(Palette.ink).lines(1)
                } second: {
                    Text(ChatLines.when(c.lastAt, zone: .current)).font(Txt.small).foregroundStyle(Palette.muted)
                }
                Text(c.title).font(Txt.label).foregroundStyle(Palette.ink2).lines(1)
                Ends(gap: 8) {
                    Text(w.map { ChatLines.lastLine(c.last, store: c.store.name, words: $0) } ?? "")
                        .font(c.unread > 0 ? Txt.strong : Txt.small).foregroundStyle(c.unread > 0 ? Palette.ink : Palette.muted).lines(1)
                } second: {
                    if c.unread > 0 {
                        Text("\(c.unread)").font(Txt.eyebrow).foregroundStyle(.white).padding(.horizontal, 7).frame(minWidth: 22, minHeight: 22)
                            .background(Palette.blueFill, in: Capsule())
                            .accessibilityLabel(w?.word("unread", ["n": "\(c.unread)"]) ?? "")
                    } else if c.status == "closed" {
                        Text(w?.word("ended") ?? "").font(Txt.eyebrow).foregroundStyle(Palette.ink2).padding(.horizontal, 8).padding(.vertical, 2)
                            .background(Palette.panel2, in: Capsule())
                    }
                }
            }
        }
        .padding(.vertical, 12)
        .contentShape(Rectangle())
    }

    private func load() async {
        do {
            mine = try await app.api.myChats()
            failed = false
        } catch {
            if mine == nil { failed = true }
            _ = member.words(error)
        }
    }
}
