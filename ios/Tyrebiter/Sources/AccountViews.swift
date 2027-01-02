import SwiftUI
import TyrebiterKit

/// One of My Tyrebiter's pages in its menu: its name, what's in it (or how many are waiting), and where it goes: a screen
/// here, or a page on the website (`web`).
private struct MenuPage: Identifiable {
    let title: String
    var route: Route?
    let icon: Ico
    var sub: String?
    var badge = 0
    var web: String?
    /// another company's website: the showroom's, while our team sends people to a partner's
    var elsewhere: URL?
    var id: String { title }

    /// Every page My Tyrebiter's menu leads to, in order.
    @MainActor
    static func all(_ me: Me, _ p: Profile, _ app: AppModel, unread: Int, spins: Int) -> [MenuPage] {
        var out = [MenuPage(title: "Balance", route: .balance, icon: .wallet, sub: Words.moneyAuto(p.balance))]
        if let w = app.words.cards { out.append(MenuPage(title: w.word("menu"), route: .savedCards, icon: .card, sub: w.word("menuSub"))) }
        // a business's monthly invoicing (migration 82) is run on the website
        if p.canInvoice, let w = app.words.invoicing {
            out.append(MenuPage(title: w.title, icon: .doc, sub: w.menu[p.invoicing?.hold == nil ? "sub" : "hold"], web: "/account/invoicing"))
        }
        out.append(MenuPage(title: "Notifications", route: .notifications, icon: .bell, badge: unread))
        out.append(MenuPage(title: "Watchlists", route: .watchlists, icon: .heart, sub: "\(Words.count(p.watchCount)) watched"))
        out.append(MenuPage(title: "Purchases", route: .purchases, icon: .tag, sub: app.words.account?.purchasesTitle))
        if let w = app.words.chat { out.append(MenuPage(title: w.word("chats"), route: .chats, icon: .chat, sub: w.word("menuSub"))) }
        if let w = app.words.recent {
            out.append(MenuPage(title: w.word("title"), route: .recentlyViewed, icon: .clock, sub: w.keepLine(max: w.limits.max, days: w.limits.days)))
        }
        // the history reports they've bought (migration 160): while they're sold, and for anyone who has one
        if let w = app.words.beforeYouBuy {
            let on = app.config?.vehicle
            if p.reports || on?.report != nil { out.append(MenuPage(title: w.reports["mine"], route: .reports(), icon: .doc)) }
            if on?.mechanics == true { out.append(MenuPage(title: w.mechanics["title"], route: .mechanics(), icon: .pin)) }
        }
        // the couriers they've booked (migration 162): while they can be, and for anyone who has
        if p.couriers || app.config?.couriers == true, let w = app.words.courier?.page {
            out.append(MenuPage(title: w["menu"], route: .couriers(), icon: .box, sub: w["lede"]))
        }
        // a business's 360° spins (build 17), for its owner and whoever's on its team, with how many haven't been sent yet
        if let dealer = p.dealer, let w = app.words.spinMake {
            out.append(MenuPage(title: w.page["title"], route: .dealerSpins, icon: .camera, sub: dealer.store, badge: spins))
        }
        // Value my car (migration 161), once it can price enough to be any use
        if app.config?.value?.shown == true, let w = app.words.value { out.append(MenuPage(title: w.page["name"], route: .value(), icon: .truck)) }
        // the New Car Showroom, ours or a partner's own website, and Reviews & advice (migration 168): each once there's anything in it
        if let w = app.words.showroom {
            switch app.config?.showroom {
            case .ours?: out.append(MenuPage(title: w["title"], route: .showroom, icon: .truck))
            case let .partner(name, url)?: out.append(MenuPage(title: w["title"], icon: .truck, sub: w.fill("partner", ["name": name]), elsewhere: url))
            case nil: break
            }
        }
        if app.config?.reading == true, let w = app.words.reading { out.append(MenuPage(title: w.page["title"], route: .reading, icon: .doc)) }
        out.append(MenuPage(title: "Alerts", route: .alerts, icon: .chat, sub: "Choose what we send, and how"))
        out.append(MenuPage(title: "Your details", route: .details, icon: .user, sub: "Name, address, member name, password"))
        if me.config?.ownSignIn == true {
            out.append(MenuPage(title: app.words.security("title"), route: .security, icon: .check, sub: app.words.security("stepsHeading")))
        }
        return out
    }
}

