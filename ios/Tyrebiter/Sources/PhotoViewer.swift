import SwiftUI
import TyrebiterKit
import UIKit

/// Which of a listing's photos is open over everything.
struct PhotoNumber: Identifiable, Hashable { let id: Int }

/// A photo to look at: at its address, or one that's here already and kept nowhere (a dispute report's).
enum Photo {
    case address(String), here(UIImage)
}

/// Photos over everything, as big as the screen lets them be: swiped along or with the arrows, pinched or double-tapped to
/// look closer, and dragged round while they're zoomed. In a wide window every photo's along the foot too, and with a
/// keyboard the arrow keys turn them and Escape closes.
struct PhotoViewer: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    let photos: [Photo]
    /// the photo that's showing now, for the listing under it to follow
    let turned: (Int) -> Void
    @State private var at: Int
    @State private var width: CGFloat = 0

    init(photos: [Photo], at: Int, turned: @escaping (Int) -> Void = { _ in }) {
        self.photos = photos
        self.turned = turned
        _at = State(initialValue: at)
    }

    /// A listing's photos, by their addresses.
    init(photos: [String], at: Int, turned: @escaping (Int) -> Void) { self.init(photos: photos.map { Photo.address($0) }, at: at, turned: turned) }

    var body: some View {
        // by the room it has itself: it covers the side menu
        let side = width >= Layouts.side && photos.count > 1
        ZStack {
            Color.black.ignoresSafeArea()
            VStack(spacing: 0) {
                TabView(selection: $at) {
                    ForEach(photos.indices, id: \.self) { n in
                        CloserLook(photo: big(photos[n]))
                            .accessibilityElement(children: .ignore)
                            .accessibilityLabel("Photo \(n + 1) of \(photos.count)")
                            .accessibilityAddTraits(.isImage)
                            .tag(n)
                    }
                }
                .tabViewStyle(.page(indexDisplayMode: .never))
                .overlay(alignment: .leading) {
                    if side && at > 0 { ArrowButton("Previous photo", back: true) { turn(at - 1) }.keyboardShortcut(.leftArrow, modifiers: []).padding(16) }
                }
                .overlay(alignment: .trailing) {
                    if side && at < photos.count - 1 { ArrowButton("Next photo", back: false) { turn(at + 1) }.keyboardShortcut(.rightArrow, modifiers: []).padding(16) }
                }
                if side { strip }
            }
        }
        .overlay(alignment: .top) {
            HStack {
                TagView(label: "\(at + 1) / \(photos.count)", colour: .white)
                Spacer()
                Button("Close") { dismiss() }
                    .font(Txt.strong).foregroundStyle(Palette.brightInk)
                    .padding(.horizontal, 18).frame(minHeight: 40).background(.white, in: Capsule())
                    .keyboardShortcut(.cancelAction)
            }
            .padding(16)
        }
        .background {
            GeometryReader { geo in
                Color.clear.onChange(of: geo.size.width, initial: true) { _, now in width = now }
            }
        }
        // a viewer's black, with what's on it white: the same day and night
        .onBright()
        .statusBarHidden()
        .onChange(of: at) { _, now in turned(now) }
    }

    /// A photo as big as we make them, whatever the screen: there's more to see when it's looked at closer.
    private func big(_ photo: Photo) -> Photo {
        guard case let .address(url) = photo, let sizes = app.shared.photos, let most = sizes.widths.last else { return photo }
        return .address(sizes.sized(url, pixels: Double(most)) ?? url)
    }

    /// A photo small, for the foot of a wide window.
    @ViewBuilder
    private func small(_ photo: Photo) -> some View {
        switch photo {
        case let .address(url): RemotePhoto(url: url, placeholder: .white.opacity(0.12))
        case let .here(image): Image(uiImage: image).resizable().scaledToFill()
        }
    }

    private func turn(_ to: Int) { if photos.indices.contains(to) { withAnimation { at = to } } }

    /// Every photo, small, along the foot of a wide window: the one that's showing has a white edge.
    private var strip: some View {
        ScrollViewReader { reader in
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(photos.indices, id: \.self) { n in
                        Button { turn(n) } label: {
                            small(photos[n])
                                .frame(width: 88, height: 66)
                                .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                                .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(.white, lineWidth: n == at ? 3 : 0))
                        }
                        .buttonStyle(PressStyle())
                        .accessibilityLabel("Photo \(n + 1)")
                        .accessibilityAddTraits(n == at ? .isSelected : [])
                        .id(n)
                    }
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 12)
                // in the middle, when they all fit
                .frame(minWidth: width)
            }
            .onAppear { reader.scrollTo(at, anchor: .center) }
            .onChange(of: at) { _, now in withAnimation { reader.scrollTo(now, anchor: .center) } }
        }
        .fixedSize(horizontal: false, vertical: true)
    }
}

