import SwiftUI
import TyrebiterKit
import UIKit

/// Showing it's them again, before something that matters is changed: how they log in, where their money goes, who can act for them
/// (the website's FreshCheck). The API says when, whichever screen, sheet or message the press was on, so the check has a window of its
/// own above all of them; once they have, the same press is made again by itself (the kit's `call`).
@MainActor
final class FreshAsk {
    /// What's shown in the window, told whether they did when it's over (TyrebiterApp gives it, with the app's models).
    var content: ((@escaping (Bool) -> Void) -> AnyView)?
    private var window: UIWindow?
    private var waiting: [CheckedContinuation<Bool, Never>] = []

    /// Whether they showed it's them. Two presses at once are one check. Nobody looking at the app (something typed in an alert): no, and
    /// the API's refusal says what there is to do.
    func ask() async -> Bool {
        if window != nil { return await withCheckedContinuation { waiting.append($0) } }
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        guard let content, let scene = scenes.first(where: { $0.activationState == .foregroundActive }) else { return false }
        let under = scene.keyWindow
        return await withCheckedContinuation { done in
            waiting.append(done)
            let above = UIWindow(windowScene: scene)
            above.windowLevel = .normal + 1
            above.backgroundColor = .clear
            let root = UIHostingController(rootView: content { [weak self] ok in self?.over(ok, back: under) })
            root.view.backgroundColor = .clear
            above.rootViewController = root
            window = above
            above.makeKeyAndVisible()
        }
    }

    private func over(_ ok: Bool, back: UIWindow?) {
        guard let above = window else { return }
        window = nil
        above.isHidden = true
        back?.makeKey()
        let all = waiting
        waiting = []
        for w in all { w.resume(returning: ok) }
    }
}

/// The window's own view: nothing but the sheet, which says how it went once it has slid away.
struct FreshStage: View {
    let over: (Bool) -> Void
    @State private var open = false
    @State private var passed = false

    var body: some View {
        Color.clear
            .ignoresSafeArea()
            .onAppear { open = true }
            .sheet(isPresented: $open, onDismiss: { over(passed) }) {
                FreshSheet { ok in
                    passed = ok
                    open = false
                }
            }
    }
}

/// Their own second step, or a code to their email when they haven't one (POST /api/auth/fresh). Closed without it, and whatever they
/// pressed isn't done.
struct FreshSheet: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    let close: (Bool) -> Void
    @State private var check: SecondStepCheck?
    @State private var error: String?

    var body: some View {
        SheetPage(title: app.words.label("checkTitle") + ".", height: .medium, close: { close(false) }) {
            Text(app.words.auth("freshLede")).font(Txt.body).foregroundStyle(Palette.ink2)
            if let error { NoticeBox(text: error) }
            if let check {
                SecondStepView(check: check, bare: true, done: { _ in close(true) }, restart: { why in
                    self.check = nil
                    error = why
                })
            } else if error != nil {
                PillButton(title: app.words.label("sendCode"), kind: .dark, wide: true) { Task { await start() } }
            } else {
                LoadingView()
            }
            PillButton(title: app.words.label("cancel"), kind: .soft, wide: true) { close(false) }
        }
        .task { await start() }
    }

    /// The ways they have, and a code sent when that's the first of them.
    private func start() async {
        error = nil
        check = nil
        do {
            if let asked = try await app.api.freshCheck() { check = asked } else { close(true) }
        } catch {
            self.error = member.words(error)
        }
    }
}
