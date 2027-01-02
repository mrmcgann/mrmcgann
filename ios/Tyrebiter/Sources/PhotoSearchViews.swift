import PhotosUI
import SwiftUI
import TyrebiterKit
import UIKit

/// A photo search the results screen shows a line for (register section 82): the search it became, and the photo.
struct PhotoNote {
    let query: String
    let found: PhotoFound
    let image: UIImage?
}

/// The photo, redrawn here as a JPEG at most `side` pixels on its longest side (the website's and the API's limit):
/// only the picture leaves the phone, never where or when it was taken.
enum PhotoPrep {
    static func jpeg(_ image: UIImage, side: Int) -> Data? {
        let longest = max(image.size.width, image.size.height)
        guard longest > 0 else { return nil }
        let scale = min(1, CGFloat(side) / longest)
        let size = CGSize(width: (image.size.width * scale).rounded(), height: (image.size.height * scale).rounded())
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = true
        let drawn = UIGraphicsImageRenderer(size: size, format: format).image { _ in image.draw(in: CGRect(origin: .zero, size: size)) }
        return drawn.jpegData(compressionQuality: 0.85)
    }
}

/// Search with a photo, the way the reference site's app's search by photo works: what it does and that the photo goes to Claude
/// and isn't kept (before anything's chosen), "Take a photo" or "Choose a photo", the photo while Claude looks at it, then
/// the search it became (done). What went wrong, in the API's words, with another try.
struct PhotoSearchSheet: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    @Environment(Navigator.self) private var nav
    let done: (PhotoFound, UIImage?) -> Void
    let close: () -> Void
    @State private var picked: PhotosPickerItem?
    @State private var camera = false
    @State private var looking: UIImage?
    @State private var problem: String?

    private var w: PhotoWords? { app.shared.words.photo }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    if let looking {
                        VStack(spacing: 16) {
                            Image(uiImage: looking).resizable().scaledToFill()
                                .frame(width: 160, height: 160).clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
                                .accessibilityHidden(true)
                            HStack(spacing: 10) {
                                ProgressView()
                                Text(w?["looking"] ?? "").font(Txt.strong).foregroundStyle(Palette.ink)
                            }
                            .accessibilityElement(children: .combine)
                        }
                        .frame(maxWidth: .infinity)
                        .padding(.top, 24)
                    } else {
                        Text(w?["lede"] ?? "").font(Txt.body).foregroundStyle(Palette.ink)
                        if let problem { NoticeBox(text: problem) }
                        VStack(spacing: 10) {
                            if UIImagePickerController.isSourceTypeAvailable(.camera) {
                                PillButton(title: w?["take"] ?? "", icon: .camera, wide: true) { problem = nil; camera = true }
                            }
                            PhotosPicker(selection: $picked, matching: .images) {
                                Text(problem == nil ? (w?["choose"] ?? "") : (w?["another"] ?? ""))
                                    .font(Txt.strong).foregroundStyle(Palette.ink)
                                    .frame(maxWidth: .infinity, minHeight: 52)
                                    .soft(in: PillShape())
                            }
                        }
                        Text(w?["tips"] ?? "").font(Txt.small).foregroundStyle(Palette.muted)
                        VStack(alignment: .leading, spacing: 4) {
                            Text(w?["privacy"] ?? "").font(Txt.small).foregroundStyle(Palette.muted)
                            Button(w?["privacyLink"] ?? "") { close(); nav.go(.legal(doc: "privacy", anchor: nil)) }
                                .font(Txt.small).foregroundStyle(Palette.blue).buttonStyle(LinkStyle())
                        }
                    }
                }
                .padding(Metrics.gutter)
            }
            .background(Palette.bg)
            .navigationTitle(w?["title"] ?? "")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button(w?["close"] ?? "Close", action: close) } }
        }
        .sheetPage(.medium)
        .onChange(of: picked) { _, item in
            guard let item else { return }
            picked = nil
            Task {
                let data = try? await item.loadTransferable(type: Data.self)
                await search(data.flatMap { UIImage(data: $0) })
            }
        }
        .fullScreenCover(isPresented: $camera) {
            CameraPicker { image in
                camera = false
                if let image { Task { await search(image) } }
            }
            .ignoresSafeArea()
        }
    }

    private func search(_ image: UIImage?) async {
        guard let image, let jpeg = PhotoPrep.jpeg(image, side: w?.limits.side ?? 1568) else {
            problem = w?.said["notImage"]
            return
        }
        problem = nil
        looking = image
        do {
            let found = try await app.api.photoSearch(jpeg: jpeg)
            done(found, image)
        } catch {
            looking = nil
            problem = member.words(error)
        }
    }
}

extension View {
    /// Search with a photo over the top (`PhotoSearchSheet`); once it's found something, its search opens and its results
    /// say they're from the photo.
    func photoSearch(isPresented: Binding<Bool>) -> some View { modifier(PhotoSearchCover(shown: isPresented)) }
}

struct PhotoSearchCover: ViewModifier {
    @Environment(AppModel.self) private var app
    @Environment(Navigator.self) private var nav
    @Binding var shown: Bool

    func body(content: Content) -> some View {
        content.sheet(isPresented: $shown) {
            PhotoSearchSheet { found, image in
                app.photoNote = PhotoNote(query: found.query, found: found, image: image)
                shown = false
                nav.open(link: found.href)
            } close: { shown = false }
        }
    }
}

/// The camera button beside a search bar, while the API says searching with a photo is set up.
struct PhotoSearchButton: View {
    @Environment(AppModel.self) private var app
    var size: CGFloat = 20
    let action: () -> Void

    var body: some View {
        if app.config?.photoSearch == true, let w = app.words.photo {
            Button(action: action) {
                Glyph(ico: .camera, size: size).foregroundStyle(Palette.ink).frame(width: 44, height: 44).contentShape(Rectangle())
            }
            .buttonStyle(PressStyle())
            .accessibilityLabel(w["button"])
        }
    }
}

/// The results' line after a photo search: the photo, what it was searched for, the line when it had to be wider, and
/// "Try another photo".
struct PhotoNoteBox: View {
    @Environment(AppModel.self) private var app
    let note: PhotoNote
    let again: () -> Void

    private var w: PhotoWords? { app.shared.words.photo }

    var body: some View {
        HStack(alignment: .top, spacing: 14) {
            if let image = note.image {
                Image(uiImage: image).resizable().scaledToFill()
                    .frame(width: 56, height: 56).clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                    .accessibilityHidden(true)
            }
            VStack(alignment: .leading, spacing: 6) {
                (Text(w?["from"] ?? "").bold() + Text(" " + note.found.line)).font(Txt.body).foregroundStyle(Palette.ink)
                if let widened = note.found.widened { Text(widened).font(Txt.small).foregroundStyle(Palette.ink) }
                Text(w?["notQuite"] ?? "").font(Txt.small).foregroundStyle(Palette.muted)
                Button(w?["another"] ?? "", action: again).font(Txt.strong).foregroundStyle(Palette.blue).buttonStyle(LinkStyle())
            }
            Spacer(minLength: 0)
        }
        .padding(16)
        .filled(Palette.panel, radius: 22)
        .padding(.horizontal, Metrics.gutter)
    }
}