/// A photo pinched, double-tapped or, on an iPad with a trackpad, pinched there to look closer, up to five times as big, and
/// dragged round while it is. The system's own scroll view does it, as in its Photos app.
private struct CloserLook: UIViewRepresentable {
    let photo: Photo

    /// The whole photo, once it's here.
    private struct Whole: View {
        let photo: Photo

        var body: some View {
            Group {
                switch photo {
                case let .here(image): Image(uiImage: image).resizable().scaledToFit()
                case let .address(url):
                    AsyncImage(url: URL(string: url)) { phase in
                        if let image = phase.image { image.resizable().scaledToFit() } else if phase.error == nil { ProgressView().tint(.white) }
                    }
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    func makeCoordinator() -> Coordinator { Coordinator(photo: UIHostingController(rootView: AnyView(Whole(photo: photo)))) }

    func makeUIView(context: Context) -> UIScrollView {
        let photo = context.coordinator.photo.view ?? UIView()
        photo.backgroundColor = .clear
        let view = Holder(photo: photo)
        view.delegate = context.coordinator
        view.maximumZoomScale = 5
        view.showsHorizontalScrollIndicator = false
        view.showsVerticalScrollIndicator = false
        view.contentInsetAdjustmentBehavior = .never
        view.backgroundColor = .clear
        let twice = UITapGestureRecognizer(target: context.coordinator, action: #selector(Coordinator.twice(_:)))
        twice.numberOfTapsRequired = 2
        view.addGestureRecognizer(twice)
        return view
    }

    func updateUIView(_ view: UIScrollView, context: Context) {}

    /// The scroll view, which lays the photo out to fill it whenever its own size changes (the iPad's turned).
    final class Holder: UIScrollView {
        private let photo: UIView
        private var was = CGSize.zero

        init(photo: UIView) {
            self.photo = photo
            super.init(frame: .zero)
            addSubview(photo)
        }

        @available(*, unavailable)
        required init?(coder: NSCoder) { nil }

        override func layoutSubviews() {
            super.layoutSubviews()
            guard bounds.size != was else { return }
            was = bounds.size
            zoomScale = 1
            photo.frame = CGRect(origin: .zero, size: bounds.size)
            contentSize = bounds.size
        }
    }

    @MainActor
    final class Coordinator: NSObject, UIScrollViewDelegate {
        let photo: UIHostingController<AnyView>

        init(photo: UIHostingController<AnyView>) { self.photo = photo }

        func viewForZooming(in scrollView: UIScrollView) -> UIView? { photo.view }

        /// Two taps: closer to where they tapped, or back out.
        @objc func twice(_ tap: UITapGestureRecognizer) {
            guard let view = tap.view as? UIScrollView else { return }
            if view.zoomScale > 1.01 { view.setZoomScale(1, animated: true); return }
            let at = tap.location(in: photo.view)
            let size = CGSize(width: view.bounds.width / 2.5, height: view.bounds.height / 2.5)
            view.zoom(to: CGRect(x: at.x - size.width / 2, y: at.y - size.height / 2, width: size.width, height: size.height), animated: true)
        }
    }
}
