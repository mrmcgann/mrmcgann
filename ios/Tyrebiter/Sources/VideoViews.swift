import SwiftUI
import TyrebiterKit

/// A listing's YouTube video in its photos (migration 124), after its spin, as the website places it: a page of its own
/// with a play button, opened on YouTube (the YouTube app when it's on the phone; nothing from YouTube loads in the app).
struct VideoPage: View {
    @Environment(AppModel.self) private var app
    @Environment(\.openURL) private var openURL
    let id: String
    let title: String

    var body: some View {
        let vw = app.words.video
        Button { if let u = VideoWords.watch(id) { openURL(u) } } label: {
            ZStack {
                Palette.ink
                VStack(spacing: 12) {
                    Image(systemName: "play.fill").font(.system(size: 24, weight: .bold)).foregroundStyle(Palette.ink)
                        .padding(.leading, 4)
                        .frame(width: 64, height: 64)
                        .background(.white, in: Circle())
                    Text(vw?["play"] ?? "").font(Txt.strong).foregroundStyle(.white)
                    Text(vw?["app"] ?? "").font(Txt.small).foregroundStyle(.white.opacity(0.78))
                }
            }
            .overlay(alignment: .topLeading) { TagView(label: vw?["tag"] ?? "", colour: .white, ink: Palette.ink).padding(12) }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(vw?.playLabel(title) ?? "")
    }
}
