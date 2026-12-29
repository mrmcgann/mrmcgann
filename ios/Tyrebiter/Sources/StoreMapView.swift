import CoreLocation
import MapKit
import SwiftUI
import TyrebiterKit
import UIKit

/// Where a business is (migration 166), on its store's page and each of its listings: our own picture of the map with its
/// pin in the middle, closer or further out, its address, and directions in Apple Maps. The pictures come from our own API
/// in the look the phone's in, so nobody's told who's looking. While there's no map to draw from, the address and
/// directions still show.
struct StoreMapView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.openURL) private var openURL
    @Environment(\.colorScheme) private var look
    @Environment(\.appWindow) private var window
    let map: StoreMap
    let name: String
    let address: String
    /// on a listing that's kept somewhere else: what says so
    var elsewhere = ""
    /// how far out it is: the words' own start until a button's pressed
    @State private var chosen: Int?
    /// the last picture that came, under the next one until it's here, so the map never blinks
    @State private var before: Image?

    var body: some View {
        if let w = app.words.map {
            VStack(alignment: .leading, spacing: 0) {
                if !map.steps.isEmpty { picture(w) }
                VStack(alignment: .leading, spacing: 12) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(name).font(Txt.strong).foregroundStyle(Palette.ink)
                        if !address.isEmpty {
                            Text(address).font(Txt.body).foregroundStyle(Palette.ink).textSelection(.enabled)
                        }
                    }
                    PillButton(title: w["directions"], kind: .dark, action: directions)
                    if !elsewhere.isEmpty { Text(elsewhere).font(Txt.muted).foregroundStyle(Palette.ink2) }
                }
                .padding(16)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Palette.bg)
            .clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 22, style: .continuous).stroke(Palette.line, lineWidth: 1))
        }
    }

    private func picture(_ w: MapWords) -> some View {
        let last = map.steps.count - 1
        let step = min(max(chosen ?? w.start, 0), last)
        let path = map.steps[step].picture(dark: look == .dark)
        let own = CGSize(width: w.width, height: w.height)
        return GeometryReader { geo in
            // the size it was drawn at, its pin in the middle, cut to the space there is; bigger only where the space is wider
            let scale: CGFloat = max(1, geo.size.width / own.width, geo.size.height / own.height)
            let size = CGSize(width: own.width * scale, height: own.height * scale)
            ZStack {
                if let before { before.resizable().frame(width: size.width, height: size.height) }
                AsyncImage(url: path.hasPrefix("/") ? app.web(path) : URL(string: path)) { phase in
                    if let image = phase.image {
                        image.resizable().frame(width: size.width, height: size.height).id(path).onAppear { before = image }
                    } else if phase.error != nil {
                        // never the step before in its place
                        Palette.panel
                    }
                }
            }
            .frame(width: size.width, height: size.height)
            .position(x: geo.size.width / 2, y: geo.size.height / 2)
        }
        .frame(height: window.two ? 340 : 260)
        .background(Palette.panel)
        .clipped()
        .accessibilityElement(children: .ignore)
        .accessibilityLabel([w.alt(name), address].filter { !$0.isEmpty }.joined(separator: ", "))
        .accessibilityAddTraits(.isImage)
        .overlay(alignment: .topTrailing) {
            VStack(spacing: 0) {
                button("plus", w["closer"], on: step > 0) { go(step - 1, w) }
                Palette.line.frame(width: 44, height: 1)
                button("minus", w["further"], on: step < last) { go(step + 1, w) }
            }
            .background(Palette.card)
            .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
            .shadow(color: .black.opacity(0.25), radius: 4, y: 1)
            .padding(12)
        }
        .overlay(alignment: .bottomTrailing) {
            // OpenStreetMap's credit, beside every map made from it
            Button { if let url = URL(string: w["creditHref"]) { openURL(url) } } label: {
                Text(w["credit"]).font(Txt.small).underline().foregroundStyle(Palette.ink)
                    .padding(.horizontal, 8).padding(.vertical, 4)
                    .background(Palette.bg.opacity(0.86))
                    .contentShape(Rectangle())
            }
            .buttonStyle(PressStyle())
        }
    }

    private func button(_ icon: String, _ label: String, on: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: icon).font(.system(size: 18, weight: .bold))
                .foregroundStyle(on ? Palette.ink : Palette.muted.opacity(0.5))
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(PressStyle())
        .disabled(!on)
        .accessibilityLabel(label)
    }

    /// Directions to the pin itself in Apple Maps, under the business's name. A web link to Apple's maps can end up at the
    /// nearest place Apple knows instead of the pin, so it's handed over as the place it is; nothing of Apple's shows in the app.
    private func directions() {
        let there = MKMapItem(placemark: MKPlacemark(coordinate: CLLocationCoordinate2D(latitude: map.lat, longitude: map.lng)))
        there.name = name
        there.openInMaps(launchOptions: [MKLaunchOptionsDirectionsModeKey: MKLaunchOptionsDirectionsModeDefault])
    }

    /// Closer or further out, said aloud for anyone who can't see the map change.
    private func go(_ step: Int, _ w: MapWords) {
        chosen = step
        if w.steps.indices.contains(step) { UIAccessibility.post(notification: .announcement, argument: w.steps[step]) }
    }
}
