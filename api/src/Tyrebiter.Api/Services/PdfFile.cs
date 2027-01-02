using System.Globalization;
using System.IO.Compression;
using System.Text;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Services;

/// <summary>
/// The paperwork as a PDF (pdf-lib's job on the website): <see cref="Paper"/>'s pages of text, in the PDF standard
/// fonts Helvetica and Helvetica-Bold (built into every reader, so never embedded, as pdf-lib draws them), and lines.
/// Each page's drawing is compressed. Small on purpose: what's drawn, and where, is Paper's. It says what each piece is too
/// (a heading, a paragraph) and in what order they're read, so somebody's screen reader reads it out as it's meant, not
/// across the page from one column into the next.
/// </summary>
public static class PdfFile
{
    private static string N(double v)
    {
        var s = Math.Round(v, 4, MidpointRounding.AwayFromZero).ToString("0.####", CultureInfo.InvariantCulture);
        return s == "-0" ? "0" : s;
    }

    private static string Colour(Colour c) => $"{N(c.R)} {N(c.G)} {N(c.B)}";

    // a PDF text string written as the font's own bytes, in hex (nothing in it needs escaping)
    private static string Hex(string text)
    {
        var sb = new StringBuilder(text.Length * 2 + 2).Append('<');
        foreach (var c in text) sb.Append(Paper.CodeOf(c).ToString("X2", CultureInfo.InvariantCulture));
        return sb.Append('>').ToString();
    }

    // a PDF literal string of plain ASCII (the document's title)
    private static string Literal(string s) =>
        "(" + new string([.. s.Where((c) => c is >= ' ' and <= '~')]).Replace("\\", "\\\\", StringComparison.Ordinal).Replace("(", "\\(", StringComparison.Ordinal).Replace(")", "\\)", StringComparison.Ordinal) + ")";

    /// <summary>A heading or a paragraph: what kind, and which of each page's pieces it's made of, in order.</summary>
    private sealed record Said(string Kind, List<(int Page, int Piece)> Pieces);

    private static byte[] Drawing(List<PaperOp> ops)
    {
        var sb = new StringBuilder();
        var pieces = 0;
        foreach (var op in ops)
        {
            switch (op)
            {
                case TextOp t:
                    if (t.Part == 0) sb.Append("/Artifact BMC\nBT\n"); // (only something to look at)
                    else sb.Append("/P <</MCID ").Append(pieces++).Append(">> BDC\nBT\n");
                    sb.Append(t.Bold ? "/F2 " : "/F1 ").Append(N(t.Size)).Append(" Tf\n").Append(Colour(t.Colour)).Append(" rg\n")
                        .Append("1 0 0 1 ").Append(N(t.X)).Append(' ').Append(N(t.Y)).Append(" Tm\n").Append(Hex(t.Text + " ")).Append(" Tj\nET\nEMC\n"); // (a space after each, so two beside each other aren't read as one word)
                    break;
                case LineOp l:
                    sb.Append("/Artifact BMC\nq\n").Append(Colour(l.Colour)).Append(" RG\n").Append(N(l.Width)).Append(" w\n")
                        .Append(N(l.X1)).Append(' ').Append(N(l.Y1)).Append(" m\n").Append(N(l.X2)).Append(' ').Append(N(l.Y2)).Append(" l\nS\nQ\nEMC\n");
                    break;
            }
        }
        using var packed = new MemoryStream();
        using (var z = new ZLibStream(packed, CompressionLevel.Optimal, leaveOpen: true))
        {
            var bytes = Encoding.ASCII.GetBytes(sb.ToString());
            z.Write(bytes, 0, bytes.Length);
        }
        return packed.ToArray();
    }

