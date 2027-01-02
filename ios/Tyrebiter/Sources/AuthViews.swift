import SwiftUI
import TyrebiterKit

extension SharedWords {
    /// One of joining's words ("accountTitle"), with its blanks filled.
    func join(_ key: String, _ blanks: [String: String] = [:]) -> String { Words.fill(join?[key] ?? "", blanks) }

    /// A screen's heading beside its form: the plain words, then the words in the serif.
    func side(_ key: String) -> (String, String) {
        let s = join?.side[key] ?? []
        return (s.first ?? "", s.count > 1 ? s[1] : "")
    }
}

/// Signing in, joining and a forgotten password, over whatever's on screen, each leading to the others.
struct AuthFlow: View {
    @Environment(\.dismiss) private var dismiss
    @State private var screen: AuthSheet
    /// An email to carry from one to the next (signing in to the code that confirms it, say).
    @State private var email = ""
    @State private var confirming = false

    /// Logging in is two boxes and a button; joining is longer.
    private var height: SheetHeight { if case .join = screen { .tall } else { .medium } }

    init(start: AuthSheet) { _screen = State(initialValue: start) }

    var body: some View {
        NavigationStack {
            Group {
                switch screen {
                case .signIn:
                    SignInForm(email: $email) { next, confirm in
                        confirming = confirm
                        screen = next
                    }
                case let .join(step):
                    JoinFlow(step: step, email: $email, confirming: confirming)
                case .forgot:
                    ForgotForm(email: $email) { screen = $0 }
                }
            }
            .background(Palette.bg)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Close") { dismiss() }.font(Txt.strong)
                }
            }
            .navigationBarTitleDisplayMode(.inline)
        }
        .tint(Palette.blue)
        .sheetPage(height)
    }
}

/// The heading beside a form: "Welcome" and, in the serif, "back."
struct SideHeading: View {
    let words: (String, String)

    var body: some View {
        (Text(words.0 + " ").font(Txt.d2) + Text(words.1).font(.custom("Fraunces-SemiBoldItalic", size: 38, relativeTo: .largeTitle)).foregroundColor(Palette.blue))
            .tracking(-1.2)
            .foregroundStyle(Palette.ink)
            .accessibilityAddTraits(.isHeader)
    }
}

/// Signing in: email and password. An account whose email isn't confirmed yet goes to the code we emailed. With our own
/// sign-in a second step can come next (`SecondStepView`), and a passkey can log them in on its own.
struct SignInForm: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    @Environment(Navigator.self) private var nav
    @Binding var email: String
    /// Somewhere else in the flow: joining (with the email's code to enter), or a forgotten password.
    let go: (AuthSheet, Bool) -> Void
    @State private var password = ""
    @State private var error: String?
    @State private var busy = false
    /// The second step the API asked for, once the password was right.
    @State private var check: SecondStepCheck?
    /// Our own sign-in is on (/api/me's config): "Log in with a passkey" is offered.
    @State private var ownSignIn = false
    @State private var passkeys = PasskeyAgent()

    var body: some View {
        ScrollView {
            if let check {
                SecondStepView(check: check, done: { _ in Task { await loggedIn() } }, restart: { words in
                    self.check = nil
                    error = words
                })
                .padding(Metrics.gutter)
            } else {
                form
            }
        }
        .scrollDismissesKeyboard(.interactively)
        .task { ownSignIn = (try? await app.api.me())?.config?.ownSignIn ?? false }
    }

    private var form: some View {
        VStack(alignment: .leading, spacing: 18) {
            SideHeading(words: app.words.side("signin"))
            FieldBox(label: "Email", text: $email, kind: .email)
            FieldBox(label: "Password", text: $password, kind: .password)
            Button("Forgot your password?") { go(.forgot, false) }
                .font(Txt.strong).foregroundStyle(Palette.blue)
            if let error { NoticeBox(text: error) }
            PillButton(title: app.words.header[busy ? "loggingIn" : "logIn"] ?? "", wide: true, height: 58) { Task { await submit() } }
                .disabled(busy)
            if ownSignIn {
                PillButton(title: app.words.label("passkeyLogin"), kind: .soft, wide: true) { Task { await passkey() } }.disabled(busy)
            }
            HStack(spacing: 6) {
                Text("New to Tyrebiter?").font(Txt.muted).foregroundStyle(Palette.muted)
                Button("\(app.words.header["signUp"] ?? "") ›") { go(.join(step: 1), false) }.font(Txt.strong).foregroundStyle(Palette.blue)
            }
            Text(app.words.join?.note ?? "").font(Txt.small).foregroundStyle(Palette.muted)
        }
        .padding(Metrics.gutter)
    }

    /// Logged in (the password alone, a second step, or a passkey).
    private func loggedIn() async {
        error = nil
        await member.signedInNow()
        nav.signedIn()
    }

    /// A passkey alone: Apple's prompt asks which one, it signs our challenge, and they're logged in.
    private func passkey() async {
        busy = true
        defer { busy = false }
        error = nil
        do {
            let start = try await app.api.passkeyOptions()
            let credential = try await passkeys.sign(start.options, site: app.site)
            _ = try await app.api.passkeyLogIn(ticket: start.ticket, credential: credential)
            await loggedIn()
        } catch let e where PasskeyAgent.cancelled(e) {
            // closed: nothing to say
        } catch let f as APIFailure {
            error = member.words(f)
        } catch {
            self.error = app.words.auth("passkeyFailed")
        }
    }

    private func submit() async {
        let e = email.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !e.isEmpty, !password.isEmpty else {
            error = app.words.auth("enterBoth")
            return
        }
        busy = true
        defer { busy = false }
        do {
            let answer = try await app.api.signIn(email: e, password: password)
            if let c = answer.check {
                error = nil
                check = c
                return
            }
            await loggedIn()
        } catch let f as APIFailure where f.code == "confirm_email" {
            email = e
            go(.join(step: 1), true)
        } catch {
            self.error = member.words(error)
        }
    }
}

