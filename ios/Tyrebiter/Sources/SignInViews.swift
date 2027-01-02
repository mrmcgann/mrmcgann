import AuthenticationServices
import SwiftUI
import TyrebiterKit
import UIKit
import UniformTypeIdentifiers

/// This phone's passkeys, through Apple's own prompt (AuthenticationServices): the API's options in, what the passkey
/// signed or made out, as the API reads it (the kit's PasskeyJSON). The website's domain is the relying party, shared
/// with the app by its apple-app-site-association (webcredentials).
@MainActor
final class PasskeyAgent: NSObject {
    enum Failure: Error { case unreadable, busy }

    private var waiting: CheckedContinuation<JSON, Error>?
    private var controller: ASAuthorizationController?

    /// The member's passkey signs the API's challenge (Face ID, Touch ID or the passcode).
    func sign(_ options: JSON, site: URL) async throws -> JSON {
        guard let ask = PasskeyJSON.request(options, site: site.host() ?? "") else { throw Failure.unreadable }
        let request = ASAuthorizationPlatformPublicKeyCredentialProvider(relyingPartyIdentifier: ask.site).createCredentialAssertionRequest(challenge: ask.challenge)
        request.allowedCredentials = ask.allowed.map { ASAuthorizationPlatformPublicKeyCredentialDescriptor(credentialID: $0) }
        request.userVerificationPreference = .required
        return try await run(request)
    }

    /// A new passkey for this member, made and kept by the phone (in iCloud Keychain, when it's on).
    func create(_ options: JSON, site: URL) async throws -> JSON {
        guard let make = PasskeyJSON.creation(options, site: site.host() ?? "") else { throw Failure.unreadable }
        let request = ASAuthorizationPlatformPublicKeyCredentialProvider(relyingPartyIdentifier: make.site)
            .createCredentialRegistrationRequest(challenge: make.challenge, name: make.userName, userID: make.userId)
        request.userVerificationPreference = .required
        if #available(iOS 17.4, *) {
            request.excludedCredentials = make.excluded.map { ASAuthorizationPlatformPublicKeyCredentialDescriptor(credentialID: $0) }
        }
        return try await run(request)
    }

    /// The prompt was closed, or no passkey was chosen: nothing to say.
    static func cancelled(_ error: Error) -> Bool {
        (error as? ASAuthorizationError)?.code == .canceled
    }

    private func run(_ request: ASAuthorizationRequest) async throws -> JSON {
        guard waiting == nil else { throw Failure.busy }
        return try await withCheckedThrowingContinuation { (done: CheckedContinuation<JSON, Error>) in
            waiting = done
            let c = ASAuthorizationController(authorizationRequests: [request])
            c.delegate = self
            c.presentationContextProvider = self
            controller = c
            c.performRequests()
        }
    }

    private func finish(_ result: Result<JSON, Error>) {
        let done = waiting
        waiting = nil
        controller = nil
        done?.resume(with: result)
    }
}

extension PasskeyAgent: @preconcurrency ASAuthorizationControllerDelegate, @preconcurrency ASAuthorizationControllerPresentationContextProviding {
    func authorizationController(controller: ASAuthorizationController, didCompleteWithAuthorization authorization: ASAuthorization) {
        switch authorization.credential {
        case let a as ASAuthorizationPlatformPublicKeyCredentialAssertion:
            finish(.success(PasskeyJSON.assertion(id: a.credentialID, clientData: a.rawClientDataJSON, authenticatorData: a.rawAuthenticatorData ?? Data(),
                                                  signature: a.signature ?? Data(), userHandle: a.userID)))
        case let r as ASAuthorizationPlatformPublicKeyCredentialRegistration:
            if let attestation = r.rawAttestationObject {
                finish(.success(PasskeyJSON.registration(id: r.credentialID, clientData: r.rawClientDataJSON, attestationObject: attestation)))
            } else {
                finish(.failure(Failure.unreadable))
            }
        default:
            finish(.failure(Failure.unreadable))
        }
    }

    func authorizationController(controller: ASAuthorizationController, didCompleteWithError error: Error) {
        finish(.failure(error))
    }

