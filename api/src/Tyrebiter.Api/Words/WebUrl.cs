using System.Globalization;
using System.Text;

namespace Tyrebiter.Api.Wording;

/// <summary>
/// A web address read and written exactly as the website's <c>new URL()</c> reads and writes it (the WHATWG URL
/// Standard, as Node implements it): absolute addresses, every scheme, hosts made ASCII, paths tidied, and anything a
/// browser would escape escaped. Held to the website's own <c>new URL(x).href</c> by exported cases
/// (api/tools/export-words.mjs). Also the query as <c>URLSearchParams</c> reads, changes and writes it.
/// </summary>
public sealed class WebUrl
{
    private const int Eof = -1;

    public string Scheme { get; private set; } = "";
    public string Username { get; private set; } = "";
    public string Password { get; private set; } = "";

    /// <summary>The host as written (a name, an IPv4 address, "[IPv6]", or an opaque host), or null for none.</summary>
    public string? Host { get; private set; }

    public int? Port { get; private set; }

    /// <summary>The query, without its "?" (null: none).</summary>
    public string? Query { get; private set; }

    /// <summary>The fragment, without its "#" (null: none).</summary>
    public string? Fragment { get; private set; }

    private readonly List<string> path = [];
    private string? opaquePath;

    private static readonly Dictionary<string, int?> SpecialSchemes = new(StringComparer.Ordinal)
    {
        ["ftp"] = 21, ["file"] = null, ["http"] = 80, ["https"] = 443, ["ws"] = 80, ["wss"] = 443,
    };

    public bool Special => SpecialSchemes.ContainsKey(Scheme);

    /// <summary>url.hostname: the host, or "" without one.</summary>
    public string Hostname => Host ?? "";

    /// <summary>url.pathname: the path ("/a/b"), or an opaque path as it is.</summary>
    public string Pathname => opaquePath ?? (path.Count == 0 ? "" : "/" + string.Join('/', path));

    /// <summary>url.href.</summary>
    public string Href
    {
        get
        {
            var o = new StringBuilder(Scheme).Append(':');
            if (Host is not null)
            {
                o.Append("//");
                if (Username.Length > 0 || Password.Length > 0)
                {
                    o.Append(Username);
                    if (Password.Length > 0) o.Append(':').Append(Password);
                    o.Append('@');
                }
                o.Append(Host);
                if (Port is { } port) o.Append(':').Append(port.ToString(CultureInfo.InvariantCulture));
            }
            if (opaquePath is not null) o.Append(opaquePath);
            else
            {
                if (Host is null && path.Count > 1 && path[0].Length == 0) o.Append("/.");
                foreach (var segment in path) o.Append('/').Append(segment);
            }
            if (Query is not null) o.Append('?').Append(Query);
            if (Fragment is not null) o.Append('#').Append(Fragment);
            return o.ToString();
        }
    }

    public override string ToString() => Href;

    private enum State
    {
        SchemeStart, Scheme, SpecialAuthoritySlashes, SpecialAuthorityIgnoreSlashes, PathOrAuthority, Authority, Host, Port,
        File, FileSlash, FileHost, PathStart, Path, OpaquePath, Query, Fragment,
    }