/// Joining, the reference site's way: an account (and the code we email), the member's details, their mobile (a code by SMS),
/// then authentication by a top-up, which can wait. Each step is the API's; My Tyrebiter's "Finish" comes back to one.
/// Personal or business is chosen first, as the reference site's Register asks; a business gives its name, ABN and GST with the
/// details, which makes its membership a business one for good (migration 87).
struct JoinFlow: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    @Environment(Navigator.self) private var nav
    @Environment(\.openURL) private var openURL
    @Binding var email: String
    /// 1 the account, 2 details, 3 the mobile, 4 the top-up, 5 ready.
    @State private var step: Int
    /// The email's code is next (we've sent it).
    @State private var confirming: Bool
    @State private var password = ""
    @State private var creator = ""
    @State private var terms = false
    @State private var code = ""
    @State private var details = Details()
    @State private var dob = Date()
    @State private var dobChosen = false
    @State private var errors: [String: String] = [:]
    @State private var notice: String?
    @State private var busy = false
    @State private var started = false
    /// Joining as a business (the first step's choice), kept for the details.
    @State private var asBusiness = false

    init(step: Int, email: Binding<String>, confirming: Bool) {
        _step = State(initialValue: step)
        _email = email
        _confirming = State(initialValue: confirming)
    }

    private var words: SharedWords { app.words }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                if step <= 4 { StepDots(step: step) }
                switch step {
                case 1: if confirming { emailCode } else { account }
                case 2: detailsForm
                case 3: mobile
                case 4: topUp
                default: ready
                }
            }
            .padding(Metrics.gutter)
        }
        .scrollDismissesKeyboard(.interactively)
        .task {
            guard !started else { return }
            started = true
            // signed in already: the first step left to do
            if member.signedIn, let me = await member.load() {
                details = Details(me.profile)
                if asBusiness { details.business = true }
                if step <= 1 || !me.missing.contains(step) { step = me.missing.first ?? 5 }
                if step == 3 { await sendCode(silent: true) }
            }
        }
    }

    // MARK: step 1, the account

    private var account: some View {
        VStack(alignment: .leading, spacing: 18) {
            Text(words.join("accountTitle")).font(Txt.d2).tracking(-1.2).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
            HStack(spacing: 6) {
                Text("Free to sign up. Already have an account?").font(Txt.muted).foregroundStyle(Palette.muted)
                Button("\(words.header["logIn"] ?? "") ›") { nav.sheet = .signIn }.font(Txt.strong).foregroundStyle(Palette.blue)
            }
            if let ms = words.account?.membership {
                MembershipChoice(kinds: ms.kinds, business: $asBusiness).accessibilityLabel(ms["choose"])
            }
            FieldBox(label: "Email", text: $email, error: errors["email"], kind: .email)
            FieldBox(label: "Password", text: $password, error: errors["password"], hint: "At least \(words.passwordMin) characters.", kind: .newPassword)
            FieldBox(label: "Creator code (optional)", text: $creator, error: errors["creator"], kind: .email, placeholder: "If a creator gave you one")
            Toggle(isOn: $terms) { agreeText }
                .toggleStyle(TickStyle())
            if let e = errors["terms"] { ProblemLine(text: e) }
            PillButton(title: busy ? "Creating…" : "Continue", wide: true, height: 58) { Task { await submitAccount() } }
                .disabled(busy)
            ForEach(words.join?.perks ?? [], id: \.self) { perk in
                Label { Text(perk).font(Txt.small).foregroundStyle(Palette.ink2) } icon: { Glyph(ico: .check, size: 16).foregroundStyle(Palette.blue) }
            }
        }
    }

    /// The box's sentence, in its parts' order.
    private static let agreeParts = ["before", "terms", "between", "privacy", "after"]

    /// "I'm 18 or over and agree to the Terms and the Privacy policy…", the two documents opening on the website.
    private var agreeText: some View {
        let a = words.join?.agree ?? [:]
        return VStack(alignment: .leading, spacing: 6) {
            Text(Self.agreeParts.map { a[$0] ?? "" }.joined())
                .font(Txt.small).foregroundStyle(Palette.ink2)
            HStack(spacing: 14) {
                Button(a["terms"] ?? "Terms") { openURL(app.web("/terms")) }.font(Txt.label).foregroundStyle(Palette.blue)
                Button(a["privacy"] ?? "Privacy policy") { openURL(app.web("/privacy")) }.font(Txt.label).foregroundStyle(Palette.blue)
            }
        }
    }

    private func submitAccount() async {
        var problems: [String: String] = [:]
        let e = email.trimmingCharacters(in: .whitespacesAndNewlines)
        if e.range(of: words.emailPattern, options: .regularExpression) == nil { problems["email"] = words.auth("badEmail") }
        if password.count < words.passwordMin { problems["password"] = words.auth("shortPassword") }
        if !terms { problems["terms"] = words.auth("terms") }
        errors = problems
        guard problems.isEmpty else { return }
        busy = true
        defer { busy = false }
        do {
            let a = try await app.api.join(email: e, password: password, creator: creator.trimmingCharacters(in: .whitespaces), terms: true)
            email = e
            if a.session != nil {
                await member.signedInNow()
                details.business = asBusiness
                step = 2
            } else {
                notice = nil
                code = ""
                confirming = true
            }
        } catch let f as APIFailure where !f.fields.isEmpty {
            errors = f.fields
        } catch {
            errors = ["email": member.words(error)]
        }
    }

    // MARK: step 1, then: the code we emailed

    private var emailCode: some View {
        VStack(alignment: .leading, spacing: 18) {
            Text(words.join("emailTitle")).font(Txt.d2).tracking(-1.2).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
            Text(words.join("emailSub", ["email": email])).font(Txt.muted).foregroundStyle(Palette.muted)
            FieldBox(label: "Email code", text: $code, error: errors["emailcode"], kind: .code, placeholder: "••••••")
            if let notice { NoticeBox(text: notice, ok: true) }
            PillButton(title: busy ? "Checking…" : "Verify email", wide: true, height: 58) { Task { await submitEmailCode() } }
                .disabled(busy)
            Button("Send a new code") { Task { await resend() } }.font(Txt.strong).foregroundStyle(Palette.blue).frame(maxWidth: .infinity)
            Button("Use a different email") {
                confirming = false
                notice = nil
            }
            .font(Txt.strong).foregroundStyle(Palette.muted).frame(maxWidth: .infinity)
        }
    }

    private func submitEmailCode() async {
        let digits = code.filter(\.isNumber)
        guard digits.count == 6 else {
            errors = ["emailcode": words.auth("sixDigits")]
            return
        }
        busy = true
        defer { busy = false }
        do {
            _ = try await app.api.joinCode(email: email, code: digits)
            errors = [:]
            confirming = false
            await member.signedInNow()
            details = Details(member.profile)
            if asBusiness { details.business = true }
            step = member.me?.missing.first ?? 5
        } catch {
            errors = ["emailcode": member.words(error)]
        }
    }

    private func resend() async {
        do {
            let said = try await app.api.joinResend(email: email)
            notice = said.isEmpty ? words.auth("newCode") : said
        } catch {
            notice = member.words(error)
        }
    }

    // MARK: step 2, their details

    private var detailsForm: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text(words.join("detailsTitle")).font(Txt.d2).tracking(-1.2).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
            Text(words.join("detailsSub")).font(Txt.muted).foregroundStyle(Palette.muted)
            DetailsFields(details: $details, dob: $dob, dobChosen: $dobChosen, errors: errors)
            if let ms = words.account?.membership {
                if details.business {
                    BusinessFields(words: ms, details: $details, errors: errors)
                    if member.profile?.isBusiness != true {
                        Text(ms["forGood"]).font(Txt.small).foregroundStyle(Palette.muted)
                        Button(ms["personalInstead"]) {
                            details.business = false
                            asBusiness = false
                        }
                        .font(Txt.strong).foregroundStyle(Palette.blue)
                    }
                } else if member.profile?.detailsDone != true {
                    Button(ms["businessInstead"]) {
                        details.business = true
                        asBusiness = true
                    }
                    .font(Txt.strong).foregroundStyle(Palette.blue)
                }
            }
            Text(words.join("intent")).font(Txt.label).foregroundStyle(Palette.ink)
            ChipRow(choices: (words.join?.intents ?? []).map { (value: $0.value, label: $0.label) }, selected: details.intent, colour: Palette.sun, onColour: Palette.brightInk) {
                details.intent = $0
            }
            if let e = errors["form"] { NoticeBox(text: e) }
            PillButton(title: busy ? "Saving…" : "Send my verification code", wide: true, height: 58) { Task { await submitDetails() } }
                .disabled(busy)
        }
    }

    private func submitDetails() async {
        details.dob = dobChosen && Birthday.asked(member.profile, details, refused: errors["dob"] != nil) ? Self.text(dob) : ""
        busy = true
        defer { busy = false }
        do {
            try await app.api.saveDetails(details)
            errors = [:]
            details.dob = ""
            dobChosen = false
            let me = await member.load()
            let missing = me?.missing ?? []
            if missing.contains(3) {
                step = 3
                await sendCode(silent: true)
            } else {
                step = missing.first ?? 5
            }
        } catch let f as APIFailure where !f.fields.isEmpty {
            errors = f.fields
        } catch {
            errors = ["form": member.words(error)]
        }
    }

    // MARK: step 3, their mobile

    private var mobile: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text(words.join("mobileTitle")).font(Txt.d2).tracking(-1.2).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
            Text(words.join("mobileSub", ["mobile": Words.maskMobile(member.profile?.mobile)])).font(Txt.muted).foregroundStyle(Palette.muted)
            Button("Change number") { step = 2 }.font(Txt.strong).foregroundStyle(Palette.blue)
            FieldBox(label: "Verification code", text: $code, error: errors["code"], kind: .code, placeholder: "••••••")
            if member.me?.config?.testMode == true && member.me?.config?.sms != true { NoticeBox(text: words.join("testCode"), ok: true) }
            if let notice { NoticeBox(text: notice, ok: true) }
            PillButton(title: busy ? "Checking…" : "Verify mobile", wide: true, height: 58) { Task { await submitMobile() } }
                .disabled(busy)
            Button("Resend code") { Task { await sendCode(silent: false) } }.font(Txt.strong).foregroundStyle(Palette.blue).frame(maxWidth: .infinity)
        }
    }

    private func sendCode(silent: Bool) async {
        do {
            try await app.api.sendMobileCode()
            if !silent { notice = words.auth("newCode") }
        } catch {
            errors = ["code": member.words(error)]
        }
    }

    private func submitMobile() async {
        busy = true
        defer { busy = false }
        do {
            try await app.api.checkMobileCode(code.filter(\.isNumber))
            errors = [:]
            notice = nil
            code = ""
            let me = await member.load()
            step = me?.missing.first ?? 5
        } catch {
            errors = ["code": member.words(error)]
        }
    }

    // MARK: step 4, authenticated by a top-up (it can wait)

    private var topUp: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text(words.join("topupTitle")).font(Txt.d2).tracking(-1.2).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
            Text(words.join("topupSub", ["min": Words.moneyAuto(member.minTopup)])).font(Txt.muted).foregroundStyle(Palette.muted)
            Unlocks()
            TopUpBox(compact: true) { paid in
                if paid { Task { await finishTopUp() } }
            }
            Button("Do it later: \(laterWords)") { finish() }
                .font(Txt.strong).foregroundStyle(Palette.muted).frame(maxWidth: .infinity)
        }
    }

    private var laterWords: String {
        let free = words.authFree
        return free.prefix(1).lowercased() + free.dropFirst()
    }

    private func finishTopUp() async {
        let me = await member.load()
        step = me?.missing.first ?? 5
    }

    // MARK: ready

    private var ready: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text(words.join("readyTitle")).font(Txt.d2).tracking(-1.2).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
            Text(words.join("readySub")).font(Txt.muted).foregroundStyle(Palette.muted)
            PillButton(title: "Continue", wide: true, height: 58) { finish() }
        }
    }

    private func finish() {
        nav.signedIn()
        if nav.afterSignIn == nil && nav.tab != .discover { nav.tab = .account }
    }

    // MARK: dates as the API takes them (yyyy-mm-dd)

    static func text(_ d: Date) -> String {
        let f = DateFormatter()
        f.calendar = Calendar(identifier: .gregorian)
        f.locale = Locale(identifier: "en_AU_POSIX")
        f.dateFormat = "yyyy-MM-dd"
        return f.string(from: d)
    }
}

