from __future__ import annotations

import contextlib
from typing import Any

from app.services.storage_service import get_storage

_ONES = [
    "",
    "One",
    "Two",
    "Three",
    "Four",
    "Five",
    "Six",
    "Seven",
    "Eight",
    "Nine",
    "Ten",
    "Eleven",
    "Twelve",
    "Thirteen",
    "Fourteen",
    "Fifteen",
    "Sixteen",
    "Seventeen",
    "Eighteen",
    "Nineteen",
]
_TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventh", "Eighty", "Ninety"]
_TENS[7] = "Seventy"


def _num_to_words_indian(n: int) -> str:
    if n == 0:
        return "Zero"
    parts: list[str] = []

    def two_digits(x: int) -> str:
        if x < 20:
            return _ONES[x]
        return f"{_TENS[x // 10]} {_ONES[x % 10]}".strip()

    def three_digits(x: int) -> str:
        if x >= 100:
            rem = x % 100
            return f"{_ONES[x // 100]} Hundred" + (f" {two_digits(rem)}" if rem else "")
        return two_digits(x)

    crore = n // 10_000_000
    n %= 10_000_000
    lakh = n // 100_000
    n %= 100_000
    thousand = n // 1_000
    n %= 1_000

    if crore:
        parts.append(f"{three_digits(crore)} Crore")
    if lakh:
        parts.append(f"{two_digits(lakh)} Lakh")
    if thousand:
        parts.append(f"{two_digits(thousand)} Thousand")
    if n:
        parts.append(three_digits(n))
    return " ".join(parts).strip()


def paise_to_indian_words(paise: int) -> str:
    rupees = paise // 100
    rem = paise % 100
    if rem:
        return f"Rupees {_num_to_words_indian(rupees)} and {_num_to_words_indian(rem)} Paise Only"
    return f"Rupees {_num_to_words_indian(rupees)} Only"


def _pdf_escape(text: str) -> str:
    safe = text.encode("latin-1", "replace").decode("latin-1")
    return safe.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")


def _fmt_rs(paise: int) -> str:
    return f"Rs. {paise / 100:,.2f}"


def render_invoice_pdf_bytes(invoice: dict[str, Any]) -> bytes:
    """Render a clean single-page or multi-line GST Tax Invoice as valid PDF 1.4 bytes."""
    is_b2b = invoice.get("invoiceType") == "b2b" or bool(invoice.get("buyerGstin"))
    lines: list[tuple[bool, int, str]] = [
        (True, 15, "HYPERMART RETAIL PVT. LTD. - TAX INVOICE" + (" (B2B)" if is_b2b else "")),
        (False, 9, "Seller GSTIN: 33AABCH0000A1Z5 (Placeholder) | Coimbatore Hub, Tamil Nadu"),
        (False, 9, "Place of Supply: Tamil Nadu (State Code 33)"),
        (False, 9, "-" * 92),
        (
            True,
            10,
            f"Invoice No: {invoice['invoiceNo']}   |   Date (IST): {invoice['invoiceDateIst']}",
        ),
        (
            False,
            10,
            f"Order Code: {invoice['orderCode']}   |   Customer: {invoice['customerName']}",
        ),
    ]
    if is_b2b:
        buyer_name = str(invoice.get("buyerLegalName") or invoice["customerName"])
        buyer_gstin = str(invoice.get("buyerGstin") or "")
        buyer_addr = invoice.get("buyerBillingAddress") or {}
        addr_str = (
            f"{buyer_addr.get('line1', '')}, {buyer_addr.get('area', '')}, "
            f"{buyer_addr.get('city', 'Coimbatore')} {buyer_addr.get('pincode', '')}"
        ).strip(", ")
        lines.extend(
            [
                (True, 9, f"Buyer Legal Name: {buyer_name}   |   Buyer GSTIN: {buyer_gstin}"),
                (False, 9, f"Billing Address: {addr_str}"),
            ]
        )
    lines.extend(
        [
            (False, 9, "-" * 92),
            (
                True,
                9,
                "Item                           HSN      Qty   "
                "Taxable     CGST      SGST      Total",
            ),
            (False, 9, "-" * 92),
        ]
    )

    for item in invoice["items"]:
        name = str(item["name"])[:28].ljust(28)
        hsn = str(item.get("hsnCode") or "-").ljust(8)
        qty = str(item["qty"]).rjust(3)
        taxable = _fmt_rs(int(item["taxablePaise"])).rjust(10)
        cgst = _fmt_rs(int(item["cgstPaise"])).rjust(9)
        sgst = _fmt_rs(int(item["sgstPaise"])).rjust(9)
        total = _fmt_rs(int(item["totalPaise"])).rjust(10)
        lines.append((False, 8, f"{name}  {hsn} {qty}  {taxable} {cgst} {sgst} {total}"))

    totals = invoice["totals"]
    final_paise = int(totals["finalPayablePaise"])
    lines.extend(
        [
            (False, 9, "-" * 92),
            (
                False,
                9,
                f"Taxable Value: {_fmt_rs(int(totals['taxablePaise']))}   "
                f"CGST: {_fmt_rs(int(totals['cgstPaise']))}   "
                f"SGST: {_fmt_rs(int(totals['sgstPaise']))}",
            ),
            (True, 11, f"Grand Total (Incl. GST & Fees): {_fmt_rs(final_paise)}"),
            (False, 9, f"Amount in Words: {paise_to_indian_words(final_paise)}"),
            (False, 8, "Computer generated GST invoice. Subject to Coimbatore jurisdiction."),
        ]
    )

    content_cmds = ["BT"]
    y = 790
    for bold, size, text in lines:
        font = "/F2" if bold else "/F1"
        content_cmds.append(f"{font} {size} Tf")
        content_cmds.append(f"1 0 0 1 40 {y} Tm ({_pdf_escape(text)}) Tj")
        y -= size + 7
        if y < 45:
            break
    content_cmds.append("ET")
    stream_bytes = "\n".join(content_cmds).encode("latin-1")

    objects = [
        b"1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
        b"2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
        (
            b"3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] "
            b"/Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>\nendobj\n"
        ),
        b"4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>\nendobj\n",
        b"5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold >>\nendobj\n",
        (
            f"6 0 obj\n<< /Length {len(stream_bytes)} >>\nstream\n".encode("ascii")
            + stream_bytes
            + b"\nendstream\nendobj\n"
        ),
    ]

    out = bytearray(b"%PDF-1.4\n")
    offsets: list[int] = [0]
    for obj in objects:
        offsets.append(len(out))
        out.extend(obj)
    xref_pos = len(out)
    out.extend(f"xref\n0 {len(offsets)}\n".encode("ascii"))
    out.extend(b"0000000000 65535 f \n")
    for off in offsets[1:]:
        out.extend(f"{off:010d} 00000 n \n".encode("ascii"))
    out.extend(
        (f"trailer\n<< /Size {len(offsets)} /Root 1 0 R >>\nstartxref\n{xref_pos}\n%%EOF\n").encode(
            "ascii"
        )
    )
    return bytes(out)


