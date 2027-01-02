using System.Text;
using System.Text.RegularExpressions;

namespace Tyrebiter.Api.Tests.Doors;

/// <summary>
/// Somebody else, with one of everything this place keeps about people: a seller with a business, a buyer who bought from her, and what's
/// between them. Every private thing of theirs is marked, so wherever a mark turns up in an answer it's known whose it was and what it is
/// (<see cref="Marks"/>); and all of it goes by one number and one id, so whatever an address asks for, this is somebody's.
/// </summary>
internal sealed class Somebody(ApiFactory api)
{
    public const long Number = 900_731_946;
    public static readonly Guid Id = Guid.Parse("7e731946-0000-4000-8000-000073194600");
    public static readonly Guid Seller = Guid.Parse("7e731946-5e11-4e75-8000-000073194601");
    public static readonly Guid Buyer = Guid.Parse("7e731946-b0ee-4e75-8000-000073194602");
    public const string SellerEmail = "vera.kanary@example.com";
    public const string BuyerEmail = "bruno.kanary@example.com";
    public const string Store = "kanary-motors";

    /// <summary>A photo's place, and the listing's: what anyone can see.</summary>
    public const string Title = "2016 Mazda BT-50 from a quiet street";

    /// <summary>What nobody else should ever be given, and what it is.</summary>
    public static readonly IReadOnlyDictionary<string, string> Marks = new Dictionary<string, string>(StringComparer.Ordinal)
    {
        ["Verakanary"] = "the seller's first name", ["Sellerkanary"] = "the seller's last name", [SellerEmail] = "the seller's email",
        ["0488731946"] = "the seller's mobile", ["488731946"] = "the seller's mobile", ["73 Sellerlane"] = "the seller's street", ["1971-11-23"] = "the seller's date of birth",
        ["Vera K Account"] = "the name on the seller's bank account", ["731-946"] = "the seller's BSB", ["84673195"] = "the seller's account number", ["vera-payid"] = "the seller's PayID",
        ["48713"] = "the reserve", ["73 Pickuproad"] = "where the listing is kept", ["kanary pick-up notes"] = "the notes on picking it up", ["kanary seller notes"] = "our notes on the listing",
        ["Brunokanary"] = "the buyer's first name", ["Buyerkanary"] = "the buyer's last name", [BuyerEmail] = "the buyer's email",
        ["0488731947"] = "the buyer's mobile", ["488731947"] = "the buyer's mobile", ["73 Buyerstreet"] = "the buyer's street", ["1983-02-17"] = "the buyer's date of birth",
        ["Bruno K Account"] = "the name on the buyer's bank account", ["642818"] = "the buyer's BSB", ["84673196"] = "the buyer's account number",
        ["47311"] = "the buyer's maximum", ["46123"] = "an offer", ["73 Deliveryroad"] = "where a purchase is sent", ["kanary watch note"] = "a note on the watchlist",
        ["kanary saved search"] = "a saved search", ["kanary dispute words"] = "a dispute report", ["kanary chat words"] = "a chat", ["kanary enquiry"] = "an email to a seller",
        ["kanary lead note"] = "a business's note on a buyer", ["73 Courierfrom"] = "where a courier picks up", ["73 Courierto"] = "where a courier delivers", ["kanary courier note"] = "a note to a courier",
        ["kanary report"] = "a history report", ["KANARYVIN7319460"] = "a VIN somebody checked", ["kanary refund why"] = "why a fee was refunded", ["kanary notice"] = "a notification",
        ["kanary staff note"] = "our team's note on a member", ["kanary message to us"] = "a message to us", ["kanary campaign note"] = "our note on an advertiser",
        ["kanary-push-token"] = "a phone's alerts token", ["pm_kanary"] = "a saved card at Stripe", ["cus_kanary"] = "a customer at Stripe", ["kanary store note"] = "our note on a store",
        ["kanary reply text"] = "a business's automatic reply", ["kanary-licence-731946"] = "a dealer's licence", ["kanary purpose"] = "an application's purpose", ["kanary sale note"] = "a note on a sale that fell through",
        ["kanary billing why"] = "why invoicing is on hold", ["kanary feedback report"] = "a report about feedback", ["kanary template"] = "a shipping template", ["kanary lender note"] = "a note about a lender",
        ["kanary refund where"] = "a collector's name", ["kanary shop"] = "a connected shop", ["kanary invite"] = "an invitation to a team", ["kanary reference"] = "our reference",
        ["kanaryhash731946"] = "Stripe's code for a card", ["abcdef0731946"] = "a secret, kept as its hash", ["kanary delivery words"] = "how a purchase is sent",
    };