/// My Tyrebiter's menu down the side of its pages, in a wide window (RootView): the overview, the member's listings, then
/// every page, the one that's open (`at`) marked. The tabs' own two (Notifications, Watchlists) are beside it already.
struct AccountMenu: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    @Environment(Navigator.self) private var nav
    @Environment(SpinWork.self) private var work
    @Environment(\.openURL) private var openURL
    let at: Route
    @State private var signingOut = false

    var body: some View {
        ScrollView {
            if let me = member.me, let p = me.profile {
                VStack(alignment: .leading, spacing: 2) {
                    Text(AppTab.account.title).font(Txt.h).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
                        .padding(.leading, 12).padding(.top, 4).padding(.bottom, 10)
                    item("Overview", .home, .account)
                    item("My listings", .truck, .myListings(tab: nil))
                    ForEach(MenuPage.all(me, p, app, unread: member.unread, spins: work.sender.waiting.count).filter { $0.route?.beside != false }) { m in
                        if let route = m.route {
                            item(m.title, m.icon, route, value: route == .balance ? m.sub : nil)
                        } else if let page = m.elsewhere ?? m.web.map({ app.web($0) }) {
                            row(m.title, m.icon, on: false) { openURL(page) }
                        }
                    }
                    Divider().padding(.horizontal, 12).padding(.vertical, 8)
                    item("Help", .doc, .help(anchor: nil))
                    row(app.words.header[signingOut ? "loggingOut" : "logOut"] ?? "", .back, on: false) {
                        signingOut = true
                        Task {
                            await member.signOut()
                            signingOut = false
                            nav.tab = .discover
                        }
                    }
                    item("Delete my account", .close, .deleteAccount, tint: Palette.badInk)
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 14)
            }
        }
        .frame(width: Layouts.account)
        .background(Palette.bg)
        .overlay(alignment: .trailing) { Palette.line.frame(width: 1).ignoresSafeArea(edges: .vertical) }
    }

    /// A page, opened in place of the one beside the menu, never on top of it.
    private func item(_ title: String, _ icon: Ico, _ route: Route, value: String? = nil, tint: Color = Palette.ink) -> some View {
        row(title, icon, on: at.menu == route, value: value, tint: tint) { nav.open(menu: route) }
    }

    private func row(_ title: String, _ icon: Ico, on: Bool, value: String? = nil, tint: Color = Palette.ink, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 14) {
                Glyph(ico: icon, size: 20)
                Text(title).font(Txt.strong)
                Spacer(minLength: 8)
                if let value { Text(value).font(Txt.label).foregroundStyle(Palette.muted) }
            }
            .foregroundStyle(tint)
            .padding(.horizontal, 12)
            .frame(minHeight: 48)
            .background(on ? Palette.panel : .clear, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
            .contentShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
        }
        .buttonStyle(PressStyle())
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}