    /// <summary>new URL(input): the address, or null where the website's would throw.</summary>
    public static WebUrl? Parse(string? raw)
    {
        if (raw is null) return null;
        var input = Prepare(raw);
        var url = new WebUrl();
        var state = State.SchemeStart;
        var buffer = new StringBuilder();
        bool atSignSeen = false, insideBrackets = false, passwordTokenSeen = false;
        var n = input.Length;
        for (var p = 0; ; p++)
        {
            int c = p < n ? input[p] : Eof;
            var slash = c == '/' || (url.Special && c == '\\');
            switch (state)
            {
                case State.SchemeStart:
                    if (char.IsAsciiLetter((char)c) && c != Eof) { buffer.Append(char.ToLowerInvariant((char)c)); state = State.Scheme; }
                    else return null;
                    break;
                case State.Scheme:
                    if (c != Eof && (char.IsAsciiLetterOrDigit((char)c) || c is '+' or '-' or '.')) buffer.Append(char.ToLowerInvariant((char)c));
                    else if (c == ':')
                    {
                        url.Scheme = buffer.ToString();
                        buffer.Clear();
                        if (url.Scheme == "file") state = State.File;
                        else if (url.Special) state = State.SpecialAuthoritySlashes;
                        else if (p + 1 < n && input[p + 1] == '/') { state = State.PathOrAuthority; p++; }
                        else { url.opaquePath = ""; state = State.OpaquePath; }
                    }
                    else return null;
                    break;
                case State.SpecialAuthoritySlashes:
                    state = State.SpecialAuthorityIgnoreSlashes;
                    if (c == '/' && p + 1 < n && input[p + 1] == '/') p++;
                    else p--;
                    break;
                case State.SpecialAuthorityIgnoreSlashes:
                    if (c != '/' && c != '\\') { state = State.Authority; p--; }
                    break;
                case State.PathOrAuthority:
                    if (c == '/') state = State.Authority;
                    else { state = State.Path; p--; }
                    break;
                case State.Authority:
                    if (c == '@')
                    {
                        if (atSignSeen) buffer.Insert(0, "%40");
                        atSignSeen = true;
                        var b = buffer.ToString();
                        for (var i = 0; i < b.Length; i++)
                        {
                            if (b[i] == ':' && !passwordTokenSeen) { passwordTokenSeen = true; continue; }
                            var encoded = EncodeAt(b, ref i, Userinfo);
                            if (passwordTokenSeen) url.Password += encoded;
                            else url.Username += encoded;
                        }
                        buffer.Clear();
                    }
                    else if (c == Eof || c is '/' or '?' or '#' || slash)
                    {
                        if (atSignSeen && buffer.Length == 0) return null;
                        p -= buffer.Length + 1;
                        buffer.Clear();
                        state = State.Host;
                    }
                    else buffer.Append((char)c);
                    break;
                case State.Host:
                    if (c == ':' && !insideBrackets)
                    {
                        if (buffer.Length == 0) return null;
                        if (ParseHost(buffer.ToString(), !url.Special) is not { } h) return null;
                        url.Host = h;
                        buffer.Clear();
                        state = State.Port;
                    }
                    else if (c == Eof || c is '/' or '?' or '#' || slash)
                    {
                        p--;
                        if (url.Special && buffer.Length == 0) return null;
                        if (ParseHost(buffer.ToString(), !url.Special) is not { } h) return null;
                        url.Host = h;
                        buffer.Clear();
                        state = State.PathStart;
                    }
                    else
                    {
                        if (c == '[') insideBrackets = true;
                        if (c == ']') insideBrackets = false;
                        buffer.Append((char)c);
                    }
                    break;
                case State.Port:
                    if (c != Eof && char.IsAsciiDigit((char)c)) buffer.Append((char)c);
                    else if (c == Eof || c is '/' or '?' or '#' || slash)
                    {
                        if (buffer.Length > 0)
                        {
                            var digits = buffer.ToString().TrimStart('0');
                            if (digits.Length > 5) return null;
                            var port = digits.Length == 0 ? 0 : int.Parse(digits, CultureInfo.InvariantCulture);
                            if (port > 65535) return null;
                            url.Port = SpecialSchemes.TryGetValue(url.Scheme, out var standard) && standard == port ? null : port;
                            buffer.Clear();
                        }
                        state = State.PathStart;
                        p--;
                    }
                    else return null;
                    break;
                case State.File:
                    url.Scheme = "file";
                    url.Host = "";
                    if (c is '/' or '\\') state = State.FileSlash;
                    else { state = State.Path; p--; }
                    break;
                case State.FileSlash:
                    if (c is '/' or '\\') state = State.FileHost;
                    else { state = State.Path; p--; }
                    break;
                case State.FileHost:
                    if (c == Eof || c is '/' or '\\' or '?' or '#')
                    {
                        p--;
                        // a drive letter (C: or C|) isn't a host: it starts the path, still in the buffer
                        if (IsDriveLetter(buffer.ToString(), normalized: false)) state = State.Path;
                        else if (buffer.Length == 0) { url.Host = ""; state = State.PathStart; }
                        else
                        {
                            if (ParseHost(buffer.ToString(), false) is not { } h) return null;
                            url.Host = h == "localhost" ? "" : h;
                            buffer.Clear();
                            state = State.PathStart;
                        }
                    }
                    else buffer.Append((char)c);
                    break;
                case State.PathStart:
                    if (url.Special)
                    {
                        state = State.Path;
                        if (c != '/' && c != '\\') p--;
                    }
                    else if (c == '?') { url.Query = ""; state = State.Query; }
                    else if (c == '#') { url.Fragment = ""; state = State.Fragment; }
                    else if (c != Eof)
                    {
                        state = State.Path;
                        if (c != '/') p--;
                    }
                    break;
                case State.Path:
                    if (c == Eof || slash || c is '?' or '#')
                    {
                        var segment = buffer.ToString();
                        if (IsDoubleDot(segment))
                        {
                            url.Shorten();
                            if (!slash) url.path.Add("");
                        }
                        else if (IsSingleDot(segment) && !slash) url.path.Add("");
                        else if (!IsSingleDot(segment))
                        {
                            if (url.Scheme == "file" && url.path.Count == 0 && IsDriveLetter(segment, normalized: false)) segment = segment[0] + ":";
                            url.path.Add(segment);
                        }
                        buffer.Clear();
                        if (c == '?') { url.Query = ""; state = State.Query; }
                        if (c == '#') { url.Fragment = ""; state = State.Fragment; }
                    }
                    else buffer.Append(EncodeAt(input, ref p, PathSet));
                    break;
                case State.OpaquePath:
                    if (c == '?') { url.Query = ""; state = State.Query; }
                    else if (c == '#') { url.Fragment = ""; state = State.Fragment; }
                    else if (c != Eof) url.opaquePath += EncodeAt(input, ref p, C0Control);
                    break;
                case State.Query:
                    if (c == Eof || c == '#')
                    {
                        url.Query += Encode(buffer.ToString(), url.Special ? SpecialQuery : QuerySet);
                        buffer.Clear();
                        if (c == '#') { url.Fragment = ""; state = State.Fragment; }
                    }
                    else buffer.Append((char)c);
                    break;
                case State.Fragment:
                    if (c != Eof) url.Fragment += EncodeAt(input, ref p, FragmentSet);
                    break;
            }
            if (p >= n) break;
        }
        return url;
    }