/// The joining steps as dots, the one they're on filled.
struct StepDots: View {
    let step: Int

    var body: some View {
        HStack(spacing: 6) {
            ForEach(1...4, id: \.self) { n in
                Capsule().fill(n <= step ? Palette.blue : Palette.line).frame(width: n == step ? 28 : 14, height: 6)
            }
            Text("Step \(step) of 4").font(Txt.small).foregroundStyle(Palette.muted).padding(.leading, 6)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Step \(step) of 4")
    }
}

/// A tick box, the website's way: the box, then its words.
struct TickStyle: ToggleStyle {
    func makeBody(configuration: Configuration) -> some View {
        Button { configuration.isOn.toggle() } label: {
            HStack(alignment: .top, spacing: 12) {
                RoundedRectangle(cornerRadius: 6, style: .continuous)
                    .fill(configuration.isOn ? Palette.blueFill : Palette.card)
                    .overlay(RoundedRectangle(cornerRadius: 6, style: .continuous).stroke(configuration.isOn ? Palette.blueFill : Palette.muted, lineWidth: 1.5))
                    .overlay { if configuration.isOn { Glyph(ico: .check, size: 14).foregroundStyle(.white) } }
                    .frame(width: 24, height: 24)
                configuration.label
            }
        }
        .buttonStyle(PressStyle())
        // (said as what it is: something that's on or off, not a button that happens to be picked)
        .accessibilityRepresentation { Toggle(isOn: configuration.$isOn) { configuration.label }.toggleStyle(.switch) }
    }
}

/// Personal or business, as the reference site's Register asks (migration 87): a card for each, the chosen one filled.
struct MembershipChoice: View {
    let kinds: [MembershipWords.Kind]
    @Binding var business: Bool

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            ForEach(kinds, id: \.value) { k in
                let on = (k.value == "business") == business
                Button { business = k.value == "business" } label: {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(k.label).font(Txt.strong).foregroundStyle(Palette.ink)
                        Text(k.line).font(Txt.small).foregroundStyle(Palette.ink2).multilineTextAlignment(.leading)
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                    .padding(14)
                    .filled(on ? Palette.sun : Palette.panel, radius: 18)
                    .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).stroke(on ? Palette.ink : Palette.line, lineWidth: 2))
                }
                .buttonStyle(PressStyle())
                .accessibilityAddTraits(on ? .isSelected : [])
            }
        }
        // the two the same height, whichever has more to say
        .fixedSize(horizontal: false, vertical: true)
    }
}

