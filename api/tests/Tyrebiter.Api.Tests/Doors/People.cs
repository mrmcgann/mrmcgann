using System.Net.Http.Headers;

namespace Tyrebiter.Api.Tests.Doors;

/// <summary>
/// Everybody who might try a door: a visitor, a member, one we've closed, a business's owner and each of the people on its team, its dealer
/// software, an application it's allowed, and our own team in each of its roles. Each asks a hundred things at most, then somebody just like
/// them carries on, so nothing's only refused for asking too much.
/// </summary>
internal sealed class People(ApiFactory api, string kind, params string[] roles)
{
    private static int made;
    private static int networks;
    private int asked;
    private HttpClient? now;

    public string Kind { get; } = roles.Length > 0 ? $"{kind} ({string.Join(", ", roles)})" : kind;

    /// <summary>Whoever's asking just now (nobody, for a visitor).</summary>
    public Guid Who { get; private set; }

    /// <summary>The number of their own business, and of a listing of theirs.</summary>
    public long Own { get; private set; }

    public static People Visitor(ApiFactory api) => new(api, "a visitor");

    /// <summary>A token for the same person, before their second step.</summary>
    public string Aal { get; init; } = "aal1";

    private async Task Run(string sql, params object?[] args) => await api.Database.RunAsync(sql, args);

    private static string Hash(string token) => Convert.ToHexStringLower(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(token)));

    private async Task<Guid> MemberAsync(string email)
    {
        var id = Guid.NewGuid();
        await Run("insert into auth.users (id, email) values ($1, $2)", id, email);
        await Run("""
            update profiles set details_done = true, first_name = 'Otto', last_name = 'Else', mobile = $2, mobile_verified = true, dob = '1990-01-01', street = '1 Other St', suburb = 'Yatala', state = 'QLD',
              postcode = '4207', authenticated_at = now() - interval '60 days', terms_version = (select value->>'buyer_version' from settings where key = 'terms') where id = $1
            """, id, $"0476{Interlocked.Increment(ref made):D6}");
        return id;
    }

    /// <summary>A business of its own, with the top package and its store on show.</summary>
    private async Task<(Guid Owner, long Store)> BusinessAsync(string email)
    {
        var owner = await MemberAsync(email);
        var store = 70_000_000L + Interlocked.Increment(ref made);
        foreach (var sql in new[]
        {
            $"update profiles set membership = 'business', business_since = now(), company_name = 'Other Motors Pty Ltd', abn = '51824753556', gst_registered = true where id = '{owner}'",
            $"insert into stores (id, owner_id, slug, name, approval, status, paid_until) overriding system value values ({store}, '{owner}', 'other-{store}', 'Other Motors', 'approved', 'active', now() + interval '60 days')",
            $"insert into store_private (store_id, plan, listing_limit) values ({store}, 'ultimate', 100) on conflict (store_id) do update set plan = 'ultimate', listing_limit = 100",
        })
            await Run($"set session_replication_role = replica; {sql}; set session_replication_role = origin;");
        return (owner, store);
    }

    private async Task<HttpClient> NextAsync()
    {
        var email = $"otto.{Guid.NewGuid():N}"[..20] + "@example.com";
        var token = "";
        switch (kind)
        {
            case "a visitor":
                break;
            case "a member":
                token = ApiFactory.Token(Who = await MemberAsync(email), email);
                break;
            case "a closed account":
                Who = await MemberAsync(email);
                await Run("update profiles set suspended_at = now(), suspended_reason = 'closed' where id = $1", Who);
                token = ApiFactory.Token(Who, email);
                break;
            case "a business's owner":
                (Who, Own) = await BusinessAsync(email);
                token = ApiFactory.Token(Who, email);
                break;
            case "a business's team":
            {
                (_, Own) = await BusinessAsync($"boss.{email}");
                Who = await MemberAsync(email);
                await Run("insert into store_team (store_id, email, user_id, role, status, joined_at) values ($1, $2, $3, $4, 'active', now())", Own, email, Who, roles[0]);
                token = ApiFactory.Token(Who, email);
                break;
            }
            case "a business's software":
            {
                (Who, Own) = await BusinessAsync(email);
                token = $"tbt_{Guid.NewGuid():N}";
                await Run("""
                    with c as (insert into partner_clients (store_id, client_id, secret_hash, secret_hint, name, scopes) values ($1, $2, $3, 'abcd', 'Desk', array['stock','leads']) returning id)
                    insert into partner_tokens (hash, client, scopes, expires_at) select $4, id, array['stock','leads'], now() + interval '1 hour' from c
                    """, Own, $"tbc_{Guid.NewGuid():N}", Hash(Guid.NewGuid().ToString()), Hash(token));
                break;
            }
            case "an application":
            {
                (Who, Own) = await BusinessAsync(email);
                token = $"tbx_{Guid.NewGuid():N}";
                var can = roles.Contains("write") ? "array['read','write']" : "array['read']";
                await Run($"""
                    with a as (insert into api_apps (owner_id, name, purpose, website, contact, callbacks, scopes, client_id, secret_hash, secret_hint, terms, status, approved_at)
                        values ($1, 'Sync', repeat('Keeps our stock in step. ', 3), 'https://sync.example', 'dev@sync.example', array['https://sync.example/back'], array['read','write'], $2, $3, 'abcd', '2026-12-25', 'approved', now()) returning id),
                      g as (insert into api_grants (app_id, user_id, scopes, terms, acks) select id, $1, {can}, (select value->>'seller_version' from settings where key = 'terms'), array['owner'] from a returning id)
                    insert into api_tokens (hash, grant_id, kind, scopes, family, expires_at) select $4, id, 'access', {can}, gen_random_uuid(), now() + interval '1 hour' from g
                    """, Who, $"tba_{Guid.NewGuid():N}", Hash(Guid.NewGuid().ToString()), Hash(token));
                break;
            }
            case "our team":
            {
                Who = await MemberAsync(email);
                await Run("update profiles set role = 'admin' where id = $1", Who);
                await Run("update staff_members set roles = $2, confirmed_at = now(), seen_at = now() where user_id = $1", Who, roles);
                if (Aal == "paused") await Run("update staff_members set added_at = now() - interval '100 days', seen_at = now() - interval '60 days', confirmed_at = now() - interval '60 days' where user_id = $1", Who);
                await Run("update outbox set status = 'skipped', last_error = 'test setup' where status = 'queued' and dedupe_key like $1", $"role:{Who}:%");
                token = ApiFactory.Token(Who, email, aal: Aal == "aal1" ? "aal1" : "aal2");
                break;
            }
            default:
                throw new InvalidOperationException(kind);
        }
        var client = api.CreateClient(new Microsoft.AspNetCore.Mvc.Testing.WebApplicationFactoryClientOptions { AllowAutoRedirect = false });
        if (token.Length > 0) client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return client;
    }

    public async Task<HttpResponseMessage> AskAsync(HttpMethod how, string path, Func<HttpContent>? body = null)
    {
        if (now is null || ++asked > 100)
        {
            now = await NextAsync();
            asked = 1;
        }
        var ask = new HttpRequestMessage(how, path) { Content = body?.Invoke() };
        // (each from somewhere else, so nothing's refused for what somebody else asked)
        var n = Interlocked.Increment(ref networks);
        ask.Headers.TryAddWithoutValidation("Fastly-Client-IP", $"198.{18 + (n >> 16 & 1)}.{n >> 8 & 255}.{n & 255}");
        ask.Headers.TryAddWithoutValidation("User-Agent", "Mozilla/5.0 (Macintosh) Chrome/159");
        return await now.SendAsync(ask);
    }
}