    /// <summary>
    /// new URL(input, base) for an input that starts with a slash (a path on the base's site, or "//host" for another
    /// site on the base's scheme): null where the website's would throw. Other relative forms aren't read here.
    /// </summary>
    public static WebUrl? Resolve(string? input, string baseUrl)
    {
        if (input is null || Parse(baseUrl) is not { Host: not null } b) return null;
        var x = Prepare(input);
        bool Slash(int i) => i < x.Length && (x[i] == '/' || (b.Special && x[i] == '\\'));
        if (!Slash(0)) return null;
        if (Slash(1)) return Parse(b.Scheme + ":" + x);
        var origin = new StringBuilder(b.Scheme).Append("://");
        if (b.Username.Length > 0 || b.Password.Length > 0)
        {
            origin.Append(b.Username);
            if (b.Password.Length > 0) origin.Append(':').Append(b.Password);
            origin.Append('@');
        }
        origin.Append(b.Host);
        if (b.Port is { } port) origin.Append(':').Append(port.ToString(CultureInfo.InvariantCulture));
        return Parse(origin + x);
    }

    /// <summary>
    /// What the parser reads: text as JavaScript passes it (a lone surrogate becomes U+FFFD), without the controls and
    /// spaces at either end, and without tabs and newlines anywhere.
    /// </summary>
    private static string Prepare(string raw)
    {
        var s = new StringBuilder(raw.Length);
        for (var i = 0; i < raw.Length; i++)
        {
            var c = raw[i];
            if (char.IsHighSurrogate(c) && i + 1 < raw.Length && char.IsLowSurrogate(raw[i + 1])) { s.Append(c).Append(raw[++i]); continue; }
            if (char.IsSurrogate(c)) c = (char)0xFFFD;
            if (c is '\t' or '\n' or '\r') continue;
            s.Append(c);
        }
        var start = 0;
        var end = s.Length;
        while (start < end && s[start] <= ' ') start++;
        while (end > start && s[end - 1] <= ' ') end--;
        return s.ToString(start, end - start);
    }

    private void Shorten()
    {
        if (Scheme == "file" && path.Count == 1 && IsDriveLetter(path[0], normalized: true)) return;
        if (path.Count > 0) path.RemoveAt(path.Count - 1);
    }

    private static bool IsDriveLetter(string s, bool normalized) =>
        s.Length == 2 && char.IsAsciiLetter(s[0]) && (s[1] == ':' || (!normalized && s[1] == '|'));

    private static bool IsSingleDot(string s) => s == "." || s.Equals("%2e", StringComparison.OrdinalIgnoreCase);

