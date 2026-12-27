import SwiftUI
import TyrebiterKit

/// Every category, in the reference site's order, with what's live in each.
struct CategoriesView: View {
    @Environment(AppModel.self) private var app
    @State private var model = HomeModel()

    var body: some View {
        List(app.shared.categories) { category in
            NavigationLink(value: Route.results(query: "cat=\(category.key)", title: category.label)) {
                HStack(spacing: 14) {
                    CarArt(type: category.silhouette)
                        .padding(6)
                        .frame(width: 64, height: 44)
                        .background(Palette.backdrop(category.backdrop), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    Text(category.label).font(Txt.strong).foregroundStyle(Palette.ink)
                    Spacer()
                    if let home = model.home {
                        Text("\(Words.count(home.cats[category.key] ?? 0)) live").font(Txt.small).foregroundStyle(Palette.muted)
                    }
                }
            }
            .listRowBackground(Palette.bg)
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .background(Palette.bg)
        .navigationTitle(app.shared.words.allCategories)
        .navigationBarTitleDisplayMode(.inline)
        .task { await model.load(app.api) }
    }
}