/// A business's name, ABN and GST (migration 87), each field's problem from the API under it.
struct BusinessFields: View {
    let words: MembershipWords
    @Binding var details: Details
    let errors: [String: String]

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(words["businessTitle"]).font(Txt.title).foregroundStyle(Palette.ink)
            Text(words["businessSub"]).font(Txt.small).foregroundStyle(Palette.muted)
            FieldBox(label: words["name"], text: $details.company, error: errors["company"], kind: .text)
            FieldBox(label: words["abn"], text: $details.abn, error: errors["abn"], hint: words["abnHint"], kind: .number)
            Toggle(isOn: $details.gst) { Text(words["gst"]).font(Txt.small).foregroundStyle(Palette.ink2) }
                .toggleStyle(TickStyle())
        }
        .padding(16)
        .filled(Palette.panel, radius: 20)
    }
}

/// The details form's fields: name, mobile, address, and a date of birth when it's asked for (`Birthday`). Each field's problem from the API
/// sits under it.
struct DetailsFields: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    @Binding var details: Details
    @Binding var dob: Date
    @Binding var dobChosen: Bool
    let errors: [String: String]

    private var latest: Date { Calendar.current.date(byAdding: .year, value: -18, to: Date()) ?? Date() }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack(alignment: .top, spacing: 12) {
                FieldBox(label: "First name", text: $details.firstName, error: errors["first_name"], kind: .givenName)
                FieldBox(label: "Last name", text: $details.lastName, error: errors["last_name"], kind: .familyName)
            }
            if Birthday.asked(member.profile, details, refused: errors["dob"] != nil) { birthday }
            FieldBox(label: "Mobile", text: $details.mobile, error: errors["mobile"], kind: .phone, placeholder: "04xx xxx xxx")
            FieldBox(label: "Street address", text: $details.street, error: errors["street"], kind: .street)
            HStack(alignment: .top, spacing: 12) {
                FieldBox(label: "Suburb", text: $details.suburb, error: errors["suburb"], kind: .suburb)
                VStack(alignment: .leading, spacing: 6) {
                    Text("State").font(Txt.label).foregroundStyle(Palette.ink)
                    Picker("State", selection: $details.state) {
                        ForEach(app.words.states, id: \.self) { Text($0).tag($0) }
                    }
                    .pickerStyle(.menu)
                    .frame(maxWidth: .infinity, minHeight: 52)
                    .padding(.horizontal, 6)
                    .soft(in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                    .fieldEdge(wrong: errors["state"] != nil)
                    if let e = errors["state"] { ProblemLine(text: e) }
                }
                .frame(width: 104)
            }
            FieldBox(label: "Postcode", text: $details.postcode, error: errors["postcode"], kind: .postcode)
        }
    }

    /// Their date of birth, and why it's asked for: we don't keep it.
    private var birthday: some View {
        let w = app.words.account?.birthday ?? WordSet()
        return VStack(alignment: .leading, spacing: 6) {
            Text(w["label"]).font(Txt.label).foregroundStyle(Palette.ink)
            if dobChosen {
                DatePicker(w["label"], selection: $dob, in: ...latest, displayedComponents: .date)
                    .datePickerStyle(.wheel)
                    .labelsHidden()
                    .environment(\.locale, Locale(identifier: "en_AU"))
            } else {
                Button {
                    dob = Calendar.current.date(from: DateComponents(year: 1990, month: 1, day: 1)) ?? latest
                    dobChosen = true
                } label: {
                    Text("Choose your date of birth").font(Txt.body).foregroundStyle(Palette.blue)
                        .frame(maxWidth: .infinity, minHeight: 52, alignment: .leading).padding(.horizontal, 16)
                        .soft(in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                        .fieldEdge(wrong: errors["dob"] != nil)
                }
                .buttonStyle(PressStyle())
            }
            if let e = errors["dob"] { ProblemLine(text: e) }
            Text(w[Birthday.renames(member.profile, details) ? "renamed" : "hint"]).font(Txt.small).foregroundStyle(Palette.muted)
        }
    }
}

