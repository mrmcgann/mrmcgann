import Foundation

/// Buy Now only listings, with a quantity (migration 89; the reference site's multiple-quantity listings, for parts and
/// accessories): the website's lines for them (BUY_ONLY, availableLine(), boughtLine(), saleWhat() in buyWords.ts; the
/// selling lines in sellWords.ts), held to its answers by tests/fixtures/words/app.json's buyOnly, sell and mine cases.
extension Words {
    /// availableLine(): "12 available", as the reference site says beside the quantity.
    public static func availableLine(_ left: Int) -> String { "\(count(left)) available" }
    /// soldCountLine(): "7 sold".
    public static func soldCountLine(_ sold: Int) -> String { "\(count(sold)) sold" }
    /// boughtLine(): what the member has bought from the listing so far.
    public static func boughtLine(_ quantity: Int) -> String {
        quantity == 1 ? "You've bought 1 from this listing." : "You've bought \(count(quantity)) from this listing."
    }
    /// saleWhat(): "3 × Bosch alternator", or the title alone for one (sale_what() in the database).
    public static func saleWhat(_ title: String, _ quantity: Int) -> String { quantity > 1 ? "\(quantity) × \(title)" : title }
    /// BUY_ONLY.title(): confirming one, or several.
    public static func buyOnlyTitle(_ quantity: Int, _ total: Double) -> String {
        quantity > 1 ? "Buy \(quantity) for \(money(total))?" : "Buy Now for \(money(total))?"
    }
    /// BUY_ONLY.lead().
    public static func buyOnlyLead(_ title: String, _ quantity: Int) -> String {
        "\(saleWhat(title, quantity)). \(quantity > 1 ? "They're" : "It's") yours straight away: there's no bidding."
    }
    /// PURCHASE.boughtSome(): a purchase of several from a Buy Now only listing, on the buyer's purchase page.
    public static func purchaseBoughtSome(_ who: String, quantity: Int, each: Double, price: Double) -> String {
        "You bought \(quantity) from \(who) for \(money(price)) (\(money(each)) each). No buyer fees: that's the whole price, paid to the seller."
    }
    /// LIST_WORDS.closesBuy(): when a Buy Now only listing closes, if they haven't all sold first.
    public static func closesBuy(_ when: String) -> String { "Listed now, it closes \(when), or as soon as they've all sold." }
    /// MY_WORDS.soldOf(): "3 of 10 sold".
    public static func soldOf(_ sold: Int, _ quantity: Int) -> String { "\(sold) of \(quantity) sold" }
    /// MY_WORDS.salesTitle(): "Sales (2)".
    public static func salesTitle(_ n: Int) -> String { "Sales (\(n))" }
    /// MY_WORDS.saleLine(): "2 for $70 · 18 Dec" (the day in Brisbane).
    public static func saleLine(_ quantity: Int, _ price: Double, _ at: String?) -> String {
        "\(quantity) for \(money(price))\(at == nil ? "" : " · \(askedDay(at))")"
    }
    /// MY_WORDS.relistLeft(): what's left once it's closed.
    public static func relistLeft(_ left: Int) -> String { left == 1 ? "Relist the 1 left" : "Relist the \(left) left" }
    /// SALE_WORDS.soldSome(): a purchase from a Buy Now only listing, waiting on the buyer's payment.
    public static func soldSome(_ quantity: Int, _ price: Double, _ by: String?) -> String {
        "\(quantity) sold for \(money(price)). Your buyer pays you directly\(by == nil ? "" : " by \(dateLong(by))")."
    }
}