/// My Tyrebiter, the reference site's way: what's left to do to bid and sell, the joining steps (each a "Finish" back into
/// joining), the balance, buying and selling, alerts, the account's settings, signing out.
struct MyTyrebiterView: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    @Environment(Navigator.self) private var nav
    @Environment(SpinWork.self) private var work
    /// The menu's beside the page already (a wide window).
    @Environment(\.menuBeside) private var beside
    @Environment(\.openURL) private var openURL
    @State private var signingOut = false

    private struct Row: Identifiable {
        let n: Int
        let label: String
        let ok: Bool
        let detail: String
        let action: String
        let route: Route
        var id: Int { n }
    }

    private func rows(_ me: Me, _ p: Profile) -> [Row] {
        let w = app.words.account?.rows ?? [:]
        let place = [p.suburb, p.state, p.postcode].compactMap { $0 }.joined(separator: " ")
        return [
            Row(n: 2, label: w["details"]?["label"] ?? "", ok: p.detailsDone,
                detail: p.detailsDone ? "\(p.fullName) · \(place)" : w["details"]?["todo"] ?? "", action: p.detailsDone ? "Update" : "Finish",
                route: p.detailsDone ? .details : .join(step: 2)),
            Row(n: 3, label: w["mobile"]?["label"] ?? "", ok: p.mobileVerified,
                detail: p.mobileVerified ? Words.fill(w["mobile"]?["done"] ?? "", ["mobile": Words.maskMobile(p.mobile)]) : w["mobile"]?["todo"] ?? "",
                action: p.mobileVerified ? "Update" : "Finish", route: .join(step: p.mobileVerified ? 2 : 3)),
            Row(n: 4, label: w["authenticated"]?["label"] ?? "", ok: p.authenticated,
                detail: p.authenticated ? w["authenticated"]?["done"] ?? "" : Words.fill(w["authenticated"]?["todo"] ?? "", ["min": Words.money(member.minTopup)]),
                action: p.authenticated ? "Balance" : "Top up", route: .balance),
        ]
    }

    var body: some View {
        ScrollView {
            if let me = member.me, let p = me.profile {
                VStack(alignment: .leading, spacing: 28) {
                    HStack {
                        Text("Hi\(p.firstName.map { ", " + $0 } ?? "").").font(Txt.d2).tracking(-1.5).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
                        Spacer()
                    }
                    if let name = me.memberName { Text("Member name: \(name)").font(Txt.muted).foregroundStyle(Palette.muted) }
                    status(me, p)
                    VStack(alignment: .leading, spacing: 4) {
                        Text("Your account.").font(Txt.d3).tracking(-1).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
                        ForEach(rows(me, p)) { r in
                            Ends(under: 8) {
                                HStack(spacing: 12) {
                                    ZStack {
                                        Circle().fill(r.ok ? Palette.mint : Palette.panel2).frame(width: 30, height: 30)
                                        if r.ok { Glyph(ico: .check, size: 16).foregroundStyle(Palette.brightInk) } else { Text("\(r.n)").font(Txt.label).foregroundStyle(Palette.ink).noBigger() }
                                    }
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(r.label).font(Txt.strong).foregroundStyle(Palette.ink)
                                        Text(r.detail).font(Txt.small).foregroundStyle(Palette.muted)
                                    }
                                }
                            } second: {
                                PillButton(title: r.action, kind: r.ok ? .soft : .blue, height: 40) { nav.go(r.route) }
                            }
                            .padding(.vertical, 10)
                        }
                    }
                    if !beside {
                        VStack(spacing: 0) {
                            ForEach(MenuPage.all(me, p, app, unread: member.unread, spins: work.sender.waiting.count)) { m in
                                menu(m.title, sub: m.sub, icon: m.icon, badge: m.badge) {
                                    if let route = m.route { nav.go(route) } else if let page = m.elsewhere ?? m.web.map({ app.web($0) }) { openURL(page) }
                                }
                            }
                        }
                    }
                    VStack(alignment: .leading, spacing: 12) {
                        Text("Selling.").font(Txt.d3).tracking(-1).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
                        Text(app.words.account?.sellingLine ?? "").font(Txt.muted).foregroundStyle(Palette.muted)
                        Beside {
                            PillButton(title: app.words.header["list"] ?? "", icon: .plus, height: 46) { nav.push(.listItem(id: nil)) }
                            PillButton(title: "My listings", kind: .soft, height: 46) { nav.go(.myListings(tab: nil)) }
                        }
                    }
                    if !beside {
                        VStack(spacing: 0) {
                            menu("Help", icon: .doc) { nav.go(.help(anchor: nil)) }
                            menu(app.words.header[signingOut ? "loggingOut" : "logOut"] ?? "", icon: .back) {
                                signingOut = true
                                Task {
                                    await member.signOut()
                                    signingOut = false
                                    nav.tab = .discover
                                }
                            }
                            menu("Delete my account", icon: .close, tint: Palette.badInk) { nav.go(.deleteAccount) }
                        }
                    }
                }
                .padding(.horizontal, Metrics.gutter)
                .padding(.vertical, 20)
            } else {
                LoadingView()
            }
        }
        .background(Palette.bg)
        .toolbar(.hidden, for: .navigationBar)
        .refreshing { await member.load() }
        .task { await member.load() }
    }

    private func status(_ me: Me, _ p: Profile) -> some View {
        let s = Words.accountStatus(detailsDone: p.detailsDone, mobileVerified: p.mobileVerified, balance: p.balance, missing: me.missing.count, min: member.minTopup)
        return VStack(alignment: .leading, spacing: 8) {
            Text(s.title).font(Txt.h).foregroundStyle(Palette.ink)
            Text(s.body).font(Txt.body).foregroundStyle(Palette.ink)
            if p.suspended { NoticeBox(text: Words.suspendedLine(p.suspendedReason)) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(24)
        .filled(me.missing.isEmpty ? Palette.mint : Palette.sun, radius: Metrics.card)
    }

    private func menu(_ title: String, sub: String? = nil, icon: Ico, badge: Int? = nil, tint: Color = Palette.ink, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            MenuRow(title: title, sub: sub, icon: icon, badge: badge, tint: tint)
        }
        .buttonStyle(PressStyle())
        .overlay(alignment: .bottom) { Divider() }
    }
}