    private static bool IsDoubleDot(string s) =>
        s is ".." || s.Equals(".%2e", StringComparison.OrdinalIgnoreCase) || s.Equals("%2e.", StringComparison.OrdinalIgnoreCase)
        || s.Equals("%2e%2e", StringComparison.OrdinalIgnoreCase);

    // ---- percent-encoding (the standard's sets) ----

    private static bool C0Control(int b) => b < 0x20 || b > 0x7E;

    private static bool FragmentSet(int b) => C0Control(b) || b is ' ' or '"' or '<' or '>' or '`';

    private static bool QuerySet(int b) => C0Control(b) || b is ' ' or '"' or '#' or '<' or '>';

    private static bool SpecialQuery(int b) => QuerySet(b) || b == '\'';

    private static bool PathSet(int b) => QuerySet(b) || b is '?' or '`' or '{' or '}';

    private static bool Userinfo(int b) => PathSet(b) || b is '/' or ':' or ';' or '=' or '@' or (>= '[' and <= '^') or '|';

    /// <summary>application/x-www-form-urlencoded: everything but letters, digits, * - . _ (and a space becomes "+").</summary>
    private static bool FormSet(int b) => !(char.IsAsciiLetterOrDigit((char)b) && b < 0x80) && b is not ('*' or '-' or '.' or '_');

    private static void AppendByte(StringBuilder o, byte b) => o.Append('%').Append(b.ToString("X2", CultureInfo.InvariantCulture));

    /// <summary>The code point at i (a surrogate pair moves i on), percent-encoded as UTF-8 where the set says.</summary>
    private static string EncodeAt(string s, ref int i, Func<int, bool> set)
    {
        var c = s[i];
        if (c < 0x80) return set(c) ? "%" + ((int)c).ToString("X2", CultureInfo.InvariantCulture) : c.ToString();
        var text = char.IsHighSurrogate(c) && i + 1 < s.Length && char.IsLowSurrogate(s[i + 1]) ? s.Substring(i++, 2) : char.IsSurrogate(c) ? ((char)0xFFFD).ToString() : c.ToString();
        var o = new StringBuilder();
        foreach (var b in Encoding.UTF8.GetBytes(text)) AppendByte(o, b);
        return o.ToString();
    }

    private static string Encode(string s, Func<int, bool> set)
    {
        var o = new StringBuilder(s.Length);
        for (var i = 0; i < s.Length; i++) o.Append(EncodeAt(s, ref i, set));
        return o.ToString();
    }

    /// <summary>Percent-decoding bytes: %XX where XX is hex, everything else as it is.</summary>
    private static byte[] PercentDecode(byte[] bytes)
    {
        var o = new List<byte>(bytes.Length);
        for (var i = 0; i < bytes.Length; i++)
        {
            if (bytes[i] == '%' && i + 2 < bytes.Length && char.IsAsciiHexDigit((char)bytes[i + 1]) && char.IsAsciiHexDigit((char)bytes[i + 2]))
            {
                o.Add(Convert.ToByte(Encoding.ASCII.GetString(bytes, i + 1, 2), 16));
                i += 2;
            }
            else o.Add(bytes[i]);
        }
        return [.. o];
    }

    private static string Utf8(byte[] bytes) => new UTF8Encoding(false, false).GetString(bytes);

    // ---- hosts ----

    private static bool ForbiddenHost(char c) => c is (char)0 or '\t' or '\n' or '\r' or ' ' or '#' or '/' or ':' or '<' or '>' or '?' or '@' or '[' or '\\' or ']' or '^' or '|';

    private static bool ForbiddenDomain(char c) => ForbiddenHost(c) || c <= (char)0x1F || c is '%' or (char)0x7F;

    /// <summary>The host parser: an IPv6 address in brackets, an opaque host (schemes that aren't special), or a domain (made ASCII; an IPv4 address when it ends in a number).</summary>
    private static string? ParseHost(string input, bool opaque)
    {
        if (input.StartsWith('['))
        {
            if (!input.EndsWith(']')) return null;
            return Ipv6(input[1..^1]) is { } v6 ? $"[{Ipv6Text(v6)}]" : null;
        }
        if (opaque) return input.Any(ForbiddenHost) ? null : Encode(input, C0Control);
        var domain = Utf8(PercentDecode(Encoding.UTF8.GetBytes(input)));
        if (DomainToAscii(domain) is not { } ascii) return null;
        return EndsInNumber(ascii) ? Ipv4(ascii) : ascii;
    }

