import SwiftUI
import TyrebiterKit
import UIKit

/// The picture iOS takes of the app as it's put away, and shows whoever opens the app switcher next: never one of the member's own screens
/// (their balance, what they've bought, a chat: `Route.isPrivate`), nor anything they were typing in a sheet. It's our logo instead.
@MainActor
final class PrivateScreens: NSObject {
    static let shared = PrivateScreens()
    /// Whether what's up now is the member's own (RootView says).
    var now = false
    private var covers: [ObjectIdentifier: UIWindow] = [:]
    private var watching = false

    func watch() {
        guard !watching else { return }
        watching = true
        // (the picture's taken straight after this has been told, and not before: Apple's own way of doing it)
        NotificationCenter.default.addObserver(self, selector: #selector(away(_:)), name: UIScene.didEnterBackgroundNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(back(_:)), name: UIScene.willEnterForegroundNotification, object: nil)
    }

    @objc private func away(_ note: Notification) {
        guard let scene = note.object as? UIWindowScene, covers[ObjectIdentifier(scene)] == nil else { return }
        let sheet = scene.windows.contains { $0.rootViewController?.presentedViewController != nil }
        guard now || sheet else { return }
        let cover = UIWindow(windowScene: scene)
        // over everything of ours, a sheet and the check that it's them (FreshAsk) too
        cover.windowLevel = .alert + 1
        let page = UIHostingController(rootView: PrivateCover())
        page.view.backgroundColor = UIColor(Palette.bg)
        cover.rootViewController = page
        cover.isHidden = false
        cover.layoutIfNeeded()
        covers[ObjectIdentifier(scene)] = cover
    }

    @objc private func back(_ note: Notification) {
        guard let scene = note.object as? UIWindowScene else { return }
        covers.removeValue(forKey: ObjectIdentifier(scene))?.isHidden = true
    }
}

/// What's seen in the app switcher instead.
private struct PrivateCover: View {
    var body: some View {
        LogoMark(size: 72).frame(maxWidth: .infinity, maxHeight: .infinity).background(Palette.bg).ignoresSafeArea()
    }
}

/// Somebody who's rung them up and talked them into sharing their screen sees everything they do on it. So on one of their own screens they're
/// asked about it, once each time it starts.
struct AsksAboutSharing: ViewModifier {
    @Environment(AppModel.self) private var app
    @Environment(\.isSceneCaptured) private var captured
    let on: Bool
    @State private var asked = false
    @State private var asking = false

    func body(content: Content) -> some View {
        content
            .onChange(of: captured, initial: true) { _, now in
                if !now { asked = false }
                look()
            }
            .onChange(of: on) { look() }
            .alert(app.words.label("sharingTitle"), isPresented: $asking) {
                Button(app.words.label("sharingMine"), role: .cancel) {}
            } message: {
                Text(app.words.auth("sharing"))
            }
    }

    private func look() {
        guard on, captured, !asked else { return }
        asked = true
        asking = true
    }
}

extension View {
    /// Asks whether they meant to share their screen, while one of the member's own is up.
    func asksAboutSharing(_ on: Bool) -> some View { modifier(AsksAboutSharing(on: on)) }
}