/// The member's details and the account's settings: name and address, their member name, their membership (a business's
/// name, ABN and GST, or switching to one for good: migration 87), a new password and a new email.
struct DetailsView: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    @State private var details = Details()
    @State private var dob = Date()
    @State private var dobChosen = false
    @State private var errors: [String: String] = [:]
    @State private var memberName = ""
    @State private var company = ""
    @State private var abn = ""
    @State private var gst = false
    /// A personal member filling in their business to switch, and their word that it's for good.
    @State private var switching = false
    @State private var agree = false
    @State private var password = ""
    @State private var email = ""
    /// A code went to the new email (our own sign-in): it's entered here.
    @State private var emailCodeSent = false
    @State private var emailCode = ""
    @State private var message: (text: String, ok: Bool)?
    @State private var busy = false
    @State private var filled = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 28) {
                ScreenHead(title: "Your details.", sub: app.words.join("detailsSub"))
                if let message { NoticeBox(text: message.text, ok: message.ok) }
                VStack(alignment: .leading, spacing: 16) {
                    DetailsFields(details: $details, dob: $dob, dobChosen: $dobChosen, errors: errors)
                    PillButton(title: busy ? "Saving…" : "Save my details", wide: true) { Task { await saveDetails() } }.disabled(busy)
                    Text("A new mobile number needs its code again before you can bid.").font(Txt.small).foregroundStyle(Palette.muted)
                }
                settingsPanel("Member name.") {
                    Text("Shown on your listings, your profile and your feedback. You can change it once every 30 days.").font(Txt.small).foregroundStyle(Palette.muted)
                    FieldBox(label: "Member name", text: $memberName, kind: .email)
                    PillButton(title: "Save member name", kind: .soft) { Task { await act { try await app.api.setMemberName(memberName.trimmingCharacters(in: .whitespaces)); return "Member name saved." } } }
                }
                if let ms = app.words.account?.membership { membershipPanel(ms) }
                settingsPanel("Change password") {
                    FieldBox(label: "New password (\(app.words.passwordMin)+ characters)", text: $password, kind: .newPassword)
                    PillButton(title: "Change password", kind: .soft) {
                        guard password.count >= app.words.passwordMin else {
                            message = (app.words.auth("shortPassword"), false)
                            return
                        }
                        Task {
                            await act {
                                let said = try await app.api.setPassword(password)
                                password = ""
                                return said.isEmpty ? app.words.auth("passwordChanged") : said
                            }
                        }
                    }
                }
                settingsPanel("Change email") {
                    if emailCodeSent {
                        FieldBox(label: app.words.label("code"), text: $emailCode, kind: .code, placeholder: "••••••")
                        Beside {
                            PillButton(title: app.words.label("continue"), kind: .soft) {
                                let digits = emailCode.filter(\.isNumber)
                                guard digits.count == 6 else {
                                    message = (app.words.auth("sixDigits"), false)
                                    return
                                }
                                Task {
                                    await act {
                                        let said = try await app.api.confirmEmail(code: digits)
                                        emailCodeSent = false
                                        emailCode = ""
                                        email = ""
                                        return said.isEmpty ? app.words.auth("emailChanged") : said
                                    }
                                }
                            }
                            PillButton(title: app.words.label("back"), kind: .white) { emailCodeSent = false }
                        }
                    } else {
                        FieldBox(label: "New email", text: $email, kind: .email)
                        PillButton(title: "Change email", kind: .soft) {
                            let e = email.trimmingCharacters(in: .whitespacesAndNewlines)
                            guard e.range(of: app.words.emailPattern, options: .regularExpression) != nil else {
                                message = (app.words.auth("badEmail"), false)
                                return
                            }
                            Task {
                                await act {
                                    let change = try await app.api.changeEmail(e)
                                    // our own sign-in emails a code to the new address, entered here; Supabase's emails links
                                    if change.code { emailCodeSent = true }
                                    let said = change.message ?? ""
                                    return said.isEmpty ? app.words.auth("emailCheck", ["email": e, "old": member.me?.user?.email ?? ""]) : said
                                }
                            }
                        }
                    }
                }
            }
            .padding(.horizontal, Metrics.gutter)
            .padding(.vertical, 20)
        }
        .scrollDismissesKeyboard(.interactively)
        .background(Palette.bg)
        .navigationTitle("Your details")
        .navigationBarTitleDisplayMode(.inline)
        .task {
            guard !filled else { return }
            filled = true
            let me = await member.load()
            details = Details(me?.profile)
            memberName = me?.memberName ?? ""
            company = me?.profile?.companyName ?? ""
            abn = me?.profile?.abn ?? ""
            gst = me?.profile?.gstRegistered ?? false
        }
    }

    private func settingsPanel<Content: View>(_ title: String, @ViewBuilder content: () -> Content) -> some View {
        Panel(fill: Palette.panel) {
            Text(title).font(Txt.title).foregroundStyle(Palette.ink)
            content()
        }
    }

    /// Personal or business (migration 87): a business keeps its details up to date; a personal member switches, for good.
    private func membershipPanel(_ ms: MembershipWords) -> some View {
        let business = member.profile?.isBusiness == true
        return settingsPanel(ms["title"]) {
            Text(business ? ms["business"] : ms["personal"]).font(Txt.strong).foregroundStyle(Palette.ink)
            Text(Words.membershipLine(member.profile?.membership, since: member.profile?.businessSince, words: ms)).font(Txt.small).foregroundStyle(Palette.muted)
            if business || switching {
                if !business { Text("\(ms["switchTitle"]) \(ms["switchLine"])").font(Txt.small).foregroundStyle(Palette.ink2) }
                FieldBox(label: ms["name"], text: $company, kind: .text)
                FieldBox(label: ms["abn"], text: $abn, hint: ms["abnHint"], kind: .number)
                Toggle(isOn: $gst) { Text(ms["gst"]).font(Txt.small).foregroundStyle(Palette.ink2) }.toggleStyle(TickStyle())
                if !business {
                    Toggle(isOn: $agree) { Text(ms["switchAgree"]).font(Txt.small).foregroundStyle(Palette.ink2) }.toggleStyle(TickStyle())
                }
                Beside {
                    PillButton(title: business ? ms["save"] : ms["switchGo"], kind: .soft) {
                        guard business || agree else {
                            message = (ms["agreeError"], false)
                            return
                        }
                        Task {
                            await act {
                                try await app.api.saveBusiness(company: company, abn: abn, gst: gst, switching: !business)
                                switching = false
                                return business ? ms["saved"] : ms["switched"]
                            }
                        }
                    }
                    if !business { PillButton(title: ms["notNow"], kind: .white) { switching = false } }
                }
            } else {
                Text("\(ms["switchTitle"]) \(ms["switchLine"])").font(Txt.small).foregroundStyle(Palette.ink2)
                PillButton(title: ms["switchGo"], kind: .soft) { switching = true }
            }
        }
    }

    private func saveDetails() async {
        details.dob = dobChosen && Birthday.asked(member.profile, details, refused: errors["dob"] != nil) ? JoinFlow.text(dob) : ""
        busy = true
        defer { busy = false }
        do {
            // the business's details are the Membership panel's (saved on their own)
            var mine = details
            mine.business = false
            try await app.api.saveDetails(mine)
            errors = [:]
            details.dob = ""
            dobChosen = false
            message = ("Your details are saved.", true)
            await member.load()
        } catch let f as APIFailure where !f.fields.isEmpty {
            errors = f.fields
            message = nil
        } catch {
            message = (member.words(error), false)
        }
    }

    private func act(_ work: @escaping () async throws -> String) async {
        busy = true
        defer { busy = false }
        do {
            message = (try await work(), true)
            await member.load()
        } catch {
            message = (member.words(error), false)
        }
    }
}

