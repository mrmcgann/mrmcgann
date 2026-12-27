import Foundation
import Observation
import TyrebiterKit

/// Where the buyer's delivering to, for search results' shipping (migration 94; the reference site's "delivery location"): the
/// state chosen under Refine on this phone, else the state of the member's address (the reference site's "most recent account
/// address"). Kept on this phone only, as the website keeps it in the browser: nothing about where someone is reaches
/// the API.
@MainActor
@Observable
final class DeliverTo {
    /// The same key as the websites' (each keeps its own: this one is the phone's).
    static let key = "tb-deliver-to"
    private let store: UserDefaults?
    /// The state chosen here (nil: the member's own).
    private(set) var chosen: String?

    init(store: UserDefaults? = .standard) {
        self.store = store
        chosen = Self.stateOf(store?.string(forKey: Self.key))
    }

    /// A state's code, never "AU" (somewhere in Australia isn't where anyone is).
    private static func stateOf(_ s: String?) -> String? {
        Words.destOf(s).flatMap { $0 == "AU" ? nil : $0 }
    }

    /// A state chosen under Refine, or none (back to the member's own).
    func set(_ state: String?) {
        let s = Self.stateOf(state)
        chosen = s
        if let s { store?.set(s, forKey: Self.key) } else { store?.removeObject(forKey: Self.key) }
    }

    /// The state chosen here, else the member's address's (nil while we don't know).
    func state(_ member: MemberSession) -> String? { chosen ?? Self.stateOf(member.profile?.state) }
}