/// What authentication unlocks, ticked.
struct Unlocks: View {
    @Environment(AppModel.self) private var app

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            ForEach(app.words.balance?.unlocks ?? [], id: \.self) { u in
                Label { Text(u).font(Txt.body).foregroundStyle(Palette.ink) } icon: { Glyph(ico: .check, size: 18).foregroundStyle(Palette.okInk) }
            }
        }
    }
}

/// A forgotten password: the email, the code we email to it, then a new password.
struct ForgotForm: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    @Environment(Navigator.self) private var nav
    @Binding var email: String
    let go: (AuthSheet) -> Void
    /// 1 the email, 2 the code, 3 the new password (with our own sign-in, a second step can come between: `secondStep`).
    @State private var stage = 1
    @State private var secondStep: SecondStepCheck?
    @State private var code = ""
    /// How many digits the code has: the API says, as it sends one.
    @State private var digits = 6
    @State private var password = ""
    @State private var error: String?
    @State private var notice: String?
    @State private var busy = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                SideHeading(words: app.words.side(stage == 3 ? "reset" : "forgot"))
                if let secondStep {
                    SecondStepView(check: secondStep, done: { _ in
                        self.secondStep = nil
                        stage = 3
                    }, restart: { words in
                        self.secondStep = nil
                        stage = 1
                        error = words
                    })
                } else {
                    switch stage {
                    case 1:
                        Text("Enter your email and we'll send you a code to choose a new password.").font(Txt.muted).foregroundStyle(Palette.muted)
                        FieldBox(label: "Email", text: $email, kind: .email)
                        if let error { NoticeBox(text: error) }
                        PillButton(title: busy ? "Sending…" : "Send the code", wide: true, height: 58) { Task { await send() } }.disabled(busy)
                    case 2:
                        if let notice { NoticeBox(text: notice, ok: true) }
                        FieldBox(label: "Code", text: $code, kind: .code, placeholder: String(repeating: "•", count: digits))
                        if let error { NoticeBox(text: error) }
                        PillButton(title: busy ? "Checking…" : "Continue", wide: true, height: 58) { Task { await check() } }.disabled(busy)
                        Button("Send a new code") { Task { await send() } }.font(Txt.strong).foregroundStyle(Palette.blue).frame(maxWidth: .infinity)
                    default:
                        Text("Choose a new password: at least \(app.words.passwordMin) characters.").font(Txt.muted).foregroundStyle(Palette.muted)
                        FieldBox(label: "New password", text: $password, kind: .newPassword)
                        if let error { NoticeBox(text: error) }
                        PillButton(title: busy ? "Saving…" : "Save my new password", wide: true, height: 58) { Task { await save() } }.disabled(busy)
                    }
                }
                Button(app.words.header["backToLogIn"] ?? "") { go(.signIn) }.font(Txt.strong).foregroundStyle(Palette.muted).frame(maxWidth: .infinity)
            }
            .padding(Metrics.gutter)
        }
        .scrollDismissesKeyboard(.interactively)
    }

    private func send() async {
        let e = email.trimmingCharacters(in: .whitespacesAndNewlines)
        guard e.range(of: app.words.emailPattern, options: .regularExpression) != nil else {
            error = app.words.auth("badEmail")
            return
        }
        busy = true
        defer { busy = false }
        do {
            let sent = try await app.api.forgot(email: e)
            email = e
            error = nil
            digits = sent.digits
            notice = sent.message.isEmpty ? app.words.auth("resetSent", ["email": e]) : sent.message
            stage = 2
        } catch {
            self.error = member.words(error)
        }
    }

    private func check() async {
        let typed = code.filter(\.isNumber)
        guard typed.count == digits else {
            error = app.words.auth("allDigits", ["n": String(digits)])
            return
        }
        busy = true
        defer { busy = false }
        do {
            let answer = try await app.api.forgotCode(email: email, code: typed)
            error = nil
            if let c = answer.check {
                secondStep = c
                return
            }
            stage = 3
        } catch {
            self.error = member.words(error)
        }
    }

    private func save() async {
        guard password.count >= app.words.passwordMin else {
            error = app.words.auth("shortPassword")
            return
        }
        busy = true
        defer { busy = false }
        do {
            _ = try await app.api.setPassword(password)
            await member.signedInNow()
            nav.signedIn()
        } catch {
            self.error = member.words(error)
        }
    }
}