    /// <summary>The PDF of the pages, with the document's title.</summary>
    public static byte[] Write(Paper paper, string title, DateTimeOffset? made = null)
    {
        ArgumentNullException.ThrowIfNull(paper);
        // what's read out, in order: each part where it first comes, and which of each page's pieces are its
        var said = new Dictionary<int, Said>();
        var whose = paper.Pages.Select((page, k) => page.OfType<TextOp>().Where((t) => t.Part != 0).Select((t, n) =>
        {
            if (!said.TryGetValue(t.Part, out var x)) said[t.Part] = x = new Said(t.Heading switch { 1 => "H1", 2 => "H2", _ => "P" }, []);
            x.Pieces.Add((k, n));
            return t.Part;
        }).ToList()).ToList();
        var order = said.Keys.Select((part, n) => (part, n)).ToDictionary((x) => x.part, (x) => x.n);

        // objects: 1 the catalogue, 2 the page list, 3 and 4 the fonts, 5 the document's details, then each page and its drawing, then what's read out:
        // its top, the document, and each heading and paragraph
        var bodies = new List<byte[]>();
        void Add(string s) => bodies.Add(Encoding.ASCII.GetBytes(s));
        int pages = paper.Pages.Count, top = 6 + (pages * 2);
        int Of(int part) => top + 2 + order[part];
        Add($"<< /Type /Catalog /Pages 2 0 R /Lang (en-AU) /MarkInfo << /Marked true >> /ViewerPreferences << /DisplayDocTitle true >> /StructTreeRoot {top} 0 R >>");
        Add($"<< /Type /Pages /Kids [{string.Join(' ', Enumerable.Range(0, pages).Select((k) => $"{6 + (k * 2)} 0 R"))}] /Count {pages} >>");
        Add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
        Add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
        Add($"<< /Title {Literal(title)} /Producer (Tyrebiter) /Creator (Tyrebiter) /CreationDate (D:{(made ?? DateTimeOffset.UtcNow).UtcDateTime.ToString("yyyyMMddHHmmss", CultureInfo.InvariantCulture)}Z) >>");
        for (var k = 0; k < pages; k++)
        {
            Add($"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {N(Paper.PageWidth)} {N(Paper.PageHeight)}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents {7 + (k * 2)} 0 R /StructParents {k} /Tabs /S >>");
            var drawing = Drawing(paper.Pages[k]);
            using var s = new MemoryStream();
            var head = Encoding.ASCII.GetBytes($"<< /Length {drawing.Length} /Filter /FlateDecode >>\nstream\n");
            s.Write(head, 0, head.Length);
            s.Write(drawing, 0, drawing.Length);
            var tail = Encoding.ASCII.GetBytes("\nendstream");
            s.Write(tail, 0, tail.Length);
            bodies.Add(s.ToArray());
        }
        Add($"<< /Type /StructTreeRoot /K {top + 1} 0 R /ParentTree << /Nums [{string.Join(' ', whose.Select((page, k) => $"{k} [{string.Join(' ', page.Select((part) => $"{Of(part)} 0 R"))}]"))}] >> /ParentTreeNextKey {pages} >>");
        Add($"<< /Type /StructElem /S /Document /P {top} 0 R /K [{string.Join(' ', said.Keys.Select((part) => $"{Of(part)} 0 R"))}] >>");
        foreach (var x in said.Values)
        {
            Add($"<< /Type /StructElem /S /{x.Kind} /P {top + 1} 0 R /K [{string.Join(' ', x.Pieces.Select((y) => $"<< /Type /MCR /Pg {6 + (y.Page * 2)} 0 R /MCID {y.Piece} >>"))}] >>");
        }

        using var pdf = new MemoryStream();
        void Put(string s)
        {
            var b = Encoding.ASCII.GetBytes(s);
            pdf.Write(b, 0, b.Length);
        }
        Put("%PDF-1.7\n");
        pdf.Write([(byte)'%', 0xE2, 0xE3, 0xCF, 0xD3, (byte)'\n']);
        var offsets = new long[bodies.Count];
        for (var k = 0; k < bodies.Count; k++)
        {
            offsets[k] = pdf.Position;
            Put($"{k + 1} 0 obj\n");
            pdf.Write(bodies[k], 0, bodies[k].Length);
            Put("\nendobj\n");
        }
        var xref = pdf.Position;
        var table = new StringBuilder($"xref\n0 {bodies.Count + 1}\n0000000000 65535 f \n");
        foreach (var o in offsets) table.Append(o.ToString("D10", CultureInfo.InvariantCulture)).Append(" 00000 n \n");
        Put(table.ToString());
        Put($"trailer\n<< /Size {bodies.Count + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n{xref}\n%%EOF\n");
        return pdf.ToArray();
    }
}