    /// <summary>Marks in an answer, with what each is.</summary>
    public static IEnumerable<string> In(string answer) => Found.Where((m) => m.Mark is { } rx ? rx.IsMatch(answer) : answer.Contains(m.Key, StringComparison.OrdinalIgnoreCase)).Select((m) => m.What).Distinct();

    /// <summary>A mark that's only a few digits is looked for as a number: on its own, or as money's written. Inside an id or a time, five digits are anybody's.</summary>
    private static readonly IReadOnlyList<(string Key, Regex? Mark, string What)> Found =
        [.. Marks.Select((m) => (m.Key, m.Key.Length < 7 && m.Key.All(char.IsAsciiDigit) ? Alone(m.Key) : null, m.Value))];

    private static Regex Alone(string digits) =>
        new($"(?<![0-9a-f.]){digits[..^3]}[,-]?{digits[^3..]}(?![0-9a-f])", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, TimeSpan.FromSeconds(5));

    private async Task Run(string sql)
    {
        try
        {
            await api.Database.RunAsync(sql);
        }
        catch (Npgsql.PostgresException e)
        {
            throw new InvalidOperationException($"{e.MessageText} ({e.TableName} {e.ColumnName} {e.ConstraintName})\n{sql}", e);
        }
    }

    public async Task MakeAsync()
    {
        if (await api.Database.RunAsync("select 1 from profiles where id = $1", Seller) is not null) return;
        foreach (var (id, email, first, last, mobile, street, dob) in new[]
        {
            (Seller, SellerEmail, "Verakanary", "Sellerkanary", "0488731946", "73 Sellerlane", "1971-11-23"),
            (Buyer, BuyerEmail, "Brunokanary", "Buyerkanary", "0488731947", "73 Buyerstreet", "1983-02-17"),
        })
        {
            await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
            await Run($"""
                update profiles set details_done = true, first_name = '{first}', last_name = '{last}', mobile = '{mobile}', mobile_verified = true, dob = '{dob}', street = '{street}', suburb = 'Yatala',
                  state = 'QLD', postcode = '4207', authenticated_at = now() - interval '90 days', stripe_customer_id = 'cus_kanary_{first}',
                  terms_version = (select value->>'buyer_version' from settings where key = 'terms') where id = '{id}'
                """);
        }
        var n = Number;
        // (no triggers and no references: what's tried is who can get at it, not how it came to be)
        var rows = new StringBuilder("set session_replication_role = replica;\n");
        void Add(string table, string columns, string values) => rows.Append("insert into ").Append(table).Append(" (").Append(columns).Append(") overriding system value values (").Append(values).Append(");\n");
        rows.Append($"update profiles set membership = 'business', business_since = now(), company_name = 'Kanary Motors Pty Ltd', abn = '53004085616' where id = '{Seller}';\n");
        Add("member_names", "user_id, name", $"'{Seller}', 'quiet_seller'");
        Add("member_names", "user_id, name", $"'{Buyer}', 'quiet_buyer'");
        Add("stores", "id, owner_id, slug, name, approval, status, paid_until, suburb, state", $"{n}, '{Seller}', '{Store}', 'Kanary Motors', 'approved', 'active', now() + interval '90 days', 'Yatala', 'QLD'");
        Add("store_private", "store_id, dealer_licence, note, reply_on, reply_name, reply_email, reply_subject, reply_open, reply_closed, stripe_customer, plan, listing_limit",
            $"{n}, 'kanary-licence-731946', 'kanary store note', true, 'Vera', 'replies@kanary.example', 'Thanks', 'kanary reply text', 'kanary reply text', 'cus_kanary_store', 'ultimate', 100");
        Add("lots", "id, status, title, category, kind, year, make, model, state, suburb, postcode, start_price, current_bid, bid_count, method, seller_id, fees, published_at, starts_at, ends_at, take, registration, collect_from, leader_id",
            $"{n}, 'live', '{Title}', 'cars', 'ute', 2016, 'Mazda', 'BT-50', 'QLD', 'Yatala', '4207', 21000, 21500, 1, 'auction', '{Seller}', '{{\"pay_mode\": \"direct\"}}'::jsonb, now() - interval '5 days', now() - interval '5 days', now() + interval '9 days', 'One owner.', 'unregistered', 'seller', '{Buyer}'");
        Add("lot_private", "lot_id, reserve_price, leader_max, seller_address, pickup_notes, seller_notes", $"{n}, 48713, 47311, '73 Pickuproad, Yatala', 'kanary pick-up notes', 'kanary seller notes'");
        Add("bids", "id, lot_id, bidder_id, amount", $"{n}, {n}, '{Buyer}', 21500");
        Add("max_bids", "lot_id, bidder_id, max_amount", $"{n}, '{Buyer}', 47311");
        Add("seller_bank", "seller_id, account_name, bsb, account_number, payid", $"'{Seller}', 'Vera K Account', '731-946', '84673195', 'vera-payid@example.com'");
        Add("invoices", "id, ref, lot_id, buyer_id, sold_via, price, premium, gst, admin_fee, subtotal, mode, card_amount, surcharge, balance_due, total, status, pay_method, ship_to, delivery, ship_note, collector_name",
            $"'{Id}', 'TB-73194600', {n}, '{Buyer}', 'auction', 21500, 0, 0, 0, 21500, 'deposit', 0, 0, 21500, 21500, 'deposit_paid', 'direct', '{{\"name\": \"Brunokanary Buyerkanary\", \"line1\": \"73 Deliveryroad\", \"suburb\": \"Yatala\", \"state\": \"QLD\", \"postcode\": \"4207\"}}'::jsonb, '{{\"key\": \"ship:0\", \"kind\": \"ship\", \"label\": \"Courier\"}}'::jsonb, 'kanary delivery words', 'kanary refund where'");
        Add("watchlist", "user_id, lot_id, remind, remind_hours, note", $"'{Buyer}', {n}, true, 1, 'kanary watch note'");
        Add("saved_searches", "id, user_id, label, query", $"'{Id}', '{Buyer}', 'kanary saved search', '{{\"q\": \"kanary saved search\"}}'::jsonb");
        Add("favourite_sellers", "user_id, seller_id", $"'{Buyer}', '{Seller}'");
        Add("recently_viewed", "member, lot_id, viewed_at", $"'{Buyer}', {n}, now()");
        Add("notifications", "id, user_id, kind, title, body", $"'{Id}', '{Buyer}', 'account', 'kanary notice', 'kanary notice'");
        Add("balance_topups", "id, user_id, amount, fee, total, method, status, reference, provider_ref, card_brand, card_last4", $"{n}, '{Buyer}', 50, 1.25, 51.25, 'card', 'paid', 'kanary reference', 'pi_kanary', 'visa', '4242'");
        Add("balance_entries", "id, user_id, kind, amount, note", $"{n}, '{Buyer}', 'topup', 50, 'kanary reference'");
        Add("balance_withdrawals", "id, user_id, amount, fee, payout, account_name, bsb, account_number, status", $"{n}, '{Buyer}', 30, 4.10, 25.90, 'Bruno K Account', '642818', '84673196', 'requested'");
        Add("saved_cards", "id, user_id, method, fingerprint, brand, last4, exp_month, exp_year, funding", $"{n}, '{Buyer}', 'pm_kanary', 'kanaryhash731946', 'visa', '4242', 12, 2031, 'credit'");
        Add("listing_fees", "id, lot_id, seller_id, kind, amount, gst, status, paid_at, stripe_payment_intent", $"{n}, {n}, '{Seller}', 'fee', 49, 4.45, 'paid', now(), 'pi_kanary_fee'");
        Add("store_payments", "id, store_id, amount, gst, period_start, period_end, status, paid_at, stripe_invoice", $"{n}, {n}, 71.50, 6.50, now() - interval '20 days', now() + interval '10 days', 'paid', now(), 'in_kanary'");
        Add("fee_refunds", "id, user_id, kind, fee_id, lot_id, what, ref, fee_amount, fee_gst, amount, gst, to_where, why, status, done_at", $"{n}, '{Seller}', 'listing_fee', {n}, {n}, 'Listing fee', 'kanary reference', 49, 4.45, 10, 0.91, 'balance', 'kanary refund why', 'done', now()");
        Add("service_sales", "id, kind, user_id, lot_id, what, amount, gst, status, payment, paid_at", $"{n}, 'report', '{Buyer}', {n}, 'kanary report', 24.95, 2.27, 'paid', 'pi_kanary_report', now()");
        Add("vehicle_reports", "id, sale_id, user_id, lot_id, what, vin, status, ready_at, content, certificate", $"'{Id}', {n}, '{Buyer}', {n}, 'kanary report', 'KANARYVIN73194601', 'ready', now(), '{{\"kanary\": \"kanary report\"}}'::jsonb, null");
        Add("trade_disputes", "id, invoice_id, lot_id, buyer_id, seller_id, reason, status", $"{n}, '{Id}', {n}, '{Buyer}', '{Seller}', 'not_arrived', 'open'");
        Add("trade_dispute_messages", "id, dispute_id, author, role, to_whom, body", $"{n}, {n}, '{Buyer}', 'buyer', 'both', 'kanary dispute words'");
        Add("trade_dispute_pictures", "id, dispute_id, message_id, author, bytes, content_type, width, height", $"{n}, {n}, {n}, '{Buyer}', convert_to(repeat('kanary dispute words ', 8), 'utf8'), 'image/jpeg', 100, 100");
        Add("chats", "id, store_id, seller_id, lot_id, buyer_id, title, status, last_by", $"{n}, {n}, '{Seller}', {n}, '{Buyer}', 'kanary chat words', 'open', 'buyer'");
        Add("chat_messages", "id, chat_id, author, user_id, body", $"{n}, {n}, 'buyer', '{Buyer}', 'kanary chat words'");
        Add("dealer_leads", "id, store_id, seller_id, lot_id, buyer_id, first_name, handle, email, message, title, note, phone", $"{n}, {n}, '{Seller}', {n}, '{Buyer}', 'Brunokanary', 'quiet_buyer', '{BuyerEmail}', 'kanary enquiry', '{Title}', 'kanary lead note', '0488731947'");
        Add("lot_questions", "id, lot_id, user_id, question", $"'{Id}', {n}, '{Buyer}', 'Has it been on the beach?'");
        Add("courier_bookings", "id, user_id, sale_id, invoice_id, lot_id, role, send_from, send_to, route, parcel, contents, note, option_key, carrier, cost, price, day, status",
            $"{n}, '{Seller}', {n}, '{Id}', {n}, 'seller', '{{\"name\": \"Verakanary\", \"line1\": \"73 Courierfrom\", \"postcode\": \"4207\", \"suburb\": \"Yatala\", \"state\": \"QLD\", \"phone\": \"0488731946\"}}'::jsonb, '{{\"name\": \"Brunokanary\", \"line1\": \"73 Courierto\", \"postcode\": \"4000\", \"suburb\": \"Brisbane\", \"state\": \"QLD\", \"phone\": \"0488731947\"}}'::jsonb, 'Yatala to Brisbane', '{{\"kind\": \"box\", \"length\": 30, \"width\": 20, \"height\": 10, \"weight\": 3}}'::jsonb, 'Parts', 'kanary courier note', 'x', 'A carrier', 9, 12, current_date + 1, 'booked'");
        Add("price_offers", "id, lot_id, buyer_id, seller_id, n, amount, quantity, delivery, ship_to, ends_at, status", $"{n}, {n}, '{Buyer}', '{Seller}', 1, 46123, 1, '{{\"key\": \"pickup\", \"kind\": \"pickup\", \"label\": \"Pick-up\"}}'::jsonb, '{{\"line1\": \"73 Deliveryroad\"}}'::jsonb, now() + interval '20 hours', 'open'");
        Add("sale_problems", "id, invoice_id, lot_id, reported_by, reason, note, status", $"{n}, '{Id}', {n}, '{Seller}', 'no_contact', 'kanary sale note', 'open'");
        Add("member_feedback", "id, invoice_id, lot_id, from_id, to_id, from_role, rating, comment, report_note, reported_at", $"{n}, '{Id}', {n}, '{Buyer}', '{Seller}', 'buyer', 'positive', 'Easy to deal with.', 'kanary feedback report', now()");
        Add("shipping_templates", "id, seller_id, name", $"{n}, '{Seller}', 'kanary template'");
        Add("member_notes", "id, user_id, body, written_by", $"{n}, '{Buyer}', 'kanary staff note', null");
        Add("contact_messages", "id, user_id, name, email, topic, message", $"'{Id}', '{Buyer}', 'Brunokanary', '{BuyerEmail}', 'Something else', 'kanary message to us'");
        Add("push_devices", "id, user_id, token, platform", $"{n}, '{Buyer}', 'kanary-push-token', 'ios'");
        Add("ad_campaigns", "id, name, advertiser, contact, spot, buy, starts_on, ends_on, rate, note", $"{n}, 'kanary campaign note', 'Kanary Motors', '{SellerEmail}', 'home', 'day', current_date - 2, current_date + 2, 100, 'kanary campaign note'");
        Add("api_apps", "id, owner_id, name, purpose, website, contact, callbacks, scopes, client_id, secret_hash, secret_hint, terms, status, approved_at",
            $"{n}, '{Seller}', 'Kanary sync', 'kanary purpose kanary purpose kanary purpose kanary purpose', 'https://kanary.example', '{SellerEmail}', array['https://kanary.example/back'], array['read','write'], 'tba_kanary731946kanary731946', rpad('abcdef0731946', 64, '0'), '9460', '2026-12-25', 'approved', now()");
        Add("partner_clients", "id, store_id, client_id, secret_hash, secret_hint, name, scopes", $"{n}, {n}, 'tbc_kanary731946kanary731946', rpad('abcdef0731946', 64, '0'), '9460', 'LeadDesk', array['stock','leads']");
        Add("store_team", "id, store_id, email, role, status, invited_by", $"{n}, {n}, 'kanary invite@example.com', 'sales', 'invited', '{Seller}'");
        Add("billing_accounts", "id, user_id, status, hold, hold_why, credit_limit, stripe_customer", $"{n}, '{Seller}', 'open', 'staff', 'kanary billing why', 3000, 'cus_kanary_billing'");
        Add("billing_invoices", "id, account_id, user_id, month, issued_on, due_on, total, gst, billed_to", $"{n}, {n}, '{Seller}', '2026-11-01', '2026-12-01', '2026-12-20', 110, 10, '{{\"name\": \"Kanary Motors Pty Ltd\", \"email\": \"{SellerEmail}\"}}'::jsonb");
        Add("member_patterns", "id, kind, user_id, other_id, facts, evidence_at, cleared_note", $"{n}, 'linked_bidder', '{Buyer}', '{Seller}', '{{}}'::jsonb, now(), 'kanary staff note'");
        Add("stock_imports", "id, store_id, seller_id, source, file_name, status", $"{n}, {n}, '{Seller}', 'upload', 'kanary reference.csv', 'done'");
        rows.Append("set session_replication_role = origin;");
        var wrong = new List<string>();
        foreach (var each in rows.ToString().Split(";\n", StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            try
            {
                await api.Database.RunAsync($"set session_replication_role = replica; {each}; set session_replication_role = origin;");
            }
            catch (Npgsql.PostgresException e)
            {
                wrong.Add($"{e.MessageText} {e.TableName} {e.ColumnName} {e.ConstraintName}");
            }
        }
        if (wrong.Count > 0) throw new InvalidOperationException(string.Join("\n", wrong));
        // (put in behind the books' back: posted now, as the other tests here go by the books adding up)
        await api.Database.RunAsync("select ledger_backfill()");
    }
}
