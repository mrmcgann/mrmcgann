import SwiftUI
import TyrebiterKit
import UIKit

/// Near a suburb or postcode, in the filter sheet's Location (migration 123): the website's box. The suburbs and
/// postcodes to pick come from GET /api/places as someone types (a postcode typed in full first, as itself); a place is
/// picked from the list, or typed as it's written and searched. Picking one clears the state (the sheet's Location is
/// one or the other); the distance is 50 km until another is chosen.
///
/// Above it, Pick-up near me (migration 125: the reference site's, in its apps): where the phone is, roughly and just once
/// (`Locator`), to the nearest suburb (POST /api/places/nearest), searched near with only what can be picked up.
struct NearField: View {
    @Environment(AppModel.self) private var app
    @Environment(\.openURL) private var openURL
    let words: NearWords
    /// the place the search is near (its link's near), and its distance
    let near: String?
    let within: String?
    /// It narrows a search, so there's Pick-up near me, and the place can be taken off; not where a place is what's asked for
    /// (Find a mechanic).
    var search = true
    let set: ([String: String?]) -> Void

    @State private var text = ""
    @State private var places: [Place] = []
    @State private var said = ""
    /// the distance chosen before a place is (kept for when one is)
    @State private var chosen: String?
    @FocusState private var focused: Bool
    /// Pick-up near me: looking, what went wrong, and whether Settings would help
    @State private var locating = false
    @State private var meSaid: String?
    @State private var off = false

    private var current: String { chosen ?? words.within(within) }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if search { nearMe }
            Text(words["title"]).font(Txt.label).foregroundStyle(Palette.ink)
            TextField(words["placeholder"], text: $text)
                .font(Txt.body)
                .focused($focused)
                .submitLabel(.search)
                .autocorrectionDisabled()
                .textInputAutocapitalization(.words)
                .onSubmit { Task { await enter() } }
                .padding(.horizontal, 16)
                .frame(minHeight: 52)
                .soft(in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                .fieldEdge(typing: focused)
                .accessibilityLabel(words["title"])
            if !places.isEmpty {
                VStack(alignment: .leading, spacing: 0) {
                    ForEach(places) { p in
                        Button { pick(p) } label: {
                            Text(words.line(p)).font(Txt.strong).foregroundStyle(Palette.ink)
                                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(PressStyle())
                        .padding(.horizontal, 16)
                        if p.id != places.last?.id { Divider().padding(.leading, 16) }
                    }
                }
                .soft(in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            }
            Beside(gap: 12) {
                SelectBox(label: words["distance"], options: words.within, selected: current) { v in
                    chosen = v
                    if near != nil { set(["within": v == words.defaultWithin ? "" : v]) }
                }
                if near != nil && search {
                    Button(words["clear"]) {
                        text = ""
                        places = []
                        set(["near": "", "within": ""])
                    }
                    .font(Txt.strong)
                    .foregroundStyle(Palette.blue).buttonStyle(LinkStyle())
                }
            }
            if !said.isEmpty { Text(said).font(Txt.small).foregroundStyle(Palette.ink) }
            Text(words["hint"]).font(Txt.small).foregroundStyle(Palette.muted)
        }
        .onAppear { text = near ?? "" }
        .onChange(of: near) { _, now in
            text = now ?? ""
            chosen = nil
        }
        .task(id: text) {
            // a moment's pause while they type, then the places that match (the edge keeps each answer a day)
            let typed = text.trimmingCharacters(in: .whitespacesAndNewlines)
            guard focused, typed.count >= 2, typed != near else { places = []; return }
            try? await Task.sleep(for: .milliseconds(200))
            guard !Task.isCancelled, let found = try? await app.api.places(typed) else { return }
            if !Task.isCancelled { places = found; said = "" }
        }
    }

    private var nearMe: some View {
        VStack(alignment: .leading, spacing: 8) {
            Button { Task { await findMe() } } label: {
                HStack(spacing: 10) {
                    if locating {
                        ProgressView().tint(Palette.blue)
                    } else {
                        Glyph(ico: .pin, size: 18)
                    }
                    Text(locating ? words.me("finding") : words.me("button")).font(Txt.strong)
                    Spacer(minLength: 0)
                }
                .foregroundStyle(Palette.blue)
                .padding(.horizontal, 16)
                .frame(maxWidth: .infinity, minHeight: 52)
                .soft(in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                .contentShape(Rectangle())
            }
            .buttonStyle(PressStyle())
            .disabled(locating)
            if let meSaid {
                Text(meSaid).font(Txt.small).foregroundStyle(Palette.ink)
                if off {
                    Button(words.me("settings")) { if let u = URL(string: UIApplication.openSettingsURLString) { openURL(u) } }
                        .font(Txt.strong).foregroundStyle(Palette.blue).buttonStyle(LinkStyle())
                }
            }
            Text(words.me("note")).font(Txt.small).foregroundStyle(Palette.muted)
        }
    }

    /// Where the phone is, to its nearest suburb, searched near (at the distance chosen) with only what can be picked up.
    private func findMe() async {
        locating = true
        meSaid = nil
        off = false
        defer { locating = false }
        do {
            let point = try await Locator.shared.locate()
            let place = try await app.api.nearestPlace(lat: point.lat, lng: point.lng)
            text = place.label
            places = []
            said = ""
            set(["near": place.label, "within": current == words.defaultWithin ? "" : current, "state": "", "district": "", "pickup": "1"])
        } catch Locator.Problem.off {
            meSaid = words.me("off")
            off = true
        } catch let failure as APIFailure {
            meSaid = failure.message
        } catch {
            meSaid = words.me("failed")
        }
    }

    private func pick(_ p: Place) {
        text = p.label
        places = []
        said = ""
        focused = false
        set(["near": p.label, "within": current == words.defaultWithin ? "" : current, "state": "", "district": ""])
    }

    /// Search: a place as it's written (a postcode in full is itself), or the only one there is; else say what to do.
    private func enter() async {
        let typed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !typed.isEmpty, typed != near else { return }
        let found = (try? await app.api.places(typed)) ?? []
        if let hit = found.first(where: { $0.label.lowercased() == typed.lowercased() }) ?? (found.count == 1 ? found.first : nil) {
            pick(hit)
        } else {
            said = found.isEmpty ? words["none"] : words["pick"]
            places = found
        }
    }
}