def render_simple_pdf_bytes(title: str, body_lines: list[str]) -> bytes:
    """Render a minimal single-page PDF using pure PDF-1.4 primitives."""
    pdf_lines: list[tuple[bool, int, str]] = [(True, 13, title), (False, 9, "-" * 80)]
    for ln in body_lines:
        pdf_lines.append((False, 9, ln[:95]))

    content_cmds = ["BT"]
    y = 790
    for bold, size, text in pdf_lines:
        font = "/F2" if bold else "/F1"
        content_cmds.append(f"{font} {size} Tf")
        content_cmds.append(f"1 0 0 1 40 {y} Tm ({_pdf_escape(text)}) Tj")
        y -= size + 7
        if y < 45:
            break
    content_cmds.append("ET")
    stream_bytes = "\n".join(content_cmds).encode("latin-1", errors="replace")

    objects = [
        b"1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
        b"2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
        (
            b"3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] "
            b"/Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>\nendobj\n"
        ),
        b"4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>\nendobj\n",
        b"5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold >>\nendobj\n",
        (
            f"6 0 obj\n<< /Length {len(stream_bytes)} >>\nstream\n".encode("ascii")
            + stream_bytes
            + b"\nendstream\nendobj\n"
        ),
    ]

    out = bytearray(b"%PDF-1.4\n")
    offsets: list[int] = [0]
    for obj in objects:
        offsets.append(len(out))
        out.extend(obj)
    xref_pos = len(out)
    out.extend(f"xref\n0 {len(offsets)}\n".encode("ascii"))
    out.extend(b"0000000000 65535 f \n")
    for off in offsets[1:]:
        out.extend(f"{off:010d} 00000 n \n".encode("ascii"))
    out.extend(
        (f"trailer\n<< /Size {len(offsets)} /Root 1 0 R >>\nstartxref\n{xref_pos}\n%%EOF\n").encode(
            "ascii"
        )
    )
    return bytes(out)


def get_or_create_invoice_pdf(invoice: dict[str, Any]) -> bytes:
    key = f"invoice/{invoice['orderCode']}_{invoice['invoiceNo']}.pdf"
    storage = get_storage()
    cached = storage.read_bytes(key)
    if cached is not None:
        return cached
    pdf_bytes = render_invoice_pdf_bytes(invoice)
    with contextlib.suppress(Exception):
        # If production S3 stub is unconfigured, still return generated PDF bytes.
        storage.save_bytes(key, pdf_bytes, "application/pdf")
    return pdf_bytes