    /// <summary>
    /// domain to ASCII (UTS 46 without the hyphen and length checks): plain ASCII names are only lower-cased (a label
    /// written as Punycode must still be one); others go through IDNA.
    /// </summary>
    private static string? DomainToAscii(string domain)
    {
        string result;
        if (domain.All((c) => c < 0x80))
        {
            result = domain.ToLowerInvariant();
            foreach (var label in result.Split('.'))
            {
                if (!label.StartsWith("xn--", StringComparison.Ordinal)) continue;
                try
                {
                    var decoded = new IdnMapping { AllowUnassigned = true }.GetUnicode(label);
                    if (decoded.Length == 0 || decoded.All((c) => c < 0x80)) return null;
                }
                catch (ArgumentException)
                {
                    return null;
                }
            }
        }
        else
        {
            try
            {
                result = new IdnMapping { AllowUnassigned = true, UseStd3AsciiRules = false }.GetAscii(domain).ToLowerInvariant();
            }
            catch (ArgumentException)
            {
                return null;
            }
        }
        return result.Length == 0 || result.Any(ForbiddenDomain) ? null : result;
    }

    private static bool EndsInNumber(string s)
    {
        var parts = s.Split('.').ToList();
        if (parts[^1].Length == 0)
        {
            if (parts.Count == 1) return false;
            parts.RemoveAt(parts.Count - 1);
        }
        var last = parts[^1];
        if (last.Length > 0 && last.All(char.IsAsciiDigit)) return true;
        return Ipv4Number(last) is not null;
    }

    /// <summary>The IPv4 number parser: decimal, 0x hexadecimal or 0 octal; null for none.</summary>
    private static System.Numerics.BigInteger? Ipv4Number(string s)
    {
        if (s.Length == 0) return null;
        var radix = 10;
        if (s.Length >= 2 && s[0] == '0' && s[1] is 'x' or 'X') { s = s[2..]; radix = 16; }
        else if (s.Length >= 2 && s[0] == '0') { s = s[1..]; radix = 8; }
        if (s.Length == 0) return 0;
        System.Numerics.BigInteger value = 0;
        foreach (var c in s)
        {
            var d = char.IsAsciiDigit(c) ? c - '0' : char.IsAsciiHexDigit(c) ? char.ToLowerInvariant(c) - 'a' + 10 : 99;
            if (d >= radix) return null;
            value = value * radix + d;
        }
        return value;
    }

    private static string? Ipv4(string s)
    {
        var parts = s.Split('.').ToList();
        if (parts[^1].Length == 0 && parts.Count > 1) parts.RemoveAt(parts.Count - 1);
        if (parts.Count > 4) return null;
        var numbers = new List<System.Numerics.BigInteger>();
        foreach (var part in parts)
        {
            if (Ipv4Number(part) is not { } number) return null;
            numbers.Add(number);
        }
        if (numbers.Take(numbers.Count - 1).Any((x) => x > 255)) return null;
        if (numbers[^1] >= System.Numerics.BigInteger.Pow(256, 5 - numbers.Count)) return null;
        var value = numbers[^1];
        for (var i = 0; i < numbers.Count - 1; i++) value += numbers[i] * System.Numerics.BigInteger.Pow(256, 3 - i);
        var v = (long)value;
        return $"{(v >> 24) & 255}.{(v >> 16) & 255}.{(v >> 8) & 255}.{v & 255}";
    }