    func presentationAnchor(for controller: ASAuthorizationController) -> ASPresentationAnchor {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        if let key = scenes.flatMap(\.windows).first(where: \.isKeyWindow) { return key }
        if let scene = scenes.first { return ASPresentationAnchor(windowScene: scene) }
        return ASPresentationAnchor()
    }
}

/// A login's second step (the website's SecondStep): after the password, or a forgotten password's code, the first way
/// the API offers (a passkey, the authenticator app's code, a code to their mobile by WhatsApp or text message, the other
/// way a tap away, an emailed code for a new phone); "Use another way" lists the rest, and picking one starts it (the
/// passkey's prompt, a code sent). Back to the start when it's run out. `bare`: inside the check before something that matters
/// (FreshSheet), which has the heading, so the words are about carrying on.
struct SecondStepView: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    let check: SecondStepCheck
    var bare = false
    /// Right: logged in (true: a forgotten password's, so a new password comes next).
    let done: (Bool) -> Void
    /// It ran out, or was tried too often: back to the start, with these words.
    let restart: (String) -> Void
    @State private var chosen: String?
    @State private var sentTo: String?
    /// Which way a code to their mobile went, once one has.
    @State private var sentBy: String?
    @State private var code = ""
    @State private var error: String?
    @State private var notice: String?
    @State private var busy = false
    @State private var choosing = false
    @State private var passkeys = PasskeyAgent()

    /// Every iPhone and iPad this app runs on (iOS 17) has passkeys.
    private var usable: [String] { check.usable(passkeys: true) }
    private var method: String { chosen ?? usable.first ?? "email" }
    private var others: [String] { usable.filter { $0 != method } }
    /// Where the code went: a new one's, else the API's when it sent one for this way at login.
    private var to: String? { sentTo ?? (method == check.methods.first ? check.to : nil) }
    /// Which way a code to their mobile went: a new one's, else the API's when it sent one at login.
    private var by: String? { sentBy ?? (method == check.methods.first ? check.channel : nil) }
    /// The other way a code to their mobile can go, while both are on offer.
    private var other: String? { check.other(than: by) }
    /// No code went as they logged in, and why: said until one has gone or they've picked another way, which is there to pick.
    private var trouble: String? { chosen == nil && to == nil ? check.trouble : nil }

    private func label(_ key: String) -> String { app.words.label(key) }

    private func way(_ m: String) -> String {
        switch m {
        case "passkey": label("checkPasskey")
        case "totp": label("checkApp")
        case "sms": label(check.mine == "whatsapp" ? "checkWhatsAppSend" : "checkSmsSend")
        default: label("checkRecovery")
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            if !bare { Text(label("checkTitle") + ".").font(Txt.d2).tracking(-1.2).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader) }
            if method == "passkey" {
                Text(app.words.auth(bare ? "freshPasskeyAsk" : "checkPasskeyAsk")).font(Txt.muted).foregroundStyle(Palette.muted)
                PillButton(title: busy ? label("checking") : label("checkPasskey"), wide: true, height: 58) { Task { await usePasskey() } }.disabled(busy)
            } else if method == "sms" && to == nil {
                Text(app.words.auth(check.mine == "whatsapp" ? "checkWhatsAppAsk" : "checkSmsAsk")).font(Txt.muted).foregroundStyle(Palette.muted)
                PillButton(title: label(check.mine == "whatsapp" ? "checkWhatsAppSend" : "checkSmsSend"), wide: true, height: 58) { Task { await send() } }.disabled(busy)
            } else {
                Text(prompt).font(Txt.muted).foregroundStyle(Palette.muted)
                if method == "recovery" {
                    FieldBox(label: label("recoveryCode"), text: $code, kind: .email, placeholder: "xxxxx-xxxxx")
                } else {
                    FieldBox(label: label("code"), text: $code, kind: .code, placeholder: "••••••")
                }
                PillButton(title: busy ? label("checking") : label("continue"), wide: true, height: 58) { Task { await submit() } }.disabled(busy)
            }
            if let error { NoticeBox(text: error) } else if let trouble { NoticeBox(text: trouble) }
            if let notice { NoticeBox(text: notice, ok: true) }
            if method == "email" || (method == "sms" && to != nil) {
                Button(label("sendCode")) { Task { await send() } }.font(Txt.strong).foregroundStyle(Palette.blue).buttonStyle(LinkStyle()).inTheMiddle()
            }
            if method == "sms", let other {
                Button(label(other == "whatsapp" ? "sendWhatsAppInstead" : "sendSmsInstead")) { Task { await send(other) } }
                    .font(Txt.strong).foregroundStyle(Palette.blue).buttonStyle(LinkStyle()).inTheMiddle().disabled(busy)
            }
            if !others.isEmpty {
                if choosing || trouble != nil {
                    ForEach(others, id: \.self) { m in
                        PillButton(title: way(m), kind: .soft, wide: true) { Task { await pick(m) } }
                    }
                } else {
                    Button(label("checkOther")) { choosing = true }.font(Txt.strong).foregroundStyle(Palette.muted).buttonStyle(LinkStyle()).inTheMiddle()
                }
            }
        }
    }

    private var prompt: String {
        switch method {
        case "email": app.words.auth(bare ? "freshEmail" : "checkEmail", ["to": to ?? ""])
        case "sms": app.words.auth(by == "whatsapp" ? (bare ? "freshWhatsApp" : "checkWhatsApp") : (bare ? "freshSms" : "checkSms"), ["to": to ?? ""])
        case "recovery": app.words.auth("recoveryEnter")
        default: app.words.auth("checkTotp")
        }
    }

    private func pick(_ m: String) async {
        chosen = m
        sentTo = nil
        sentBy = nil
        code = ""
        choosing = false
        error = nil
        notice = nil
        if m == "passkey" { await usePasskey() }
        if m == "sms" { await send() }
    }

    private func fail(_ e: Error) {
        if let f = e as? APIFailure, f.code == "check_expired" {
            restart(f.message)
            return
        }
        error = member.words(e)
    }

    /// The emailed code again, or a code to their mobile (where and which way it went come back): the way given (the
    /// other way), else the way the last one went, else theirs.
    private func send(_ channel: String? = nil) async {
        let again = method == "email" || (to != nil && channel == nil)
        let way = method == "sms" ? channel ?? by : nil
        busy = true
        defer { busy = false }
        error = nil
        notice = nil
        do {
            let sent = try await app.api.checkSend(ticket: check.ticket, method: method, channel: way)
            if let t = sent.to { sentTo = t }
            if let b = sent.channel ?? way { sentBy = b }
            if again { notice = app.words.auth("newCode") }
        } catch {
            fail(error)
        }
    }

    private func submit() async {
        let typed = method == "recovery" ? code.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() : code.filter(\.isNumber)
        if method == "recovery" ? typed.filter({ $0.isLetter || $0.isNumber }).count != 10 : typed.count != 6 {
            error = method == "recovery" ? app.words.auth("recoveryEnter") : method == "totp" ? app.words.auth("totpEnter") : app.words.auth("sixDigits")
            return
        }
        busy = true
        defer { busy = false }
        error = nil
        do {
            done(try await app.api.check(ticket: check.ticket, method: method, code: typed).reset)
        } catch {
            fail(error)
        }
    }

    /// The member's passkey signs this login's challenge.
    private func usePasskey() async {
        busy = true
        defer { busy = false }
        error = nil
        do {
            let sent = try await app.api.checkSend(ticket: check.ticket, method: "passkey")
            guard let options = sent.options else { throw PasskeyAgent.Failure.unreadable }
            let credential = try await passkeys.sign(options, site: app.site)
            done(try await app.api.check(ticket: check.ticket, passkey: credential).reset)
        } catch let e where PasskeyAgent.cancelled(e) {
            // closed: nothing to say
        } catch let f as APIFailure {
            fail(f)
        } catch {
            self.error = app.words.auth("passkeyFailed")
        }
    }
}

