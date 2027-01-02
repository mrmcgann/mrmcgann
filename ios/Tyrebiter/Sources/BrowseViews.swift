import SwiftUI
import TyrebiterKit

/// Every category, in the reference site's order, with what's live in each: a list, or as many across as fit.
struct CategoriesView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.appWindow) private var window
    @State private var model = HomeModel()

    var body: some View {
        Group {
            if window.side {
                ScrollView {
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 300), spacing: 32)], spacing: 0) {
                        ForEach(app.shared.categories) { category in
                            NavigationLink(value: route(category)) {
                                HStack(spacing: 14) {
                                    row(category)
                                    Glyph(ico: .chevron, size: 14).foregroundStyle(Palette.muted)
                                }
                                .padding(.vertical, 12)
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(PressStyle())
                            .overlay(alignment: .bottom) { Divider() }
                        }
                    }
                    .padding(.horizontal, Metrics.gutter)
                    .padding(.vertical, 8)
                }
            } else {
                List(app.shared.categories) { category in
                    NavigationLink(value: route(category)) { row(category) }.listRowBackground(Palette.bg)
                }
                .listStyle(.plain)
                .scrollContentBackground(.hidden)
            }
        }
        .background(Palette.bg)
        .navigationTitle(app.shared.words.allCategories)
        .navigationBarTitleDisplayMode(.inline)
        .task { await model.load(app.api) }
    }

    private func route(_ category: TyrebiterKit.Category) -> Route { .results(query: "cat=\(category.key)", title: category.label) }

    private func row(_ category: TyrebiterKit.Category) -> some View {
        HStack(spacing: 14) {
            CarArt(type: category.silhouette)
                .padding(6)
                .frame(width: 64, height: 44)
                .background(Palette.backdrop(category.backdrop), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            Ends(under: 0) {
                Text(category.label).font(Txt.strong).foregroundStyle(Palette.ink).multilineTextAlignment(.leading)
            } second: {
                if let home = model.home {
                    Text("\(Words.count(home.cats[category.key] ?? 0)) live").font(Txt.small).foregroundStyle(Palette.muted)
                }
            }
        }
    }
}
