import SwiftUI
import TyrebiterKit

/// Near a suburb or postcode, in the filter sheet's Location (migration 123): the website's box. The suburbs and
/// postcodes to pick come from GET /api/places as someone types (a postcode typed in full first, as itself); a place is
/// picked from the list, or typed as it's written and searched. Picking one clears the state (the sheet's Location is
/// one or the other); the distance is 50 km until another is chosen.
struct NearField: View {
    @Environment(AppModel.self) private var app
    let words: NearWords
    /// the place the search is near (its link's near), and its distance
    let near: String?
    let within: String?
    let set: ([String: String?]) -> Void

    @State private var text = ""
    @State private var places: [Place] = []
    @State private var said = ""
    /// the distance chosen before a place is (kept for when one is)
    @State private var chosen: String?
    @FocusState private var focused: Bool

    private var current: String { chosen ?? words.within(within) }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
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
                .background(Palette.panel, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                .accessibilityLabel(words["title"])
            if !places.isEmpty {
                VStack(alignment: .leading, spacing: 0) {
                    ForEach(places) { p in
                        Button { pick(p) } label: {
                            Text(words.line(p)).font(Txt.strong).foregroundStyle(Palette.ink)
                                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .padding(.horizontal, 16)
                        if p.id != places.last?.id { Divider().padding(.leading, 16) }
                    }
                }
                .background(Palette.panel, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            }
            HStack(spacing: 12) {
                SelectBox(label: words["distance"], options: words.within, selected: current) { v in
                    chosen = v
                    if near != nil { set(["within": v == words.defaultWithin ? "" : v]) }
                }
                if near != nil {
                    Button(words["clear"]) {
                        text = ""
                        places = []
                        set(["near": "", "within": ""])
                    }
                    .font(Txt.strong)
                    .foregroundStyle(Palette.blue)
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

    private func pick(_ p: Place) {
        text = p.label
        places = []
        said = ""
        focused = false
        set(["near": p.label, "within": current == words.defaultWithin ? "" : current, "state": ""])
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
