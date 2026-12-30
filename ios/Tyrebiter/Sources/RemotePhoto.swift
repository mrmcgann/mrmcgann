import SwiftUI
import TyrebiterKit

/// A listing photo or a store's picture at the size it's drawn, the way the reference site serves its photos (src/lib/photoSizes.ts;
/// Fastly's Image Optimizer): it measures the space it fills and asks for the width that covers it on this screen, so the
/// phone never downloads the photo as it was uploaded. Cropped to fill its space, or fitted inside it (`fit`, a logo).
/// Anything that can't be resized (a photo in development, an advert) loads as it is.
struct RemotePhoto: View {
    @Environment(AppModel.self) private var app
    @Environment(\.displayScale) private var scale
    /// Asked for again: it couldn't be had, and Tyrebiter can be reached again.
    @State private var tries = 0
    let url: String?
    var fit = false
    /// what shows while it loads, or when it can't
    var placeholder: Color = .clear

    var body: some View {
        GeometryReader { geo in
            AsyncImage(url: address(geo.size).flatMap(URL.init(string:))) { phase in
                if let image = phase.image {
                    if fit { image.resizable().scaledToFit() } else { image.resizable().scaledToFill() }
                } else if phase.error != nil {
                    placeholder.onChange(of: app.backs) { tries += 1 }
                } else {
                    placeholder
                }
            }
            .id(tries)
            .frame(width: geo.size.width, height: geo.size.height)
        }
    }

    /// The address for this space on this screen: none until it has a size (so it's asked for once, at the right width).
    private func address(_ size: CGSize) -> String? {
        guard let url, size.width > 0 || size.height > 0 else { return nil }
        let w = Double(size.width * scale), h = Double(size.height * scale)
        guard let photos = app.shared.photos else { return url }
        return fit ? photos.sized(url, pixels: w) : photos.sized(url, width: w, height: h)
    }
}