/// Deleting the account (the App Store requires it in the app): what has to finish first, what we delete and keep, then
/// DELETE typed to confirm.
struct DeleteAccountView: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    @Environment(Navigator.self) private var nav
    @State private var blockers: [String]?
    @State private var typed = ""
    @State private var error: String?
    @State private var busy = false

    var body: some View {
        let w = app.words.deleteAccount
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                ScreenHead(title: "Delete your account.")
                if let blockers {
                    if blockers.isEmpty {
                        Text(app.words.account?.settings["deleteConfirm"] ?? "").font(Txt.body).foregroundStyle(Palette.ink)
                        FieldBox(label: app.words.account?.settings["deleteType"] ?? "Type DELETE to confirm.", text: $typed, kind: .email)
                        Text(w["confirm"] ?? "").font(Txt.small).foregroundStyle(Palette.muted)
                        if let error { NoticeBox(text: error) }
                        PillButton(title: busy ? "Deleting…" : "Delete my account", kind: .danger, wide: true) { Task { await delete() } }
                            .disabled(busy)
                    } else {
                        NoticeBox(text: Words.fill(app.words.account?.settings["deleteBlocked"] ?? "", ["blockers": blockers.joined(separator: " ")]))
                    }
                } else {
                    LoadingView()
                }
                Panel(fill: Palette.panel) {
                    Text(w["waitTitle"] ?? "").font(Txt.title).foregroundStyle(Palette.ink)
                    Text(w["wait"] ?? "").font(Txt.small).foregroundStyle(Palette.ink2)
                }
                Panel(fill: Palette.panel) {
                    Text(w["keepTitle"] ?? "").font(Txt.title).foregroundStyle(Palette.ink)
                    Text(w["keep"] ?? "").font(Txt.small).foregroundStyle(Palette.ink2)
                }
            }
            .padding(.horizontal, Metrics.gutter)
            .padding(.vertical, 20)
        }
        .background(Palette.bg)
        .navigationTitle("Delete account")
        .navigationBarTitleDisplayMode(.inline)
        .task {
            do {
                blockers = try await app.api.deletionBlockers()
            } catch {
                self.error = member.words(error)
                blockers = []
            }
        }
    }

    private func delete() async {
        guard typed.trimmingCharacters(in: .whitespaces) == "DELETE" else {
            error = app.words.account?.settings["deleteType"] ?? "Type DELETE to confirm."
            return
        }
        busy = true
        defer { busy = false }
        do {
            try await app.api.deleteAccount()
            member.forget()
            nav.account = []
            nav.tab = .discover
        } catch let f as APIFailure where !f.blockers.isEmpty {
            blockers = f.blockers
        } catch {
            self.error = member.words(error)
        }
    }
}