/// Log-in and security (the website's /account/security), the reference site's way: the second steps a member has, which is asked
/// for first, and their recovery codes; then everywhere they're logged in, each theirs to log out, and what's been changed
/// lately. Changing anything needs them to show it's them first, asked for as it's needed (FreshCheck.swift); the first step
/// added comes with ten recovery codes, shown once; every change to how they log in is emailed to them. A passkey and codes to
/// their mobile (by WhatsApp or text message, moved to the other way or a new mobile) are added here; an authenticator app on
/// the website, where its QR code can be scanned.
struct SecurityView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.bigWords) private var big
    @Environment(MemberSession.self) private var member
    @Environment(\.openURL) private var openURL
    @Environment(\.dismiss) private var dismiss
    @State private var page: SecurityPage?
    @State private var error: String?
    /// Where and which way codes to their mobile are going, while they're being added (or moved).
    @State private var smsTo: CodeSent?
    @State private var smsCode = ""
    /// New recovery codes, shown once.
    @State private var codes: [String]?
    @State private var copied = false
    /// What the last one said: logged out there, or everywhere else.
    @State private var said: String?
    @State private var busy = false
    @State private var passkeys = PasskeyAgent()

    private func w(_ key: String, _ blanks: [String: String] = [:]) -> String { app.words.security(key, blanks) }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                ScreenHead(title: w("heading"), sub: w("lede"))
                if let page {
                    steps(page)
                    if let codes {
                        recoveryCodes(codes)
                    } else if !page.steps.isEmpty {
                        Panel(fill: Palette.panel) {
                            Text(w("recoveryHeading")).font(Txt.title).foregroundStyle(Palette.ink)
                            Text(w("recoveryLeft", ["n": String(page.recoveryLeft)])).font(Txt.muted).foregroundStyle(Palette.muted)
                            PillButton(title: w("recoveryNew"), kind: .white) { Task { await act { codes = try await app.api.newRecoveryCodes() } } }.disabled(busy)
                        }
                    }
                    if codes == nil { adding(page) }
                    if let error { NoticeBox(text: error) }
                    whereThey(page)
                    changed(page)
                } else if let error {
                    NoticeBox(text: error)
                } else {
                    LoadingView()
                }
            }
            .padding(.horizontal, Metrics.gutter)
            .padding(.vertical, 20)
        }
        .scrollDismissesKeyboard(.interactively)
        .background(Palette.bg)
        .navigationTitle(w("title"))
        .navigationBarTitleDisplayMode(.inline)
        .task { await load() }
    }

    @ViewBuilder
    private func steps(_ page: SecurityPage) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(w("stepsHeading")).font(Txt.title).foregroundStyle(Palette.ink)
            if page.steps.isEmpty { Text(w("none")).font(Txt.muted).foregroundStyle(Palette.muted) }
            ForEach(page.steps) { f in
                Panel {
                    Text(SecurityLines.name(f.kind, name: f.name, phone: f.phone, channel: f.channel, labels: app.words.authLabels)).font(Txt.strong).foregroundStyle(Palette.ink)
                    Text(SecurityLines.line(created: f.created, used: f.used, words: app.words.loginSecurity)).font(Txt.small).foregroundStyle(Palette.muted)
                    if page.kinds > 1 && f.kind == page.first {
                        Text(w("first")).font(Txt.label).foregroundStyle(Palette.ink)
                    }
                    if f.kind == "sms" && f.current == false {
                        Text(w("notCurrent")).font(Txt.small).foregroundStyle(Palette.badInk)
                    }
                    if page.kinds > 1 && f.kind != page.first {
                        Button(w("makeFirst")) { Task { await act { try await app.api.setFirst(kind: f.kind) } } }.font(Txt.strong).foregroundStyle(Palette.blue).buttonStyle(LinkStyle()).disabled(busy)
                    }
                    if f.kind == "sms" && f.current == false {
                        Button(w("useNewMobile")) { Task { await startCodes(f.channel ?? "sms") } }.font(Txt.strong).foregroundStyle(Palette.blue).buttonStyle(LinkStyle()).disabled(busy)
                    } else if f.kind == "sms" && page.whatsApp {
                        Button(w(f.channel == "whatsapp" ? "toSms" : "toWhatsApp")) { Task { await startCodes(f.channel == "whatsapp" ? "sms" : "whatsapp") } }
                            .font(Txt.strong).foregroundStyle(Palette.blue).buttonStyle(LinkStyle()).disabled(busy)
                    }
                    Button(w("remove")) { Task { await act { try await app.api.removeFactor(f.id) } } }.font(Txt.strong).foregroundStyle(Palette.badInk).buttonStyle(LinkStyle()).disabled(busy)
                }
            }
        }
    }

    private func recoveryCodes(_ list: [String]) -> some View {
        Panel {
            Text(w("recoveryShow")).font(Txt.title).foregroundStyle(Palette.ink)
            Text(w("recoveryKeep")).font(Txt.muted).foregroundStyle(Palette.muted)
            LazyVGrid(columns: Array(repeating: GridItem(.flexible()), count: big ? 1 : 2), alignment: .leading, spacing: 8) {
                ForEach(list, id: \.self) { Text($0).font(.system(.body, design: .monospaced)).foregroundStyle(Palette.ink).textSelection(.enabled) }
            }
            Beside {
                PillButton(title: copied ? w("copied") : w("copy"), kind: .soft) {
                    // for this device alone, and not for long: whoever has one of these can get past the second step
                    UIPasteboard.general.setItems([[UTType.plainText.identifier: list.joined(separator: "\n")]], options: [.localOnly: true, .expirationDate: Date().addingTimeInterval(600)])
                    copied = true
                }
                PillButton(title: w("recoveryDone"), kind: .dark) { codes = nil }
            }
        }
    }

    /// Everywhere they're logged in, this device first as the API gives them, and each of the others theirs to log out.
    @ViewBuilder
    private func whereThey(_ page: SecurityPage) -> some View {
        if !page.sessions.isEmpty {
            VStack(alignment: .leading, spacing: 10) {
                Text(w("whereHeading")).font(Txt.title).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
                Text(w("whereLede")).font(Txt.muted).foregroundStyle(Palette.muted)
                ForEach(page.sessions) { s in
                    Panel {
                        Text(SecurityLines.sessionName(s.device, words: app.words.loginSecurity)).font(Txt.strong).foregroundStyle(Palette.ink)
                        Text(SecurityLines.sessionLine(began: s.began, seen: s.seen, place: s.place, places: app.words.statePlaces, words: app.words.loginSecurity, now: app.now()))
                            .font(Txt.small).foregroundStyle(Palette.muted)
                        if s.here {
                            Text(w("here")).font(Txt.label).foregroundStyle(Palette.ink)
                        } else {
                            Button(w("logOut")) { Task { await logOut(s.id) } }.font(Txt.strong).foregroundStyle(Palette.badInk).buttonStyle(LinkStyle()).disabled(busy)
                                .accessibilityLabel("\(w("logOut")), \(SecurityLines.sessionName(s.device, words: app.words.loginSecurity))")
                        }
                    }
                }
                if page.sessions.contains(where: { !$0.here }) { PillButton(title: w("logOutRest"), kind: .soft) { Task { await logOut(nil) } }.disabled(busy) }
                if let said { NoticeBox(text: said, ok: true) }
            }
        }
    }

    @ViewBuilder
    private func changed(_ page: SecurityPage) -> some View {
        if !page.changes.isEmpty {
            VStack(alignment: .leading, spacing: 10) {
                Text(w("changesHeading")).font(Txt.title).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
                Text(w("changesLede")).font(Txt.muted).foregroundStyle(Palette.muted)
                Panel {
                    ForEach(Array(page.changes.enumerated()), id: \.offset) { _, c in
                        VStack(alignment: .leading, spacing: 2) {
                            Text(SecurityLines.changeTitle(c.kind, c.what, changes: app.words.accountChanges)).font(Txt.strong).foregroundStyle(Palette.ink)
                            Text(SecurityLines.changeLine(at: c.at, device: c.device, place: c.place, places: app.words.statePlaces, now: app.now()))
                                .font(Txt.small).foregroundStyle(Palette.muted)
                        }
                        .accessibilityElement(children: .combine)
                    }
                }
            }
        }
    }

    @ViewBuilder
    private func adding(_ page: SecurityPage) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(w("addHeading")).font(Txt.title).foregroundStyle(Palette.ink)
            if let smsTo {
                Panel(fill: Palette.panel) {
                    Text(w(smsTo.channel == "whatsapp" ? "whatsAppSent" : "smsSent", ["to": smsTo.to])).font(Txt.muted).foregroundStyle(Palette.ink)
                    FieldBox(label: app.words.label("code"), text: $smsCode, kind: .code, placeholder: "••••••")
                    Beside {
                        PillButton(title: busy ? app.words.label("checking") : app.words.label("continue")) { Task { await verifySms() } }.disabled(busy)
                        PillButton(title: app.words.label("back"), kind: .white) { self.smsTo = nil }
                    }
                    if page.whatsApp {
                        // no WhatsApp: the same code by text message (or back the other way)
                        Button(app.words.label(smsTo.channel == "whatsapp" ? "sendSmsInstead" : "sendWhatsAppInstead")) {
                            Task { await startCodes(smsTo.channel == "whatsapp" ? "sms" : "whatsapp") }
                        }.font(Txt.strong).foregroundStyle(Palette.blue).buttonStyle(LinkStyle()).disabled(busy)
                    }
                }
            } else {
                option(w("addPasskey"), w("passkeyNote"), button: w("addPasskey")) { Task { await addPasskey() } }
                if !page.has("sms") {
                    if page.whatsApp {
                        Panel(fill: Palette.panel) {
                            Text(w("addSms")).font(Txt.strong).foregroundStyle(Palette.ink)
                            Text(w("phoneNote")).font(Txt.small).foregroundStyle(Palette.muted)
                            Text(w("whatsAppOptIn")).font(Txt.small).foregroundStyle(Palette.muted)
                            VStack(alignment: .leading, spacing: 10) {
                                PillButton(title: w("addWhatsApp"), kind: .dark, height: 44) { Task { await startCodes("whatsapp") } }.disabled(busy)
                                PillButton(title: w("addText"), kind: .white, height: 44) { Task { await startCodes("sms") } }.disabled(busy)
                            }
                        }
                    } else {
                        option(w("addSms"), w("smsNote"), button: w("addSms")) { Task { await startCodes("sms") } }
                    }
                }
                if !page.has("totp") {
                    option(w("addTotp"), w("totpApp"), button: w("totpOpen"), kind: .white) { openURL(app.web("/account/security")) }
                }
            }
        }
    }

    private func option(_ title: String, _ note: String, button: String, kind: ButtonKind = .dark, action: @escaping () -> Void) -> some View {
        Panel(fill: Palette.panel) {
            Text(title).font(Txt.strong).foregroundStyle(Palette.ink)
            Text(note).font(Txt.small).foregroundStyle(Palette.muted)
            PillButton(title: button, kind: kind, height: 44, action: action).disabled(busy)
        }
    }

    private func load() async {
        do {
            page = try await app.api.security()
        } catch let f as APIFailure where f.status == 404 {
            // our own sign-in isn't on yet: there's nothing to change here
            dismiss()
        } catch {
            self.error = member.words(error)
        }
    }

    /// One change: the page read again after it, or the API's refusal in its words.
    private func act(_ work: () async throws -> Void) async {
        busy = true
        defer { busy = false }
        error = nil
        do {
            try await work()
            await load()
        } catch {
            self.error = member.words(error)
        }
    }

    /// Logged out there, or everywhere but here.
    private func logOut(_ id: String?) async {
        said = nil
        await act { said = try await app.api.logOutThere(id) }
    }

    /// Codes to their checked mobile, the way chosen (again: the other way, or their new mobile): the first one sent.
    private func startCodes(_ channel: String) async {
        await act { smsTo = try await app.api.smsStart(channel: channel) }
    }

    private func verifySms() async {
        let digits = smsCode.filter(\.isNumber)
        guard digits.count == 6, let way = smsTo?.channel else {
            error = app.words.auth("sixDigits")
            return
        }
        await act {
            let fresh = try await app.api.smsVerify(code: digits, channel: way)
            smsTo = nil
            smsCode = ""
            if !fresh.isEmpty { codes = fresh }
        }
    }

    /// A passkey made by this phone (Face ID, Touch ID or the passcode), kept by the API under the phone's name.
    private func addPasskey() async {
        busy = true
        defer { busy = false }
        error = nil
        do {
            let start = try await app.api.passkeyAddStart()
            let credential = try await passkeys.create(start.options, site: app.site)
            // named for the phone that made it ("iPhone", "iPad"), as the website names one for its browser
            let fresh = try await app.api.passkeyAddFinish(ticket: start.ticket, credential: credential, name: UIDevice.current.model)
            if !fresh.isEmpty { codes = fresh }
            await load()
        } catch let e where PasskeyAgent.cancelled(e) {
            // closed: nothing to say
        } catch let f as APIFailure {
            error = member.words(f)
        } catch {
            self.error = app.words.auth("passkeyFailed")
        }
    }
}