    /// <summary>The IPv6 parser (eight 16-bit pieces), or null.</summary>
    private static ushort[]? Ipv6(string s)
    {
        var address = new ushort[8];
        var piece = 0;
        int? compress = null;
        var p = 0;
        int C() => p < s.Length ? s[p] : Eof;
        if (C() == ':')
        {
            if (p + 1 >= s.Length || s[p + 1] != ':') return null;
            p += 2;
            piece++;
            compress = piece;
        }
        while (C() != Eof)
        {
            if (piece == 8) return null;
            if (C() == ':')
            {
                if (compress is not null) return null;
                p++;
                piece++;
                compress = piece;
                continue;
            }
            int value = 0, length = 0;
            while (length < 4 && C() != Eof && char.IsAsciiHexDigit((char)C()))
            {
                value = value * 16 + Convert.ToInt32(((char)C()).ToString(), 16);
                p++;
                length++;
            }
            if (C() == '.')
            {
                if (length == 0) return null;
                p -= length;
                if (piece > 6) return null;
                var numbersSeen = 0;
                while (C() != Eof)
                {
                    int? v4 = null;
                    if (numbersSeen > 0)
                    {
                        if (C() == '.' && numbersSeen < 4) p++;
                        else return null;
                    }
                    if (C() == Eof || !char.IsAsciiDigit((char)C())) return null;
                    while (C() != Eof && char.IsAsciiDigit((char)C()))
                    {
                        var number = C() - '0';
                        if (v4 is null) v4 = number;
                        else if (v4 == 0) return null;
                        else v4 = v4 * 10 + number;
                        if (v4 > 255) return null;
                        p++;
                    }
                    address[piece] = (ushort)(address[piece] * 0x100 + v4!.Value);
                    numbersSeen++;
                    if (numbersSeen is 2 or 4) piece++;
                }
                if (numbersSeen != 4) return null;
                break;
            }
            else if (C() == ':')
            {
                p++;
                if (C() == Eof) return null;
            }
            else if (C() != Eof) return null;
            address[piece] = (ushort)value;
            piece++;
        }
        if (compress is { } at)
        {
            var swaps = piece - at;
            piece = 7;
            while (piece != 0 && swaps > 0)
            {
                (address[piece], address[at + swaps - 1]) = (address[at + swaps - 1], address[piece]);
                piece--;
                swaps--;
            }
        }
        else if (piece != 8) return null;
        return address;
    }

    private static string Ipv6Text(ushort[] a)
    {
        // the first longest run of two or more zero pieces is written as ::
        int? compress = null;
        int best = 1, i = 0;
        while (i < 8)
        {
            if (a[i] != 0) { i++; continue; }
            var start = i;
            while (i < 8 && a[i] == 0) i++;
            if (i - start > best) { best = i - start; compress = start; }
        }
        var o = new StringBuilder();
        var ignore0 = false;
        for (var k = 0; k < 8; k++)
        {
            if (ignore0 && a[k] == 0) continue;
            ignore0 = false;
            if (compress == k)
            {
                o.Append(k == 0 ? "::" : ":");
                ignore0 = true;
                continue;
            }
            o.Append(a[k].ToString("x", CultureInfo.InvariantCulture));
            if (k != 7) o.Append(':');
        }
        return o.ToString();
    }

    // ---- the query as URLSearchParams ----

    /// <summary>The query's name and value pairs (application/x-www-form-urlencoded parsing).</summary>
    public static List<(string Name, string Value)> FormParse(string? query)
    {
        var list = new List<(string, string)>();
        if (string.IsNullOrEmpty(query)) return list;
        foreach (var part in query.Split('&'))
        {
            if (part.Length == 0) continue;
            var eq = part.IndexOf('=', StringComparison.Ordinal);
            var name = eq < 0 ? part : part[..eq];
            var value = eq < 0 ? "" : part[(eq + 1)..];
            list.Add((FormDecode(name), FormDecode(value)));
        }
        return list;
    }

    private static string FormDecode(string s) => Utf8(PercentDecode(Encoding.UTF8.GetBytes(s.Replace('+', ' '))));

    /// <summary>The pairs written back as a query (spaces as "+").</summary>
    public static string FormSerialize(IEnumerable<(string Name, string Value)> pairs) =>
        string.Join("&", pairs.Select((x) => FormEncode(x.Name) + "=" + FormEncode(x.Value)));

    private static string FormEncode(string s)
    {
        var o = new StringBuilder(s.Length);
        for (var i = 0; i < s.Length; i++)
        {
            if (s[i] == ' ') o.Append('+');
            else o.Append(EncodeAt(s, ref i, FormSet));
        }
        return o.ToString();
    }

    /// <summary>url.searchParams.get(name): the first value, or null.</summary>
    public string? Get(string name) => FormParse(Query).Where((x) => x.Name == name).Select((x) => x.Value).FirstOrDefault((string?)null);

    /// <summary>url.searchParams.has(name).</summary>
    public bool Has(string name) => FormParse(Query).Any((x) => x.Name == name);

    /// <summary>url.searchParams.set(name, value): the first pair with the name takes the value and later ones go; else it's added.</summary>
    public void Set(string name, string value)
    {
        var list = FormParse(Query);
        var at = list.FindIndex((x) => x.Name == name);
        if (at < 0) list.Add((name, value));
        else
        {
            list[at] = (name, value);
            for (var i = list.Count - 1; i > at; i--)
                if (list[i].Name == name) list.RemoveAt(i);
        }
        var serialized = FormSerialize(list);
        Query = serialized.Length == 0 ? null : serialized;
    }
}
